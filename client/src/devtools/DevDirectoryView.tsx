/**
 * Developer Directory — the rendering. Pure: everything it shows arrives in props, so the jsdom
 * suite can drive it with a fixture and no server.
 *
 * DEVELOPMENT ONLY. Mounted by `./DevDirectory.tsx` at `/dev`, which App.tsx registers inside
 * `import.meta.env.DEV`; a production build contains neither file.
 */
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import type { DirectoryReport, DirectoryRoute } from "../../../server/_core/devDirectory";
import type { EnvVariable } from "../../../server/_core/devDirectory/envPresence";
import type { CoverageReport } from "../../../server/_core/devDirectory/coverage";
import { BackendCoverageView } from "./BackendCoverageView";

export type EnvReport = { variables: EnvVariable[]; note: string };

export type DevDirectoryViewProps = {
  report: DirectoryReport | null;
  env: EnvReport | null;
  loading: boolean;
  error: string | null;
  envError: string | null;
  origin: string;
  query: string;
  onQuery: (q: string) => void;
  module: string;
  onModule: (m: string) => void;
  selectedKey: string | null;
  onSelect: (key: string | null) => void;
  onReload: () => void;
  /** Backend coverage (`/__dev/api/coverage`); optional so a caller without it renders the rest. */
  coverage?: CoverageReport | null;
  coverageError?: string | null;
};

/** A path a browser can open as written: no `:param`, no `*` wildcard, no optional segment. */
export const isOpenable = (path: string | null): path is string => path !== null && !/[:*?]/.test(path);

export function accessSummary(r: DirectoryRoute): string {
  const s = r.summary;
  if (r.kind === "redirect") return "redirect";
  if (s.total === 0) return "no calls found";
  const parts = [`${s.gated} gated`];
  if (s.ungated) parts.push(`${s.ungated} ungated (${s.ungatedKinds.join(", ")})`);
  if (s.unknown) parts.push(`${s.unknown} unknown`);
  if (s.notInRouter) parts.push(`${s.notInRouter} not in router`);
  return parts.join(" · ");
}

export function matches(r: DirectoryRoute, query: string, module: string): boolean {
  if (module !== "all" && r.module !== module) return false;
  const q = query.trim().toLowerCase();
  if (!q) return true;
  return [r.key, r.title, r.module, r.preview.label, ...r.components.map(c => c.name)].some(v => v.toLowerCase().includes(q));
}

const PREVIEW_TONE: Record<string, string> = {
  showcase: "border-amber-300 bg-amber-50 text-amber-900",
  "needs sign-in": "border-sky-300 bg-sky-50 text-sky-900",
  "external credential": "border-violet-300 bg-violet-50 text-violet-900",
  "development only": "border-emerald-300 bg-emerald-50 text-emerald-900",
};
function PreviewBadge({ label }: { label: string }) {
  return <Badge variant="outline" className={PREVIEW_TONE[label] ?? ""}>{label}</Badge>;
}

/** Whether the route is in the production bundle. Demonstration data that ships is called out, not left to be discovered. */
function ProductionBadge({ r }: { r: DirectoryRoute }) {
  if (!r.shipsInProduction) return <Badge variant="secondary">dev build only</Badge>;
  return r.preview.label === "showcase"
    ? <Badge variant="outline" className="border-orange-400 bg-orange-50 text-orange-900">demo · ships in production</Badge>
    : <Badge variant="outline" className="text-muted-foreground">ships in production</Badge>;
}

