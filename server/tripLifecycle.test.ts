/**
 * G1 + G2 (docs/register/DRIVER_TRIP_FLOW_PLAN.md §4) — `fieldRoute.trips` follows a state machine,
 * and moving a trip to `in_transit` passes the pre-departure gate.
 *
 * `trips.update` used to write any status it was given and `trips.create` could start a trip at
 * `complete`. These tests go through the real router; only the database reads and writes, the
 * acting scope and the readiness composer are stubbed, so they run without MySQL. The DB-backed
 * scope tests (`tripUnitScope.db.test.ts`) still cover the real queries.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { DispatchBlocker, EligibilityVerdict } from "./_core/dispatchReadiness";

type Trip = { status: "planned" | "loading" | "in_transit" | "unloading" | "complete" | "cancelled"; operatorId: number | null; unitId: number | null; jobId: number | null };

const state = vi.hoisted(() => ({
  trip: null as Trip | null,
  writes: [] as { kind: "update" | "transition"; from?: string; values: Record<string, unknown> }[],
  created: [] as Record<string, unknown>[],
  readiness: { verdict: "eligible" as EligibilityVerdict, blockers: [] as DispatchBlocker[] },
  composed: 0,
  raceLost: false,
  operator: { kind: "resolved", operatorId: 7 } as { kind: "resolved"; operatorId: number } | { kind: "none" } | { kind: "ambiguous" },
  listedFor: [] as number[],
}));

vi.mock("./db", async importOriginal => ({
  ...(await importOriginal<typeof import("./db")>()),
  getDb: async () => ({}) as never,
  listRoleGrantsInActingOrganization: async () => ({
    grants: [{ role: "dispatcher", scopeType: "organization", orgRef: "default", scopeRef: null }],
    organization: "default",
  }),
  recordAuthorizationDecision: async () => 1,
  tripInScope: async (id: number) => (state.trip ? { id, jobId: state.trip.jobId } : null),
  tripForTransition: async () => state.trip,
  updateTrip: async (_id: number, values: Record<string, unknown>) => { state.writes.push({ kind: "update", values }); return true; },
  transitionTrip: async (_id: number, from: string, values: Record<string, unknown>) => {
    if (state.raceLost) return false;
    state.writes.push({ kind: "transition", from, values });
    return true;
  },
  unitInScope: async () => true,
  createTrip: async (input: Record<string, unknown>) => { state.created.push(input); return 1; },
  actingScopeFor: async () => ({ tenantId: "default" }),
  operatorForUserInScope: async () => state.operator,
  listOpenTripsForOperator: async (operatorId: number) => { state.listedFor.push(operatorId); return [{ id: 1, tripNumber: "T-1", status: "planned", jobId: 3, unitId: 9, operatorId, startedAt: null }]; },
}));
vi.mock("./_core/actingScope", async importOriginal => ({
  ...(await importOriginal<typeof import("./_core/actingScope")>()),
  resolveActingScope: async () => ({ tenantId: "default" }),
}));
vi.mock("./dispatchEnforcementService", async importOriginal => ({
  ...(await importOriginal<typeof import("./dispatchEnforcementService")>()),
  assertReadinessSubjectInScope: async () => undefined,
}));
vi.mock("./readinessComposer", async importOriginal => ({
  ...(await importOriginal<typeof import("./readinessComposer")>()),
  composeReadiness: async () => { state.composed++; return { eligibility: { verdict: state.readiness.verdict, blockers: state.readiness.blockers, explanation: "" } }; },
}));

import { appRouter } from "./routers";

const caller = () => appRouter.createCaller({ req: {} as never, res: {} as never, user: { id: 1, role: "user" } as never });
const blocker = (severity: DispatchBlocker["severity"], label: string): DispatchBlocker =>
  ({ code: label, label, severity, subject: "truck", overridable: false, overrideAuthority: null }) as unknown as DispatchBlocker;

beforeEach(() => {
  state.trip = { status: "planned", operatorId: 7, unitId: 9, jobId: 3 };
  state.writes = [];
  state.created = [];
  state.readiness = { verdict: "eligible", blockers: [] };
  state.composed = 0;
  state.raceLost = false;
  state.operator = { kind: "resolved", operatorId: 7 };
  state.listedFor = [];
});

describe("trips.create starts every trip planned", () => {
  it("creates a planned trip", async () => {
    await expect(caller().fieldRoute.trips.create({ tripNumber: "T-1" })).resolves.toBe(1);
    expect(state.created[0]).toMatchObject({ status: "planned" });
  });

  it.each(["loading", "in_transit", "unloading", "complete", "cancelled"] as const)("refuses to create a trip already %s", async status => {
    await expect(caller().fieldRoute.trips.create({ tripNumber: "T-1", status })).rejects.toMatchObject({ code: "BAD_REQUEST" });
    expect(state.created).toEqual([]);
  });
});

describe("trips.update follows the transition table", () => {
  it("refuses planned → complete and writes nothing", async () => {
    await expect(caller().fieldRoute.trips.update({ id: 1, status: "complete" }))
      .rejects.toMatchObject({ code: "PRECONDITION_FAILED", message: expect.stringContaining("Allowed next: loading, in_transit, cancelled") });
    expect(state.writes).toEqual([]);
  });

  it("refuses to bring a cancelled or complete trip back", async () => {
    for (const terminal of ["cancelled", "complete"] as const) {
      state.trip = { ...state.trip!, status: terminal };
      await expect(caller().fieldRoute.trips.update({ id: 1, status: "planned" }))
        .rejects.toMatchObject({ code: "PRECONDITION_FAILED", message: expect.stringContaining(`${terminal} is final`) });
    }
    expect(state.writes).toEqual([]);
  });

  it("allows planned → loading, written only if the trip is still planned", async () => {
    await expect(caller().fieldRoute.trips.update({ id: 1, status: "loading" })).resolves.toBe(true);
    expect(state.writes).toEqual([{ kind: "transition", from: "planned", values: { status: "loading" } }]);
    expect(state.composed).toBe(0);
  });

  it("an update with no status, or the current one, changes no state", async () => {
    await caller().fieldRoute.trips.update({ id: 1, notes: "gate code 4411" });
    await caller().fieldRoute.trips.update({ id: 1, status: "planned", notes: "again" });
    expect(state.writes).toEqual([{ kind: "update", values: { notes: "gate code 4411" } }, { kind: "update", values: { notes: "again" } }]);
  });

  it("reports a lost race as CONFLICT instead of writing over it", async () => {
    state.raceLost = true;
    await expect(caller().fieldRoute.trips.update({ id: 1, status: "cancelled" })).rejects.toMatchObject({ code: "CONFLICT" });
  });

  it("an out-of-scope trip is not found, before anything else is said about it", async () => {
    state.trip = null;
    await expect(caller().fieldRoute.trips.update({ id: 1, status: "complete" })).rejects.toMatchObject({ code: "NOT_FOUND" });
  });
});

describe("moving to in_transit passes the pre-departure gate", () => {
  it("departs when readiness is eligible", async () => {
    await expect(caller().fieldRoute.trips.update({ id: 1, status: "in_transit" })).resolves.toBe(true);
    expect(state.composed).toBe(1);
    expect(state.writes).toHaveLength(1);
  });

  it("refuses on a blocking condition, naming it", async () => {
    state.readiness = { verdict: "blocked", blockers: [blocker("blocking", "Critical brake defect open")] };
    await expect(caller().fieldRoute.trips.update({ id: 1, status: "in_transit" }))
      .rejects.toMatchObject({ code: "PRECONDITION_FAILED", message: expect.stringContaining("Critical brake defect open") });
    expect(state.writes).toEqual([]);
  });

  it("refuses when a condition is unknown — at risk is not released", async () => {
    state.readiness = { verdict: "unknown", blockers: [blocker("unknown", "Operator HOS state has not been reported")] };
    await expect(caller().fieldRoute.trips.update({ id: 1, status: "in_transit" }))
      .rejects.toMatchObject({ code: "PRECONDITION_FAILED", message: expect.stringContaining("HOS state has not been reported") });
    expect(state.writes).toEqual([]);
  });

  it("refuses a verdict of unknown even with no blocker to name", async () => {
    state.readiness = { verdict: "unknown", blockers: [] };
    await expect(caller().fieldRoute.trips.update({ id: 1, status: "in_transit" })).rejects.toMatchObject({ code: "PRECONDITION_FAILED" });
  });

  it("refuses a trip with no operator or unit, without composing readiness", async () => {
    state.trip = { ...state.trip!, operatorId: null, unitId: null };
    await expect(caller().fieldRoute.trips.update({ id: 1, status: "in_transit" }))
      .rejects.toMatchObject({ code: "PRECONDITION_FAILED", message: expect.stringContaining("no operator and no unit") });
    expect(state.composed).toBe(0);
    expect(state.writes).toEqual([]);
  });

  it("gates loading → in_transit as well", async () => {
    state.trip = { ...state.trip!, status: "loading" };
    state.readiness = { verdict: "blocked", blockers: [blocker("blocking", "Unit out of service")] };
    await expect(caller().fieldRoute.trips.update({ id: 1, status: "in_transit" })).rejects.toMatchObject({ code: "PRECONDITION_FAILED" });
  });
});

describe("trips.mine answers only for the caller's own operator", () => {
  it("lists the trips of the operator the server resolved for the caller", async () => {
    const r = await caller().fieldRoute.trips.mine();
    expect(r.operatorId).toBe(7);
    expect(state.listedFor).toEqual([7]);
  });

  it("refuses no operator record, and two, without listing anything", async () => {
    state.operator = { kind: "none" };
    await expect(caller().fieldRoute.trips.mine()).rejects.toMatchObject({ code: "NOT_FOUND" });
    state.operator = { kind: "ambiguous" };
    await expect(caller().fieldRoute.trips.mine()).rejects.toMatchObject({ code: "PRECONDITION_FAILED" });
    expect(state.listedFor).toEqual([]);
  });
});
