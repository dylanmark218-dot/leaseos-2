/**
 * A1 — a signed mark may not name another organization's evidence, not even when
 * that evidence has no job.
 *
 * `submitSessionInTx` verifies each mark's stroke or rendered record like this:
 *
 *     if (e.jobId != null && !sameOrg(await evidenceOrg(tx, e), rev.orgRef))
 *       return reject("MARK_NOT_SEALED", `Evidence record ${id} is not this organization's.`);
 *
 * The `e.jobId != null` short-circuit means evidence with a NULL `jobId` is never
 * checked at all. That is not a narrow corner: `evidenceOrg` right beside it
 * already resolves exactly that case through `capturedBy`, and the sibling check
 * at attestService.ts:235 calls `evidenceOrg` unconditionally. The guard is a bug,
 * not an exemption — and the comment above it claims the record "belongs to this
 * organization", which for job-less evidence it did not establish.
 *
 * What it bought an attacker: a hash-confirmation oracle over another company's
 * sealed evidence. Declare a hash, and MARK_HASH_MISMATCH versus acceptance tells
 * you whether you guessed their sealed content hash — and on a match, the mark is
 * persisted, linking their record into this organization's signed document.
 *
 * Reachable from `attest.sign` and `attest.signWitness`, and from
 * `portalRouter`'s `submitSession` call, which is an externalProcedure — so a
 * party outside the organization entirely can reach the same code.
 *
 * `sameOrg(null, null)` is true, so the historical single tenant is unaffected:
 * evidence with no resolvable organization is still usable on a revision that
 * has no orgRef, and only there.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import mysql from "mysql2/promise";
import { createHash } from "node:crypto";
import { appRouter } from "./routers";

const DB_URL = process.env.DATABASE_URL;
const d = DB_URL ? describe : describe.skip;
let pool: mysql.Pool;
let seq = 937_000_000 + Math.floor(Math.random() * 50_000);
const rnd = () => Math.random().toString(36).slice(2, 9).toUpperCase();
const sha = (s: string) => createHash("sha256").update(s).digest("hex");
beforeAll(() => { if (DB_URL) pool = mysql.createPool({ uri: DB_URL, connectionLimit: 2 }); });
afterAll(async () => { await pool?.end(); });
const callerFor = (userId: number) => appRouter.createCaller({ req: {} as never, res: {} as never, user: { id: userId, role: "user" } as never });

async function org() {
  const orgRef = `ORG-${rnd()}`;
  await pool.execute("INSERT INTO organizations (orgRef, name, status) VALUES (?,?,'active')", [orgRef, `o ${orgRef}`]);
  return orgRef;
}
async function member(orgRef: string, roles: string[]) {
  const userId = seq++;
  await pool.execute("INSERT INTO organizationMemberships (membershipRef, orgRef, userId, membershipType, status, effectiveFrom, createdByUserId) VALUES (?,?,?,'employee','active','2020-01-01',1)", [`MEM-${rnd()}`, orgRef, userId]);
  for (const role of roles) {
    await pool.execute("INSERT INTO userRoleAssignments (userId, role, scopeType, orgRef, grantedByUserId, grantedAt) VALUES (?,?,'organization',?,1,NOW())", [userId, role, orgRef]);
  }
  return userId;
}
/** Sealed evidence on a job, which is what a signable subject needs. */
async function sealedEvidenceOnJob(orgRef: string, userId: number, bytes = `scan-${rnd()}`) {
  const [j] = await pool.execute<mysql.ResultSetHeader>("INSERT INTO jobs (jobCode, type, customer, location, status, orgRef) VALUES (?,?,?,?,'dispatched',?)", [`JOB-${rnd()}`, "Hydrovac", "Fixture Energy", "10-22-045-06-W5", orgRef]);
  const contentHash = sha(bytes);
  const [e] = await pool.execute<mysql.ResultSetHeader>("INSERT INTO evidenceRecords (jobId, title, category, mimeType, capturedAt, capturedBy, status, trackingNumber, recordType, sealState, currentVersion) VALUES (?,?,?,?,NOW(),?,'verified',?,'disposal_ticket','sealed',1)", [j.insertId, "Facility ticket", "disposal", "image/jpeg", userId, `EV-${rnd()}`]);
  await pool.execute("INSERT INTO evidenceSeals (evidenceRecordId, version, canonicalManifest, contentHash, manifestHash, sealedAt, sealedByUserId, verificationResult) VALUES (?,1,'{}',?,?,NOW(),?,'verified')", [e.insertId, contentHash, sha(`manifest-${contentHash}`), userId]);
  return { evidenceId: e.insertId, contentHash, subjectRef: `evidence:${e.insertId}` };
}
/**
 * Sealed evidence with NO job, owned only through its capturing user — the exact
 * shape the `e.jobId != null` guard skipped.
 */
