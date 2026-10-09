/**
 * S1 — `fieldRoute.trips.mine` returns the caller's own open trips and nobody else's.
 *
 * The driver's screen used to read `fieldRoute.trips.list` and filter on the phone, so every driver's
 * device received the whole organization's trips. `mine` resolves the caller's own operator record in
 * the acting organization and returns only that operator's trips, still in that organization, still
 * open. Through the real router and a real database.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import mysql from "mysql2/promise";
import { appRouter } from "./routers";

const URL = process.env.DATABASE_URL;

describe("trips.mine — preconditions", () => {
  it("runs against a real database", () => {
    expect(URL, "DATABASE_URL must be set: a skipped privacy suite proves nothing").toBeTruthy();
  });
});

const d = URL ? describe : describe.skip;
let pool: mysql.Pool;
let seq = 202_000_000 + Math.floor(Math.random() * 50_000);
const rnd = () => Math.random().toString(36).slice(2, 9).toUpperCase();
const caller = (userId: number) => appRouter.createCaller({ req: {} as never, res: {} as never, user: { id: userId, role: "user" } as never });
beforeAll(() => { if (URL) pool = mysql.createPool({ uri: URL, connectionLimit: 3 }); });
afterAll(async () => { await pool?.end(); });

const insert = async (sql: string, params: unknown[]) => Number((await pool.execute<mysql.ResultSetHeader>(sql, params as never[]))[0].insertId);
async function org() {
  const orgRef = `ORG-${rnd()}`;
  await pool.execute("INSERT INTO organizations (orgRef, name, status) VALUES (?, ?, 'active')", [orgRef, `org ${orgRef}`]);
  return orgRef;
}
async function person(orgRef: string, roles: string[]) {
  const userId = seq++;
  await pool.execute("INSERT INTO organizationMemberships (membershipRef, orgRef, userId, membershipType, status, effectiveFrom, createdByUserId) VALUES (?, ?, ?, 'employee', 'active', '2020-01-01', 1)", [`MEM-${rnd()}`, orgRef, userId]);
  for (const role of roles) await pool.execute("INSERT INTO userRoleAssignments (userId, role, scopeType, grantedByUserId, grantedAt) VALUES (?, ?, 'global', 1, NOW())", [userId, role]);
  return userId;
}
async function operator(orgRef: string, userId: number | null) {
  const id = await insert("INSERT INTO operators (name, userId) VALUES (?, ?)", [`Driver ${rnd()}`, userId]);
  await pool.execute("INSERT INTO coreRecordOwnership (orgRef, recordType, recordId, assignedByUserId) VALUES (?, 'operator', ?, 1)", [orgRef, id]);
  return id;
}
const trip = (orgRef: string, operatorId: number, status: string) =>
  insert("INSERT INTO trips (orgRef, tripNumber, operatorId, status) VALUES (?, ?, ?, ?)", [orgRef, `T-${rnd()}`, operatorId, status]);

d("trips.mine", () => {
  it("returns the caller's own open trips — not a colleague's, not another organization's, not finished ones", async () => {
    const A = await org(), B = await org();
    const me = await person(A, ["driver"]);
    const colleague = await person(A, ["driver"]);
    const mine = await operator(A, me);
    const theirs = await operator(A, colleague);
    const elsewhere = await operator(B, null);

    const planned = await trip(A, mine, "planned");
    const moving = await trip(A, mine, "in_transit");
    await trip(A, mine, "complete");
    await trip(A, mine, "cancelled");
    await trip(A, theirs, "planned");
    await trip(B, elsewhere, "planned");
    // The caller's operator id on a trip in another organization is still not theirs here.
    await trip(B, mine, "planned");

    const r = await caller(me).fieldRoute.trips.mine();
    expect(r.operatorId).toBe(mine);
    expect(r.trips.map(t => t.id).sort((a, b) => a - b)).toEqual([planned, moving].sort((a, b) => a - b));
    expect(r.trips.every(t => t.operatorId === mine)).toBe(true);
  });

  it("refuses a caller with no operator record, and one with two, rather than guessing", async () => {
    const A = await org();
    const nobody = await person(A, ["driver"]);
    await expect(caller(nobody).fieldRoute.trips.mine()).rejects.toMatchObject({ code: "NOT_FOUND" });

    const twice = await person(A, ["driver"]);
    await operator(A, twice);
    await operator(A, twice);
    await expect(caller(twice).fieldRoute.trips.mine()).rejects.toMatchObject({ code: "PRECONDITION_FAILED" });
  });
});

d("D7 — trip writes follow ownership, through the real router", () => {
  it("lets a driver move their own trip, and answers a colleague's or another organization's as not found", async () => {
    const A = await org(), B = await org();
    const me = await person(A, ["driver"]);
    const mine = await operator(A, me);
    const colleague = await operator(A, null);
    const foreign = await operator(B, null);
    const own = await trip(A, mine, "planned");
    const theirs = await trip(A, colleague, "planned");
    const elsewhere = await trip(B, foreign, "planned");

    await expect(caller(me).fieldRoute.trips.update({ id: own, status: "loading" })).resolves.toBe(true);
    for (const id of [theirs, elsewhere]) {
      await expect(caller(me).fieldRoute.trips.update({ id, status: "loading" })).rejects.toMatchObject({ code: "NOT_FOUND", message: `Trip ${id} not found` });
      await expect(caller(me).fieldRoute.tripStops.create({ tripId: id, stopType: "load", sequence: 1 })).rejects.toMatchObject({ code: "NOT_FOUND" });
    }
    const statusOf = async (id: number) => (await pool.execute<mysql.RowDataPacket[]>("SELECT status FROM trips WHERE id = ?", [id]))[0][0].status;
    expect(await statusOf(theirs)).toBe("planned");
    expect(await statusOf(elsewhere)).toBe("planned");
  });

  it("refuses a driver creating or cancelling a trip, and lets dispatch do both", async () => {
    const A = await org();
    const me = await person(A, ["driver"]);
    const dispatcher = await person(A, ["dispatcher"]);
    const mine = await operator(A, me);
    const own = await trip(A, mine, "planned");

    await expect(caller(me).fieldRoute.trips.create({ tripNumber: `T-${rnd()}` })).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(caller(me).fieldRoute.trips.update({ id: own, status: "cancelled" })).rejects.toMatchObject({ code: "FORBIDDEN" });
    expect(Number(await caller(dispatcher).fieldRoute.trips.create({ tripNumber: `T-${rnd()}` }))).toBeGreaterThan(0);
    await expect(caller(dispatcher).fieldRoute.trips.update({ id: own, status: "cancelled" })).resolves.toBe(true);
  });
});
