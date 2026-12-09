/**
 * F2 (moratorium-safe slice) — the approval ladder decides inside a transaction, and inside the caller's.
 *
 * `commercialApprovalService.decide` used to be a string of independent statements. Two approvers deciding the
 * same subject at once both read the same prior signatures: both wrote sequence N+1, and a two-person requirement
 * could stay "awaiting" with two signatures on file (or the second first-contact insert failed on the ledger's
 * unique key). And a caller whose own write failed after a satisfying signature left the ledger "satisfied" over an
 * unchanged subject, which no retry could reach. This suite runs the real ledger on the real database.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import mysql from "mysql2/promise";
import { decide } from "./_core/commercialApprovalService";
import { getDb } from "./db";

const URL = process.env.DATABASE_URL;
const d = URL ? describe : describe.skip;
let pool: mysql.Pool;
let seq = 306_000_000 + Math.floor(Math.random() * 50_000);
const rnd = () => Math.random().toString(36).slice(2, 9);
/** A category of its own, so this suite's two-person policy never applies to another suite's subjects. */
const category = `f2_ladder_${rnd()}`;

async function manager() {
  const id = seq++;
  await pool.execute("INSERT INTO userRoleAssignments (userId, role, scopeType, grantedByUserId, grantedAt) VALUES (?, 'management', 'global', 1, NOW())", [id]);
  return id;
}
const args = (subjectRef: string, actorUserId: number) => ({ actorUserId, category, subjectType: "f2_test_subject", subjectRef, amountCents: 10_000, preparedByUserId: 1, decision: "approved" as const });
const ledger = async (subjectRef: string) => {
  const [[row]] = await pool.query<mysql.RowDataPacket[]>("SELECT id, status FROM commercialApprovals WHERE subjectType = 'f2_test_subject' AND subjectRef = ?", [subjectRef]);
  if (!row) return { rows: 0, status: null as string | null, sequences: [] as number[], signers: [] as number[] };
  const [sigs] = await pool.query<mysql.RowDataPacket[]>("SELECT sequence, userId FROM commercialApprovalSignatures WHERE commercialApprovalId = ? ORDER BY sequence", [row.id]);
  const [[n]] = await pool.query<mysql.RowDataPacket[]>("SELECT COUNT(*) AS n FROM commercialApprovals WHERE subjectType = 'f2_test_subject' AND subjectRef = ?", [subjectRef]);
  return { rows: Number(n!.n), status: row.status as string, sequences: sigs.map(s => Number(s.sequence)), signers: sigs.map(s => Number(s.userId)) };
};

beforeAll(async () => {
  if (!URL) return;
  pool = mysql.createPool({ uri: URL, connectionLimit: 12 });
  // Two people, management, for this category only (no amount cap).
  await pool.execute("INSERT INTO commercialApprovalPolicies (bookOrgRef, category, maxAmountCents, approverRole, secondPersonRequired, separationOfDuties, status, source, effectiveFrom) VALUES (NULL, ?, NULL, 'management', 1, 1, 'active', 'F2 ladder atomicity fixture', '2020-01-01')", [category]);
});
afterAll(async () => { await pool?.end(); });

