/**
 * The knowledge collectors reach the network only through the egress guard
 * (`knowledge/guardedFetch.ts`). These run the real collectors and robots.txt logic over the real
 * adapter and guard; only DNS and the socket are stand-ins, so a name can be made to answer a
 * private address and a server can be made to redirect, lie about its size or never answer.
 */
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import type { EgressTransport, ResolvedAddress, TransportResponse } from "./_core/egressGuard";
import { collectorFor, crawlerIdentity, fetchRobots, type CollectorEnvironment, type CollectRequest } from "./_core/knowledge/collectors";
import { acceptedTypes, DEFAULT_COLLECTOR_MAX_BYTES, guardedCollectorFetch } from "./_core/knowledge/guardedFetch";

const PUBLIC = "205.193.215.1";
const HOST = "laws-lois.justice.gc.ca";
const PAGE = `https://${HOST}/eng/regulations/SOR-2005-313/page-1.html`;
const PDF = `https://${HOST}/PDF/SOR-2005-313.pdf`;
const ROBOTS = `https://${HOST}/robots.txt`;
const identity = crawlerIdentity("https://leaseos.example/crawler")!;
const enc = (s: string) => new TextEncoder().encode(s);

type Reply = { status?: number; headers?: Record<string, string>; chunks?: string[] } | "hang";

/** A DNS and a web that know only what the test says, and remember every lookup and request. */
function world(hosts: Record<string, string[]>, routes: Record<string, Reply>) {
  const asked: string[] = [];
  const sent: { url: string; headers: Record<string, string> }[] = [];
  let bytesRead = 0;
  const resolve = async (host: string): Promise<ResolvedAddress[]> => {
    asked.push(host);
    const a = hosts[host];
    if (!a) throw new Error(`ENOTFOUND ${host}`);
    return a.map(address => ({ address, family: 4 as const }));
  };
  const transport: EgressTransport = {
    async get({ url, headers }) {
      sent.push({ url: url.href, headers });
      const r = routes[url.href];
      if (!r) throw new Error(`no route for ${url.href}`);
      if (r === "hang") return new Promise<TransportResponse>(() => undefined);
      const chunks = r.chunks ?? ["<html><body>ok</body></html>"];
      return {
        status: r.status ?? 200, headers: r.headers ?? { "content-type": "text/html; charset=utf-8" },
        body: (async function* () { for (const c of chunks) { bytesRead += c.length; yield enc(c); } })(),
        close: () => undefined,
      };
    },
  };
  const env = (timeoutMs?: number): CollectorEnvironment => ({ fetch: guardedCollectorFetch({ resolve, transport }, { timeoutMs }), now: () => new Date("2026-10-08T12:00:00Z"), identity });
  return { asked, sent, env, bytesRead: () => bytesRead };
}

const req = (url: string, more: Partial<CollectRequest> = {}): CollectRequest => ({ sourceId: "justice-laws", documentRef: "doc-1", url, maxBytes: 1024 * 1024, ...more });