async function sealedEvidenceNoJob(userId: number, bytes = `stroke-${rnd()}`) {
  const contentHash = sha(bytes);
  const [e] = await pool.execute<mysql.ResultSetHeader>("INSERT INTO evidenceRecords (title, category, mimeType, capturedAt, capturedBy, status, trackingNumber, recordType, sealState, currentVersion) VALUES (?,?,?,NOW(),?,'verified',?,'signature_stroke','sealed',1)", ["Signature stroke", "signature", "image/png", userId, `EV-${rnd()}`]);
  await pool.execute("INSERT INTO evidenceSeals (evidenceRecordId, version, canonicalManifest, contentHash, manifestHash, sealedAt, sealedByUserId, verificationResult) VALUES (?,1,'{}',?,?,NOW(),?,'verified')", [e.insertId, contentHash, sha(`manifest-${contentHash}`), userId]);
  return { evidenceId: e.insertId, contentHash };
}
const box = { page: 1, xFrac: 0.1, yFrac: 0.05, widthFrac: 0.3, heightFrac: 0.06 };
const observable = async (p: Promise<unknown>) =>
  p.then(v => ({ code: "OK", value: JSON.stringify(v) }), (e: { code?: string; message: string }) => ({ code: String(e.code), value: e.message }));

/** Open a revision in `orgRef` with one signature field assigned to `signer`. */
async function revisionFor(orgRef: string, office: number, signer: number) {
  const subject = await sealedEvidenceOnJob(orgRef, office);
  const opened = await callerFor(office).attest.open({
    subjectType: "evidence_record", subjectRef: subject.subjectRef,
    fields: [{ fieldKey: "sig", fieldType: "signature", ...box, signerRole: "driver" }],
    signers: [{ partyKind: "internal_user", userId: signer, displayName: "Signer", signerRole: "driver", fieldKeys: ["sig"] }],
  } as never) as { revisionRef: string; revisionHash: string; signers: { signerRef: string }[] };
  return opened;
}

d("A1 — a mark may not name another organization's job-less evidence", () => {
  it("refuses a stroke record belonging to another organization, and says nothing about its hash", async () => {
    const A = await org(), B = await org();
    const officeA = await member(A, ["office", "safety", "management"]);
    const driverA = await member(A, ["driver"]);
    const ownerB = await member(B, ["driver"]);

    // B's stroke evidence, sealed, with no job: owned only through capturedBy.
    const bStroke = await sealedEvidenceNoJob(ownerB);
    const opened = await revisionFor(A, officeA, driverA);
    const signerRef = opened.signers[0]!.signerRef;

    // The right hash and a wrong one must be answered identically: if they are
    // not, the difference is a confirmation oracle over B's sealed content.
    const withRightHash = await observable(callerFor(driverA).attest.sign({
      revisionRef: opened.revisionRef, signerRef, revisionHashAtStart: opened.revisionHash,
      marks: [{ fieldKey: "sig", markKind: "drawn", inputKind: "touch", strokeEvidenceRecordId: bStroke.evidenceId, strokeHash: bStroke.contentHash }],
    } as never));
    const withWrongHash = await observable(callerFor(driverA).attest.sign({
      revisionRef: opened.revisionRef, signerRef, revisionHashAtStart: opened.revisionHash,
      marks: [{ fieldKey: "sig", markKind: "drawn", inputKind: "touch", strokeEvidenceRecordId: bStroke.evidenceId, strokeHash: sha("a hash that is not theirs") }],
    } as never));

    expect(withRightHash.code).toBe(withWrongHash.code);
    expect(withRightHash.value).toBe(withWrongHash.value);

    // And it must be answered exactly as an evidence id that does not exist.
    // Pinned because a mutation that only REWORDED the refusal survived the first
    // version of this test: the two cases already differed by message — "is not
    // this organization's" against "does not exist" — under one refusal code, so
    // walking the id space told a caller which ids are real and someone else's.
    const fictional = await observable(callerFor(driverA).attest.sign({
      revisionRef: opened.revisionRef, signerRef, revisionHashAtStart: opened.revisionHash,
      marks: [{ fieldKey: "sig", markKind: "drawn", inputKind: "touch", strokeEvidenceRecordId: 2_000_000_000, strokeHash: sha("whatever") }],
    } as never));
    expect(withRightHash.code).toBe(fictional.code);
    expect(withRightHash.value.replace(/\d+/g, "<n>")).toBe(fictional.value.replace(/\d+/g, "<n>"));

    // And B's record was not linked into A's document.
    const [linked] = await pool.execute<mysql.RowDataPacket[]>(
      "SELECT COUNT(*) AS n FROM attestMarks WHERE strokeEvidenceRecordId = ?", [bStroke.evidenceId],
    );
    expect(Number(linked[0].n)).toBe(0);
  }, 30_000);

  it("still accepts a stroke record of the signer's own organization", async () => {
    // The counter-test: job-less stroke evidence is the ordinary case for a drawn
    // signature, so the fix must not refuse the caller their own.
    const A = await org();
    const officeA = await member(A, ["office", "safety", "management"]);
    const driverA = await member(A, ["driver"]);

    const mine = await sealedEvidenceNoJob(driverA);
    const opened = await revisionFor(A, officeA, driverA);
    const signerRef = opened.signers[0]!.signerRef;

    const signed = await observable(callerFor(driverA).attest.sign({
      revisionRef: opened.revisionRef, signerRef, revisionHashAtStart: opened.revisionHash,
      marks: [{ fieldKey: "sig", markKind: "drawn", inputKind: "touch", strokeEvidenceRecordId: mine.evidenceId, strokeHash: mine.contentHash }],
    } as never));

    expect(signed.code).toBe("OK");
    const [linked] = await pool.execute<mysql.RowDataPacket[]>(
      "SELECT COUNT(*) AS n FROM attestMarks WHERE strokeEvidenceRecordId = ?", [mine.evidenceId],
    );
    expect(Number(linked[0].n)).toBe(1);
  }, 30_000);
});
