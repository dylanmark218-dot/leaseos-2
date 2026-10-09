/**
 * The Developer Directory (`/dev`, `/__dev/api/*`) — a development-only view of this checkout.
 *
 * What is held here, and why each matters:
 *
 *   A. The route list IS App.tsx. Every `<Route>` the file declares is in the report and nothing else
 *      is; every route has an annotation and no annotation outlives its route. There is no second
 *      router to drift.
 *   B. Unimplemented names stay named. Field Mobile, Document Vault, FieldRoute and LISO S are listed
 *      as not implemented, each pointing only at routes that exist — never presented as a screen.
 *   C. Access is derived, and it agrees with the server. The router-composition walk reaches exactly
 *      the live router's paths and no others; every ungated leaf it finds is a site the procedure
 *      census has pinned, and every pinned site is reached; every roleProcedure leaf names a
 *      procedure that has a permission. A path it cannot trace is unknown, never a default.
 *   D. Configuration is reported as presence only. A planted value never appears in the report.
 *   E. The endpoints answer loopback only, judged on the SOCKET — a forwarded-for header or a
 *      rebinding Host does not get through — proved with real connections where the machine has a
 *      non-loopback interface to make one from.
 */
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer, request, type Server } from "node:http";
import { networkInterfaces, tmpdir } from "node:os";
import path from "node:path";
import express from "express";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { censusOf, KIND_CLASS as CENSUS_KIND_CLASS, PIN_PATH, UNGATED_KINDS, type Pin } from "../scripts/procedure-census";
import { APP_FILE, buildDirectory, coverageOf, registerDevDirectory, type DirectoryReport } from "./_core/devDirectory";
import { annotationFor, NOT_IMPLEMENTED, ROUTE_ANNOTATIONS } from "./_core/devDirectory/annotations";
import { collectCalls, scanFile } from "./_core/devDirectory/clientCalls";
import { envPresence, envReadsIn } from "./_core/devDirectory/envPresence";
import { isLoopbackAddress, isLoopbackHost, loopbackDecision, loopbackOnly } from "./_core/devDirectory/loopbackGuard";
import { accessFor, KIND_CLASS, mountedProcedures } from "./_core/devDirectory/procedureAccess";
import { parseRoutes } from "./_core/devDirectory/routeTable";
import { permissionForProcedure } from "./_core/recordsAuthorization";
import { appRouter } from "./routers";

const ROOT = process.cwd();
const ROUTER_PATHS = new Set(Object.keys((appRouter as unknown as { _def: { procedures: Record<string, unknown> } })._def.procedures));
const appSource = readFileSync(APP_FILE, "utf8");

let report: DirectoryReport;
beforeAll(() => { report = buildDirectory(ROOT, ROUTER_PATHS, {}); }, 60_000);

const tmpRoots: string[] = [];
function tree(files: Record<string, string>): string {
  const root = mkdtempSync(path.join(tmpdir(), "devdir-"));
  tmpRoots.push(root);
  for (const [rel, body] of Object.entries(files)) {
    mkdirSync(path.dirname(path.join(root, rel)), { recursive: true });
    writeFileSync(path.join(root, rel), body);
  }
  return root;
}
afterAll(() => { for (const r of tmpRoots) rmSync(r, { recursive: true, force: true }); });

