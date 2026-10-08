/**
 * C2 — the dispatch composer's Academy acceptance, through `composeReadiness` against a real database.
 *
 * The pure matrix is `composerAcademyAcceptance.test.ts`. This proves the composer is wired to that
 * function and freezes, end to end, the cases where the shared qualification rule is expected to
 * disagree with the composer: no expiry, a future start, the exact expiry instant, and a newer lapsed
 * grant beside an older good one. `BEFORE` is what `main` @ `d70ec1b` did.
 */
import { beforeAll, describe, expect, it } from "vitest";
import mysql from "mysql2/promise";
import { composeReadiness } from "./readinessComposer";

const URL = process.env.DATABASE_URL;
const d = URL ? describe : describe.skip;
let pool: mysql.Pool;
let seq = 950_000_000 + Math.floor(Math.random() * 50_000);
beforeAll(async () => { if (!URL) return; pool = mysql.createPool({ uri: URL, connectionLimit: 4 }); });
const key = (p: string) => `${p}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;

const NOW = new Date(Math.floor(Date.now() / 1000) * 1000 + 30 * 86_400_000); // whole seconds: timestamp columns
const D = 86_400_000;
const at = (ms: number) => new Date(NOW.getTime() + ms);

type Grant = { status: string; expiresAt: Date | null; validFrom?: Date | null; createdAt: Date };

/** An operator linked to a user, on a job whose customer binds a blocking TDG requirement. */
async function subjectWith(grants: Grant[]) {
  const userId = seq++;
  const [op] = await pool.execute<mysql.ResultSetHeader>("INSERT INTO operators (userId, name) VALUES (?, 'C2 Driver')", [userId]);
  const customer = key("C2Cust").slice(0, 40);
  const [j] = await pool.execute<mysql.ResultSetHeader>("INSERT INTO jobs (jobCode, type, mode, customer, location, status, progress) VALUES (?, 'water_haul', 'transport', ?, 'LSD 01-01-001-01W5', 'dispatched', 0)", [key("C2JOB").slice(0, 40), customer]);
  const reqCode = key("C2REQ").slice(0, 60);
  const [req] = await pool.execute<mysql.ResultSetHeader>("INSERT INTO academyRequirements (requirementCode, title, qualificationCode, enforcement, active) VALUES (?, 'TDG', 'TDG', 'block', 1)", [reqCode]);
  await pool.execute("INSERT INTO academyRequirementBindings (bindingRef, requirementId, subjectType, subjectCode, active) VALUES (?, ?, 'customer', ?, 1)", [key("C2BIND").slice(0, 90), Number(req.insertId), customer]);
  for (const g of grants) {
    await pool.execute(
      "INSERT INTO academyQualifications (qualificationRef, userId, qualificationCode, sourceKind, status, validFrom, expiresAt, verifiedByUserId, verifiedAt, createdAt) VALUES (?, ?, 'TDG', 'academy_certificate', ?, ?, ?, 1, ?, ?)",
      [key("C2AQ").slice(0, 90), userId, g.status, g.validFrom === undefined ? at(-100 * D) : g.validFrom, g.expiresAt, at(-100 * D), g.createdAt]);
  }
  return { subject: { operatorId: Number(op.insertId), unitId: null, trailerId: null, jobId: Number(j.insertId) }, blockerCode: `academy_${reqCode}`.slice(0, 80) };
}

/** Whether the composer raises the TDG requirement's blocker at NOW. */
async function blocked(grants: Grant[]): Promise<boolean> {
  const { subject, blockerCode } = await subjectWith(grants);
  const r = await composeReadiness(subject, NOW);
  return r.eligibility.blockers.some(b => b.code === blockerCode);
}

const BEFORE: Record<string, boolean> = {
  in_force: false,
  no_expiry: false,
  future_valid_from: false,
  exact_instant: true,
  plus_1s: false,
  older_ok_newer_lapsed: false,
  revoked: true,
  nothing: true,
};

/** Scenarios whose outcome changed, each with its reason. Empty until the owner accepts a change. */
const RESOLVED: Record<string, boolean> = {};

d("composer Academy acceptance, end to end", () => {
  it("raises the blocking TDG requirement exactly as it did before, or as a named change", async () => {
    const t0 = at(-100 * D);
    const observed: Record<string, boolean> = {
      in_force: await blocked([{ status: "current", expiresAt: at(400 * D), createdAt: t0 }]),
      no_expiry: await blocked([{ status: "current", expiresAt: null, createdAt: t0 }]),
      future_valid_from: await blocked([{ status: "current", expiresAt: at(400 * D), validFrom: at(5 * D), createdAt: t0 }]),
      exact_instant: await blocked([{ status: "current", expiresAt: NOW, createdAt: t0 }]),
      plus_1s: await blocked([{ status: "current", expiresAt: at(1000), createdAt: t0 }]),
      older_ok_newer_lapsed: await blocked([
        { status: "current", expiresAt: at(400 * D), createdAt: t0 },
        { status: "current", expiresAt: at(-1 * D), createdAt: at(-50 * D) },
      ]),
      revoked: await blocked([{ status: "revoked", expiresAt: at(400 * D), createdAt: t0 }]),
      nothing: await blocked([]),
    };
    expect(observed).toEqual({ ...BEFORE, ...RESOLVED });
  });
});
