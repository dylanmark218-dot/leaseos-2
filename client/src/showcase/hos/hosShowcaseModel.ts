/**
 * Integration checkpoint 1 — the HOS/ELD showcase's one computation, and it is not a new one.
 *
 * It hands a demonstration ledger to the engines the server runs for `eld.hosStatus`:
 *
 *   assessDeviceChain (shared/eld/chain.ts)        the device's sequence and hash links, gaps reported
 *   evaluateHos       (server/_core/eld/hosEngine)  projection, clocks, selection, determination
 *
 * Both are pure — no database, no network, no clock — which is why the browser can run them
 * (`client/src/runtime/capabilities.ts` set the precedent for a pure server module on the device).
 * The composition mirrors `eld.hosStatus` and `loadHosLedgerWindow`: chain gaps are timed by the
 * events either side of them, and the schedules are the ones the server seeds, as seeded —
 * unverified. Nothing here adds a rule, rounds an UNKNOWN to a number or writes anything. The only
 * code of its own is layout arithmetic for the logbook grid.
 */
import { assessDeviceChain, type ChainAssessment } from "@shared/eld/chain";
import { evaluateHos, type HosEngineResult } from "../../../../server/_core/eld/hosEngine";
import type { DutyStatus, HosRuleProfile } from "../../../../server/_core/hos";
import { ALL_HOS_PROFILE_SEEDS } from "../../../../server/_core/hosRuleSeeds";
import { DEMO_HOS_OPERATOR_ID, type HosScenario } from "./hosDemoLedger";

/** The four rows of a paper log, in the order a paper log draws them. */
export const LOGBOOK_ROWS: readonly { status: DutyStatus; label: string }[] = [
  { status: "off_duty", label: "Off duty" },
  { status: "sleeper_berth", label: "Sleeper berth" },
  { status: "driving", label: "Driving" },
  { status: "on_duty", label: "On duty (not driving)" },
];

export type LogbookSegment = {
  status: DutyStatus;
  /** Minutes from the start of the grid's window. */
  startMinute: number;
  endMinute: number;
  /** The status was still running at the moment the engine was asked. */
  open: boolean;
  startedAt: Date;
  endedAt: Date | null;
  eventRef: string;
};

export type LogbookGrid = {
  /** "designated" — the operator's duty day; "rolling" — the 24 hours before `at`, when no day is designated. */
  basis: "designated" | "rolling";
  from: Date;
  to: Date;
  lengthMinutes: number;
  /** The minute the engine was asked at; nothing is drawn after it. */
  nowMinute: number;
  timezone: string | null;
  segments: LogbookSegment[];
  totals: Record<DutyStatus, number>;
};

export type HosShowcaseModel = {
  scenario: HosScenario;
  result: HosEngineResult;
  chain: ChainAssessment;
  chainGaps: { fromSequence: number; toSequence: number; fromAt: Date | null; toAt: Date | null }[];
  grid: LogbookGrid;
  /** The schedules the engine judged against. Always the server's seeds here, never a record. */
  profiles: readonly HosRuleProfile[];
};

const MIN = 60_000;

/** Lay the projected entries over a window, clipped to it and to `at`. Arithmetic only: nothing is counted that the engine did not project. */
export function logbookGrid(result: HosEngineResult, at: Date): LogbookGrid {
  const designated = result.dutyDay?.window ?? null;
  const from = designated ? designated.from : new Date(at.getTime() - 24 * 60 * MIN);
  const to = designated ? designated.to : at;
  const lo = from.getTime();
  const hi = Math.min(to.getTime(), at.getTime());
  const totals: Record<DutyStatus, number> = { off_duty: 0, sleeper_berth: 0, driving: 0, on_duty: 0 };
  const segments: LogbookSegment[] = [];
  result.projection.entries.forEach((e, i) => {
    const s = Math.max(e.startedAt.getTime(), lo);
    const end = Math.min((e.endedAt ?? at).getTime(), hi);
    if (end <= s) return;
    const startMinute = Math.round((s - lo) / MIN);
    const endMinute = Math.round((end - lo) / MIN);
    totals[e.dutyStatus] += endMinute - startMinute;
    segments.push({
      status: e.dutyStatus, startMinute, endMinute, open: e.endedAt == null,
      startedAt: e.startedAt, endedAt: e.endedAt, eventRef: result.projection.entryEventRefs[i]!,
    });
  });
  return {
    basis: designated ? "designated" : "rolling",
    from, to, lengthMinutes: Math.round((to.getTime() - lo) / MIN), nowMinute: Math.round((hi - lo) / MIN),
    timezone: designated?.timezone ?? null, segments, totals,
  };
}

/** Run the scenario through the real engines. `profiles` defaults to the server's seeds, exactly as seeded. */
export function buildHosShowcase(scenario: HosScenario, profiles: readonly HosRuleProfile[] = ALL_HOS_PROFILE_SEEDS): HosShowcaseModel {
  const chain = assessDeviceChain(scenario.events.map(e => ({
    eventRef: e.eventRef, deviceSequence: e.deviceSequence, eventAt: e.eventAt, previousEventHash: e.previousEventHash, eventHash: e.eventHash,
  })));
  // As `loadHosLedgerWindow` times them: a gap runs from the event before it to the event after it.
  const atBySeq = new Map(scenario.events.map(e => [e.deviceSequence, e.eventAt] as const));
  const chainGaps = chain.gaps.map(g => ({ fromSequence: g.from, toSequence: g.to, fromAt: atBySeq.get(g.from - 1) ?? null, toAt: atBySeq.get(g.to + 1) ?? null }));

  const result = evaluateHos({
    operatorId: DEMO_HOS_OPERATOR_ID,
    events: scenario.events,
    dutyDay: scenario.dutyDay,
    context: { ...scenario.context, at: scenario.at },
    profiles,
    chainGaps,
    at: scenario.at,
  });
  return { scenario, result, chain, chainGaps, grid: logbookGrid(result, scenario.at), profiles };
}

/** "6 h 30 min", "45 min", "0 min". Whole minutes only, as the engine counts them. */
export function formatMinutes(minutes: number | null | undefined): string {
  if (minutes == null) return "—";
  const m = Math.round(minutes);
  const h = Math.floor(m / 60);
  return h ? `${h} h${m % 60 ? ` ${m % 60} min` : ""}` : `${m} min`;
}

/** A wall-clock time in the scenario's zone (or UTC when none is designated), with the zone named. */
export function formatLocal(at: Date | null, timezone: string | null): string {
  if (!at) return "open";
  const tz = timezone ?? "UTC";
  return `${new Intl.DateTimeFormat("en-CA", { timeZone: tz, month: "short", day: "numeric", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(at)}${timezone ? "" : " UTC"}`;
}
