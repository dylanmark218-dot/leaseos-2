/**
 * Mechanic Portal CP2a — every door a defect comes in by goes through the one lifecycle.
 *
 * CP2 made a critical defect hold its unit until a second person returns it to service — but only for
 * defects raised by `maintenance.defectReport`. The older doors wrote `maintenanceDefects` directly:
 * `roadside.open`, `enforcement.eventConfirm`, `fieldRoute.compliance.maintenance.create` and
 * `telematics.faultAcknowledge`. Their critical defects blocked dispatch through `critical_defect` and
 * could be cleared by the technician who signed the release (the 0169 model) with nobody else looking.
 * The owner's decision (2026-10-08): route all four through `reportDefect`, and keep the portfolio's
 * hold rule as it is — a safety hold is lifted by safety or management, never by whoever placed it.
 *
 * For each door, through the real router and the real readiness composer:
 *   - a critical defect carries a `defectRef`, its source, a `reported` event naming the actor and the
 *     role they acted in, and an active safety hold (`unitHolds`, sourceKind `defect`) that readiness
 *     reads as `unit_hold_safety`;
 *   - `fleet.holdRelease` refuses that hold (a workflow's hold is released by its workflow);
 *   - after the repair and its release, another mechanic is refused the return to service, and a
 *     safety officer's lifts the hold;
 *   - a defect below critical places no hold.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import mysql from "mysql2/promise";
import { appRouter } from "./routers";
import { composeReadiness } from "./readinessComposer";

const URL = process.env.DATABASE_URL;

describe("defect paths — preconditions", () => {
  it("runs against a real database", () => {
    expect(URL, "DATABASE_URL must be set: a skipped hold suite proves nothing").toBeTruthy();
  });
});

const d = URL ? describe : describe.skip;
let pool: mysql.Pool;
let seq = 218_000_000 + Math.floor(Math.random() * 50_000);
const rnd = () => Math.random().toString(36).slice(2, 9).toUpperCase();
const caller = (userId: number) => appRouter.createCaller({ req: {} as never, res: {} as never, user: { id: userId, role: "user" } as never });
beforeAll(() => { if (URL) pool = mysql.createPool({ uri: URL, connectionLimit: 4 }); });
afterAll(async () => { await pool?.end(); });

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
async function unit(orgRef: string) {
  const [u] = await pool.execute<mysql.ResultSetHeader>("INSERT INTO units (unitNumber, vehicleType) VALUES (?, 'hydrovac')", [`U-${rnd()}`]);
  await pool.execute("INSERT INTO coreRecordOwnership (orgRef, recordType, recordId, assignedByUserId) VALUES (?, 'unit', ?, 1)", [orgRef, u.insertId]);
  return Number(u.insertId);
}
async function dispatchSubject(orgRef: string) {
  const driverUser = await person(orgRef, ["driver"]);
  const [op] = await pool.execute<mysql.ResultSetHeader>("INSERT INTO operators (userId, name, licenseExpiresAt) VALUES (?, 'D. Reid', DATE_ADD(NOW(), INTERVAL 400 DAY))", [driverUser]);
  const [j] = await pool.execute<mysql.ResultSetHeader>("INSERT INTO jobs (jobCode, type, mode, customer, location, status, progress, orgRef) VALUES (?, 'water_haul', 'transport', 'Acme', 'LSD 04-12-052-09W5', 'dispatched', 0, ?)", [`JOB-${rnd()}`, orgRef]);
  return { operatorId: Number(op.insertId), jobId: Number(j.insertId) };
}
const codes = async (unitId: number) => {
  const r = await composeReadiness({ operatorId: s.operatorId, unitId, trailerId: null, jobId: s.jobId });
  return (r.eligibility.blockers as unknown as { code: string }[]).map(b => b.code);
};
const row = async (sql: string, params: unknown[]) => (await pool.execute<mysql.RowDataPacket[]>(sql, params as never))[0][0] as mysql.RowDataPacket | undefined;
const defectHolds = async (unitId: number) => (await pool.execute<mysql.RowDataPacket[]>("SELECT holdRef, holdType, dispatchEffect, status, sourceRef, placedByUserId FROM unitHolds WHERE unitId = ? AND sourceKind = 'defect'", [unitId]))[0];

let A = "";
let s: { operatorId: number; jobId: number };
let driver = 0, mechanic = 0, mechanic2 = 0, safety = 0, safety2 = 0, management = 0, office = 0;
beforeAll(async () => {
  if (!URL) return;
  A = await org();
  s = await dispatchSubject(A);
  driver = await person(A, ["driver"]); mechanic = await person(A, ["mechanic"]); mechanic2 = await person(A, ["mechanic"]);
  safety = await person(A, ["safety"]); safety2 = await person(A, ["safety"]); management = await person(A, ["management"]);
  office = await person(A, ["office"]);
});

type Door = {
  name: string;
  /** Raise a critical defect on the unit; the defect id and, if the door opened one, its work order. */
  critical: (unitId: number) => Promise<{ defectId: number; workOrderId?: number; placedBy: number }>;
  source: string;
  actorRole: string;
  /** Whether the door's severity is decided as raised, rather than proposed. */
  decided: boolean;
};

