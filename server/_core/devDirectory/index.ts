/**
 * Developer Directory — one report over the real checkout, and the two endpoints that serve it.
 *
 *   GET /__dev/api/routes   every route in App.tsx, what it mounts, the server calls found in its
 *                           import graph and how the server guards each, related test files
 *   GET /__dev/api/env      every configuration name the code reads, and whether it is set
 *   GET /__dev/api/coverage how many of each router's procedures a real screen calls (./coverage.ts)
 *
 * Both are loopback-only (`./loopbackGuard.ts`) and read-only. The page that renders them is
 * `client/src/devtools/DevDirectory.tsx`, mounted at `/dev` in development builds only.
 *
 * DEVELOPMENT ONLY. `../dev.ts` is the sole importer. The production entrypoint never reaches this
 * module: `server/productionDependencyBoundary.test.ts` walks the production import graph, and
 * `scripts/check-dev-exclusion.mjs` greps the built output for the endpoint paths after `pnpm build`.
 */
import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path/posix";
import type { Express } from "express";
import { annotationFor, NOT_IMPLEMENTED, MODULES, UNANNOTATED, type Module } from "./annotations";
import { collectCalls, type ClientCall } from "./clientCalls";
import { buildCoverage, callsAnywhere, type CoverageReport } from "./coverage";
import { envPresence } from "./envPresence";
import { loopbackOnly } from "./loopbackGuard";
import { accessFor, mountedProcedures, type Access } from "./procedureAccess";
import { parseRoutes, type RouteEntry } from "./routeTable";

export const DEV_API_PREFIX = "/__dev/api";
export const APP_FILE = "client/src/App.tsx";

/** Components that frame a screen rather than being it; skipped when attributing tests. */
const WRAPPERS = new Set(["DashboardRoute", "DashboardLayout", "ShowcaseFrame", "Suspense"]);

export type Preview = { label: string; reason: string };

export type DirectoryRoute = RouteEntry & {
  key: string;
  module: Module | typeof UNANNOTATED;
  title: string;
  note: string | null;
  calls: (ClientCall & { access: Access })[];
  summary: { total: number; gated: number; ungated: number; unknown: number; notInRouter: number; ungatedKinds: string[] };
  filesScanned: number;
  preview: Preview;
  /** False only for a route App.tsx mounts inside `import.meta.env.DEV`; every other route is in the production bundle. */
  shipsInProduction: boolean;
  relatedTests: string[];
};

export type DirectoryReport = {
  appFile: string;
  modules: readonly string[];
  routes: DirectoryRoute[];
  notImplemented: typeof NOT_IMPLEMENTED;
  deployments: { local: "same origin as this page"; publicUrlConfigured: boolean; staging: null; production: null; note: string };
  coverage: { routerProcedures: number; resolved: number; unresolved: number; notReached: number };
  caveats: string[];
};

function testFiles(root: string, dir: string): string[] {
  return readdirSync(path.join(root, dir)).flatMap(entry => {
    const rel = path.join(dir, entry);
    if (entry === "node_modules") return [];
    if (statSync(path.join(root, rel)).isDirectory()) return testFiles(root, rel);
    return /\.test\.tsx?$/.test(entry) ? [rel] : [];
  });
}

function previewFor(r: RouteEntry, calls: (ClientCall & { access: Access })[]): Preview {
  const names = r.components.map(c => c.name);
  if (r.kind === "redirect") return { label: "redirect", reason: `Sends the browser to ${r.redirectTo}.` };
  if (r.devOnly) return { label: "development only", reason: "Mounted inside import.meta.env.DEV; absent from production builds." };
  if (names.includes("ShowcaseFrame")) return { label: "showcase", reason: "Demonstration data. ShowcaseFrame raises the flag showcaseGuardLink reads, so every mutation is refused in the browser; queries still run." };
  if (r.kind === "not_found") return { label: "static", reason: "Renders the not-found screen." };
  if (calls.length === 0) return { label: "no calls found", reason: "No tRPC call was found in this screen's import graph. That is not proof it makes none." };
  if (calls.some(c => c.via !== "react")) return { label: "external credential", reason: "Calls go through an external client (portal or tracking token), not a staff session." };
  return { label: "needs sign-in", reason: "The shell renders; its data comes from procedures the server authorizes per request. Without a session they are refused." };
}

/**
 * The report. `routerPaths` is the live app router's procedure paths; passed in so a test can drive
 * this without loading the router, and so the dev server uses the router it is actually serving.
 */
/** How much of the live router the static walk accounts for. */
export function coverageOf(mounted: ReturnType<typeof mountedProcedures>, routerPaths: ReadonlySet<string>): DirectoryReport["coverage"] {
  let resolved = 0, unresolved = 0, notReached = 0;
  routerPaths.forEach(p => {
    const s = mounted.get(p);
    if (!s) notReached++;
    else if ("unresolved" in s) unresolved++;
    else resolved++;
  });
  return { routerProcedures: routerPaths.size, resolved, unresolved, notReached };
}