function Details({ r, origin }: { r: DirectoryRoute; origin: string }) {
  const testCommand = r.relatedTests.length ? `pnpm exec vitest run ${r.relatedTests.join(" ")}` : null;
  return (
    <section aria-label={`Details for ${r.key}`} data-testid="route-details" className="space-y-4 rounded-lg border bg-card p-4 text-sm">
      <header className="space-y-1">
        <h2 className="text-base font-semibold break-words">{r.title}</h2>
        <p className="font-mono text-xs break-all">{r.key}</p>
        <p className="text-xs text-muted-foreground">client/src/App.tsx:{r.line} · {r.module}</p>
        {r.note && <p className="text-xs">{r.note}</p>}
      </header>

      <div className="space-y-1">
        <div className="flex flex-wrap items-center gap-2"><PreviewBadge label={r.preview.label} /><ProductionBadge r={r} /></div>
        <p className="text-xs text-muted-foreground">{r.preview.reason}</p>
        {isOpenable(r.path)
          ? <a className="text-xs underline" href={r.path} target="_blank" rel="noreferrer">Open {origin}{r.path}</a>
          : r.kind !== "not_found" && <p className="text-xs text-muted-foreground">Needs a parameter value to open; substitute one for each <code>:name</code>.</p>}
      </div>

      <div>
        <h3 className="font-medium">Mounts</h3>
        <ul className="mt-1 space-y-0.5 font-mono text-xs">
          {r.components.map(c => <li key={c.name} className="break-all">{c.name} <span className="text-muted-foreground">{c.file ?? "(declared in App.tsx)"}</span></li>)}
          {r.redirectTo && <li>→ {r.redirectTo}</li>}
        </ul>
      </div>

      <div>
        <h3 className="font-medium">Server calls found ({r.calls.length}, {r.filesScanned} files read)</h3>
        {r.calls.length === 0
          ? <p className="mt-1 text-xs text-muted-foreground">None found in this screen's import graph.</p>
          : (
            <ul className="mt-1 max-h-72 space-y-1 overflow-auto text-xs" data-testid="call-list">
              {r.calls.map(c => (
                <li key={`${c.op} ${c.path}`} className="rounded border px-2 py-1">
                  <span className="font-mono break-all">{c.path}</span> <span className="text-muted-foreground">{c.op}{c.via !== "react" ? ` via ${c.via}` : ""}</span>
                  <div className={c.access.status === "resolved" ? (c.access.class === "gated" ? "text-emerald-700" : "text-amber-700") : "text-muted-foreground"}>
                    {c.access.status === "resolved"
                      ? `${c.access.class}: ${c.access.kind}${c.access.wrappedBy.length ? ` inside ${c.access.wrappedBy.join("(")}(…)` : ""} (${c.access.site.file}:${c.access.site.line})`
                      : `${c.access.status === "unknown" ? "unknown" : "not in router"}: ${c.access.reason}`}
                  </div>
                </li>
              ))}
            </ul>
          )}
      </div>

      <div>
        <h3 className="font-medium">Related tests ({r.relatedTests.length})</h3>
        <p className="text-xs text-muted-foreground">Files that mention this screen's source. Not run by this page.</p>
        {testCommand && <pre className="mt-1 overflow-x-auto rounded bg-muted p-2 text-xs" data-testid="test-command">{testCommand}</pre>}
      </div>
    </section>
  );
}