const DOORS: Door[] = [
  { name: "roadside.open", source: "roadside", actorRole: "driver", decided: false,
    critical: async u => ({ ...(await caller(driver).roadside.open({ eventType: "brake_issue", unitId: u, occurredAt: new Date(Date.now() - 3_600_000), vehicleMovable: "no", driverStatement: "Pedal went to the floor on the lease road." })), placedBy: driver }) },
  { name: "enforcement.eventConfirm", source: "enforcement", actorRole: "safety", decided: true,
    critical: async u => {
      const r = await caller(safety).enforcement.eventConfirm({
        eventType: "roadside_inspection", jurisdiction: "CA-AB", agency: `CVSE-${rnd()}`, occurredAt: new Date(Date.now() - 3_600_000),
        inspectionReportNumber: `INSP-${rnd()}`, inspectionResult: "out_of_service", unitId: u, subjectRefs: { vehicle: `V-${rnd()}` },
        violations: [{ system: "brakes", ownCode: "BRK-ADJ", outOfService: true, oosScope: "vehicle", defectRequired: true, repairRequired: true }],
      });
      const v = await row("SELECT defectId, workOrderId FROM enforcementViolations WHERE eventRef = ?", [r.eventRef]);
      return { defectId: Number(v!.defectId), workOrderId: Number(v!.workOrderId), placedBy: safety };
    } },
  { name: "fieldRoute.compliance.maintenance.create", source: "driver_report", actorRole: "driver", decided: false,
    critical: async u => ({ defectId: Number(await caller(driver).fieldRoute.compliance.maintenance.create({ unitId: u, title: "Steer tire cut to the cords", severity: "critical", reportedAt: new Date() })), placedBy: driver }) },
  { name: "telematics.faultAcknowledge", source: "telematics", actorRole: "mechanic", decided: true,
    critical: async u => {
      const [f] = await pool.execute<mysql.ResultSetHeader>("INSERT INTO faultCodes (unitId, protocol, code, description, firstSeenAt, lastSeenAt, sourceClientId) VALUES (?, 'j1939', ?, 'brake air pressure low', NOW(), NOW(), 1)", [u, `SPN-${rnd()}`]);
      const r = await caller(mechanic).telematics.faultAcknowledge({ faultId: Number(f.insertId), severity: "critical", title: "Air pressure loss under braking" });
      return { defectId: r.defectId, placedBy: mechanic };
    } },
];

const release = (workOrderId: number, defectId: number) => ({
  workOrderId, releaseType: "full" as const, repairSummary: "Replaced the failed component and re-tested the system",
  testProcedure: "System pressure and function test", testResult: "pass" as const, roadTestPerformed: true, resolvedDefectIds: [defectId],
});

/** Into the shop (unless the door opened the work order), repaired, and released by the mechanic. */
async function repaired(defectId: number, workOrderId?: number) {
  let woId = workOrderId;
  if (woId == null) {
    const wo = await caller(office).maintenance.defectSendToShop({ defectId });
    woId = wo.workOrderId;
    await caller(mechanic).shop.workOrderAdvance({ workOrderId: woId, to: "in_progress" });
    await caller(mechanic).maintenance.taskSetStatus({ taskRef: wo.taskRef, status: "done", correctiveAction: "Component replaced" });
  } else {
    await caller(mechanic).shop.workOrderAdvance({ workOrderId: woId, to: "in_progress" });
  }
  const rel = await caller(mechanic).shop.workOrderRelease(release(woId, defectId));
  return { workOrderId: woId, releaseId: rel.releaseId! };
}

