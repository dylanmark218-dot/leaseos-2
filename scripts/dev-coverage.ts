/**
 * `pnpm coverage:list` — the Developer Directory's backend coverage in the terminal.
 *
 * The same report `/dev` renders (`server/_core/devDirectory/coverage.ts`), measured from this checkout:
 * per router, how many procedures a real screen calls, how many only a showcase page calls, and — for
 * a router with no screen — the decision recorded in routerDecisions.ts, or "undecided".
 * `--json` prints the whole report; `--state <has_screen|needs_screen|headless_by_design|undecided>` filters.
 */
import { coverageFor } from "../server/_core/devDirectory";
import { appRouter } from "../server/routers";

const args = process.argv.slice(2);
const report = coverageFor(process.cwd(), Object.keys((appRouter as unknown as { _def: { procedures: Record<string, unknown> } })._def.procedures));
const stateArg = args.includes("--state") ? args[args.indexOf("--state") + 1] : undefined;
const routers = stateArg ? report.routers.filter(r => r.state === stateArg) : report.routers;

if (args.includes("--json")) {
  console.log(JSON.stringify({ ...report, routers }, null, 2));
} else {
  const pad = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1)}…` : s.padEnd(n));
  console.log(`${pad("ROUTER", 24)} ${pad("STATE", 20)} ${pad("SCREEN", 9)} ${pad("SHOWCASE", 9)} ${pad("UNROUTED", 9)} NONE`);
  for (const r of routers) console.log(`${pad(r.router, 24)} ${pad(r.state, 20)} ${pad(`${r.screen}/${r.total}`, 9)} ${pad(String(r.showcaseOnly), 9)} ${pad(String(r.unrouted), 9)} ${r.none}`);
  const t = report.totals;
  const pct = (n: number) => `${Math.round((n / t.procedures) * 100)}%`;
  console.log(`\n${t.routers} routers, ${t.procedures} procedures. Called from a real screen: ${t.screen} (${pct(t.screen)}). Showcase only: ${t.showcaseOnly} (not counted as built). Unrouted client code: ${t.unrouted}. Called nowhere: ${t.none}.`);
  console.log(`Routers: ${report.byState.has_screen} with a screen, ${report.byState.needs_screen} need one, ${report.byState.headless_by_design} headless by design, ${report.byState.undecided} undecided.`);
}
