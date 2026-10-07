/**
 * Integration checkpoint 1 — the HOS/ELD logbook showcase, as a screen.
 *
 * Presentational: everything it draws arrives in props, so the accessibility suite and the jsdom
 * tests render it without a server. The container (`HosLogbookWorkspace.tsx`) runs the real engine
 * over a demonstration ledger and asks the server, read-only, which schedules are on record.
 *
 * Two kinds of panel, and each says which it is on its face (`SourcedPanel`): the engine's answer
 * over invented events — a demonstration, however real the engine — and the one server read, which
 * is records only when the server returned rows to a caller it authorized.
 */
import type { ReactNode } from "react";
import { SourcedPanel } from "../SourcedPanel";
import { demonstration, fromQuery, type PanelSource } from "../panelSource";
import { DEMO_HOS_DEVICE_LABEL, DEMO_HOS_OPERATOR_LABEL, type HosScenario, type HosScenarioKey } from "./hosDemoLedger";
import { LOGBOOK_ROWS, formatLocal, formatMinutes, type HosShowcaseModel, type LogbookGrid } from "./hosShowcaseModel";
import type { DutyStatus } from "../../../../server/_core/hos";

/** What `hos.profileList` gave this browser: nothing yet, a refusal, or the server's summary. */
export type SchedulesOnRecord =
  | { kind: "loading" }
  | { kind: "refused"; message: string }
  | { kind: "loaded"; profiles: { profileKey: string; label: string; verificationStatus: string; limitCount: number; verifiedLimits: number }[]; verified: number; unverified: number };

export type HosLogbookViewProps = {
  scenarios: readonly HosScenario[];
  selected: HosScenarioKey;
  onSelect: (key: HosScenarioKey) => void;
  model: HosShowcaseModel;
  schedules: SchedulesOnRecord;
};

export const ENGINE_SOURCE: PanelSource = demonstration(
  "the real HOS engine (evaluateHos) run in this browser over a demonstration ledger — nothing was read from or written to any operational table",
);

const STATUS_FILL: Record<DutyStatus, string> = {
  off_duty: "#64748b", sleeper_berth: "#4f46e5", driving: "#047857", on_duty: "#b45309",
};
const STATUS_LABEL = Object.fromEntries(LOGBOOK_ROWS.map(r => [r.status, r.label])) as Record<DutyStatus, string>;

const VERDICT_TEXT: Record<HosShowcaseModel["result"]["verdict"], { label: string; tone: string }> = {
  within: { label: "Within every determinable limit", tone: "bg-emerald-100 text-emerald-900" },
  exceeded: { label: "A verified limit is exceeded", tone: "bg-red-100 text-red-900" },
  unknown: { label: "UNKNOWN — no compliance answer", tone: "bg-amber-100 text-amber-900" },
};

function Fact({ term, children }: { term: string; children: ReactNode }) {
  return (
    <div className="flex justify-between gap-3 border-b border-dashed py-1 text-sm last:border-0">
      <dt className="text-slate-700">{term}</dt>
      <dd className="text-right font-medium tabular-nums">{children}</dd>
    </div>
  );
}

function Codes({ codes }: { codes: readonly string[] }) {
  return (
    <ul aria-label="Reason codes" className="flex flex-wrap gap-1">
      {codes.map(c => <li key={c} className="rounded bg-slate-100 px-2 py-0.5 font-mono text-xs text-slate-800">{c}</li>)}
    </ul>
  );
}

