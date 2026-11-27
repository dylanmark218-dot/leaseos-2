/**
 * Developer Directory — backend coverage: how many of each router's procedures a real screen calls.
 *
 * Every number arrives from `/__dev/api/coverage`, measured from the code on request. Showcase-only
 * calls are shown beside real screens, never added to them. A router with no screen shows the decision
 * recorded for it, or "undecided" — never a guess that it is headless.
 *
 * DEVELOPMENT ONLY — rendered by `./DevDirectoryView.tsx`.
 */
import { useState } from "react";
import { Badge } from "@/components/ui/badge";
import type { CoverageReport, RouterState } from "../../../server/_core/devDirectory/coverage";

const STATE_LABEL: Record<RouterState, string> = {
  has_screen: "has a screen",
  needs_screen: "needs screen",
  headless_by_design: "headless by design",
  undecided: "undecided",
};
const STATE_TONE: Record<RouterState, string> = {
  has_screen: "border-emerald-300 bg-emerald-50 text-emerald-900",
  needs_screen: "border-orange-400 bg-orange-50 text-orange-900",
  headless_by_design: "border-slate-300 bg-slate-50 text-slate-800",
  undecided: "border-amber-300 bg-amber-50 text-amber-900",
};
const FILTERS: ("all" | RouterState)[] = ["all", "has_screen", "needs_screen", "headless_by_design", "undecided"];

export const percent = (n: number, of: number) => (of === 0 ? "0%" : `${Math.round((n / of) * 100)}%`);

export function BackendCoverageView({ coverage, error }: { coverage: CoverageReport | null; error: string | null }) {
  const [filter, setFilter] = useState<"all" | RouterState>("all");
  if (error) return <p role="alert" className="text-sm text-red-800">The coverage report did not load: {error}</p>;
  if (!coverage) return null;
  const t = coverage.totals;
  const rows = coverage.routers.filter(r => filter === "all" || r.state === filter);

  return (
    <section aria-label="Backend coverage" className="space-y-3" data-testid="backend-coverage">
      <h2 className="text-lg font-semibold">Backend coverage</h2>
      <div className="grid gap-3 text-sm sm:grid-cols-4">
        <div className="min-w-0 rounded-lg border p-3"><div className="text-xs text-muted-foreground">Called from a real screen</div><div className="text-xl font-semibold" data-testid="coverage-screen">{t.screen} of {t.procedures} · {percent(t.screen, t.procedures)}</div></div>
        <div className="min-w-0 rounded-lg border p-3"><div className="text-xs text-muted-foreground">Showcase only — not counted as built</div><div className="text-xl font-semibold" data-testid="coverage-showcase">{t.showcaseOnly}</div></div>
        <div className="min-w-0 rounded-lg border p-3"><div className="text-xs text-muted-foreground">In client code no route mounts</div><div className="text-xl font-semibold">{t.unrouted}</div></div>
        <div className="min-w-0 rounded-lg border p-3"><div className="text-xs text-muted-foreground">Called nowhere</div><div className="text-xl font-semibold">{t.none}</div></div>
      </div>

      <div className="flex flex-wrap gap-2" role="group" aria-label="Filter routers by state">
        {FILTERS.map(f => (
          <button key={f} type="button" aria-pressed={filter === f} onClick={() => setFilter(f)}
            className={`rounded-full border px-3 py-1 text-xs ${filter === f ? "bg-accent font-medium" : ""}`}>
            {f === "all" ? `all ${t.routers}` : `${STATE_LABEL[f]} ${coverage.byState[f]}`}
          </button>
        ))}
      </div>

      <div className="overflow-x-auto rounded-lg border">
        <table className="w-full text-sm" data-testid="coverage-table">
          <thead className="bg-muted text-left text-xs">
            <tr><th className="px-3 py-2">Router</th><th className="px-3 py-2">State</th><th className="px-3 py-2">Real screen</th><th className="px-3 py-2">Showcase only</th><th className="px-3 py-2">Not called</th></tr>
          </thead>
          <tbody className="divide-y">
            {rows.map(r => (
              <tr key={r.router}>
                <td className="px-3 py-1.5 font-mono text-xs">{r.router}{r.note && <span className="block font-sans text-muted-foreground">{r.note}</span>}</td>
                <td className="px-3 py-1.5"><Badge variant="outline" className={STATE_TONE[r.state]}>{STATE_LABEL[r.state]}</Badge></td>
                <td className="px-3 py-1.5 text-xs">{r.screen} / {r.total}</td>
                <td className="px-3 py-1.5 text-xs">{r.showcaseOnly || "—"}</td>
                <td className="px-3 py-1.5 text-xs">{r.none + r.unrouted}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <details className="text-xs text-muted-foreground">
        <summary className="cursor-pointer">How this is measured</summary>
        <ul className="mt-1 list-disc pl-5">{coverage.caveats.map(c => <li key={c}>{c}</li>)}</ul>
      </details>
    </section>
  );
}