d("F2 — the approval ladder under concurrency", () => {
  it("lets two approvers deciding one subject at once both count, in order, on one ledger row — and satisfies it exactly once", async () => {
    // Many subjects, each with two first-contact approvers racing, so an interleaving cannot hide.
    const subjects = Array.from({ length: 8 }, () => `F2-${rnd()}`);
    const pairs = await Promise.all(subjects.map(async s => ({ s, a: await manager(), b: await manager() })));
    const db = (await getDb())!;
    // Each call on the plain handle opens its own transaction on its own pooled connection: a real race.
    const results = await Promise.all(pairs.map(({ s, a, b }) => Promise.allSettled([decide(db as never, args(s, a)), decide(db as never, args(s, b))])));
    for (const [i, { s, a, b }] of pairs.entries()) {
      const outs = results[i]!;
      expect(outs.filter(o => o.status === "rejected"), `${s}: no decider fails (no duplicate-key error on first contact)`).toEqual([]);
      const outcomes = outs.map(o => (o as PromiseFulfilledResult<{ outcome: string }>).value.outcome).sort();
      expect(outcomes, s).toEqual(["awaiting", "satisfied"]);
      const l = await ledger(s);
      expect(l.rows, `${s}: one ledger row`).toBe(1);
      expect(l.status, s).toBe("satisfied");
      expect(l.sequences, `${s}: two signatures, numbered 1 and 2`).toEqual([1, 2]);
      expect(new Set(l.signers), s).toEqual(new Set([a, b]));
    }
  }, 60_000);

  it("satisfies an existing ledger exactly once when two final approvers race: one signs, the other is told it is already satisfied", async () => {
    // The ledger row already exists (one signature on file), so no first-contact insert can serialize the racers:
    // only the row lock does. Without it both read one prior signature, both sign as number 2, both report "satisfied".
    const db = (await getDb())!;
    const subjects = Array.from({ length: 8 }, () => `F2-${rnd()}`);
    const cast = await Promise.all(subjects.map(async s => ({ s, first: await manager(), a: await manager(), b: await manager() })));
    for (const { s, first } of cast) expect((await decide(db as never, args(s, first))).outcome).toBe("awaiting");
    const results = await Promise.all(cast.map(({ s, a, b }) => Promise.allSettled([decide(db as never, args(s, a)), decide(db as never, args(s, b))])));
    for (const [i, { s, first }] of cast.entries()) {
      const outs = results[i]!.map(o => (o.status === "fulfilled" ? (o.value as { outcome: string; reason?: string }) : { outcome: "error", reason: String(o.reason) }));
      expect(outs.map(o => o.outcome).sort(), `${s}: ${JSON.stringify(outs)}`).toEqual(["blocked", "satisfied"]);
      expect(outs.find(o => o.outcome === "blocked")!.reason).toMatch(/Already satisfied/);
      const l = await ledger(s);
      expect(l.sequences, `${s}: exactly two signatures`).toEqual([1, 2]);
      expect(l.signers[0]).toBe(first);
    }
  }, 60_000);

  it("never counts one person twice, however many times they decide at once", async () => {
    const s = `F2-${rnd()}`;
    const a = await manager();
    const db = (await getDb())!;
    const outs = await Promise.allSettled(Array.from({ length: 4 }, () => decide(db as never, args(s, a))));
    const l = await ledger(s);
    expect(l.signers).toEqual([a]);
    expect(l.status).toBe("awaiting");
    expect(outs.filter(o => o.status === "fulfilled" && (o.value as { outcome: string }).outcome === "satisfied")).toEqual([]);
  }, 30_000);
});

d("F2 — the ladder commits with the caller's transaction, or not at all", () => {
  it("leaves no signature behind when the caller's own write fails after a satisfying decision, so a retry can still decide", async () => {
    const s = `F2-${rnd()}`;
    const [a, b] = [await manager(), await manager()];
    const db = (await getDb())!;
    expect((await decide(db as never, args(s, a))).outcome).toBe("awaiting");
    // The caller's transaction: the second approval satisfies the ladder, then the caller's own write fails.
    await expect(db.transaction(async tx => {
      const r = await decide(tx as never, args(s, b));
      expect(r.outcome).toBe("satisfied");
      throw new Error("the subject's own update failed");
    })).rejects.toThrow(/own update failed/);
    const after = await ledger(s);
    expect(after.status, "the satisfying signature rolled back with the caller").toBe("awaiting");
    expect(after.signers).toEqual([a]);
    // …and the same approver can decide again (before, the ledger answered "Already satisfied" forever).
    expect((await decide(db as never, args(s, b))).outcome).toBe("satisfied");
    expect((await ledger(s)).sequences).toEqual([1, 2]);
  }, 30_000);

  it("rolls back a first contact with the caller too: no orphan ledger row", async () => {
    const s = `F2-${rnd()}`;
    const a = await manager();
    const db = (await getDb())!;
    await expect(db.transaction(async tx => { await decide(tx as never, args(s, a)); throw new Error("caller failed"); })).rejects.toThrow(/caller failed/);
    expect((await ledger(s)).rows).toBe(0);
  }, 30_000);
});