/** A paper log's four rows over the window, drawn from the engine's projection and nothing else. */
export function LogbookGridView({ grid }: { grid: LogbookGrid }) {
  const hours = Math.ceil(grid.lengthMinutes / 60);
  const ticks = Array.from({ length: Math.floor(hours / 2) + 1 }, (_, i) => i * 120).filter(m => m <= grid.lengthMinutes);
  const tickLabel = (m: number) => new Intl.DateTimeFormat("en-CA", { timeZone: grid.timezone ?? "UTC", hour: "2-digit", hourCycle: "h23" }).format(new Date(grid.from.getTime() + m * 60_000));
  const summary = grid.segments.length
    ? LOGBOOK_ROWS.map(r => `${r.label} ${formatMinutes(grid.totals[r.status])}`).join(", ")
    : "No duty status is on record in this window";
  return (
    <figure className="space-y-1">
      <figcaption className="text-xs text-slate-700">
        {grid.basis === "designated"
          ? `Designated duty day, ${formatLocal(grid.from, grid.timezone)} to ${formatLocal(grid.to, grid.timezone)} (${grid.timezone}, ${formatMinutes(grid.lengthMinutes)})`
          : `No duty day is designated: the 24 hours before ${formatLocal(grid.to, null)}, in UTC`}
        . Counted up to {formatLocal(new Date(grid.from.getTime() + grid.nowMinute * 60_000), grid.timezone)}; nothing after it is drawn.
      </figcaption>
      <div role="img" aria-label={`Logbook grid: ${summary}`} className="grid grid-cols-[5.5rem_1fr_3.75rem] items-center gap-x-2 text-xs sm:grid-cols-[7.5rem_1fr_4.5rem]">
        <span aria-hidden="true" />
        <div aria-hidden="true" className="relative h-4">
          {/* Every two hours where there is room; every six on a phone, where two-hourly labels collide. */}
          {ticks.map(m => (
            <span key={m} className={`absolute -translate-x-1/2 text-[10px] text-slate-700 ${m % 360 === 0 ? "" : "hidden sm:inline"}`} style={{ left: `${(m / grid.lengthMinutes) * 100}%` }}>{tickLabel(m)}</span>
          ))}
        </div>
        <span aria-hidden="true" className="text-right text-slate-700">Total</span>
        {LOGBOOK_ROWS.map(row => (
          <div key={row.status} className="contents" data-testid={`logbook-row-${row.status}`}>
            <span aria-hidden="true" className="truncate">{row.label}</span>
            <svg aria-hidden="true" viewBox={`0 0 ${grid.lengthMinutes} 10`} preserveAspectRatio="none" className="h-5 w-full rounded-sm bg-slate-50">
              {ticks.map(m => <line key={m} x1={m} x2={m} y1={0} y2={10} stroke="#cbd5e1" strokeWidth={1} vectorEffect="non-scaling-stroke" />)}
              <rect x={grid.nowMinute} y={0} width={Math.max(0, grid.lengthMinutes - grid.nowMinute)} height={10} fill="#e2e8f0" />
              {grid.segments.filter(s => s.status === row.status).map(s => (
                <rect key={`${s.eventRef}-${s.startMinute}`} data-event-ref={s.eventRef} x={s.startMinute} y={1.5} width={s.endMinute - s.startMinute} height={7} fill={STATUS_FILL[row.status]} />
              ))}
            </svg>
            <span aria-hidden="true" className="text-right tabular-nums">{formatMinutes(grid.totals[row.status])}</span>
          </div>
        ))}
      </div>
    </figure>
  );
}

