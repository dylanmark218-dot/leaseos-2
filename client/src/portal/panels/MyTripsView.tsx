/**
 * S1 — My trips. The driver's open trips, the units bound to them, and what stands between the next
 * trip and departure. Presentational; `MyTripsPanel` makes the calls.
 *
 * It offers no Depart button: departure is S3, and this screen only says what the server will check
 * when it is asked (`DEPARTURE_CHECKS`). Readiness is shown as the server answered it, with the time
 * it was read — a check from an hour ago is not a check now.
 */
import type { Loadable } from "./BoardPanelView";
import {
  awaitingDeparture, DEPARTURE_CHECKS, departureReadiness, ITEM_STATE_LABEL, TRIP_STATUS_LABEL,
  type Checklist, type TripRow,
} from "../fieldModels";
import type { SyncState } from "../../runtime/contracts";

export type AssignedUnit = {
  unitId: number; unitNumber: string; role: string; jobId: number | null; status: string; driverNotice: string;
  reasons: { code: string; label: string; status: string }[];
};
export type MyUnits = { operatorId: number; units: AssignedUnit[]; cache: { generatedAt: string | Date; validUntil: string | Date } };

export type MyTripsViewProps = {
  units: Loadable<MyUnits>;
  trips: Loadable<TripRow[]>;
  /** The trip readiness is shown for; null when there is none awaiting departure. */
  selectedTripId: number | null;
  readiness: Loadable<Checklist> | { kind: "none" };
  /** When `readiness` was read. */
  readinessAt: Date | null;
  /** The device's unsynced counts, from S0's model. Null when no store could be read. */
  unsyncedCounts: Partial<Record<SyncState, number>> | null;
  now: Date;
  onSelectTrip: (id: number) => void;
  onOpenSync: () => void;
  onRefresh: () => void;
};

const TONE = { ok: "bg-[#e6f4ea] text-[#1e6b3a]", attention: "bg-[#fdf2e0] text-[#7a3e00]", failed: "bg-[#fdecec] text-[#b42318]" } as const;
const time = (d: string | Date) => new Date(d).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });

function Pending({ what, l }: { what: string; l: Loadable<unknown> }) {
  if (l.kind === "loading") return <p className="text-sm text-[#5b6b82]">Loading {what}…</p>;
  if (l.kind === "failed") return <p role="alert" className="break-words text-sm text-[#b42318]">Could not load {what}: {l.message}</p>;
  return null;
}