export function buildDirectory(root: string, routerPaths: ReadonlySet<string>, env: Record<string, string | undefined>): DirectoryReport {
  const entries = parseRoutes(root, APP_FILE, readFileSync(path.join(root, APP_FILE), "utf8"));
  const mounted = mountedProcedures(root);
  const tests = testFiles(root, "server").concat(testFiles(root, "client/src")).map(f => ({ f, text: readFileSync(path.join(root, f), "utf8") }));

  const routes = entries.map((r): DirectoryRoute => {
    const key = r.path ?? "*";
    const a = annotationFor(key);
    const files = r.components.map(c => c.file).filter((f): f is string => f !== null);
    const { calls, visited } = r.kind === "redirect" ? { calls: [], visited: [] } : collectCalls(root, files);
    const withAccess = calls.map(c => ({ ...c, access: accessFor(c.path, mounted, routerPaths) }));
    const resolved = withAccess.flatMap(c => c.access.status === "resolved" ? [c.access] : []);
    const stems = r.components
      .filter(c => c.file && !WRAPPERS.has(c.name))
      .map(c => c.file!.replace(/^client\/src\//, "").replace(/\.tsx?$/, ""));
    const relatedTests = stems.length === 0 ? [] : tests
      .filter(t => stems.some(s => new RegExp(`${s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(View)?(?![A-Za-z0-9_])`).test(t.text)))
      .map(t => t.f)
      .sort();
    return {
      ...r,
      key,
      module: a.module,
      title: a.title,
      note: a.note,
      calls: withAccess,
      summary: {
        total: withAccess.length,
        gated: resolved.filter(x => x.class === "gated").length,
        ungated: resolved.filter(x => x.class === "ungated").length,
        unknown: withAccess.filter(c => c.access.status === "unknown").length,
        notInRouter: withAccess.filter(c => c.access.status === "not_in_router").length,
        ungatedKinds: Array.from(new Set(resolved.filter(x => x.class === "ungated").map(x => x.kind))).sort(),
      },
      filesScanned: visited.length,
      preview: previewFor(r, withAccess),
      shipsInProduction: !r.devOnly,
      relatedTests,
    };
  });

  const publicUrlConfigured = typeof env.LEASEOS_PUBLIC_URL === "string" && env.LEASEOS_PUBLIC_URL.trim() !== "";
  return {
    appFile: APP_FILE,
    modules: MODULES,
    routes,
    notImplemented: NOT_IMPLEMENTED,
    deployments: {
      local: "same origin as this page",
      publicUrlConfigured,
      staging: null,
      production: null,
      note: "No staging or production URL is recorded anywhere in this checkout. LEASEOS_PUBLIC_URL is the setting that would name one; this report says only whether it is set.",
    },
    coverage: coverageOf(mounted, routerPaths),
    caveats: [
      "Access is read from the source: the builder that declared each procedure, classified with the procedure census's KIND_CLASS. It is not a request against the server, and it does not say whether a particular person is admitted.",
      "A call's access comes from walking the router's composition from appRouter to the procedure, then reading the builder it starts from. A path the walk does not reach, or a leaf it cannot trace to a builder, shows as unknown.",
      "Calls are those visible in the screen's import graph. A computed property, a client passed as an argument, or a raw fetch is not seen.",
      "Every client path serves the same index.html, so a URL answering 200 says nothing about whether its screen works.",
      "Related tests are files that mention the screen's source. This page does not run them; the command beside each route does.",
    ],
  };
}

/** The backend coverage report for this checkout, measured from the same route analysis as the directory. */
export function coverageFor(root: string, routerPaths: string[]): CoverageReport {
  const dir = buildDirectory(root, new Set(routerPaths), {});
  return buildCoverage(routerPaths, dir.routes.map(r => ({ showcase: r.preview.label === "showcase", calls: r.calls.map(c => c.path) })), callsAnywhere(root));
}

export function registerDevDirectory(app: Express, root: string = process.cwd()): void {
  app.get(`${DEV_API_PREFIX}/routes`, loopbackOnly, async (_req, res) => {
    try {
      const { appRouter } = await import("../../routers");
      const paths = new Set(Object.keys((appRouter as unknown as { _def: { procedures: Record<string, unknown> } })._def.procedures));
      res.json(buildDirectory(root, paths, process.env));
    } catch (e) {
      res.status(500).json({ error: e instanceof Error ? e.message : String(e) });
    }
  });
  app.get(`${DEV_API_PREFIX}/coverage`, loopbackOnly, async (_req, res) => {
    try {
      const { appRouter } = await import("../../routers");
      const paths = Object.keys((appRouter as unknown as { _def: { procedures: Record<string, unknown> } })._def.procedures);
      res.json(coverageFor(root, paths));
    } catch (e) {
      res.status(500).json({ error: e instanceof Error ? e.message : String(e) });
    }
  });
  app.get(`${DEV_API_PREFIX}/env`, loopbackOnly, (_req, res) => {
    try {
      res.json({ variables: envPresence(root, process.env), note: "Presence only. No value, length or prefix of any variable is reported." });
    } catch (e) {
      res.status(500).json({ error: e instanceof Error ? e.message : String(e) });
    }
  });
  console.log(`[dev] Developer Directory: /dev (data under ${DEV_API_PREFIX}, loopback only)`);
}
