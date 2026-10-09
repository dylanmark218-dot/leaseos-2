/** Fixtures for S0 and S1 — shared by their DOM tests and the accessibility suite. */
import type { SyncState } from "../runtime/contracts";
import type { Checklist, SyncRecord, TripRow } from "./fieldModels";
import type { MyTripsViewProps, MyUnits } from "./panels/MyTripsView";
import type { SyncStatusViewProps } from "./panels/SyncStatusView";

export const FIELD_NOW = new Date("2026-10-09T14:00:00Z");

export const syncRecord = (over: Partial<SyncRecord> = {}): SyncRecord => ({
  localId: "L-1", source: "board", title: "Message", capturedAt: "2026-10-09T13:10:00.000Z", syncState: "queued", attempts: 0, lastError: null, ...over,
});

export const syncStatusProps = (over: Partial<SyncStatusViewProps> = {}): SyncStatusViewProps => ({
  board: { kind: "loaded", records: [
    syncRecord({ localId: "B-1", syncState: "failed", attempts: 2, lastError: "Channel is closed" }),
    syncRecord({ localId: "B-2", syncState: "conflict", title: "Response", lastError: "Post already filled" }),
    syncRecord({ localId: "B-3", syncState: "synchronized" }),
  ], note: "held in this tab's memory only — closing it loses anything not yet sent" },
  device: { kind: "loaded", records: [
    syncRecord({ localId: "D-1", source: "device", title: "Pre-trip photo", syncState: "conflict", lastError: "Record changed on the server" }),
    syncRecord({ localId: "D-2", source: "device", title: "Load ticket", syncState: "saved_locally" }),
  ] },
  deviceCanRetry: true,
  online: true,
  retrying: [],
  onRetry: () => {},
  ...over,
});

export const myUnits = (over: Partial<MyUnits> = {}): MyUnits => ({
  operatorId: 7,
  units: [{ unitId: 9, unitNumber: "T-209", role: "truck", jobId: 3, status: "available", driverNotice: "Ready for use", reasons: [] }],
  cache: { generatedAt: "2026-10-09T13:50:00Z", validUntil: "2026-10-09T21:50:00Z" },
  ...over,
});

export const tripRow = (over: Partial<TripRow> = {}): TripRow => ({
  id: 1, tripNumber: "TR-100", status: "planned", jobId: 3, unitId: 9, operatorId: 7, startedAt: null, ...over,
});

export const checklist = (over: Partial<Checklist> = {}): Checklist => ({ verdict: "eligible", items: [], ...over });

export const myTripsProps = (over: Partial<MyTripsViewProps> = {}): MyTripsViewProps => ({
  units: { kind: "loaded", value: myUnits() },
  trips: { kind: "loaded", value: [tripRow(), tripRow({ id: 2, tripNumber: "TR-101", status: "loading" })] },
  selectedTripId: 1,
  readiness: { kind: "loaded", value: checklist() },
  readinessAt: new Date("2026-10-09T13:58:00Z"),
  unsyncedCounts: { saved_locally: 0, queued: 1, syncing: 0, synchronized: 4, failed: 1, conflict: 0 } as Record<SyncState, number>,
  now: FIELD_NOW,
  onSelectTrip: () => {},
  onOpenSync: () => {},
  onRefresh: () => {},
  ...over,
});