describe("A — the route list is App.tsx", () => {
  it("reports one entry per <Route> element in App.tsx, in order", () => {
    const declared = appSource.match(/<Route\b/g)!.length;
    expect(report.routes).toHaveLength(declared);
    const paths = [...appSource.matchAll(/<Route\b[^>]*?\bpath="([^"]+)"/g)].map(m => m[1]);
    expect(report.routes.filter(r => r.path !== null).map(r => r.path)).toEqual(paths);
  });

  it("keeps no annotation for a route App.tsx no longer has", () => {
    const keys = new Set(report.routes.map(r => r.key));
    expect(Object.keys(ROUTE_ANNOTATIONS).filter(k => !keys.has(k)), "annotations for removed routes — delete them from annotations.ts").toEqual([]);
  });

  it("lists a route nobody has annotated yet as Unannotated, with the line to add — never as a failure or a guess", () => {
    const a = annotationFor("/a-screen-added-on-another-branch");
    expect(a.module).toBe("Unannotated");
    expect(a.title).toBe("(no annotation yet)");
    expect(a.note).toContain('"/a-screen-added-on-another-branch": { module:');
    expect(a.note).toContain("server/_core/devDirectory/annotations.ts");
    for (const r of report.routes.filter(x => x.module === "Unannotated")) expect(r.note).toContain(`"${r.key}"`);
  });

  it("resolves every imported screen to a file that exists", () => {
    for (const r of report.routes) for (const c of r.components) {
      if (c.file === null) expect(appSource, `${c.name} on ${r.key} has no file and is not declared in App.tsx`).toMatch(new RegExp(`function ${c.name}\\b`));
    }
  });

  it("marks /dev, and only /dev, as present in development builds alone", () => {
    expect(report.routes.filter(r => r.devOnly).map(r => r.key)).toEqual(["/dev"]);
    expect(report.routes.find(r => r.key === "/dev")!.components.map(c => c.file)).toEqual(["client/src/devtools/DevDirectory.tsx"]);
  });

  it("flags every route except /dev as shipping in production — all nine showcase routes included", () => {
    expect(report.routes.filter(r => !r.shipsInProduction).map(r => r.key)).toEqual(["/dev"]);
    const showcase = report.routes.filter(r => r.preview.label === "showcase");
    expect(showcase).toHaveLength(9);
    expect(showcase.every(r => r.shipsInProduction)).toBe(true);
  });

  it("labels every /showcase route as demonstration data and nothing else as showcase", () => {
    for (const r of report.routes) expect(r.preview.label === "showcase", r.key).toBe(r.key.startsWith("/showcase"));
  });

  it("parses the forms App.tsx uses: component arrows, render-children, wrappers, redirects, lazy DEV routes", () => {
    const root = tree({ "client/src/pages/A.tsx": "export default () => null;", "client/src/devtools/D.tsx": "export default () => null;" });
    const src = `
      import { lazy, Suspense } from "react";
      import { Redirect, Route, Switch } from "wouter";
      import A from "./pages/A";
      const D = import.meta.env.DEV ? lazy(() => import("./devtools/D")) : null;
      function Wrap({ children }) { return <Frame>{children}</Frame>; }
      export const R = () => <Switch>
        <Route path="/a" component={() => <A />} />
        <Route path="/a/:id">{(p) => <Wrap><A id={p.id} /></Wrap>}</Route>
        <Route path="/old" component={() => <Redirect to="/a" />} />
        {import.meta.env.DEV && D && (<Route path="/d" component={() => <Suspense><D /></Suspense>} />)}
        <Route component={NotFound} />
      </Switch>;`;
    const rs = parseRoutes(root, "client/src/App.tsx", src);
    expect(rs.map(r => [r.path, r.kind, r.devOnly])).toEqual([["/a", "page", false], ["/a/:id", "page", false], ["/old", "redirect", false], ["/d", "page", true], [null, "not_found", false]]);
    expect(rs[1]!.components.map(c => c.name)).toEqual(["Wrap", "A", "Frame"]);
    expect(rs[3]!.components).toEqual([{ name: "D", file: "client/src/devtools/D.tsx" }]);
    expect(rs[2]!.redirectTo).toBe("/a");
  });
});

describe("B — names with no interface stay named", () => {
  it("lists Field Mobile, Document Vault, FieldRoute and LISO S as not implemented", () => {
    expect(NOT_IMPLEMENTED.map(n => n.name)).toEqual(["Field Mobile", "Document Vault", "FieldRoute", "LISO S audit"]);
  });

  it("points each at routes that exist, and none of them is a route title", () => {
    const keys = new Set(report.routes.map(r => r.key));
    for (const n of NOT_IMPLEMENTED) for (const p of n.nearest) expect(keys.has(p), `${n.name} -> ${p}`).toBe(true);
    const titles = report.routes.map(r => r.title.toLowerCase());
    for (const n of NOT_IMPLEMENTED) expect(titles).not.toContain(n.name.toLowerCase());
  });

  it("has no screen named for any of them in the client", () => {
    expect(appSource).not.toMatch(/FieldMobile|DocumentVault|LisoS/i);
  });
});

