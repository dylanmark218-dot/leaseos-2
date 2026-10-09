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
  role: "dispatcher",
  stopsListed: [] as (number | undefined)[],
  stopWrites: [] as string[],
  stopTripId: 1 as number | null,
}));

vi.mock("./db", async importOriginal => ({
  ...(await importOriginal<typeof import("./db")>()),
  getDb: async () => ({}) as never,
  listRoleGrantsInActingOrganization: async () => ({
    grants: [{ role: state.role, scopeType: "organization", orgRef: "default", scopeRef: null }],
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
  listTripStops: async (tripId: number | undefined) => { state.stopsListed.push(tripId); return []; },
  createTripStop: async () => { state.stopWrites.push("create"); return 1; },
  updateTripStop: async () => { state.stopWrites.push("update"); return true; },
  tripStopTripId: async () => state.stopTripId,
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
  state.role = "dispatcher";
  state.stopsListed = [];
  state.stopWrites = [];
  state.stopTripId = 1;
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

describe("D8 — tripStops.list: one trip's stops on trip.read, every trip's on trip.read_all", () => {
  it("refuses a driver every trip's stops, and lists nothing", async () => {
    state.role = "driver";
    await expect(caller().fieldRoute.tripStops.list()).rejects.toMatchObject({ code: "FORBIDDEN", message: expect.stringContaining("trip.read_all") });
    await expect(caller().fieldRoute.tripStops.list({})).rejects.toMatchObject({ code: "FORBIDDEN" });
    expect(state.stopsListed).toEqual([]);
  });

  it("still gives a driver the stops of a named trip", async () => {
    state.role = "driver";
    await expect(caller().fieldRoute.tripStops.list({ tripId: 5 })).resolves.toEqual([]);
    expect(state.stopsListed).toEqual([5]);
  });

  it("gives a dispatcher every trip's stops", async () => {
    await expect(caller().fieldRoute.tripStops.list()).resolves.toEqual([]);
    expect(state.stopsListed).toEqual([undefined]);
  });
});

describe("D5 — trips.list through the real gate", () => {
  it("refuses a driver and serves a dispatcher", async () => {
    state.role = "driver";
    await expect(caller().fieldRoute.trips.list()).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(caller().fieldRoute.trips.mine()).resolves.toMatchObject({ operatorId: 7 });
    state.role = "dispatcher";
    await expect(caller().fieldRoute.trips.list()).resolves.toBeDefined();
  });
});

describe("D7 — a driver writes only their own trip; creating and cancelling are dispatch's", () => {
  const colleagues = () => { state.trip = { ...state.trip!, operatorId: 8 }; };

  it("lets a driver move their own trip forward", async () => {
    state.role = "driver";
    await expect(caller().fieldRoute.trips.update({ id: 1, status: "loading" })).resolves.toBe(true);
    expect(state.writes).toHaveLength(1);
  });

  it("answers another operator's trip as not found, for a move or a note, writing nothing", async () => {
    state.role = "driver";
    colleagues();
    await expect(caller().fieldRoute.trips.update({ id: 1, status: "loading" })).rejects.toMatchObject({ code: "NOT_FOUND", message: "Trip 1 not found" });
    await expect(caller().fieldRoute.trips.update({ id: 1, notes: "mine now" })).rejects.toMatchObject({ code: "NOT_FOUND" });
    expect(state.writes).toEqual([]);
  });

  it("refuses a driver cancelling even their own trip", async () => {
    state.role = "driver";
    await expect(caller().fieldRoute.trips.update({ id: 1, status: "cancelled" })).rejects.toMatchObject({ code: "FORBIDDEN", message: expect.stringContaining("trip.write_any") });
    expect(state.writes).toEqual([]);
  });

  it("refuses a driver creating a trip, before anything is looked up or written", async () => {
    state.role = "driver";
    await expect(caller().fieldRoute.trips.create({ tripNumber: "T-9", unitId: 9 })).rejects.toMatchObject({ code: "FORBIDDEN" });
    expect(state.created).toEqual([]);
  });

  it("fails closed for a driver with no operator record, or two", async () => {
    state.role = "driver";
    for (const op of [{ kind: "none" }, { kind: "ambiguous" }] as const) {
      state.operator = op;
      await expect(caller().fieldRoute.trips.update({ id: 1, status: "loading" })).rejects.toMatchObject({ code: "NOT_FOUND" });
      await expect(caller().fieldRoute.tripStops.create({ tripId: 1, stopType: "load", sequence: 1 })).rejects.toMatchObject({ code: "NOT_FOUND" });
    }
    expect(state.writes).toEqual([]);
    expect(state.stopWrites).toEqual([]);
  });

  it("lets a driver add and edit stops on their own trip only", async () => {
    state.role = "driver";
    await expect(caller().fieldRoute.tripStops.create({ tripId: 1, stopType: "load", sequence: 1 })).resolves.toBe(1);
    await expect(caller().fieldRoute.tripStops.update({ id: 5, notes: "gate 2" })).resolves.toBe(true);
    colleagues();
    await expect(caller().fieldRoute.tripStops.create({ tripId: 1, stopType: "load", sequence: 2 })).rejects.toMatchObject({ code: "NOT_FOUND" });
    await expect(caller().fieldRoute.tripStops.update({ id: 5, notes: "x" })).rejects.toMatchObject({ code: "NOT_FOUND", message: "Trip stop 5 not found" });
    expect(state.stopWrites).toEqual(["create", "update"]);
  });

  it("refuses a driver a stop that belongs to no trip", async () => {
    state.role = "driver";
    state.stopTripId = null;
    await expect(caller().fieldRoute.tripStops.update({ id: 5, notes: "x" })).rejects.toMatchObject({ code: "NOT_FOUND" });
  });

  it("leaves dispatch able to create, write, cancel and add stops on any operator's trip", async () => {
    colleagues();
    await expect(caller().fieldRoute.trips.create({ tripNumber: "T-9" })).resolves.toBe(1);
    await expect(caller().fieldRoute.trips.update({ id: 1, status: "cancelled" })).resolves.toBe(true);
    await expect(caller().fieldRoute.tripStops.create({ tripId: 1, stopType: "load", sequence: 1 })).resolves.toBe(1);
    for (const role of ["office", "management"]) {
      state.role = role;
      state.trip = { status: "planned", operatorId: 8, unitId: 9, jobId: 3 };
      await expect(caller().fieldRoute.trips.update({ id: 1, status: "loading" }), role).resolves.toBe(true);
    }
  });
});
