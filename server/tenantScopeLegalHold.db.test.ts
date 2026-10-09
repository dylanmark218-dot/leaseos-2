/**
 * L1 — a legal hold may only be released by the organization that placed it.
 *
 * `records.legalHold.release` took `holdNumber` — a string the CALLER picks, in a
 * globally unique namespace — and passed it straight to the service, which
 * selected on `holdNumber` plus `status = 'active'` with no organization
 * predicate and then released the hold:
 *
 *     .where(and(eq(legalHolds.holdNumber, args.holdNumber), eq(legalHolds.status, "active")))
 *
 * So a legal-role caller in one organization could release another's hold by
 * naming it, learn how many of their records it covered from `recordsReleased`,
 * and — because a hold is what suspends retention deletion — put another
 * company's evidence back in line to be deleted. A destructive cross-tenant
 * mutation, not merely a disclosure.
 *
 * `place`, immediately above it in the same router, already carries the P4.1
 * check over `evidenceIds`. The contents were scoped and the envelope was not,
 * which is the same asymmetry this lineage has now fixed several times.
 *
 * SCOPED TO `placedByUserId`. `legalHolds` carries no `orgRef`, and none is
 * invented here: `placedByUserId` is written from the authenticated caller at
 * placement, so it is an unforgeable fact about the row, and `userInScope`
 * resolves it the same way `evidenceInScope` resolves `capturedBy`. No column is
 * added and nothing is backfilled.
 *
 * The refusal is the one a nonexistent hold number already got, so the two
 * cannot be told apart — and an already-released hold has always answered that
 * way too, because the query filters on `active`.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import mysql from "mysql2/promise";
import { appRouter } from "./routers";

const DB_URL = process.env.DATABASE_URL;
const d = DB_URL ? describe : describe.skip;
let pool: mysql.Pool;
let seq = 935_000_000 + Math.floor(Math.random() * 50_000);
const rnd = () => Math.random().toString(36).slice(2, 9).toUpperCase();
beforeAll(() => { if (DB_URL) pool = mysql.createPool({ uri: DB_URL, connectionLimit: 2 }); });
afterAll(async () => { await pool?.end(); });
const callerFor = (userId: number) => appRouter.createCaller({ req: {} as never, res: {} as never, user: { id: userId, role: "user" } as never });

async function org() {
  const orgRef = `ORG-${rnd()}`;
  await pool.execute("INSERT INTO organizations (orgRef, name, status) VALUES (?,?,'active')", [orgRef, `o ${orgRef}`]);
  return orgRef;
}
/** A member of `orgRef` holding every role the hold procedures require. */
async function legalIn(orgRef: string) {
  const userId = seq++;
  await pool.execute("INSERT INTO organizationMemberships (membershipRef, orgRef, userId, membershipType, status, effectiveFrom, createdByUserId) VALUES (?,?,?,'employee','active','2020-01-01',1)", [`MEM-${rnd()}`, orgRef, userId]);
  for (const role of ["legal", "safety", "office"]) {
    await pool.execute("INSERT INTO userRoleAssignments (userId, role, scopeType, orgRef, grantedByUserId, grantedAt) VALUES (?,?,'organization',?,1,NOW())", [userId, role, orgRef]);
  }
  return userId;
}
/** Evidence owned by `orgRef` through the authoritative chain: its job. */
async function evidenceIn(orgRef: string, userId: number) {
  const [job] = await pool.execute<mysql.ResultSetHeader>(
    "INSERT INTO jobs (jobCode, type, customer, location, orgRef) VALUES (?,?,?,?,?)",
    [`JOB-${rnd()}`, "hydrovac", "Northgate Energy Ltd.", "16-22-079-11 W6M", orgRef],
  );
  const [ev] = await pool.execute<mysql.ResultSetHeader>(
    "INSERT INTO evidenceRecords (jobId, title, category, storageKey, capturedAt, capturedBy, status) VALUES (?,?,?,?,NOW(),?,'needs_review')",
    [job.insertId, `Ticket ${rnd()}`, "field_ticket", `evidence/${rnd()}/photo.jpg`, userId],
  );
  return ev.insertId;
}
const observable = async (p: Promise<unknown>) =>
  p.then(v => ({ code: "OK", value: JSON.stringify(v) }), (e: { code?: string; message: string }) => ({ code: String(e.code), value: e.message }));

