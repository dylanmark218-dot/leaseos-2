/**
 * Integration checkpoint 1 — the demonstration ELD ledger behind `/showcase/hos`.
 *
 * Every row here is invented, and says so in its own identifiers: refs are `DEMO-HOS-…` labels and
 * the hash values are counters, not SHA-256 of anything. That is deliberate in both directions. The
 * ledger's contract (`server/_core/eld/ledger.ts`) refuses a ref that is not a UUID v4 and recomputes
 * every hash itself, so none of these rows could be appended to `eldEvents` even by a mistake; and
 * nothing on screen can be read as a driver's record. Nothing in this file is written anywhere: the
 * showcase evaluates it in memory with the real engine and throws the answer away.
 *
 * Times are written in the demonstration terminal's local time with an explicit offset
 * (`-06:00`, Mountain Daylight Time, which is what America/Edmonton observes on these dates). The
 * duty-day arithmetic itself comes from the runtime's IANA database, never from this offset.
 *
 * Each scenario exists to put one real engine state on screen; `lookFor` says which.
 */
import type { DutyDayDesignation } from "../../../../server/_core/eld/dutyDay";
import type { LedgerEventLike } from "../../../../server/_core/eld/hosProjection";
import type { OperatingContext } from "../../../../server/_core/hos";

/** The one demonstration operator. Not a row in `operators`; the engine only compares it to each event's operator. */
export const DEMO_HOS_OPERATOR_ID = 990_001;
export const DEMO_HOS_OPERATOR_LABEL = "Demonstration driver (no operator record)";
export const DEMO_HOS_DEVICE_LABEL = "DEMO-HOS-DEVICE";

/** An event as the device would have sent it, minus everything the engine does not read. */
export type DemoLedgerEvent = LedgerEventLike & {
  deviceSequence: number;
  previousEventHash: string | null;
  eventHash: string;
};

export type HosScenarioKey =
  | "typical_day"
  | "correction"
  | "personal_conveyance"
  | "chain_gap"
  | "schedule_unknown"
  | "no_designation"
  | "no_record";

export type HosScenario = {
  key: HosScenarioKey;
  title: string;
  /** What the scenario sets up, in a sentence. */
  summary: string;
  /** Which engine behaviour to look for on screen. */
  lookFor: string;
  at: Date;
  context: Omit<OperatingContext, "at">;
  dutyDay: (DutyDayDesignation & { designationRef: string; effectiveFrom: Date }) | null;
  events: DemoLedgerEvent[];
};

/** A counter written as a 64-character hex string. Not a hash of anything; only the chain links are real. */
export const demoHash = (n: number) => n.toString(16).padStart(64, "0");

type Spec = {
  at: string;
  type: string;
  status?: LedgerEventLike["dutyStatus"];
  code?: string;
  supersedes?: string;
  /** Leave this sequence number out of the ledger, as if the device's upload never arrived. */
  missing?: boolean;
};

/** Number, link and label a day's specs into ledger rows. The chain links to the previous sequence, missing or not. */
function ledger(specs: readonly Spec[]): DemoLedgerEvent[] {
  return specs.flatMap((s, seq) => {
    if (s.missing) return [];
    return [{
      eventRef: `DEMO-HOS-E${String(seq + 1).padStart(3, "0")}`,
      deviceSequence: seq,
      operatorId: DEMO_HOS_OPERATOR_ID,
      eventType: s.type,
      eventCode: s.code ?? null,
      dutyStatus: s.status ?? null,
      eventAt: new Date(s.at),
      supersedesEventRef: s.supersedes ?? null,
      previousEventHash: seq === 0 ? null : demoHash(seq),
      eventHash: demoHash(seq + 1),
    }];
  });
}

const duty = (at: string, status: NonNullable<LedgerEventLike["dutyStatus"]>): Spec => ({ at, type: "duty_status_change", status });

/** Two finished days and the current one: enough history for the shift and cycle clocks to mean something. */
const HISTORY: Spec[] = [
  duty("2026-10-04T06:00:00-06:00", "on_duty"),
  duty("2026-10-04T06:30:00-06:00", "driving"),
  duty("2026-10-04T12:00:00-06:00", "on_duty"),
  duty("2026-10-04T13:00:00-06:00", "driving"),
  duty("2026-10-04T17:00:00-06:00", "off_duty"),
  duty("2026-10-05T06:00:00-06:00", "on_duty"),
  duty("2026-10-05T06:30:00-06:00", "driving"),
  duty("2026-10-05T11:30:00-06:00", "off_duty"),
  duty("2026-10-05T12:00:00-06:00", "driving"),
  duty("2026-10-05T16:30:00-06:00", "on_duty"),
  duty("2026-10-05T17:00:00-06:00", "off_duty"),
];

const TODAY: Spec[] = [
  duty("2026-10-06T05:30:00-06:00", "on_duty"),     // pre-trip inspection
  duty("2026-10-06T06:00:00-06:00", "driving"),     // to the lease
  duty("2026-10-06T10:30:00-06:00", "on_duty"),     // loading at the site
  duty("2026-10-06T11:30:00-06:00", "driving"),     // to the disposal facility
  duty("2026-10-06T14:00:00-06:00", "off_duty"),    // break
  duty("2026-10-06T14:30:00-06:00", "driving"),     // still driving at `at`
];

