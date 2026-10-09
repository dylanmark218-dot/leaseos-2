/**
 * The collectors' network, through the egress guard.
 *
 * `scripts/knowledge-ingest.ts` handed the collectors the global `fetch`. Its URLs were checked
 * first (`provenance.validateSourceUrl`: https, a catalogued domain, no IP literal, no internal
 * name, no port) and a redirect was never followed — but nothing checked where a name resolved,
 * so a catalogued domain answering 10.0.0.7, or rebinding to it between the robots.txt and the
 * page, would have been fetched; there was no deadline; and a body was read whole before its
 * size was judged. This gives the collectors the same `fetch` shape over `guardedGet`:
 *
 *   - every address a name answers is checked, and the connection pinned to those addresses;
 *   - one deadline per request (`COLLECTOR_TIMEOUT_MS`);
 *   - the byte ceiling is the source's, clamped to the guard's, and enforced while reading;
 *   - a 2xx must carry a content type the request's Accept named, so a login page served
 *     where a PDF was asked for is refused before its body is read;
 *   - a redirect is reported with its Location and never followed (`redirects: "report"`),
 *     which is what the collectors require — robots.txt follows one by asking again;
 *   - the request carries the crawler's identity and its conditional request, nothing else.
 *
 * Everything the collectors decide — robots.txt, licence, access control, delay — is unchanged;
 * this only replaces the socket. No network of its own: the edges are passed in.
 */
import { EGRESS_CEILINGS, guardedGet, type EgressEdges, type GetCallerHeader } from "../egressGuard";
import type { CollectorEnvironment } from "./collectors";

export const COLLECTOR_TIMEOUT_MS = 30_000;
/** For a request that names no ceiling — robots.txt. RFC 9309 asks a parser to handle 500 KiB. */
export const DEFAULT_COLLECTOR_MAX_BYTES = 1024 * 1024;

const CALLER_HEADERS: Record<string, GetCallerHeader> = {
  "user-agent": "user-agent", "if-none-match": "if-none-match", "if-modified-since": "if-modified-since",
};

/** The media types an Accept header names, without parameters. A wildcard is refused: the guard is told exactly what to accept. */
export function acceptedTypes(accept: string): string[] {
  const types = accept.split(",").map(t => t.split(";")[0]!.trim().toLowerCase()).filter(Boolean);
  if (!types.length || types.some(t => t.indexOf("*") >= 0 || !/^[a-z0-9.+-]+\/[a-z0-9.+-]+$/.test(t))) {
    throw new Error(`a collector names the media types it accepts exactly; got ${JSON.stringify(accept)}`);
  }
  return types;
}

/** A collector `fetch` whose every request is a `guardedGet`. */
export function guardedCollectorFetch(edges: EgressEdges, opts: { timeoutMs?: number } = {}): CollectorEnvironment["fetch"] {
  return async (url, init) => {
    if (init.redirect !== "manual") throw new Error("collectors never follow a redirect");
    let accept: string | null = null;
    const requestHeaders: Partial<Record<GetCallerHeader, string>> = {};
    for (const [raw, value] of Object.entries(init.headers)) {
      const name = raw.toLowerCase();
      if (name === "accept") { accept = value; continue; }
      const allowed = CALLER_HEADERS[name];
      if (!allowed) throw new Error(`a collector header the egress guard does not send: ${raw}`);
      requestHeaders[allowed] = value;
    }
    if (!accept) throw new Error("a collector request names what it accepts");
    const maxBytes = Math.max(1, Math.min(Math.floor(init.maxBytes ?? DEFAULT_COLLECTOR_MAX_BYTES), EGRESS_CEILINGS.maxBytes));
    const res = await guardedGet(url, edges, {
      timeoutMs: opts.timeoutMs ?? COLLECTOR_TIMEOUT_MS, maxBytes, maxRedirects: 0,
      accept, contentTypes: acceptedTypes(accept), requestHeaders, redirects: "report",
    });
    const headers: Record<string, string | null> = {
      "content-type": res.contentType, etag: res.etag, "last-modified": res.lastModified, location: res.location,
      "retry-after": res.retryAfter, "content-length": res.ok ? String(res.bytes.byteLength) : null,
    };
    return {
      status: res.status,
      headers: { get: (name: string) => headers[name.toLowerCase()] ?? null },
      arrayBuffer: async () => res.bytes.slice().buffer,
    };
  };
}