describe("C — access is derived from the server, and agrees with it", () => {
  const mounted = mountedProcedures(ROOT);

  it("classifies builders exactly as the procedure census does", () => {
    expect(KIND_CLASS).toEqual(CENSUS_KIND_CLASS);
  });

  it("walks to no path the live router lacks", () => {
    expect([...mounted.keys()].filter(p => !ROUTER_PATHS.has(p))).toEqual([]);
  });

  it("traces the live router's procedures to a builder", () => {
    const c = coverageOf(mounted, ROUTER_PATHS);
    // A new router shape the walk does not follow surfaces here as unknown, not as a default. Teach
    // the walk the shape (procedureAccess.ts) rather than lowering this bar.
    expect(c.resolved / c.routerProcedures, JSON.stringify(c)).toBeGreaterThanOrEqual(0.98);
  });

  it("finds exactly the ungated sites the procedure census has pinned — no more, no fewer", { timeout: 60_000 }, () => {
    const pin: Pin = JSON.parse(readFileSync(PIN_PATH, "utf8"));
    const census = censusOf(ROOT);
    const ungatedLines = new Map(census.sites.filter(s => (UNGATED_KINDS as readonly string[]).includes(s.kind)).map(s => [`${s.file}:${s.line}`, s]));
    const reached = new Set<string>();
    for (const [p, site] of mounted) {
      if ("unresolved" in site || !(UNGATED_KINDS as readonly string[]).includes(site.kind)) continue;
      const censusSite = ungatedLines.get(`${site.file}:${site.line}`);
      expect(censusSite, `${p} is ${site.kind} at ${site.file}:${site.line}, which the census does not see`).toBeDefined();
      reached.add(`${censusSite!.kind} ${censusSite!.file} ${censusSite!.procedure}`);
    }
    const pinned = pin.map(s => `${s.kind} ${s.file} ${s.procedure}`);
    // Every ungated site the router mounts is pinned. (A pinned site the router does not mount — a
    // builder used outside appRouter — would be the census's concern, so the other direction is a
    // subset check, with the difference named.)
    expect([...reached].filter(k => !pinned.includes(k))).toEqual([]);
    expect(pinned.filter(k => !reached.has(k)), "pinned ungated sites the router does not mount").toEqual([]);
  });

  it("every roleProcedure leaf names a procedure the authorization map knows", () => {
    for (const [p, site] of mounted) {
      if ("unresolved" in site || site.kind !== "roleProcedure") continue;
      expect(site.name, p).not.toBeNull();
      expect(permissionForProcedure(site.name!), `${p} -> ${site.name}`).not.toBeNull();
    }
  });

  it("says unknown or not-in-router rather than guessing", () => {
    expect(accessFor("no.such.path", mounted, ROUTER_PATHS).status).toBe("not_in_router");
    const unreached = new Map(mounted);
    unreached.delete("auth.me");
    expect(accessFor("auth.me", unreached, ROUTER_PATHS)).toEqual({ status: "unknown", reason: "the static walk from appRouter did not reach this path" });
    expect(accessFor("auth.me", mounted, ROUTER_PATHS)).toMatchObject({ status: "resolved", kind: "publicProcedure", class: "ungated" });
  });

  it("follows nesting, factories, spreads, wrappers and aliases — and marks a leaf it cannot trace", () => {
    const root = tree({
      "server/_core/trpc.ts": "export const router = (x: any) => x; export const publicProcedure: any = 1; export const roleProcedure = (n: string): any => n;",
      "server/sub.ts": `import { roleProcedure, router } from "./_core/trpc";
        export const extra = { spreadOne: roleProcedure("x.spread").query(() => 1) };
        export function subRouter(deps: unknown) { return router({ made: roleProcedure("x.made").query(() => 1), ...extra }); }`,
      "server/routers.ts": `import { publicProcedure, roleProcedure, router } from "./_core/trpc";
        import { subRouter } from "./sub";
        const owner = roleProcedure("x.owner");
        const moneyScoped = (p: any) => p;
        const mystery: any = {};
        export const appRouter = router({
          open: publicProcedure.query(() => 1),
          nested: router({ deep: router({ leaf: roleProcedure("x.leaf").input(1).mutation(() => 1) }) }),
          sub: subRouter({}),
          aliased: owner.query(() => 1),
          wrapped: moneyScoped(roleProcedure("x.wrapped")).query(() => 1),
          odd: mystery.query(() => 1),
        });`,
    });
    const m = mountedProcedures(root);
    const kind = (p: string) => { const s = m.get(p); return !s ? "absent" : "unresolved" in s ? "unresolved" : s.kind; };
    expect(kind("open")).toBe("publicProcedure");
    expect(kind("nested.deep.leaf")).toBe("roleProcedure");
    expect(kind("sub.made")).toBe("roleProcedure");
    expect(kind("sub.spreadOne")).toBe("roleProcedure");
    expect(kind("aliased")).toBe("roleProcedure");
    expect(kind("wrapped")).toBe("roleProcedure");
    expect(m.get("wrapped")).toMatchObject({ wrappedBy: ["moneyScoped"], name: "x.wrapped" });
    expect(kind("odd")).toBe("unresolved");
  });

  it("finds tRPC calls through the React client and both vanilla clients, and nothing else", () => {
    const { calls } = scanFile("client/src/x.tsx", `
      const a = trpc.billing.dashboard.useQuery();
      const b = trpc.fieldRoute.evidence.verify.useMutation();
      const u = trpc.useUtils(); u.billing.dashboard.invalidate();
      portalClient.portal.jobs.query({});
      trackingClient.tracking.status.mutate({});
      const k = "billing"; (trpc as any)[k].dashboard.useQuery();
      other.billing.dashboard.useQuery();`);
    expect(calls.map(c => `${c.via} ${c.op} ${c.path}`)).toEqual([
      "react query billing.dashboard", "react mutation fieldRoute.evidence.verify", "portal query portal.jobs", "tracking mutation tracking.status",
    ]);
  });

  it("follows the screen's client-local imports and stops at packages", () => {
    const root = tree({
      "client/src/pages/P.tsx": `import { Panel } from "@/parts/Panel"; import { x } from "react"; trpc.a.one.useQuery();`,
      "client/src/parts/Panel.tsx": `import "./deeper"; export const Panel = () => trpc.a.two.useMutation();`,
      "client/src/parts/deeper.ts": `trpc.a.three.useQuery();`,
    });
    const { calls, visited } = collectCalls(root, ["client/src/pages/P.tsx"]);
    expect(calls.map(c => c.path)).toEqual(["a.one", "a.three", "a.two"]);
    expect(visited).toEqual(["client/src/pages/P.tsx", "client/src/parts/Panel.tsx", "client/src/parts/deeper.ts"]);
  });

  it("reports the screens that call a procedure the router does not have", () => {
    const stray = report.routes.flatMap(r => r.calls.filter(c => c.access.status === "not_in_router").map(c => `${r.key} -> ${c.path}`));
    expect(stray).toEqual([]);
  });
});