describe("the collectors fetch through the egress guard", () => {
  it("retains a page, sends the crawler's identity and what it accepts, and keeps the validators for next time", async () => {
    const w = world({ [HOST]: [PUBLIC] }, { [PAGE]: { headers: { "content-type": "text/html; charset=utf-8", etag: "\"r7\"", "last-modified": "Wed, 01 Oct 2026 00:00:00 GMT" }, chunks: ["<html><body>", "Section 1</body></html>"] } });
    const r = await collectorFor("html").collect(req(PAGE, { ifNoneMatch: "\"r6\"" }), w.env());
    expect(r).toMatchObject({ httpStatus: 200, etag: "\"r7\"", lastModified: "Wed, 01 Oct 2026 00:00:00 GMT", contentType: "text/html; charset=utf-8" });
    expect(new TextDecoder().decode(r.body!)).toBe("<html><body>Section 1</body></html>");
    expect(r.declaredSha256).toMatch(/^[0-9a-f]{64}$/);
    expect(w.sent[0]!.headers).toEqual({
      accept: "text/html,application/xhtml+xml;q=0.9", "accept-encoding": "identity", "user-agent": identity.userAgent, "if-none-match": "\"r6\"",
    });
  });

  it("asks whether anything changed, and records a 304 with no body", async () => {
    const w = world({ [HOST]: [PUBLIC] }, { [PAGE]: { status: 304, headers: { etag: "\"r7\"" } } });
    const r = await collectorFor("html").collect(req(PAGE, { ifNoneMatch: "\"r7\"", ifModifiedSince: "Wed, 01 Oct 2026 00:00:00 GMT" }), w.env());
    expect(r).toMatchObject({ httpStatus: 304, etag: "\"r7\"" });
    expect(r.body).toBeUndefined();
    expect(w.sent[0]!.headers["if-modified-since"]).toBe("Wed, 01 Oct 2026 00:00:00 GMT");
  });

  it.each([["10.0.0.7"], ["169.254.169.254"], ["127.0.0.1"], [PUBLIC, "192.168.1.4"]])(
    "refuses a catalogued domain that resolves to %s, sends nothing, and says it was refused, not that the network failed", async (...answers) => {
      const w = world({ [HOST]: answers }, { [PAGE]: {} });
      const r = await collectorFor("html").collect(req(PAGE), w.env());
      expect(r.httpStatus).toBeNull();
      expect(r.body).toBeUndefined();
      expect(r.note).toMatch(/^refused by the egress guard: .*does not resolve to a public address/);
      expect(w.sent).toEqual([]);
    });

  it("reports a redirect and never follows it, nor looks up where it points", async () => {
    const w = world({ [HOST]: [PUBLIC], "cdn.elsewhere.example": [PUBLIC] }, { [PAGE]: { status: 301, headers: { location: "https://cdn.elsewhere.example/copy.html" } } });
    const r = await collectorFor("html").collect(req(PAGE), w.env());
    expect(r).toMatchObject({ httpStatus: 301, note: "redirect to https://cdn.elsewhere.example/copy.html not followed; if it is the publisher, update the source" });
    expect(w.asked).toEqual([HOST]);
    expect(w.sent).toHaveLength(1);
  });

  it("refuses a login page served where a PDF was asked for, before reading it", async () => {
    const w = world({ [HOST]: [PUBLIC] }, { [PDF]: { headers: { "content-type": "text/html" }, chunks: ["<form>sign in</form>"] } });
    const r = await collectorFor("pdf").collect(req(PDF), w.env());
    expect(r.note).toMatch(/^refused by the egress guard: .*answered text\/html; expected application\/pdf/);
    expect(w.bytesRead()).toBe(0);
  });

  it("stops reading at the source's ceiling, whatever the Content-Length said", async () => {
    const w = world({ [HOST]: [PUBLIC] }, { [PDF]: { headers: { "content-type": "application/pdf", "content-length": "10" }, chunks: ["%PDF-".padEnd(600, "x"), "y".repeat(600), "z".repeat(600)] } });
    const r = await collectorFor("pdf").collect(req(PDF, { maxBytes: 1000 }), w.env());
    expect(r.note).toMatch(/^refused by the egress guard: .*sent more than 1000 bytes/);
    expect(r.body).toBeUndefined();
    expect(w.bytesRead()).toBeLessThanOrEqual(1200);
  });

  it("gives up on a server that never answers, at the deadline", async () => {
    const w = world({ [HOST]: [PUBLIC] }, { [PAGE]: "hang" });
    const started = Date.now();
    const r = await collectorFor("html").collect(req(PAGE), w.env(50));
    expect(r.note).toMatch(/^refused by the egress guard: no complete answer within 50 ms/);
    expect(Date.now() - started).toBeLessThan(900);
  });

  it("still stops at an access-control answer, as the collector requires", async () => {
    const w = world({ [HOST]: [PUBLIC] }, { [PAGE]: { status: 403, headers: { "content-type": "text/html" } } });
    const r = await collectorFor("html").collect(req(PAGE), w.env());
    expect(r).toMatchObject({ httpStatus: 403 });
    expect(r.body).toBeUndefined();
  });

  it("clamps a source ceiling above the guard's to the guard's rather than refusing the request", async () => {
    const w = world({ [HOST]: [PUBLIC] }, { [PDF]: { headers: { "content-type": "application/pdf" }, chunks: ["%PDF-1.7"] } });
    const r = await collectorFor("pdf").collect(req(PDF, { maxBytes: 50 * 1024 * 1024 }), w.env());
    expect(r).toMatchObject({ httpStatus: 200 });
  });
});

