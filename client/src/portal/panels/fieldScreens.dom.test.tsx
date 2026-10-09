/**
 * S0 (Sync status) and S1 (My trips) — DRIVER_TRIP_FLOW_PLAN.md §1's three rules, held on the
 * rendered screens:
 *   1. every sync state is visible, zeros included, and a store that could not be read says so;
 *   2. nothing reads as confirmed that the server has not confirmed — readiness the server could not
 *      establish, or a trip with no unit, never reads as ready;
 *   3. the server checks that block departure are named on the screen.
 */
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { SyncStatusView } from "./SyncStatusView";
import { MyTripsView } from "./MyTripsView";
import { checklist, FIELD_NOW, myTripsProps, myUnits, syncRecord, syncStatusProps, tripRow } from "../fieldFixtures";
import { DEPARTURE_CHECKS, myOpenTrips, retryAbility, syncCounts, unsynced } from "../fieldModels";

afterEach(cleanup);

describe("S0 model", () => {
  it("counts all six states, zeros included", () => {
    expect(syncCounts([syncRecord({ syncState: "failed" })])).toEqual({ saved_locally: 0, queued: 0, syncing: 0, synchronized: 0, failed: 1, conflict: 0 });
  });

  it("lists what needs a person first and leaves out what the server has", () => {
    const r = unsynced([syncRecord({ localId: "a", syncState: "queued" }), syncRecord({ localId: "b", syncState: "synchronized" }), syncRecord({ localId: "c", syncState: "conflict" })]);
    expect(r.map(x => x.localId)).toEqual(["c", "a"]);
  });

  it("offers no retry for a device capture in conflict, and says why", () => {
    expect(retryAbility(syncRecord({ source: "device", syncState: "conflict" }), true)).toMatchObject({ canRetry: false, why: expect.stringContaining("cannot be resolved from the device yet") });
    expect(retryAbility(syncRecord({ source: "board", syncState: "conflict" }), false)).toEqual({ canRetry: true });
    expect(retryAbility(syncRecord({ source: "device", syncState: "failed" }), false).canRetry).toBe(false);
    expect(retryAbility(syncRecord({ syncState: "queued" }), true).canRetry).toBe(false);
  });
});

describe("S0 — Sync status", () => {
  it("shows every state with its count, zeros included", () => {
    render(<SyncStatusView {...syncStatusProps()} />);
    const counts = screen.getByLabelText("Records by sync state");
    for (const [name, n] of [["Saved locally", "1"], ["Queued", "0"], ["Syncing", "0"], ["On the server", "1"], ["Failed", "1"], ["Conflict", "2"]]) {
      expect(within(counts).getByText(name!).nextElementSibling?.textContent).toBe(n);
    }
  });

  it("lists unsynced records with their reason, and retries a refused one", () => {
    const onRetry = vi.fn();
    render(<SyncStatusView {...syncStatusProps({ onRetry })} />);
    expect(screen.getByText("Channel is closed")).toBeTruthy();
    fireEvent.click(screen.getAllByRole("button", { name: "Retry message" })[0]!);
    expect(onRetry).toHaveBeenCalledWith(expect.objectContaining({ localId: "B-1" }));
    expect(screen.getByText(/cannot be resolved from the device yet/)).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Retry pre-trip photo" })).toBeNull();
  });

  it("says a store is absent or unreadable instead of showing it as empty", () => {
    render(<SyncStatusView {...syncStatusProps({ device: { kind: "absent", reason: "no field runtime on this browser" }, board: { kind: "failed", message: "storage blocked" } })} />);
    expect(screen.getByText(/no field runtime on this browser/)).toBeTruthy();
    expect(screen.getByRole("alert").textContent).toContain("storage blocked");
  });

  it("says when the Board queue is memory-only", () => {
    render(<SyncStatusView {...syncStatusProps()} />);
    expect(screen.getByText(/closing it loses anything not yet sent/)).toBeTruthy();
  });
});

describe("S1 model", () => {
  it("keeps the caller's open trips, the ones in motion first", () => {
    const trips = [tripRow({ id: 1 }), tripRow({ id: 2, status: "in_transit" }), tripRow({ id: 3, operatorId: 8 }), tripRow({ id: 4, status: "complete" })];
    expect(myOpenTrips(trips, 7).map(t => t.id)).toEqual([2, 1]);
  });
});

describe("S1 — My trips", () => {
  it("names the server's departure checks", () => {
    render(<MyTripsView {...myTripsProps()} />);
    for (const c of DEPARTURE_CHECKS) expect(screen.getByText(c)).toBeTruthy();
  });

  it("never reads unknown readiness as ready", () => {
    render(<MyTripsView {...myTripsProps({ readiness: { kind: "loaded", value: checklist({ verdict: "unknown", items: [{ code: "hos", label: "HOS not reported", state: "unknown", fixable: "Needs verification" }] }) } })} />);
    expect(screen.getByText(/Not established — cannot depart/)).toBeTruthy();
    expect(screen.queryByText(/Ready to depart/)).toBeNull();
    expect(screen.getByText(/HOS not reported/)).toBeTruthy();
  });

  it("does not call a trip with no unit ready, whatever readiness says", () => {
    render(<MyTripsView {...myTripsProps({ trips: { kind: "loaded", value: [tripRow({ unitId: null })] } })} />);
    expect(screen.getByText(/No unit assigned to this trip — cannot depart/)).toBeTruthy();
    expect(screen.queryByText(/Ready to depart/)).toBeNull();
  });

  it("shows when readiness was read, and marks a stale unit card", () => {
    render(<MyTripsView {...myTripsProps({ units: { kind: "loaded", value: myUnits({ cache: { generatedAt: "2026-10-09T01:00:00Z", validUntil: "2026-10-09T09:00:00Z" } }) } })} />);
    expect(screen.getByText(/checked/)).toBeTruthy();
    expect(screen.getByText(/STALE/)).toBeTruthy();
  });

  it("keeps the sync state one press away, with the count waiting", () => {
    const onOpenSync = vi.fn();
    render(<MyTripsView {...myTripsProps({ onOpenSync })} />);
    fireEvent.click(screen.getByRole("button", { name: "Sync status: 2 not yet on the server" }));
    expect(onOpenSync).toHaveBeenCalled();
  });

  it("says no store could be read, rather than nothing waiting", () => {
    render(<MyTripsView {...myTripsProps({ unsyncedCounts: null })} />);
    expect(screen.getByRole("button", { name: "Sync status: not read" })).toBeTruthy();
  });

  it("shows a refused operator lookup as a failure", () => {
    render(<MyTripsView {...myTripsProps({ trips: { kind: "failed", message: "No operator record is linked to your user" }, readiness: { kind: "none" }, selectedTripId: null, now: FIELD_NOW })} />);
    expect(screen.getByRole("alert").textContent).toContain("No operator record");
  });
});
