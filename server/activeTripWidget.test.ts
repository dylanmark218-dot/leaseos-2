/**
 * D6 (DRIVER_TRIP_FLOW_PLAN.md) — the Active Trip tile reads the trips its acting role may list.
 *
 * It used to read `fieldRoute.trips.list` for everyone, so a driver's tile could open any trip in
 * the organization by its number. A role holding `trip.read_all` still reads the organization's list;
 * one without it reads only its own open trips (`trips.mine`), and never calls the organization's
 * list. The widget stays offered to drivers: its gate is the narrowest read it needs.
 */
import { describe, expect, it, vi } from "vitest";
import { widgetReaderFor } from "./widgetSources";
import { permissionFor } from "./_core/widgetRegistry";
import { permissionsForDomainRole } from "./_core/recordsAuthorization";

const trip = (id: number, tripNumber: string, operatorId: number) => ({ id, tripNumber, jobId: 1, unitId: 2, operatorId, status: "planned" });
const ORG = [trip(1, "T-MINE", 7), trip(2, "T-COLLEAGUE", 8)];

function reader(permissions: string[]) {
  const list = vi.fn(async () => ORG);
  const mine = vi.fn(async () => ({ operatorId: 7, trips: ORG.filter(t => t.operatorId === 7) }));
  const caller = { fieldRoute: { trips: { list, mine } } } as never;
  const actor = { userId: 1, tenantId: "default", roleKey: "x", permissions, roles: ["x"] as const } as never;
  const read = widgetReaderFor(actor, () => caller, async () => ({ kind: "none" }) as never);
  const tile = (subjectRef: string) => read({ widgetKey: "activeTrip", subjectRef, deviceLocal: false, options: null } as never);
  return { tile, list, mine };
}

describe("Active Trip tile — what it reads depends on trip.read_all", () => {
  it("a driver reads their own trip, from trips.mine, and never the organization's list", async () => {
    const r = reader(Array.from(permissionsForDomainRole("driver")));
    expect(await r.tile("T-MINE")).toMatchObject({ state: "ok", value: { tripNumber: "T-MINE" } });
    expect(r.mine).toHaveBeenCalled();
    expect(r.list).not.toHaveBeenCalled();
  });

  it("a driver cannot open a colleague's trip by its number", async () => {
    const r = reader(Array.from(permissionsForDomainRole("driver")));
    expect(await r.tile("T-COLLEAGUE")).toMatchObject({ state: "unknown", reason: expect.stringContaining("their own open trips") });
    expect(r.list).not.toHaveBeenCalled();
  });

  it("a dispatcher reads the organization's list", async () => {
    const r = reader(Array.from(permissionsForDomainRole("dispatcher")));
    expect(await r.tile("T-COLLEAGUE")).toMatchObject({ state: "ok", value: { tripNumber: "T-COLLEAGUE" } });
    expect(r.list).toHaveBeenCalled();
    expect(r.mine).not.toHaveBeenCalled();
  });

  it("a refused read is a failed tile, not an empty one", async () => {
    const list = vi.fn(async () => { throw Object.assign(new Error("Forbidden"), { code: "FORBIDDEN" }); });
    const caller = { fieldRoute: { trips: { list, mine: vi.fn() } } } as never;
    const actor = { userId: 1, tenantId: "default", roleKey: "x", permissions: ["trip.read", "trip.read_all"], roles: ["x"] } as never;
    const read = widgetReaderFor(actor, () => caller, async () => ({ kind: "none" }) as never);
    expect(await read({ widgetKey: "activeTrip", subjectRef: "T-MINE", deviceLocal: false, options: null } as never)).toMatchObject({ state: "failed" });
  });
});

describe("D5 permission shape", () => {
  it("grants trip.read_all to every trip.read role except driver", () => {
    const roles = ["driver", "dispatcher", "mechanic", "shop_lead", "safety", "office", "management", "hr", "legal", "auditor"] as const;
    const withAll = roles.filter(r => permissionsForDomainRole(r).includes("trip.read_all"));
    const withRead = roles.filter(r => permissionsForDomainRole(r).includes("trip.read"));
    expect(withAll).toEqual(withRead.filter(r => r !== "driver"));
    expect(withRead).toContain("driver");
  });

  it("keeps the Active Trip widget offered on trip.read, so a driver still has it", () => {
    expect(permissionFor("activeTrip")).toBe("trip.read");
    expect(permissionFor("dispatchReadiness")).toBe("dispatch.read");
  });
});
