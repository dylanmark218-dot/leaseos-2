/**
 * `pnpm routes:list` — the Developer Directory's route report in the terminal.
 *
 * The same report `/dev` renders (`server/_core/devDirectory`), from the same checkout: every route
 * in client/src/App.tsx, its module, how it previews, and the access of the server calls found in its
 * screen. `--json` prints the whole report; `--module <name>` filters.
 *
 * Static analysis only — it starts no server and opens no database. It does import the app router
 * to learn the live procedure paths, which logs the router's own startup warnings (an unset
 * OAUTH_SERVER_URL, for one); those are not this script's output.
 */
import { buildDirectory } from "../server/_core/devDirectory";
import { appRouter } from "../server/routers";

const args = process.argv.slice(2);
const paths = new Set(Object.keys((appRouter as unknown as { _def: { procedures: Record<string, unknown> } })._def.procedures));
const report = buildDirectory(process.cwd(), paths, process.env);
const moduleArg = args.includes("--module") ? args[args.indexOf("--module") + 1] : undefined;
const routes = moduleArg ? report.routes.filter(r => r.module.toLowerCase() === moduleArg.toLowerCase()) : report.routes;

if (args.includes("--json")) {
  console.log(JSON.stringify({ ...report, routes }, null, 2));
} else {
  const pad = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1)}…` : s.padEnd(n));
  console.log(`${pad("PATH", 32)} ${pad("MODULE", 26)} ${pad("PREVIEW", 20)} ${pad("CALLS (gated/ungated/unknown)", 30)} TESTS`);
  for (const r of routes) {
    const s = r.summary;
    const calls = r.kind === "redirect" ? `→ ${r.redirectTo}` : s.total === 0 ? "none found" : `${s.total} (${s.gated}/${s.ungated}/${s.unknown + s.notInRouter})`;
    console.log(`${pad(r.key, 32)} ${pad(r.module, 26)} ${pad(r.preview.label + (r.devOnly ? "*" : r.preview.label === "showcase" ? " (prod)" : ""), 20)} ${pad(calls, 30)} ${r.relatedTests.length}`);
  }
  const unannotated = routes.filter(r => r.module === "Unannotated");
  if (unannotated.length) console.log(`\n${unannotated.length} route(s) without an annotation (listed, not failing): ${unannotated.map(r => r.key).join(", ")}. Add each to server/_core/devDirectory/annotations.ts.`);
  const c = report.coverage;
  console.log(`\n${routes.length} routes from ${report.appFile}. Access traced for ${c.resolved}/${c.routerProcedures} router procedures (${c.unresolved} untraced, ${c.notReached} not reached).`);
  console.log("* development build only; (prod) demonstration data that ships in the production build. Not implemented here: " + report.notImplemented.map(n => n.name).join(", ") + ".");
  console.log("Local URL: http://localhost:$PORT (default 3000; `pnpm dev` prints the port it bound). No staging or production URL is recorded in this checkout.");
}
