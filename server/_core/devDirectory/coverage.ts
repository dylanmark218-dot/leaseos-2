/**
 * Developer Directory — how much of the backend a screen actually reaches.
 *
 * Measured, never written down: every number here is computed on request from the same two analyses
 * the route list uses — the procedures the live app router exposes, and the calls found in each
 * route's screen (`./clientCalls.ts`). There is no committed count to go stale.
 *
 * A procedure is counted in exactly one bucket:
 *   screen          — called from at least one route that is not a showcase page
 *   showcase_only   — called only from `/showcase/*` (demonstration data; does NOT count as built)
 *   unrouted        — called somewhere in client code, but from nothing any route mounts
 *   none            — called nowhere in the client
 *
 * A router with no `screen` procedure carries a decision from `./routerDecisions.ts`, or is undecided.
 *
 * DEVELOPMENT ONLY — see `./routeTable.ts`.
 */
import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path/posix";
import { scanFile } from "./clientCalls";
import { ROUTER_DECISIONS, type RouterDecision } from "./routerDecisions";

export type Bucket = "screen" | "showcase_only" | "unrouted" | "none";

/** What a router's row says: it has a screen, or what is decided (or not) about having none. */
export type RouterState = "has_screen" | RouterDecision | "undecided";

export type RouterCoverage = {
  router: string;
  total: number;
  screen: number;
  showcaseOnly: number;
  unrouted: number;
  none: number;
  state: RouterState;
  note: string | null;
  procedures: { path: string; bucket: Bucket }[];
};

export type CoverageReport = {
  totals: { routers: number; procedures: number; screen: number; showcaseOnly: number; unrouted: number; none: number };
  byState: Record<RouterState, number>;
  routers: RouterCoverage[];
  caveats: string[];
};

/** The route-side input: one entry per route, with the procedure paths its screen calls. */
export type RouteCalls = { showcase: boolean; calls: string[] };

function clientFiles(dir: string): string[] {
  return readdirSync(dir).flatMap(e => {
    const full = path.join(dir, e);
    if (e === "node_modules") return [];
    if (statSync(full).isDirectory()) return clientFiles(full);
    return /\.tsx?$/.test(e) && !/\.test\.tsx?$/.test(e) ? [full] : [];
  });
}

/** Every procedure path any client file calls, mounted or not. */
export function callsAnywhere(root: string): Set<string> {
  const out = new Set<string>();
  clientFiles(path.join(root, "client/src")).forEach(full => {
    scanFile(path.relative(root, full), readFileSync(full, "utf8")).calls.forEach(c => out.add(c.path));
  });
  return out;
}

/**
 * The report. Pure over its inputs so a test can drive it with a synthetic router and routes:
 * `routerPaths` from `appRouter._def.procedures`, `routes` from the route list, `anywhere` from
 * `callsAnywhere`, `decisions` from `ROUTER_DECISIONS`.
 */
export function buildCoverage(
  routerPaths: readonly string[],
  routes: readonly RouteCalls[],
  anywhere: ReadonlySet<string>,
  decisions: Record<string, { decision: RouterDecision; note: string }> = ROUTER_DECISIONS,
): CoverageReport {
  const real = new Set<string>();
  const demo = new Set<string>();
  routes.forEach(r => r.calls.forEach(p => (r.showcase ? demo : real).add(p)));
  const bucketOf = (p: string): Bucket => (real.has(p) ? "screen" : demo.has(p) ? "showcase_only" : anywhere.has(p) ? "unrouted" : "none");

  const groups = new Map<string, { path: string; bucket: Bucket }[]>();
  routerPaths.forEach(p => {
    const router = p.split(".")[0]!;
    groups.set(router, [...(groups.get(router) ?? []), { path: p, bucket: bucketOf(p) }]);
  });

  const routers = Array.from(groups.entries()).map(([router, procedures]): RouterCoverage => {
    const count = (b: Bucket) => procedures.filter(x => x.bucket === b).length;
    const screen = count("screen");
    const decided = decisions[router];
    return {
      router,
      total: procedures.length,
      screen,
      showcaseOnly: count("showcase_only"),
      unrouted: count("unrouted"),
      none: count("none"),
      state: screen > 0 ? "has_screen" : decided ? decided.decision : "undecided",
      note: decided?.note ?? null,
      procedures: procedures.sort((a, b) => a.path.localeCompare(b.path)),
    };
  }).sort((a, b) => a.router.localeCompare(b.router));

  const sum = (k: "total" | "screen" | "showcaseOnly" | "unrouted" | "none") => routers.reduce((n, r) => n + r[k], 0);
  const byState: Record<RouterState, number> = { has_screen: 0, needs_screen: 0, headless_by_design: 0, undecided: 0 };
  routers.forEach(r => { byState[r.state]++; });
  return {
    totals: { routers: routers.length, procedures: sum("total"), screen: sum("screen"), showcaseOnly: sum("showcaseOnly"), unrouted: sum("unrouted"), none: sum("none") },
    byState,
    routers,
    caveats: [
      "Measured from the syntax tree on every request; nothing here is a stored count.",
      "\"Screen\" means a call was found in a non-showcase route's import graph. It does not say the screen is finished, or that every state of the call is handled.",
      "Showcase-only calls come from demonstration pages and are not counted as built.",
      "\"Unrouted\" calls exist in client code that no route mounts — a component nothing renders, or one reached some way this analysis cannot see.",
      "A router with no screen is undecided until a person records a decision in server/_core/devDirectory/routerDecisions.ts.",
    ],
  };
}