describe("D — configuration is reported as presence, never as a value", () => {
  it("reads names from process.env, import.meta.env and env.ts's names-only inventories, without Vite's own flags", () => {
    expect(envReadsIn("x.ts", `process.env.A_ONE; process.env["B_TWO"]; import.meta.env.VITE_C; import.meta.env.DEV; import.meta.env.MODE;`).sort()).toEqual(["A_ONE", "B_TWO", "VITE_C"]);
    // A function handed the environment as `env` — how trustProxySetting, llmConfig and installAnalytics read it.
    expect(envReadsIn("y.ts", `function f(env: Record<string, string | undefined>) { return [env.D_FOUR?.trim(), env["E_FIVE"], env.DEV, other.F_SIX]; }`).sort()).toEqual(["D_FOUR", "E_FIVE"]);
    expect(envReadsIn("server/_core/env.ts", `export const SECRET_KEY_ENV_VARS = { active: { M: "LEASEOS_KEY_M" } };`)).toEqual(["LEASEOS_KEY_M"]);
  });

  it("never carries a value: every variable the code reads is planted with a sentinel, and none appears", () => {
    const names = envPresence(ROOT, {}).map(v => v.name);
    expect(names.length).toBeGreaterThan(20);
    expect(names).toEqual(expect.arrayContaining(["JWT_SECRET", "OAUTH_SERVER_URL", "VITE_APP_ID", "VITE_OAUTH_PORTAL_URL", "DATABASE_URL", "LEASEOS_KEY_MFA_V1", "AB_511_API_KEY",
      "LEASEOS_TRUST_PROXY", "LEASEOS_ALLOWED_ORIGINS", "LEASEOS_ROUTING_PROVIDER", "LIVE_ASSIST_ENABLED", "LLM_BASE_URL", "LLM_MODEL", "LLM_API_KEY", "VITE_ANALYTICS_ENDPOINT", "VITE_ANALYTICS_WEBSITE_ID"]));
    const planted = Object.fromEntries(names.map((n, i) => [n, `sentinel-${i}-q7Zx${"k".repeat(i % 5)}-${n.toLowerCase()}`]));
    const out = envPresence(ROOT, planted);
    expect(out.every(v => v.present)).toBe(true);
    const serialized = JSON.stringify(out);
    expect(serialized).not.toContain("sentinel-");
    expect(serialized).not.toContain("q7Zx");
  }, 60_000);

  it("treats a blank value as missing", () => {
    const out = envPresence(ROOT, { JWT_SECRET: "   " });
    expect(out.find(v => v.name === "JWT_SECRET")!.present).toBe(false);
  }, 60_000);

  it("the routes report carries no configuration value either", () => {
    const withValues = buildDirectory(ROOT, ROUTER_PATHS, { LEASEOS_PUBLIC_URL: "https://sentinel-public-url.example" });
    expect(withValues.deployments.publicUrlConfigured).toBe(true);
    expect(JSON.stringify(withValues)).not.toContain("sentinel-public-url");
  }, 60_000);
});