/** 16:00 in Edmonton on the current day. Fixed, so every scenario renders the same on every machine. */
const AT = new Date("2026-10-06T16:00:00-06:00");

/** Alberta-only carrier, a loaded tank truck, south of 60°N: the selector names AB_PROVINCIAL. */
const ALBERTA_CONTEXT: HosScenario["context"] = {
  carrierAuthority: "provincial", jurisdiction: "AB", crossedBoundary: false, registeredWeightKg: 30_000, latitude: 53.5,
};

const DESIGNATION: NonNullable<HosScenario["dutyDay"]> = {
  timezone: "America/Edmonton", dayStartMinutes: 0, designationRef: "DEMO-HOS-DAY-1", effectiveFrom: new Date("2026-09-01T00:00:00-06:00"),
};

export const HOS_SCENARIOS: readonly HosScenario[] = [
  {
    key: "typical_day",
    title: "A working day, schedule not yet verified",
    summary: "Pre-trip, a run to the lease, loading, a run to disposal, a break, and driving again at 16:00.",
    lookFor: "Every clock is counted, the Alberta schedule is selected, and the verdict is still UNKNOWN: the seeded figures are unverified, so no remaining time is stated.",
    at: AT, context: ALBERTA_CONTEXT, dutyDay: DESIGNATION,
    events: ledger([...HISTORY, ...TODAY]),
  },
  {
    key: "correction",
    title: "A status corrected by supersession",
    summary: "The 10:30 change was recorded as driving; the driver corrected it to on duty. The original stays on the ledger.",
    lookFor: "The original event is listed as superseded and left out of the logbook; the correction carries no status of its own; HOS_CORRECTION_APPLIED.",
    at: AT, context: ALBERTA_CONTEXT, dutyDay: DESIGNATION,
    events: ledger([
      ...HISTORY,
      TODAY[0]!, TODAY[1]!,
      duty("2026-10-06T10:30:00-06:00", "driving"),                                              // E014: the mistake
      { at: "2026-10-06T10:31:00-06:00", type: "correction", supersedes: "DEMO-HOS-E014" },      // E015: retracts E014
      duty("2026-10-06T10:30:00-06:00", "on_duty"),                                              // E016: what happened
      TODAY[3]!, TODAY[4]!, TODAY[5]!,
    ]),
  },
  {
    key: "personal_conveyance",
    title: "Personal conveyance during the break",
    summary: "The driver moved the unit to the fuel stop under personal conveyance during the 14:00 off-duty period.",
    lookFor: "The segment is reported beside the logbook and not counted as any status: no verified rule says what it counts as (HOS_SPECIAL_CATEGORY_UNMAPPED).",
    at: AT, context: ALBERTA_CONTEXT, dutyDay: DESIGNATION,
    events: ledger([
      ...HISTORY, ...TODAY.slice(0, 5),
      { at: "2026-10-06T14:05:00-06:00", type: "special_category_change", code: "personal_conveyance" },
      { at: "2026-10-06T14:20:00-06:00", type: "special_category_change", code: "none" },
      TODAY[5]!,
    ]),
  },
  {
    key: "chain_gap",
    title: "Two device events never arrived",
    summary: "The device's sequence skips two numbers around midday; the events either side link to hashes the ledger does not hold.",
    lookFor: "The gap is reported, never filled: the chain shows the missing range and an unverifiable link, and the result carries HOS_DATA_GAP.",
    at: AT, context: ALBERTA_CONTEXT, dutyDay: DESIGNATION,
    events: ledger([
      ...HISTORY, TODAY[0]!, TODAY[1]!,
      { ...TODAY[2]!, missing: true },
      { ...TODAY[3]!, missing: true },
      TODAY[4]!, TODAY[5]!,
    ]),
  },
  {
    key: "schedule_unknown",
    title: "Operating authority not established",
    summary: "The same day, with the carrier's operating authority and jurisdiction left out of the context.",
    lookFor: "The selector stops at the first rung it cannot establish and names it; it does not fall through to the most common schedule (HOS_PROFILE_UNKNOWN).",
    at: AT, context: { registeredWeightKg: 30_000, latitude: 53.5 }, dutyDay: DESIGNATION,
    events: ledger([...HISTORY, ...TODAY]),
  },
  {
    key: "no_designation",
    title: "No duty day designated",
    summary: "The same day for an operator whose home-terminal zone and day start are not on record.",
    lookFor: "Rolling 24-hour clocks only; the designated-day panel is empty and the result says so (HOS_TIMEZONE_UNKNOWN), rather than assuming UTC or the server's zone.",
    at: AT, context: ALBERTA_CONTEXT, dutyDay: null,
    events: ledger([...HISTORY, ...TODAY]),
  },
  {
    key: "no_record",
    title: "Nothing on the ledger",
    summary: "An operator with no duty-status events in the window.",
    lookFor: "No status is invented for the gap: the logbook is empty and the engine makes no determination (HOS_NO_DUTY_RECORD).",
    at: AT, context: ALBERTA_CONTEXT, dutyDay: DESIGNATION,
    events: [],
  },
];

export const scenarioByKey = (key: HosScenarioKey): HosScenario => HOS_SCENARIOS.find(s => s.key === key)!;
