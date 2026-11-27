/**
 * The dispatcher's qualification panel: the assigned driver's requirements for this job as ticks
 * and crosses, and the operator findings, from `driverPortfolio.operatorReadiness` — which is
 * `composeReadiness()`'s verdict, summarized. Restricted by design: no certificate numbers, no
 * documents, no history, nothing private; the full portfolio is Safety's screen. This panel adds no
 * second decision: the verdict shown is dispatch readiness's own.
 */
import type { OperatorReadiness } from "../wallet/walletTypes";

export type QualificationPanelState =
  | { kind: "no_subject" }
  | { kind: "loading" }
  | { kind: "loaded"; data: OperatorReadiness }
  | { kind: "unauthorized" }
  | { kind: "failed"; message: string };

export type OperatorQualificationViewProps = {
  operatorName: string | null;
  state: QualificationPanelState;
  onRefresh: () => void;
  refreshing: boolean;
};

const VERDICT: Record<string, { label: string; box: string; mark: string }> = {
  eligible: { label: "Eligible for this job", box: "border-emerald-700 bg-emerald-50 text-emerald-900", mark: "✓" },
  eligible_review: { label: "Eligible, with items to review", box: "border-amber-700 bg-amber-50 text-amber-900", mark: "!" },
  unknown: { label: "Not established", box: "border-slate-500 bg-slate-50 text-slate-900", mark: "?" },
  blocked: { label: "Blocked", box: "border-red-700 bg-red-50 text-red-900", mark: "×" },
};
const verdictOf = (v: string) => VERDICT[v] ?? { label: v.replace(/_/g, " "), box: "border-slate-500 bg-slate-50 text-slate-900", mark: "?" };

export function OperatorQualificationView(p: OperatorQualificationViewProps) {
  return (
    <section aria-labelledby="qualification-heading" className="space-y-2 rounded border border-slate-300 p-3 text-sm" data-testid="qualification-panel">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 id="qualification-heading" className="font-semibold">Driver qualifications{p.operatorName ? ` — ${p.operatorName}` : ""}</h2>
        <button type="button" onClick={p.onRefresh} disabled={p.refreshing} className="rounded border border-slate-700 px-2 py-0.5 text-xs disabled:opacity-60">{p.refreshing ? "Checking…" : "Check again"}</button>
      </div>
      <Body state={p.state} />
    </section>
  );
}

function Body({ state }: { state: QualificationPanelState }) {
  switch (state.kind) {
    case "no_subject": return <p className="text-slate-700">No driver is assigned to this job yet.</p>;
    case "loading": return <p role="status" className="text-slate-700">Checking the driver against this job…</p>;
    case "unauthorized": return <p role="status" className="text-slate-700">Your login does not hold the permission for this check; the server refused it.</p>;
    case "failed": return <p role="alert" className="rounded border border-red-700 bg-red-50 p-2 text-red-900">The check could not be made: {state.message}. A check that failed is not a driver who is clear.</p>;
    case "loaded": {
      const d = state.data;
      const v = verdictOf(d.verdict);
      return (
        <>
          <p className={`rounded border p-2 font-medium ${v.box}`} data-testid="qualification-verdict" data-verdict={d.verdict}><span aria-hidden="true" className="mr-1">{v.mark}</span>Job verdict: {v.label}</p>
          <p className="text-xs text-slate-700">The verdict is dispatch readiness's for the whole job — the unit, trailer and route as well as the driver. The lines below are the driver's part.</p>
          {d.explanation && <p className="text-xs text-slate-700">{d.explanation}</p>}
          <ul className="space-y-1" aria-label="Driver requirements for this job">
            <li className="flex justify-between gap-2"><span>Licence class</span><span>{d.licence.ok ? "✓ OK" : `× ${d.licence.reason ?? "Not satisfied"}`}</span></li>
            {d.requirements.map(r => (
              <li key={r.label} className="flex flex-wrap justify-between gap-2">
                <span>{r.label}{r.mandatory ? "" : " (informational)"}</span>
                <span>{r.ok ? `✓ OK${r.expiresOn ? ` · expires ${r.expiresOn}` : ""}` : `× ${r.reason ?? r.state.replace(/_/g, " ")}`}</span>
              </li>
            ))}
          </ul>
          {d.operatorFindings.length > 0 && (
            <ul className="space-y-1" aria-label="Operator findings">
              {d.operatorFindings.map(f => <li key={f.code} className="text-xs">{f.severity === "blocking" ? "×" : "!"} {f.label}{f.overridable ? " — a manager may override" : " — no override"}</li>)}
            </ul>
          )}
          <p className="text-xs text-slate-700">Checked {new Date(d.evaluatedAt).toISOString().slice(0, 16).replace("T", " ")} UTC. Certificate numbers and documents are not shown here.</p>
        </>
      );
    }
  }
}
