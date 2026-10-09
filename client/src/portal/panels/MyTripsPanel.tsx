/**
 * S1 — My trips, live. The caller's own units (`fleet.myAssignedUnits`), their own open trips
 * (`fieldRoute.trips.mine`, which the server narrows to the caller's operator record — the phone
 * never receives anyone else's), and — for the trip that departs next — the caller's own readiness for its
 * unit and job (`dispatch.whatAmIMissing`, the driver-held form of the check the departure gate runs).
 * Renders `MyTripsView`.
 */
import { useEffect, useMemo, useState } from "react";
import { trpc } from "@/lib/trpc";
import { awaitingDeparture, myOpenTrips, syncCounts, type Checklist, type TripRow } from "../fieldModels";
import type { Loadable } from "./BoardPanelView";
import { MyTripsView, type MyUnits } from "./MyTripsView";
import { useSyncSources } from "./SyncStatusPanel";

const loadable = <T,>(q: { isPending: boolean; isError: boolean; error: { message: string } | null }, value: () => T): Loadable<T> =>
  q.isError ? { kind: "failed", message: q.error?.message ?? "Request failed" } : q.isPending ? { kind: "loading" } : { kind: "loaded", value: value() };

export function MyTripsPanel({ orgKey, onOpenSync }: { orgKey: string | null; onOpenSync: () => void }) {
  const me = trpc.auth.me.useQuery();
  const units = trpc.fleet.myAssignedUnits.useQuery(undefined, { retry: false });
  const trips = trpc.fieldRoute.trips.mine.useQuery(undefined, { retry: false });
  // The server already narrowed these to the caller; myOpenTrips only orders them.
  const mine: Loadable<TripRow[]> = loadable(trips, () => myOpenTrips((trips.data?.trips ?? []) as unknown as TripRow[], trips.data!.operatorId));

  const [chosen, setChosen] = useState<number | null>(null);
  const next = mine.kind === "loaded" ? mine.value.filter(awaitingDeparture) : [];
  const selected = next.find(t => t.id === chosen) ?? next[0] ?? null;
  const readiness = trpc.dispatch.whatAmIMissing.useQuery(
    { unitId: selected?.unitId ?? null, jobId: selected?.jobId ?? null },
    { enabled: selected != null },
  );
  const [readinessAt, setReadinessAt] = useState<Date | null>(null);
  useEffect(() => { if (readiness.dataUpdatedAt) setReadinessAt(new Date(readiness.dataUpdatedAt)); }, [readiness.dataUpdatedAt]);

  const { board, device } = useSyncSources(orgKey, me.data?.id ?? null, me.isPending);
  const counts = useMemo(() => {
    const read = [board, device].filter(s => s.kind === "loaded");
    return read.length === 0 ? null : syncCounts(read.flatMap(s => (s.kind === "loaded" ? s.records : [])));
  }, [board, device]);

  return (
    <MyTripsView
      units={loadable(units, () => units.data as unknown as MyUnits)}
      trips={mine}
      selectedTripId={selected?.id ?? null}
      readiness={selected == null ? { kind: "none" } : loadable(readiness, () => readiness.data as Checklist)}
      readinessAt={readinessAt}
      unsyncedCounts={counts}
      now={new Date()}
      onSelectTrip={setChosen}
      onOpenSync={onOpenSync}
      onRefresh={() => { void units.refetch(); void trips.refetch(); void readiness.refetch(); }}
    />
  );
}
