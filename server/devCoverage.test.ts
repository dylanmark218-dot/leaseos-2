/**
 * The Developer Directory's backend coverage: how many of each router's procedures a real screen
 * calls, measured from the code, with showcase-only calls kept apart and every undecided router left
 * undecided.
 */
import { createServer, request, type Server } from "node:http";
import express from "express";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { coverageFor, registerDevDirectory } from "./_core/devDirectory";
import { buildCoverage, type CoverageReport } from "./_core/devDirectory/coverage";
import { ROUTER_DECISIONS } from "./_core/devDirectory/routerDecisions";
import { appRouter } from "./routers";

const ROUTER_PATHS = Object.keys((appRouter as unknown as { _def: { procedures: Record<string, unknown> } })._def.procedures);

describe("the buckets", () => {
  const paths = ["a.one", "a.two", "a.three", "a.four", "b.one", "c.one"];
  const routes = [{ showcase: false, calls: ["a.one"] }, { showcase: true, calls: ["a.one", "a.two", "b.one"] }];
  const r = buildCoverage(paths, routes, new Set(["a.one", "a.two", "a.three", "b.one"]), { c: { decision: "headless_by_design", note: "an inbound webhook" } });
  const row = (n: string) => r.routers.find(x => x.router === n)!;

  it("puts every procedure in exactly one bucket, and a real screen wins over a showcase", () => {
    expect(row("a").procedures).toEqual([
      { path: "a.four", bucket: "none" }, { path: "a.one", bucket: "screen" }, { path: "a.three", bucket: "unrouted" }, { path: "a.two", bucket: "showcase_only" },
    ]);
    expect(r.totals).toEqual({ routers: 3, procedures: 6, screen: 1, showcaseOnly: 2, unrouted: 1, none: 2 });
  });

  it("does not count a showcase-only router as having a screen", () => {
    expect(row("b")).toMatchObject({ screen: 0, showcaseOnly: 1, state: "undecided" });
  });

  it("applies a recorded decision only to a router with no screen, and leaves the rest undecided", () => {
    expect(row("a").state).toBe("has_screen");
    expect(row("c")).toMatchObject({ state: "headless_by_design", note: "an inbound webhook" });
    expect(r.byState).toEqual({ has_screen: 1, needs_screen: 0, headless_by_design: 1, undecided: 1 });
  });
});

describe("the real tree", () => {
  let report: CoverageReport;
  beforeAll(() => { report = coverageFor(process.cwd(), ROUTER_PATHS); }, 60_000);

  it("accounts for every router procedure exactly once", () => {
    const t = report.totals;
    expect(t.procedures).toBe(ROUTER_PATHS.length);
    expect(t.screen + t.showcaseOnly + t.unrouted + t.none).toBe(t.procedures);
    expect(report.routers.reduce((n, r) => n + r.total, 0)).toBe(t.procedures);
    expect(Object.values(report.byState).reduce((n, v) => n + v, 0)).toBe(t.routers);
  });

  it("counts showcase-only procedures apart from real screens", () => {
    const fieldRoute = report.routers.find(r => r.router === "fieldRoute")!;
    expect(fieldRoute.showcaseOnly).toBeGreaterThan(0);
    expect(fieldRoute.procedures.filter(p => p.bucket === "screen").every(p => !fieldRoute.procedures.some(q => q.path === p.path && q.bucket === "showcase_only"))).toBe(true);
  });

  it("records a decision only for a router that exists", () => {
    const routers = new Set(report.routers.map(r => r.router));
    expect(Object.keys(ROUTER_DECISIONS).filter(k => !routers.has(k)), "decisions for routers that no longer exist").toEqual([]);
  });

  it("presumes nothing: a router with no screen and no recorded decision is undecided", () => {
    for (const r of report.routers.filter(x => x.screen === 0 && !ROUTER_DECISIONS[x.router])) expect(r.state, r.router).toBe("undecided");
  });
});

describe("the endpoint", () => {
  let server: Server;
  let port = 0;
  beforeAll(async () => {
    const app = express();
    vi.spyOn(console, "log").mockImplementation(() => {});
    registerDevDirectory(app, process.cwd());
    server = createServer(app);
    await new Promise<void>(r => server.listen(0, "127.0.0.1", () => r()));
    port = (server.address() as { port: number }).port;
  });
  afterAll(async () => { vi.restoreAllMocks(); await new Promise<void>(r => server.close(() => r())); });

  const get = (host: string) => new Promise<{ status: number; body: string }>((resolve, reject) => {
    const req = request({ host: "127.0.0.1", port, path: "/__dev/api/coverage", headers: { host } }, res => {
      let body = ""; res.on("data", d => (body += d)); res.on("end", () => resolve({ status: res.statusCode!, body }));
    });
    req.on("error", reject); req.end();
  });

  it("answers loopback addressed to localhost", async () => {
    const r = await get(`localhost:${port}`);
    expect(r.status).toBe(200);
    expect(JSON.parse(r.body).totals.procedures).toBe(ROUTER_PATHS.length);
  }, 60_000);

  it("refuses a rebinding Host, like the other two endpoints", async () => {
    expect((await get("evil.example")).status).toBe(403);
  });
});