d("every door: a critical defect holds the unit until a second person returns it to service", () => {
  it.each(DOORS.map(x => [x.name, x] as const))("%s", async (_name, door) => {
    const u = await unit(A);
    const { defectId, workOrderId, placedBy } = await door.critical(u);

    // The defect is the lifecycle's: a ref, a source, the proposal, and the decision when the door decides it.
    const def = await row("SELECT defectRef, source, severity, severityProposed, severityProposedByUserId, severityDecidedByUserId FROM maintenanceDefects WHERE id = ?", [defectId]);
    expect(def).toMatchObject({ defectRef: expect.stringMatching(/^DEF-/), source: door.source, severity: "critical", severityProposed: "critical", severityProposedByUserId: placedBy });
    expect(def!.severityDecidedByUserId).toBe(door.decided ? placedBy : null);
    const reported = await row("SELECT actorUserId, actorRole FROM maintenanceDefectEvents WHERE defectId = ? AND eventType = 'reported'", [defectId]);
    expect(reported).toMatchObject({ actorUserId: placedBy, actorRole: door.actorRole });

    // Held for safety, out of service, by the defect — and readiness reads it.
    const [hold, ...more] = await defectHolds(u);
    expect(more).toHaveLength(0);
    expect(hold).toMatchObject({ holdType: "safety", dispatchEffect: "out_of_service", status: "active", sourceRef: def!.defectRef, placedByUserId: placedBy });
    expect(await codes(u)).toEqual(expect.arrayContaining(["critical_defect", "unit_hold_safety"]));

    // Not by hand: a workflow's hold is released by its workflow.
    await expect(caller(management).fleet.holdRelease({ holdRef: hold!.holdRef, reason: "Looks fine from the office" })).rejects.toThrow();
    expect((await defectHolds(u))[0]).toMatchObject({ status: "active" });

    // Repaired and released by the mechanic: unrepaired no longer, but not returned to service.
    const rep = await repaired(defectId, workOrderId);
    expect(await codes(u)).toEqual(expect.arrayContaining(["unit_hold_safety"]));

    // Another mechanic may not lift a safety hold; nor may the person who placed it.
    const rts = { workOrderId: rep.workOrderId, releaseId: rep.releaseId, outcome: "pass" as const, summary: "Verified on the yard by a second person" };
    await expect(caller(mechanic2).maintenance.returnToService(rts)).rejects.toMatchObject({ code: "FORBIDDEN" });
    if (placedBy === safety) await expect(caller(safety).maintenance.returnToService(rts)).rejects.toMatchObject({ code: "FORBIDDEN" });
    expect((await defectHolds(u))[0]).toMatchObject({ status: "active" });

    // A second person in safety does.
    const back = await caller(safety2).maintenance.returnToService(rts);
    expect(back.releasedHoldRefs).toEqual([hold!.holdRef]);
    expect((await defectHolds(u))[0]).toMatchObject({ status: "released" });
    expect(await codes(u)).not.toEqual(expect.arrayContaining(["unit_hold_safety"]));
    expect(await codes(u)).not.toEqual(expect.arrayContaining(["critical_defect"]));
  });
});

d("below critical, no door holds the unit", () => {
  it("an advisory or inspection-required defect from each door places no hold, and still goes through the lifecycle", async () => {
    const raised: number[] = [];
    const u1 = await unit(A);
    raised.push((await caller(driver).roadside.open({ eventType: "flat_tire", unitId: u1, occurredAt: new Date(), vehicleMovable: "yes" })).defectId);
    const u2 = await unit(A);
    const enf = await caller(safety).enforcement.eventConfirm({
      eventType: "roadside_inspection", jurisdiction: "CA-AB", agency: `CVSE-${rnd()}`, occurredAt: new Date(), inspectionResult: "requires_attention",
      unitId: u2, subjectRefs: { vehicle: `V-${rnd()}` }, violations: [{ system: "lights", ownCode: "LGT-OUT", repairRequired: true, defectRequired: true }],
    });
    raised.push(Number((await row("SELECT defectId FROM enforcementViolations WHERE eventRef = ?", [enf.eventRef]))!.defectId));
    const u3 = await unit(A);
    raised.push(Number(await caller(office).fieldRoute.compliance.maintenance.create({ unitId: u3, title: "Mud flap torn", severity: "advisory", reportedAt: new Date() })));
    const u4 = await unit(A);
    const [f] = await pool.execute<mysql.ResultSetHeader>("INSERT INTO faultCodes (unitId, protocol, code, description, firstSeenAt, lastSeenAt, sourceClientId) VALUES (?, 'j1939', ?, 'washer fluid', NOW(), NOW(), 1)", [u4, `SPN-${rnd()}`]);
    raised.push((await caller(mechanic).telematics.faultAcknowledge({ faultId: Number(f.insertId), severity: "advisory", title: "Washer fluid low" })).defectId);

    for (const [i, u] of [u1, u2, u3, u4].entries()) {
      expect(await defectHolds(u), `door ${i}`).toHaveLength(0);
      const def = await row("SELECT defectRef, severity FROM maintenanceDefects WHERE id = ?", [raised[i]]);
      expect(def!.defectRef, `door ${i}`).toMatch(/^DEF-/);
      expect(def!.severity, `door ${i}`).not.toBe("critical");
      expect(await row("SELECT COUNT(*) AS n FROM maintenanceDefectEvents WHERE defectId = ? AND eventType = 'reported'", [raised[i]])).toMatchObject({ n: 1 });
    }
  });

  it("the reporter of a field-route defect is the caller: a supplied reportedBy is refused and nothing is written", async () => {
    const u = await unit(A);
    const before = await row("SELECT COUNT(*) AS n FROM maintenanceDefects WHERE unitId = ?", [u]);
    await expect(caller(driver).fieldRoute.compliance.maintenance.create({ unitId: u, title: "Brake light out", severity: "critical", reportedAt: new Date(), reportedBy: mechanic } as never))
      .rejects.toThrow(/Trust-bearing value refused/);
    expect(await row("SELECT COUNT(*) AS n FROM maintenanceDefects WHERE unitId = ?", [u])).toEqual(before);
    expect(await defectHolds(u)).toHaveLength(0);
  });
});
