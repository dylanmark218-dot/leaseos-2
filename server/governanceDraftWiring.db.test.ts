/**
 * G2 — `fieldRoute.assistant.draft` through the Trust & Governance kernel, against the database.
 *
 *   - every evaluation writes exactly one receipt, and writes it before the model is asked anything;
 *   - the receipt links to the permission row the gate wrote for the same call, and records the rule set;
 *   - a replay is a second evaluation with its own receipt;
 *   - the procedure's own scope guard still runs first and still refuses another organization's record
 *     with no evaluation and no receipt — G2 wires, it does not re-decide what that guard decides;
 *   - a receipt cannot be edited or deleted (0247's triggers).
 *
 * The model is mocked: no network, and the mock counts the receipts at the moment it is called.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import mysql from "mysql2/promise";

const probe = vi.hoisted(() => ({
  calls: 0,
  pool: null as unknown as { execute: (sql: string, args: unknown[]) => Promise<[unknown, unknown]> } | null,
  actorId: "",
  receiptsAtCall: [] as number[],
}));
vi.mock("./_core/llm", () => ({
  invokeLLM: vi.fn(async () => {
    probe.calls++;
    if (probe.pool) {
      const [rows] = await probe.pool.execute("SELECT COUNT(*) AS n FROM governanceReceipts WHERE actorId = ?", [probe.actorId]);
      probe.receiptsAtCall.push(Number((rows as { n: number }[])[0]!.n));
    }
    return { choices: [{ message: { content: "{}" } }] };
  }),
}));

import { appRouter } from "./routers";
import { RULESET_VERSION } from "./_core/governance/rules";
import { ruleSetHash } from "./_core/governance/evaluate";

const DB_URL = process.env.DATABASE_URL;
const d = DB_URL ? describe : describe.skip;
let pool: mysql.Pool;
let seq = 1_620_000_000 + Math.floor(Math.random() * 30_000);
const rnd = () => Math.random().toString(36).slice(2, 9).toUpperCase();

beforeAll(() => {
  if (!DB_URL) return;
  pool = mysql.createPool({ uri: DB_URL, connectionLimit: 3 });
  probe.pool = pool as never;
});
afterAll(async () => { probe.pool = null; await pool?.end(); });
beforeEach(() => { probe.calls = 0; probe.receiptsAtCall = []; });

const callerFor = (userId: number) => appRouter.createCaller({ req: {} as never, res: {} as never, user: { id: userId, role: "user" } as never });

async function org() {
  const orgRef = `ORG-${rnd()}`;
  await pool.execute("INSERT INTO organizations (orgRef, name, status) VALUES (?,?,'active')", [orgRef, `o ${orgRef}`]);
  return orgRef;
}
/** `office` holds assistant.use. */
async function member(orgRef: string) {
  const userId = seq++;
  await pool.execute(
    "INSERT INTO organizationMemberships (membershipRef, orgRef, userId, membershipType, status, effectiveFrom, createdByUserId) VALUES (?,?,?,'employee','active','2020-01-01',1)",
    [`MEM-${rnd()}`, orgRef, userId],
  );
  await pool.execute("INSERT INTO userRoleAssignments (userId, role, scopeType, grantedByUserId, grantedAt) VALUES (?,'office','global',1,NOW())", [userId]);
  return userId;
}
async function job(orgRef: string) {
  const [r] = await pool.execute<mysql.ResultSetHeader>("INSERT INTO jobs (jobCode, type, customer, location, status, orgRef) VALUES (?,?,?,?,'dispatched',?)", [`JOB-${rnd()}`, "hydrovac", "c", "l", orgRef]);
  return r.insertId;
}
type Receipt = Record<string, unknown> & { receiptRef: string; authorizationDecisionId: number | null };
async function receiptsFor(userId: number): Promise<Receipt[]> {
  const [rows] = await pool.execute("SELECT * FROM governanceReceipts WHERE actorId = ? ORDER BY id", [String(userId)]);
  return rows as Receipt[];
}
const draft = (userId: number, extra: Record<string, unknown> = {}) =>
  callerFor(userId).fieldRoute.assistant.draft({ formKey: "unload_stop", targetRef: "fixture stop", transcript: "Arrived at the facility and unloaded.", ...extra } as never);

d("G2: assistant.draft is governed", () => {
  it("writes exactly one receipt per evaluation, before the model is called", async () => {
    const orgRef = await org();
    const userId = await member(orgRef);
    probe.actorId = String(userId);

    await draft(userId);

    expect(probe.calls).toBe(1);
    expect(probe.receiptsAtCall).toEqual([1]);
    const rows = await receiptsFor(userId);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      orgRef, actorType: "user", actorId: String(userId), delegatedByUserId: null,
      procedureName: "assistant.draft", action: "assistant.draft", resourceType: null, resourceRef: null,
      decision: "allow", policyId: "leaseos.governance", ruleId: "no_rule_objected", authority: "leaseos_mandatory_control",
      reasonCode: "NO_RULE_OBJECTED", rulesetVersion: RULESET_VERSION, ruleSetHash: ruleSetHash(),
    });
    expect(rows[0]!.receiptRef).toMatch(/^GR-/);
    expect((JSON.parse(String(rows[0]!.traceJson)) as unknown[]).length).toBeGreaterThanOrEqual(10);
  });

  it("links the receipt to the permission row the gate wrote for the same call", async () => {
    const orgRef = await org();
    const userId = await member(orgRef);
    probe.actorId = String(userId);
    await draft(userId);
    const [r] = await receiptsFor(userId);
    expect(r!.authorizationDecisionId).not.toBeNull();
    const [authz] = await pool.execute("SELECT actorUserId, procedureName, permission, outcome FROM authorizationDecisions WHERE id = ?", [r!.authorizationDecisionId]);
    expect((authz as unknown[])[0]).toEqual({ actorUserId: userId, procedureName: "assistant.draft", permission: "assistant.use", outcome: "allowed" });
  });

  it("treats a replay as a second evaluation with its own receipt, and does not ask the model twice", async () => {
    const orgRef = await org();
    const userId = await member(orgRef);
    probe.actorId = String(userId);
    const idempotencyKey = `GOV-${rnd()}`;
    await draft(userId, { idempotencyKey });
    await draft(userId, { idempotencyKey });
    expect(probe.calls).toBe(1);
    const rows = await receiptsFor(userId);
    expect(rows).toHaveLength(2);
    expect(new Set(rows.map(r => r.receiptRef)).size).toBe(2);
  });

  it("leaves the scope guard first: another organization's record is not found, with no evaluation and no receipt", async () => {
    const mine = await org();
    const theirs = await org();
    const userId = await member(mine);
    probe.actorId = String(userId);
    await expect(draft(userId, { jobId: await job(theirs) })).rejects.toMatchObject({ code: "NOT_FOUND" });
    expect(probe.calls).toBe(0);
    expect(await receiptsFor(userId)).toHaveLength(0);
  });

  it("refuses to edit or delete a receipt", async () => {
    const orgRef = await org();
    const userId = await member(orgRef);
    probe.actorId = String(userId);
    await draft(userId);
    const [r] = await receiptsFor(userId);
    await expect(pool.execute("UPDATE governanceReceipts SET reasonCode = 'EDITED' WHERE receiptRef = ?", [r!.receiptRef])).rejects.toThrow(/append-only; it is never edited/);
    await expect(pool.execute("DELETE FROM governanceReceipts WHERE receiptRef = ?", [r!.receiptRef])).rejects.toThrow(/append-only; it is never deleted/);
    const [after] = await receiptsFor(userId);
    expect(after).toEqual(r);
  });
});