describe("robots.txt through the egress guard", () => {
  const domains = [HOST];
  it("fetches and parses a text/plain robots.txt", async () => {
    const w = world({ [HOST]: [PUBLIC] }, { [ROBOTS]: { headers: { "content-type": "text/plain" }, chunks: ["User-agent: *\nDisallow: /search\n"] } });
    expect((await fetchRobots(HOST, domains, w.env())).status).toBe("fetched");
    expect(w.sent[0]!.headers).toMatchObject({ accept: "text/plain", "user-agent": identity.userAgent });
  });

  it("follows a robots.txt redirect only by asking again, each hop re-validated and guarded", async () => {
    const moved = `https://www.${HOST}/robots.txt`;
    const w = world({ [HOST]: [PUBLIC], [`www.${HOST}`]: [PUBLIC] }, { [ROBOTS]: { status: 301, headers: { location: moved } }, [moved]: { headers: { "content-type": "text/plain" }, chunks: ["User-agent: *\nAllow: /\n"] } });
    expect((await fetchRobots(HOST, domains, w.env())).status).toBe("fetched");
    expect(w.sent.map(s => s.url)).toEqual([ROBOTS, moved]);
  });

  it("treats a robots.txt behind a private address, or not served as text, as unreachable: nothing is crawled", async () => {
    const inside = world({ [HOST]: ["10.1.2.3"] }, { [ROBOTS]: {} });
    expect((await fetchRobots(HOST, domains, inside.env())).status).toBe("unreachable");
    expect(inside.sent).toEqual([]);
    const html = world({ [HOST]: [PUBLIC] }, { [ROBOTS]: { headers: { "content-type": "text/html" }, chunks: ["<html>"] } });
    expect((await fetchRobots(HOST, domains, html.env())).status).toBe("unreachable");
  });

  it("caps a robots.txt at the default ceiling", async () => {
    const big = "#".repeat(DEFAULT_COLLECTOR_MAX_BYTES + 1);
    const w = world({ [HOST]: [PUBLIC] }, { [ROBOTS]: { headers: { "content-type": "text/plain" }, chunks: [big] } });
    expect((await fetchRobots(HOST, domains, w.env())).status).toBe("unreachable");
  });
});

describe("the adapter sends only what the guard allows", () => {
  const w = () => world({ [HOST]: [PUBLIC] }, { [PAGE]: {} });
  it("names accepted media types exactly; a wildcard is refused", () => {
    expect(acceptedTypes("text/html,application/xhtml+xml;q=0.9")).toEqual(["text/html", "application/xhtml+xml"]);
    expect(() => acceptedTypes("*/*")).toThrow(/exactly/);
    expect(() => acceptedTypes("text/*")).toThrow(/exactly/);
    expect(() => acceptedTypes("")).toThrow(/exactly/);
  });
  it("refuses a header outside the guard's list, and a request that would follow redirects", async () => {
    const f = w().env().fetch;
    await expect(f(PAGE, { headers: { Accept: "text/html", Cookie: "session=1" }, redirect: "manual" })).rejects.toThrow(/does not send: Cookie/);
    await expect(f(PAGE, { headers: { Accept: "text/html", Authorization: "Bearer x" }, redirect: "manual" })).rejects.toThrow(/does not send: Authorization/);
    await expect(f(PAGE, { headers: { Accept: "text/html" }, redirect: "follow" as never })).rejects.toThrow(/never follow/);
    await expect(f(PAGE, { headers: { "User-Agent": identity.userAgent }, redirect: "manual" })).rejects.toThrow(/names what it accepts/);
  });
});

describe("there is no unguarded fetch on the knowledge path", () => {
  const code = (path: string) => readFileSync(path, "utf8").replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/.*$/gm, "");
  it("the operator script hands the collectors the guarded fetch, and nothing on the path calls the global one", () => {
    const script = code("scripts/knowledge-ingest.ts");
    expect(script).toMatch(/fetch:\s*guardedCollectorFetch\(\{\s*resolve:\s*systemResolver,\s*transport:\s*httpsTransport\s*\}\)/);
    for (const path of ["scripts/knowledge-ingest.ts", "server/_core/knowledge/collectors.ts", "server/_core/knowledge/ingestion.ts", "server/_core/knowledge/guardedFetch.ts"]) {
      // A bare `fetch(` — the global — as against `env.fetch(` or `deps.fetch(`, which are what is handed in.
      expect(code(path), path).not.toMatch(/(^|[^.\w])fetch\s*\(/m);
      expect(code(path), path).not.toMatch(/from\s+["'](node:)?(https?|net|tls|undici|axios)["']/);
    }
  });
});
