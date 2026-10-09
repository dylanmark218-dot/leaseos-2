/**
 * S0 (Sync status) and S1 (My trips) — docs/register/DRIVER_TRIP_FLOW_PLAN.md §2.
 *
 * Pure: what the two screens show, computed from what the containers read. Three rules from the
 * plan hold here rather than in the views, so the tests can hold them:
 *   1. every sync state is always visible — counts for all six, zeros included;
 *   2. nothing is shown as confirmed that the server has not confirmed — a record is "on the
 *      server" only in `synchronized`, and readiness the server could not establish reads as such;
 *   3. each step names the server checks that block it — `DEPARTURE_CHECKS` is what
 *      `fieldRoute.trips.update` refuses on the move to `in_transit` (server/routers.ts, G1/G2).
 */
import type { LocalCapture, SyncState } from "../runtime/contracts";
import { presentSend, SYNC_STATES, type SendPresentation } from "./boardModel";

/* ------------------------------------------------------------------ */
/* S0 — sync status                                                    */
/* ------------------------------------------------------------------ */

/** Where a record waits. The Board's queue and the device runtime's outbox are separate stores. */
export type SyncSource = "board" | "device";

export type SyncRecord = {
  localId: string;
  source: SyncSource;
  title: string;
  capturedAt: string;
  syncState: SyncState;
  attempts: number;
  lastError: string | null;
};

export const toSyncRecord = (c: LocalCapture, source: SyncSource): SyncRecord => ({
  localId: c.localId, source, title: c.title, capturedAt: c.capturedAt, syncState: c.syncState, attempts: c.attempts, lastError: c.lastError ?? null,
});

/** A source that could not be read is not a source with nothing in it. */
export type SourceState =
  | { kind: "loading" }
  | { kind: "loaded"; records: SyncRecord[]; note?: string }
  | { kind: "failed"; message: string }
  /** Nothing on this device stores records of this kind. Said, not hidden. */
  | { kind: "absent"; reason: string };

/** Counts for all six states. A state with nothing in it is a 0, never missing. */
export function syncCounts(records: readonly SyncRecord[]): Record<SyncState, number> {
  const out = Object.fromEntries(SYNC_STATES.map(s => [s, 0])) as Record<SyncState, number>;
  for (const r of records) out[r.syncState]++;
  return out;
}

export type RetryAbility = { canRetry: true } | { canRetry: false; why: string };

/**
 * Which records a person may retry from this screen. The Board's queue resends a refused or a
 * conflicting message (`BoardQueue.retry`); the device outbox requeues only a refused capture
 * (`Outbox.queue`), because a capture in conflict needs the version store and apply path that do not
 * exist yet (plan G9) — so that one says so instead of offering a button that would not resolve it.
 */
export function retryAbility(r: SyncRecord, deviceCanRetry: boolean): RetryAbility {
  if (r.syncState === "failed") {
    return r.source === "board" || deviceCanRetry ? { canRetry: true } : { canRetry: false, why: "This device's runtime does not offer a retry." };
  }
  if (r.syncState === "conflict") {
    return r.source === "board"
      ? { canRetry: true }
      : { canRetry: false, why: "Kept on this device. Conflicts on captures cannot be resolved from the device yet — the office has to reconcile it." };
  }
  return { canRetry: false, why: "" };
}

/** Unsynced records, the ones that need a person first: conflict, then failed, then the rest, oldest first. */
const ORDER: Record<SyncState, number> = { conflict: 0, failed: 1, syncing: 2, queued: 3, saved_locally: 4, synchronized: 5 };
export function unsynced(records: readonly SyncRecord[]): SyncRecord[] {
  return records.filter(r => r.syncState !== "synchronized")
    .sort((a, b) => ORDER[a.syncState] - ORDER[b.syncState] || a.capturedAt.localeCompare(b.capturedAt) || a.localId.localeCompare(b.localId));
}

export const presentState = (s: SyncState): SendPresentation => presentSend(s);

export const STATE_NAMES: Record<SyncState, string> = {
  saved_locally: "Saved locally", queued: "Queued", syncing: "Syncing", synchronized: "On the server", failed: "Failed", conflict: "Conflict",
};

/* ------------------------------------------------------------------ */
/* S1 — my trips                                                       */
/* ------------------------------------------------------------------ */

export type TripStatus = "planned" | "loading" | "in_transit" | "unloading" | "complete" | "cancelled";

export type TripRow = {
  id: number; tripNumber: string; status: TripStatus; jobId: number | null; unitId: number | null; operatorId: number | null;
  startedAt: string | Date | null;
};

export const TRIP_STATUS_LABEL: Record<TripStatus, string> = {
  planned: "Planned", loading: "Loading", in_transit: "In transit", unloading: "Unloading", complete: "Complete", cancelled: "Cancelled",
};

/** The caller's open trips: assigned to their operator, not finished. Planned and loading first — they are what departs next. */
export function myOpenTrips(trips: readonly TripRow[], operatorId: number): TripRow[] {
  const rank: Record<TripStatus, number> = { in_transit: 0, unloading: 1, loading: 2, planned: 3, complete: 9, cancelled: 9 };
  return trips.filter(t => t.operatorId === operatorId && t.status !== "complete" && t.status !== "cancelled")
    .sort((a, b) => rank[a.status] - rank[b.status] || a.id - b.id);
}

/** Whether a trip is one that departs next, i.e. the server's departure gate applies to its next move. */
export const awaitingDeparture = (t: TripRow): boolean => t.status === "planned" || t.status === "loading";

/** What the server refuses on departure. Mirrors server/routers.ts `fieldRoute.trips.update`. */
export const DEPARTURE_CHECKS: readonly string[] = [
  "The trip is planned or loading — a trip cannot depart from any other state.",
  "An operator and a unit are assigned to the trip.",
  "Readiness for that operator, unit and job is eligible. Anything blocking, or not established, stops departure; there is no override at departure.",
];

export type ChecklistItem = { code: string; label: string; state: "blocking" | "review" | "unknown"; fixable: string };
export type Checklist = { verdict: "eligible" | "eligible_review" | "blocked" | "unknown"; items: ChecklistItem[]; note?: string };

/**
 * The verdict in a driver's words. `unknown` is never "ready": the server could not establish it,
 * and the departure gate refuses it.
 */
export function departureReadiness(c: Checklist, trip?: Pick<TripRow, "unitId" | "operatorId"> | null): { label: string; tone: "ok" | "attention" | "failed" } {
  // The gate refuses a trip with no operator or unit before it reads readiness at all.
  if (trip && (trip.unitId == null || trip.operatorId == null)) return { label: "No unit assigned to this trip — cannot depart", tone: "failed" };
  switch (c.verdict) {
    case "eligible": return { label: "Ready to depart, as of this check", tone: "ok" };
    case "eligible_review": return { label: "Needs review — cannot depart until it is reviewed", tone: "attention" };
    case "blocked": return { label: "Blocked — cannot depart", tone: "failed" };
    default: return { label: "Not established — cannot depart until it is", tone: "attention" };
  }
}

export const ITEM_STATE_LABEL: Record<ChecklistItem["state"], string> = {
  blocking: "Blocking", review: "Review", unknown: "Not established",
};
