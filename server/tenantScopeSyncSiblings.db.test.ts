/**
 * S1b — the two siblings of S1, in the same router, that the S1 fix missed.
 *
 * S1 scoped `sync.receivePackage` so a package could not name another
 * organization's evidence. It did not look at the rest of `syncRouter`, and two
 * procedures there carry the same defect:
 *
 *   sync.verifySeal       — takes a bare `evidenceRecordId`. Its handler was
 *                           `async ({ input })`: it never destructured `ctx`, so
 *                           there was no caller to scope against at all. It read
 *                           the seal, fetched the stored object, hashed its
 *                           bytes, UPDATED the seal row (`serverVerifiedAt`,
 *                           `verificationResult`) and returned the verdict plus
 *                           `trustworthy` — a confirmation oracle over another
 *                           company's sealed content, and a write into their row.
 *                           Held by safety, office and management: ordinary roles.
 *
 *   sync.resolveConflict  — takes a client-chosen `conflictRef` with no scope
 *                           predicate, then updates another organization's
 *                           conflict and stamps `resolvedByUserId` with the
 *                           caller. "Conflict not found" versus "already
 *                           resolved_server" also distinguishes existence and
 *                           state.
 *
 * Both are scoped the way the rest of this lineage scopes: `evidenceInScope` for
 * the seal, and the conflict's own device for the conflict — `syncConflicts`
 * carries `fieldDeviceId`, which `receivePackage` wrote from an
 * organization-scoped device lookup, so it is a proven owner rather than a guess.
 *
 * Each test compares the foreign answer with the fictional one instead of
 * asserting a message, and then checks that nothing was written, because a
 * refusal that still mutates is not a refusal.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import mysql from "mysql2/promise";

const objects = new Map<string, Buffer>();
vi.mock("./storage", () => ({
  storagePut: async (relKey: string, data: Buffer | Uint8Array | string) => { objects.set(relKey, Buffer.from(data as never)); return { key: relKey, url: `mem://${relKey}` }; },
  storageGet: async (relKey: string) => ({ key: relKey, url: `mem://${relKey}` }),
  storageGetSignedUrl: async (relKey: string) => `mem://${relKey}`,
  storageRead: async (relKey: string) => { const b = objects.get(relKey); if (!b) throw new Error(`no object ${relKey}`); return b; },
}));

import { appRouter } from "./routers";

const DB_URL = process.env.DATABASE_URL;
const d = DB_URL ? describe : describe.skip;
let pool: mysql.Pool;
let seq = 936_000_000 + Math.floor(Math.random() * 50_000);
const rnd = () => Math.random().toString(36).slice(2, 9).toUpperCase();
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
/** Evidence owned by `orgRef` through its job, with a sealed version on record. */
async function sealedEvidenceIn(orgRef: string, userId: number) {
  const [job] = await pool.execute<mysql.ResultSetHeader>(
    "INSERT INTO jobs (jobCode, type, customer, location, orgRef) VALUES (?,?,?,?,?)",
    [`JOB-${rnd()}`, "hydrovac", "Northgate Energy Ltd.", "16-22-079-11 W6M", orgRef],
  );
  const key = `evidence/${rnd()}/photo.jpg`;
  const [ev] = await pool.execute<mysql.ResultSetHeader>(
    "INSERT INTO evidenceRecords (jobId, title, category, storageKey, capturedAt, capturedBy, status, sealState) VALUES (?,?,?,?,NOW(),?,'needs_review','sealed')",
    [job.insertId, `Ticket ${rnd()}`, "field_ticket", key, userId],
  );
  const [seal] = await pool.execute<mysql.ResultSetHeader>(
    "INSERT INTO evidenceSeals (evidenceRecordId, version, contentHash, manifestHash, canonicalManifest, sealedAt, sealedByUserId) VALUES (?,1,?,?,?,NOW(),?)",
    [ev.insertId, "a".repeat(64), "b".repeat(64), "{}", userId],
  );
  return { evidenceRecordId: ev.insertId, sealId: seal.insertId };
}
/** A conflict belonging to `orgRef`, through the device that raised it. */
async function conflictIn(orgRef: string, userId: number) {
  const deviceRef = `DEV-${rnd()}-${rnd()}`;
  const [dev] = await pool.execute<mysql.ResultSetHeader>(
    `INSERT INTO fieldDevices (deviceRef, userId, orgRef, platform, keyFingerprint, publicKeySpkiBase64, keystoreAttestation, encryptedStorageAttested, status, enrolledAt, enrolledByUserId)
     VALUES (?,?,?,'android',?,?,'hardware',1,'active',NOW(),?)`,
    [deviceRef, userId, orgRef, `fp${rnd()}${rnd()}`, `spki${rnd()}`, userId],
  );
  const conflictRef = `CONF-${rnd()}-${rnd()}`;
  await pool.execute(
    `INSERT INTO syncConflicts
       (conflictRef, fieldDeviceId, recordType, recordRef, deviceBaseVersion, serverVersion,
        conflictingFieldsJson, deviceValuesJson, serverValuesJson, material, status, detectedAt)
     VALUES (?,?,'disposal_ticket',?,3,4,'["netKg"]','{"netKg":22700}','{"netKg":22790}',1,'unresolved',NOW())`,
    [conflictRef, dev.insertId, `DSP-${rnd()}`],
  );
  return conflictRef;
}
const observable = async (p: Promise<unknown>) =>
  p.then(v => ({ code: "OK", value: JSON.stringify(v) }), (e: { code?: string; message: string }) => ({ code: String(e.code), value: e.message }));