export function HosLogbookView({ scenarios, selected, onSelect, model, schedules }: HosLogbookViewProps) {
  const { scenario, result, chain, chainGaps, grid } = model;
  const tz = grid.timezone;
  const verdict = VERDICT_TEXT[result.verdict];
  const linkState = new Map(chain.links.map(l => [l.eventRef, l.state] as const));
  const superseded = new Set(result.projection.supersededEventRefs);
  const inLog = new Set(result.projection.entryEventRefs);
  const selection = result.selection;
  const profile = selection.outcome === "selected" ? selection.profile : null;
  const schedulesSource: PanelSource =
    schedules.kind === "loaded" ? fromQuery("hos.profileList", schedules.profiles, { whenEmpty: "hos.profileList returned no schedules — none are seeded on this database" })
    : schedules.kind === "refused" ? demonstration(`hos.profileList was refused by the server (${schedules.message}); nothing here is a record`)
    : demonstration("waiting for hos.profileList; nothing here is a record yet");

  return (
    <main className="mx-auto max-w-6xl space-y-4 p-4">
      <header className="space-y-1">
        <h1 className="text-2xl font-semibold">Hours of service and ELD logbook</h1>
        <p className="text-sm text-slate-700">
          {DEMO_HOS_OPERATOR_LABEL}, device {DEMO_HOS_DEVICE_LABEL}. Every event on this page is invented; the engine that judges them is the one
          the server runs for <code>eld.hosStatus</code>, unchanged.
        </p>
      </header>

      <nav aria-label="Demonstration scenarios">
        <ul className="flex flex-wrap gap-2">
          {scenarios.map(s => (
            <li key={s.key}>
              <button type="button" aria-pressed={s.key === selected} onClick={() => onSelect(s.key)}
                className={`rounded border px-3 py-1 text-sm ${s.key === selected ? "border-slate-900 bg-slate-900 text-white" : "border-slate-300 bg-white text-slate-900"}`}>
                {s.title}
              </button>
            </li>
          ))}
        </ul>
      </nav>

      <section aria-labelledby="scenario-heading" className="rounded border border-slate-300 bg-slate-50 p-3 text-sm">
        <h2 id="scenario-heading" className="font-medium">{scenario.title}</h2>
        <p>{scenario.summary}</p>
        <p className="mt-1"><strong>Look for:</strong> {scenario.lookFor}</p>
      </section>

      <SourcedPanel title="Logbook" source={ENGINE_SOURCE}>
        <LogbookGridView grid={grid} />
        {result.projection.specialCategories.length > 0 && (
          <p className="mt-2 text-sm">
            Reported beside the log, not counted as any status:{" "}
            {result.projection.specialCategories.map(s => `${s.category.replace(/_/g, " ")} ${formatLocal(s.startedAt, tz)}–${formatLocal(s.endedAt, tz)}`).join("; ")}.
          </p>
        )}
      </SourcedPanel>

      <div className="grid gap-4 md:grid-cols-2">
        <SourcedPanel title="Determination" source={ENGINE_SOURCE}>
          <p className={`inline-block rounded px-2 py-1 text-sm font-semibold ${verdict.tone}`} data-testid="hos-verdict">{verdict.label}</p>
          <p className="mt-2 text-sm">{result.explanation}</p>
          <dl className="mt-2">
            <Fact term="Schedule">{profile ? `${profile.profileKey} (${profile.verificationStatus})` : `none selected — ${selection.outcome}`}</Fact>
            <Fact term="Current status">{result.currentStatus ? `${STATUS_LABEL[result.currentStatus]} for ${formatMinutes(result.timeInCurrentStatusMinutes)}` : "none on record"}</Fact>
            <Fact term="Driving time remaining">{formatMinutes(result.remaining.drivingMinutes)}</Fact>
            <Fact term="Engine">{result.engineVersion}, mechanics {result.mechanicsKey}</Fact>
          </dl>
          {selection.outcome === "unknown" && selection.missing.length > 0 && (
            <div className="mt-2 text-sm">
              <h3 className="font-medium">What the schedule selector could not establish</h3>
              <ul className="list-disc pl-5">{selection.missing.map(m => <li key={m}>{m}</li>)}</ul>
            </div>
          )}
          {result.unknowns.length > 0 && (
            <details className="mt-2 text-sm">
              <summary>{result.unknowns.length} limit(s) the engine will not state</summary>
              <ul className="list-disc pl-5">{result.unknowns.map(u => <li key={`${u.limitKey}-${u.code}`}><code>{u.code}</code> — {u.explanation}</li>)}</ul>
            </details>
          )}
          <div className="mt-2"><Codes codes={result.reasonCodes} /></div>
        </SourcedPanel>

        <SourcedPanel title="Clocks" source={ENGINE_SOURCE}>
          <dl>
            <Fact term="Driving, rolling 24 h">{formatMinutes(result.clocks.dailyDriveMinutes)}</Fact>
            <Fact term="On duty, rolling 24 h">{formatMinutes(result.clocks.dailyOnDutyMinutes)}</Fact>
            <Fact term="Driving this shift">{formatMinutes(result.clocks.shiftDriveMinutes)}</Fact>
            <Fact term="Shift elapsed">{formatMinutes(result.clocks.shiftElapsedMinutes)}</Fact>
            <Fact term="Continuous driving">{formatMinutes(result.clocks.continuousDriveMinutes)}</Fact>
            <Fact term="On duty, cycle 1 window">{formatMinutes(result.clocks.cycle1OnDutyMinutes)}</Fact>
          </dl>
          <h3 className="mt-3 text-sm font-medium">Designated duty day</h3>
          {result.dutyDay ? (
            <dl>
              <Fact term="Day">{result.dutyDay.window.localDate} ({result.dutyDay.window.timezone}, {result.dutyDay.window.tzVersion ? `IANA tz ${result.dutyDay.window.tzVersion}` : "IANA tz version not reported by this runtime"})</Fact>
              <Fact term="Driving">{formatMinutes(result.dutyDay.drivingMinutes)}</Fact>
              <Fact term="On duty incl. driving">{formatMinutes(result.dutyDay.onDutyMinutes)}</Fact>
              <Fact term="Off duty">{formatMinutes(result.dutyDay.offDutyMinutes)}</Fact>
              <Fact term="Unrecorded">{formatMinutes(result.dutyDay.unrecordedMinutes)}</Fact>
            </dl>
          ) : (
            <p className="text-sm">No duty day is designated for this operator, so no day is assumed: the clocks above are rolling windows.</p>
          )}
        </SourcedPanel>
      </div>

      <SourcedPanel title="Ledger and device chain" source={ENGINE_SOURCE}>
        <p className="mb-2 text-sm">
          {chain.eventCount} event(s) on the ledger, {chain.verifiedLinks} hash link(s) verified
          {chainGaps.length ? `; missing sequence ${chainGaps.map(g => g.fromSequence === g.toSequence ? `${g.fromSequence}` : `${g.fromSequence}–${g.toSequence}`).join(", ")}, reported and not filled` : ""}
          {result.projection.supersededEventRefs.length ? `; superseded and left out of the log: ${result.projection.supersededEventRefs.join(", ")}` : ""}.
        </p>
        {scenario.events.length ? (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <caption className="sr-only">Every demonstration event, with how the engine used it</caption>
              <thead><tr><th scope="col">Seq</th><th scope="col">Event</th><th scope="col">Type</th><th scope="col">Status or code</th><th scope="col">Time</th><th scope="col">Chain link</th><th scope="col">In the log</th></tr></thead>
              <tbody>
                {scenario.events.map(e => (
                  <tr key={e.eventRef} className="border-t">
                    <td className="tabular-nums">{e.deviceSequence}</td>
                    <td className="font-mono">{e.eventRef}</td>
                    <td>{e.eventType.replace(/_/g, " ")}</td>
                    <td>{e.dutyStatus ? STATUS_LABEL[e.dutyStatus] : e.supersedesEventRef ? `retracts ${e.supersedesEventRef}` : (e.eventCode ?? "—").replace(/_/g, " ")}</td>
                    <td>{formatLocal(e.eventAt, tz)}</td>
                    <td>{(linkState.get(e.eventRef) ?? "—").replace(/_/g, " ")}</td>
                    <td>{superseded.has(e.eventRef) ? "superseded" : inLog.has(e.eventRef) ? "yes" : "no status"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <p className="text-sm">The ledger holds nothing for this operator in the window.</p>
        )}
      </SourcedPanel>

      <div className="grid gap-4 md:grid-cols-2">
        <SourcedPanel title="Schedule the engine judged against" source={demonstration("the server's bundled seed schedules (server/_core/hosRuleSeeds.ts), unverified as seeded — not this database's rows")}>
          {profile ? (
            <>
              <p className="text-sm">{profile.label}. Source: {profile.sourceCitation}.</p>
              <ul className="mt-1 text-sm">
                {profile.limits.map(l => <li key={l.limitKey}><code>{l.limitKey}</code> — {l.verificationStatus}{l.verificationStatus === "verified" ? `, ${formatMinutes(l.value)}` : ", figure withheld"}</li>)}
              </ul>
            </>
          ) : (
            <p className="text-sm">No schedule was selected, so no figure is in play.</p>
          )}
        </SourcedPanel>

        <SourcedPanel title="Schedules on record in this database" source={schedulesSource}>
          {schedules.kind === "loading" && <p className="text-sm">Asking the server…</p>}
          {schedules.kind === "refused" && (
            <p role="alert" className="text-sm">The server refused this read. Sign in with a role that holds <code>hos.profileList</code> to see this database's schedules; the showcase asks for nothing else.</p>
          )}
          {schedules.kind === "loaded" && (
            schedules.profiles.length ? (
              <>
                <p className="text-sm">{schedules.verified} verified, {schedules.unverified} unverified.</p>
                <ul className="mt-1 text-sm">
                  {schedules.profiles.map(p => <li key={p.profileKey}><code>{p.profileKey}</code> — {p.verificationStatus}, {p.verifiedLimits}/{p.limitCount} figures verified</li>)}
                </ul>
              </>
            ) : <p className="text-sm">No schedules are seeded on this database.</p>
          )}
        </SourcedPanel>
      </div>
    </main>
  );
}
