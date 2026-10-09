/**
 * Developer Directory — the endpoints answer this machine and nobody else.
 *
 * The development server binds every interface (`server.listen(port)` with no host, and Vite's
 * `host: true`), so anyone on the same network can reach it. The directory's endpoints describe the
 * checkout and the configuration, so they refuse any request that did not arrive over loopback.
 *
 * Two checks, each for a different attacker:
 *
 *   1. The SOCKET's peer address. Not `req.ip`, which honours `trust proxy` and so `X-Forwarded-For`;
 *      not any header at all, because a header is whatever the client chose to send. A machine on the
 *      LAN can write `X-Forwarded-For: 127.0.0.1`; it cannot make its TCP connection come from
 *      127.0.0.1.
 *   2. The HOST header names loopback. This one is not about the LAN: it is DNS rebinding. A page on
 *      `evil.example` can re-point its own name at 127.0.0.1, and the developer's browser then opens a
 *      genuinely-loopback socket — check 1 passes — while sending `Host: evil.example`. Refusing a
 *      non-loopback Host is what stops that page reading the response.
 *
 * DEVELOPMENT ONLY — see `./routeTable.ts`.
 */
import type { NextFunction, Request, Response } from "express";

const LOOPBACK_ADDRESSES = new Set(["127.0.0.1", "::1", "::ffff:127.0.0.1"]);
const LOOPBACK_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]"]);

export function isLoopbackAddress(address: string | undefined): boolean {
  if (!address) return false;
  if (LOOPBACK_ADDRESSES.has(address)) return true;
  // The whole of 127.0.0.0/8 is loopback, in either notation.
  return /^(::ffff:)?127\.\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(address);
}

/** `localhost:3000` -> true; `evil.example`, `localhost.evil.example`, absent -> false. */
export function isLoopbackHost(host: string | undefined): boolean {
  if (!host) return false;
  const name = host.startsWith("[") ? host.slice(0, host.indexOf("]") + 1) : host.split(":")[0]!;
  return LOOPBACK_HOSTS.has(name.toLowerCase());
}

export type GuardRefusal = { status: 403; reason: string };

/** The decision, separated from Express so a test can hand it any socket address and header. */
export function loopbackDecision(remoteAddress: string | undefined, host: string | undefined): GuardRefusal | null {
  if (!isLoopbackAddress(remoteAddress)) return { status: 403, reason: "The developer directory answers loopback connections only." };
  if (!isLoopbackHost(host)) return { status: 403, reason: "The developer directory answers requests addressed to localhost only." };
  return null;
}

export function loopbackOnly(req: Request, res: Response, next: NextFunction): void {
  const refusal = loopbackDecision(req.socket.remoteAddress, req.headers.host);
  if (refusal) {
    res.status(refusal.status).type("text/plain").send(refusal.reason);
    return;
  }
  next();
}