export function MyTripsView(props: MyTripsViewProps) {
  const { units, trips, readiness, now } = props;
  const stale = units.kind === "loaded" && new Date(units.value.cache.validUntil).getTime() < now.getTime();
  const waiting = props.unsyncedCounts
    ? (["conflict", "failed", "syncing", "queued", "saved_locally"] as const).reduce((n, s) => n + (props.unsyncedCounts![s] ?? 0), 0)
    : null;
  return (
    <section aria-labelledby="my-trips-heading" className="min-w-0 space-y-5">
      <div className="flex flex-wrap items-center gap-2">
        <h2 id="my-trips-heading" className="text-lg font-semibold">My trips</h2>
        <button onClick={props.onRefresh} className="inline-flex min-h-[44px] items-center rounded-lg bg-[#eef2f7] px-3 text-sm">Refresh</button>
        <button onClick={props.onOpenSync} className="inline-flex min-h-[44px] items-center rounded-lg bg-[#eef2f7] px-3 text-sm">
          {waiting == null ? "Sync status: not read" : waiting === 0 ? "Sync status: nothing waiting" : `Sync status: ${waiting} not yet on the server`}
        </button>
      </div>

      <div>
        <h3 className="mb-2 text-base font-semibold">Open trips</h3>
        <Pending what="trips" l={trips} />
        {trips.kind === "loaded" && (trips.value.length === 0 ? (
          <p className="text-sm text-[#5b6b82]">No open trips are assigned to you.</p>
        ) : (
          <ul className="space-y-2">
            {trips.value.map(t => {
              const selected = t.id === props.selectedTripId;
              return (
                <li key={t.id} className={`min-w-0 rounded-lg border bg-white p-3 ${selected ? "border-[#132a4a]" : "border-[#dfe5ee]"}`}>
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="break-words font-medium">Trip {t.tripNumber}</span>
                    <span className="rounded-full bg-[#eef2f7] px-2 py-0.5 text-xs">{TRIP_STATUS_LABEL[t.status]}</span>
                    {awaitingDeparture(t) && !selected && (
                      <button onClick={() => props.onSelectTrip(t.id)} className="ml-auto inline-flex min-h-[44px] items-center rounded-lg bg-[#eef2f7] px-3 text-sm">Check trip {t.tripNumber}</button>
                    )}
                  </div>
                  <p className="mt-1 text-xs text-[#5b6b82]">
                    {t.unitId != null ? `Unit ${t.unitId}` : "No unit assigned"} · {t.jobId != null ? `Job ${t.jobId}` : "No job"}
                  </p>
                </li>
              );
            })}
          </ul>
        ))}
      </div>

      <div>
        <h3 className="mb-2 text-base font-semibold">Before departure</h3>
        {readiness.kind === "none" && <p className="text-sm text-[#5b6b82]">No trip is waiting to depart.</p>}
        {readiness.kind !== "none" && <Pending what="readiness" l={readiness} />}
        {readiness.kind === "loaded" && (() => {
          const trip = trips.kind === "loaded" ? trips.value.find(t => t.id === props.selectedTripId) ?? null : null;
          const d = departureReadiness(readiness.value, trip);
          return (
            <div className="space-y-2">
              <p><span className={`rounded-full px-2 py-0.5 text-sm ${TONE[d.tone]}`}>{d.label}</span>
                {props.readinessAt && <span className="ml-2 text-xs text-[#5b6b82]">checked {time(props.readinessAt)}</span>}</p>
              {readiness.value.note && <p className="text-sm text-[#5b6b82]">{readiness.value.note}</p>}
              {readiness.value.items.length > 0 && (
                <ul aria-label="What I'm missing" className="space-y-1">
                  {readiness.value.items.map(i => (
                    <li key={i.code} className="min-w-0 break-words text-sm">
                      <span className="font-medium">{ITEM_STATE_LABEL[i.state]}:</span> {i.label} <span className="text-[#5b6b82]">— {i.fixable}</span>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          );
        })()}
        <details className="mt-2 text-sm">
          <summary className="cursor-pointer">What the server checks when a trip departs</summary>
          <ul className="mt-1 list-disc space-y-1 pl-5 text-[#5b6b82]">
            {DEPARTURE_CHECKS.map(c => <li key={c}>{c}</li>)}
          </ul>
        </details>
      </div>

      <div>
        <h3 className="mb-2 text-base font-semibold">My units</h3>
        <Pending what="your units" l={units} />
        {units.kind === "loaded" && (
          <>
            <p className={`mb-2 text-xs ${stale ? "text-[#b42318]" : "text-[#5b6b82]"}`}>
              {stale ? `STALE — read at ${time(units.value.cache.generatedAt)}; reconnect to confirm. A held unit stays held.` : `As of ${time(units.value.cache.generatedAt)}, good until ${time(units.value.cache.validUntil)}.`}
            </p>
            {units.value.units.length === 0 ? <p className="text-sm text-[#5b6b82]">No unit is assigned to you in a live slot.</p> : (
              <ul className="space-y-2">
                {units.value.units.map(u => (
                  <li key={`${u.unitId}:${u.role}`} className="min-w-0 rounded-lg border border-[#dfe5ee] bg-white p-3">
                    <p className="break-words font-medium">Unit {u.unitNumber} <span className="text-xs text-[#5b6b82]">({u.role})</span></p>
                    <p className="break-words text-sm">{u.driverNotice}</p>
                    {u.reasons.length > 0 && <ul className="mt-1 list-disc pl-5 text-sm text-[#5b6b82]">{u.reasons.map(r => <li key={r.code}>{r.label}</li>)}</ul>}
                  </li>
                ))}
              </ul>
            )}
          </>
        )}
      </div>
    </section>
  );
}