describe("E — loopback only, judged on the socket", () => {
  it("accepts loopback sockets addressed to localhost", () => {
    for (const a of ["127.0.0.1", "::1", "::ffff:127.0.0.1", "127.8.9.10"]) expect(isLoopbackAddress(a), a).toBe(true);
    for (const h of ["localhost", "localhost:3000", "127.0.0.1:3001", "[::1]:3000", "LOCALHOST:3000"]) expect(isLoopbackHost(h), h).toBe(true);
    expect(loopbackDecision("127.0.0.1", "localhost:3000")).toBeNull();
  });

  it("refuses a LAN socket whatever its headers claim", () => {
    for (const a of ["192.168.1.20", "10.0.0.5", "::ffff:192.168.1.20", "fe80::1", "", undefined]) expect(loopbackDecision(a, "localhost:3000"), String(a)).toMatchObject({ status: 403 });
  });

  it("refuses a loopback socket addressed to another name — the DNS-rebinding case", () => {
    for (const h of ["evil.example", "localhost.evil.example", "127.0.0.1.nip.io", "evil.example:3000", "", undefined]) expect(loopbackDecision("127.0.0.1", h), String(h)).toMatchObject({ status: 403 });
  });

  it("reads the socket, not req.ip or X-Forwarded-For", () => {
    const res = { status: vi.fn().mockReturnThis(), type: vi.fn().mockReturnThis(), send: vi.fn().mockReturnThis() };
    const next = vi.fn();
    const req = { socket: { remoteAddress: "192.168.1.20" }, ip: "127.0.0.1", headers: { host: "localhost:3000", "x-forwarded-for": "127.0.0.1" } };
    loopbackOnly(req as never, res as never, next);
    expect(next).not.toHaveBeenCalled();
    expect(res.status).toHaveBeenCalledWith(403);
  });

  describe("over real connections", () => {
    let server: Server;
    let port = 0;
    beforeAll(async () => {
      const app = express();
      app.set("trust proxy", true); // the worst case: req.ip would believe a forwarded header
      vi.spyOn(console, "log").mockImplementation(() => {});
      registerDevDirectory(app, ROOT);
      server = createServer(app);
      await new Promise<void>(r => server.listen(0, "0.0.0.0", () => r()));
      port = (server.address() as { port: number }).port;
    });
    afterAll(async () => { vi.restoreAllMocks(); await new Promise<void>(r => server.close(() => r())); });

    const get = (host: string, address: string, headers: Record<string, string> = {}) => new Promise<{ status: number; type: string; body: string }>((resolve, reject) => {
      const req = request({ host: address, port, path: "/__dev/api/env", headers: { host, ...headers } }, res => {
        let body = "";
        res.on("data", d => (body += d));
        res.on("end", () => resolve({ status: res.statusCode!, type: String(res.headers["content-type"]), body }));
      });
      req.on("error", reject);
      req.end();
    });

    it("answers a loopback request addressed to localhost, with presence only", async () => {
      const r = await get(`localhost:${port}`, "127.0.0.1");
      expect(r.status).toBe(200);
      expect(r.type).toContain("application/json");
      expect(JSON.parse(r.body).variables.every((v: object) => Object.keys(v).sort().join() === "declaredInEnvTs,name,present,readIn")).toBe(true);
    }, 30_000);

    it("refuses a loopback request carrying a rebinding Host", async () => {
      expect((await get("evil.example", "127.0.0.1")).status).toBe(403);
    });

    const lan = Object.values(networkInterfaces()).flat().find(i => i && i.family === "IPv4" && !i.internal)?.address;
    it.skipIf(!lan)("refuses a request arriving on a non-loopback interface, even claiming to be forwarded from 127.0.0.1", async () => {
      const r = await get(`localhost:${port}`, lan!, { "x-forwarded-for": "127.0.0.1" });
      expect(r.status).toBe(403);
      expect(r.body).not.toContain("variables");
    });
  });
});