export function DevDirectoryView(p: DevDirectoryViewProps) {
  const routes = p.report?.routes.filter(r => matches(r, p.query, p.module)) ?? [];
  const selected = p.report?.routes.find(r => r.key === p.selectedKey) ?? null;

  return (
    <main data-testid="leaseos-dev-directory" className="mx-auto max-w-7xl space-y-6 px-4 py-6">
      <header className="space-y-2">
        <div className="flex flex-wrap items-center gap-2">
          <h1 className="text-2xl font-semibold">Developer Directory</h1>
          <Badge variant="secondary">development build only</Badge>
        </div>
        <p className="max-w-3xl text-sm text-muted-foreground">
          Every route in <code>client/src/App.tsx</code>, what it mounts, the server calls found in its screen, and how the server
          guards each one — read from this checkout's source. Nothing here signs anyone in or bypasses a check.
        </p>
      </header>

      {p.error && (
        <div role="alert" className="rounded-lg border border-red-300 bg-red-50 p-4 text-sm text-red-900">
          <p className="font-medium">The route report did not load: {p.error}</p>
          <p className="mt-1">It comes from <code>/__dev/api/routes</code>, which only the development server registers (<code>server/_core/dev.ts</code>) and which answers loopback only.
            Run <code>pnpm dev</code> and open this page at <code>http://localhost:&lt;port&gt;/dev</code> on the same machine.</p>
          <Button className="mt-2" size="sm" variant="outline" onClick={p.onReload}>Retry</Button>
        </div>
      )}
      {p.loading && !p.report && <p className="text-sm text-muted-foreground" role="status">Reading the checkout…</p>}

      {p.report && (
        <>
          <section aria-label="Environments" className="grid gap-3 text-sm sm:grid-cols-3">
            <div className="min-w-0 rounded-lg border p-3"><div className="text-xs text-muted-foreground">Local</div><div className="font-mono break-all">{p.origin}</div></div>
            <div className="rounded-lg border p-3"><div className="text-xs text-muted-foreground">Staging</div><div>Not recorded in this checkout</div></div>
            <div className="rounded-lg border p-3">
              <div className="text-xs text-muted-foreground">Production</div>
              <div>Not recorded in this checkout</div>
              <div className="text-xs text-muted-foreground">LEASEOS_PUBLIC_URL {p.report.deployments.publicUrlConfigured ? "is set" : "is not set"}</div>
            </div>
          </section>

          <details className="rounded-lg border p-3 text-sm">
            <summary className="cursor-pointer font-medium">What this page can and cannot tell you</summary>
            <ul className="mt-2 list-disc space-y-1 pl-5 text-muted-foreground">{p.report.caveats.map(c => <li key={c}>{c}</li>)}</ul>
            <p className="mt-2 text-xs text-muted-foreground">Coverage: the static walk traced {p.report.coverage.resolved} of {p.report.coverage.routerProcedures} router procedures to a builder ({p.report.coverage.unresolved} reached but untraced, {p.report.coverage.notReached} not reached).</p>
          </details>

          <section aria-label="Routes" className="space-y-3">
            <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
              <Input aria-label="Search routes" placeholder="Search path, title, module, component…" value={p.query} onChange={e => p.onQuery(e.target.value)} className="sm:max-w-sm" />
              <select aria-label="Module" value={p.module} onChange={e => p.onModule(e.target.value)} className="h-9 rounded-md border bg-background px-2 text-sm">
                <option value="all">All modules</option>
                {[...p.report.modules, "Unannotated"].map(m => <option key={m} value={m}>{m}</option>)}
              </select>
              <span className="text-xs text-muted-foreground" data-testid="route-count">{routes.length} of {p.report.routes.length} routes</span>
            </div>

            <div className="grid gap-4 lg:grid-cols-5">
              <div className="min-w-0 lg:col-span-3">
                {routes.length === 0
                  ? <p className="rounded-lg border p-4 text-sm text-muted-foreground" data-testid="empty-state">No route matches “{p.query}”{p.module !== "all" ? ` in ${p.module}` : ""}. Clear the search or choose All modules.</p>
                  : (
                    <ul className="divide-y rounded-lg border" data-testid="route-list">
                      {routes.map(r => (
                        <li key={`${r.key}:${r.line}`}>
                          <button
                            type="button"
                            onClick={() => p.onSelect(r.key === p.selectedKey ? null : r.key)}
                            aria-pressed={r.key === p.selectedKey}
                            className={`flex w-full flex-col gap-1 px-3 py-2 text-left text-sm hover:bg-accent sm:flex-row sm:items-center sm:gap-3 ${r.key === p.selectedKey ? "bg-accent" : ""}`}
                          >
                            <span className="font-mono text-xs break-all sm:w-56 sm:shrink-0">{r.key}</span>
                            <span className="flex-1">{r.title}<span className="block text-xs text-muted-foreground">{r.module}</span></span>
                            <span className="flex flex-wrap items-center gap-2 text-xs">
                              <PreviewBadge label={r.preview.label} />
                              {r.preview.label === "showcase" && <ProductionBadge r={r} />}
                              <span className="text-muted-foreground">{accessSummary(r)}</span>
                              <span className="text-muted-foreground">{r.relatedTests.length} tests</span>
                            </span>
                          </button>
                        </li>
                      ))}
                    </ul>
                  )}
              </div>
              <div className="min-w-0 lg:col-span-2">
                <div className="lg:sticky lg:top-4">
                  {selected ? <Details r={selected} origin={p.origin} /> : <p className="rounded-lg border p-4 text-sm text-muted-foreground">Choose a route to see what it mounts, the calls found, and their access.</p>}
                </div>
              </div>
            </div>
          </section>

          <section aria-label="Not implemented" className="space-y-2">
            <h2 className="text-lg font-semibold">Named, but not implemented here</h2>
            <ul className="grid gap-3 md:grid-cols-2" data-testid="not-implemented">
              {p.report.notImplemented.map(n => (
                <li key={n.name} className="min-w-0 break-words rounded-lg border p-3 text-sm">
                  <div className="flex items-center gap-2"><span className="font-medium">{n.name}</span><Badge variant="outline">not implemented</Badge></div>
                  <p className="mt-1 text-muted-foreground">{n.status}</p>
                  {n.nearest.length > 0 && <p className="mt-1 text-xs">Nearest: {n.nearest.map(x => <code key={x} className="mr-2">{x}</code>)}</p>}
                </li>
              ))}
            </ul>
          </section>
        </>
      )}

      <BackendCoverageView coverage={p.coverage ?? null} error={p.coverageError ?? null} />

      <section aria-label="Configuration" className="space-y-2">
        <h2 className="text-lg font-semibold">Configuration</h2>
        <p className="text-xs text-muted-foreground">{p.env?.note ?? "Presence only. No value is ever shown."}</p>
        {p.envError && <p role="alert" className="text-sm text-red-800">The configuration report did not load: {p.envError}</p>}
        {p.env && (
          <div className="overflow-x-auto rounded-lg border">
            <table className="w-full text-sm" data-testid="env-table">
              <thead className="bg-muted text-left text-xs"><tr><th className="px-3 py-2">Variable</th><th className="px-3 py-2">Set</th><th className="px-3 py-2">In env.ts</th><th className="px-3 py-2">Read in</th></tr></thead>
              <tbody className="divide-y">
                {p.env.variables.map(v => (
                  <tr key={v.name}>
                    <td className="px-3 py-1.5 font-mono text-xs">{v.name}</td>
                    <td className="px-3 py-1.5">{v.present ? <Badge variant="outline" className="border-emerald-300 text-emerald-800">present</Badge> : <Badge variant="outline" className="text-muted-foreground">missing</Badge>}</td>
                    <td className="px-3 py-1.5 text-xs">{v.declaredInEnvTs ? "yes" : "no"}</td>
                    <td className="px-3 py-1.5 text-xs text-muted-foreground"><span title={v.readIn.join("\n")}>{v.readIn[0]}{v.readIn.length > 1 ? ` +${v.readIn.length - 1}` : ""}</span></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </main>
  );
}