/** Blank the caller's own choices by KEY, so only the server's answer is compared. */
const say = (v: { code: string; value: string }) => `${v.code} ${v.value.replace(/\d+/g, "<n>")}`;

d("S1b — the sync siblings the S1 fix missed", () => {
  it("refuses to verify another organization's seal, as it refuses a fictional one", async () => {
    const A = await org(), B = await org();
    const officeA = await member(A, ["office", "safety", "management"]);
    const ownerB = await member(B, ["office"]);
    const bs = await sealedEvidenceIn(B, ownerB);

    // Read before, so "unchanged" is compared against the row's real state
    // rather than a guess: `verificationResult` is NOT NULL and starts at
    // 'pending', so asserting null here would have been wrong about the schema.
    const [before] = await pool.execute<mysql.RowDataPacket[]>(
      "SELECT serverVerifiedAt, verificationResult FROM evidenceSeals WHERE id = ?", [bs.sealId],
    );

    const foreign = await observable(callerFor(officeA).sync.verifySeal({ evidenceRecordId: bs.evidenceRecordId } as never));
    const fictional = await observable(callerFor(officeA).sync.verifySeal({ evidenceRecordId: 2_000_000_000 } as never));

    expect(foreign.code).toBe(fictional.code);
    expect(say(foreign)).toBe(say(fictional));

    // Nothing was written into B's seal row: no verdict, no verification stamp.
    const [after] = await pool.execute<mysql.RowDataPacket[]>(
      "SELECT serverVerifiedAt, verificationResult FROM evidenceSeals WHERE id = ?", [bs.sealId],
    );
    expect(after[0].serverVerifiedAt).toBeNull();
    expect(after[0].verificationResult).toBe(before[0].verificationResult);
  }, 30_000);

  it("still verifies a seal on its own organization's evidence", async () => {
    // The counter-test: verifySeal exists to be used, and the fix must not refuse
    // the caller their own records.
    const A = await org();
    const officeA = await member(A, ["office", "safety", "management"]);
    const mine = await sealedEvidenceIn(A, officeA);

    const own = await observable(callerFor(officeA).sync.verifySeal({ evidenceRecordId: mine.evidenceRecordId } as never));
    expect(own.code).toBe("OK");

    const [rows] = await pool.execute<mysql.RowDataPacket[]>(
      "SELECT serverVerifiedAt, verificationResult FROM evidenceSeals WHERE id = ?", [mine.sealId],
    );
    expect(rows[0].serverVerifiedAt).not.toBeNull();
    expect(rows[0].verificationResult).not.toBeNull();
  }, 30_000);

  it("refuses to resolve another organization's conflict, as it refuses a fictional one", async () => {
    const A = await org(), B = await org();
    const officeA = await member(A, ["office"]);
    const ownerB = await member(B, ["office"]);
    const bConflict = await conflictIn(B, ownerB);

    const foreign = await observable(callerFor(officeA).sync.resolveConflict({
      conflictRef: bConflict, resolution: "resolved_server", note: "probing another tenant",
    } as never));
    const fictional = await observable(callerFor(officeA).sync.resolveConflict({
      conflictRef: `CONF-${rnd()}-${rnd()}`, resolution: "resolved_server", note: "probing another tenant",
    } as never));

    expect(foreign.code).toBe(fictional.code);
    expect(say(foreign)).toBe(say(fictional));

    // B's conflict is untouched, and nobody else's name is on it.
    const [rows] = await pool.execute<mysql.RowDataPacket[]>(
      "SELECT status, resolvedByUserId, resolvedAt FROM syncConflicts WHERE conflictRef = ?", [bConflict],
    );
    expect(rows[0].status).toBe("unresolved");
    expect(rows[0].resolvedByUserId).toBeNull();
    expect(rows[0].resolvedAt).toBeNull();
  }, 30_000);

  it("will not reveal that another organization's conflict was already resolved", async () => {
    // The ordering case, and the one the first version of this suite missed: a
    // mutation that moved the scope check BELOW the status check survived, because
    // every foreign conflict here was still unresolved and the two orders were
    // then indistinguishable. With B's conflict already resolved, the wrong order
    // answers CONFLICT ("already resolved_server") where a fictional ref answers
    // NOT_FOUND — and that difference is the whole oracle.
    const A = await org(), B = await org();
    const officeA = await member(A, ["office"]);
    const ownerB = await member(B, ["office"]);
    const bConflict = await conflictIn(B, ownerB);
    await pool.execute(
      "UPDATE syncConflicts SET status = 'resolved_server', resolvedByUserId = ?, resolvedAt = NOW() WHERE conflictRef = ?",
      [ownerB, bConflict],
    );

    const foreign = await observable(callerFor(officeA).sync.resolveConflict({
      conflictRef: bConflict, resolution: "resolved_device", note: "probing another tenant",
    } as never));
    const fictional = await observable(callerFor(officeA).sync.resolveConflict({
      conflictRef: `CONF-${rnd()}-${rnd()}`, resolution: "resolved_device", note: "probing another tenant",
    } as never));

    expect(foreign.code).toBe(fictional.code);
    expect(say(foreign)).toBe(say(fictional));

    // B's resolution still stands in B's name.
    const [rows] = await pool.execute<mysql.RowDataPacket[]>(
      "SELECT status, resolvedByUserId FROM syncConflicts WHERE conflictRef = ?", [bConflict],
    );
    expect(rows[0].status).toBe("resolved_server");
    expect(Number(rows[0].resolvedByUserId)).toBe(ownerB);
  }, 30_000);

  it("still resolves a conflict raised by its own organization's device", async () => {
    const A = await org();
    const officeA = await member(A, ["office"]);
    const mine = await conflictIn(A, officeA);

    const own = await callerFor(officeA).sync.resolveConflict({
      conflictRef: mine, resolution: "resolved_server", note: "Scale re-read confirmed 22,790",
    } as never) as { status: string; bothVersionsRetained: boolean };
    expect(own.status).toBe("resolved_server");
    expect(own.bothVersionsRetained).toBe(true);
  }, 30_000);
});