d("L1 — a legal hold is released only by the organization that placed it", () => {
  it("answers a foreign hold number exactly as one that was never placed", async () => {
    const A = await org(), B = await org();
    const legalA = await legalIn(A), legalB = await legalIn(B);
    const bEvidence = await evidenceIn(B, legalB);

    const bHold = `HOLD-${rnd()}-${rnd()}`;
    await callerFor(legalB).records.legalHold.place({
      holdNumber: bHold, reason: "Litigation on the Northgate spill", evidenceIds: [bEvidence],
    } as never);

    const foreign = await observable(callerFor(legalA).records.legalHold.release({
      holdNumber: bHold, reason: "probing another tenant", authority: "none",
    } as never));
    const fictional = await observable(callerFor(legalA).records.legalHold.release({
      holdNumber: `HOLD-${rnd()}-${rnd()}`, reason: "probing another tenant", authority: "none",
    } as never));

    expect(foreign.code).toBe(fictional.code);
    expect(foreign.value).toBe(fictional.value);

    // And B's hold is untouched — still active, still holding the record.
    const [rows] = await pool.execute<mysql.RowDataPacket[]>(
      "SELECT status, releasedAt, releasedByUserId FROM legalHolds WHERE holdNumber = ?", [bHold],
    );
    expect(rows[0].status).toBe("active");
    expect(rows[0].releasedAt).toBeNull();
    expect(rows[0].releasedByUserId).toBeNull();

    // The point of a hold: B's evidence must still be held, not deletable.
    const [held] = await pool.execute<mysql.RowDataPacket[]>(
      "SELECT legalHold FROM evidenceRecords WHERE id = ?", [bEvidence],
    );
    expect(Number(held[0].legalHold)).toBe(1);
  }, 30_000);

  it("still lets the placing organization release its own hold", async () => {
    // The counter-test: the gate must not refuse everything. Releasing a hold is
    // a legitimate act and has to keep working for the people entitled to do it.
    const A = await org();
    const legalA = await legalIn(A);
    const evidence = await evidenceIn(A, legalA);

    const hold = `HOLD-${rnd()}-${rnd()}`;
    await callerFor(legalA).records.legalHold.place({
      holdNumber: hold, reason: "Our own matter, our own records", evidenceIds: [evidence],
    } as never);

    const released = await callerFor(legalA).records.legalHold.release({
      holdNumber: hold, reason: "Matter closed, retention resumes", authority: "General Counsel",
    } as never) as { released: boolean; recordsReleased: number };

    expect(released.released).toBe(true);
    expect(released.recordsReleased).toBe(1);
    const [rows] = await pool.execute<mysql.RowDataPacket[]>(
      "SELECT status FROM legalHolds WHERE holdNumber = ?", [hold],
    );
    expect(rows[0].status).toBe("released");
  }, 30_000);

  it("does not let a foreign caller learn the held-record count", async () => {
    // `recordsReleased` is a count of ANOTHER organization's evidence. Pinned
    // separately from the refusal above, because a future refactor could keep the
    // refusal uniform while still computing and returning the count beside it.
    const A = await org(), B = await org();
    const legalA = await legalIn(A), legalB = await legalIn(B);
    const ids = [await evidenceIn(B, legalB), await evidenceIn(B, legalB), await evidenceIn(B, legalB)];

    const bHold = `HOLD-${rnd()}-${rnd()}`;
    await callerFor(legalB).records.legalHold.place({
      holdNumber: bHold, reason: "Three records under hold", evidenceIds: ids,
    } as never);

    const foreign = await observable(callerFor(legalA).records.legalHold.release({
      holdNumber: bHold, reason: "probing another tenant", authority: "none",
    } as never));
    expect(foreign.value).not.toContain("3");
    expect(foreign.code).not.toBe("OK");
  }, 30_000);
});
