/**
 * SA2 sessions under the HS5 queue rules — no database, a scripted transport.
 *
 * A completed signing session leaves the device by the same rules as a capture: never while the
 * queue is held, never during the retry back-off unless a person forces the pass, never under a
 * sign-in or company other than the one the queue was captured under, and a lost connection stops
 * the pass and backs off rather than marking anything failed. The capture pass asks who the device
 * is acting for only when it has captures to send, so a queue holding nothing but sessions must
 * ask before it sends them.
 */
import { describe, expect, it } from "vitest";
import type { SessionObservation } from "@shared/clientContract";
import type { AttestSessionSubmitResponse } from "@shared/attest";
import { FlagConnectivity, MemoryKeystore, MemoryStore, MemoryVault, SettableClock } from "../client/src/runtime/adapters/memory";
import { SyncEngine } from "../client/src/runtime/syncEngine";
import type { LocalAttestSession, Transport } from "../client/src/runtime/contracts";

const trpcError = (code: string, httpStatus: number) => Object.assign(new Error(code), { name: "TRPCClientError", data: { code, httpStatus } });
const OWNER = { userRef: "user:7", tenantId: "ORG-A" };

function rig(opts: { submit?: (n: number) => unknown; session?: () => Promise<SessionObservation> } = {}) {
  const clock = new SettableClock(new Date("2026-10-08T12:00:00Z"));
  const keystore = new MemoryKeystore(clock);
  const vault = new MemoryVault(keystore);
  const store = new MemoryStore();
  const net = new FlagConnectivity(true);
  let submits = 0;
  const transport: Transport = {
    enroll: async () => ({ deviceRef: "DEV-1", status: "active" }),
    activate: async () => ({ status: "active" }),
    rotateKey: async () => ({ status: "rotated" }),
    uploadEvidence: async () => { throw new Error("no captures in this suite"); },
    sealEvidence: async () => { throw new Error("no captures in this suite"); },
    receivePackage: async () => { throw new Error("no captures in this suite"); },
    submitAttestSession: async (i): Promise<AttestSessionSubmitResponse> => {
      submits++;
      const e = opts.submit?.(submits); if (e) throw e;
      const sessionRef = (JSON.parse(i.signedPayloadJson) as { session: { sessionRef: string } }).session.sessionRef;
      return { state: "accepted", sessionRef, revisionState: "completed", signerState: "completed", marks: [], clockSkewMs: 0 };
    },
  };
  const engine = new SyncEngine({ store, vault, keystore, transport, connectivity: net, clock, platform: "android", jitter: () => 0, session: opts.session });
  /** A session completed offline: signed at completion, its marks (none here) already on the server. */
  const completed = async (localId = "S1"): Promise<LocalAttestSession> => {
    const now = clock.now().toISOString();
    const s: LocalAttestSession = {
      localId, sessionRef: `DEV-1:${localId}`, revisionRef: "ATR-1", revisionHashAtStart: "ab".repeat(32), signerRef: "ATS-1",
      authMethod: "device_auth", consentVersion: "v1", marks: [], startedAt: now, completedAt: now, gps: null,
      deviceSignature: { keyFingerprint: await keystore.fingerprint(), signatureP1363Base64: "c2ln", signedAt: now },
      state: "queued", attempts: 0, lastError: null, lastCode: null, serverResult: null, createdAt: now, updatedAt: now,
    };
    await store.putAttestSession(s);
    return s;
  };
  return { clock, store, engine, net, completed, submits: () => submits };
}

describe("signing sessions obey the queue rules captures obey", () => {
  it("with no captures queued, asks who the device is acting for before sending a session — and binds the queue on the first answer", async () => {
    const r = rig({ session: async () => ({ state: "confirmed", scope: OWNER }) });
    await r.engine.enroll();
    await r.completed();
    const out = await r.engine.syncOnce();
    expect(out).toMatchObject({ attempted: true, sessions: { sent: 1, accepted: 1 } });
    expect(await r.engine.boundScope()).toEqual(OWNER);
  });

  it("never sends a session under another sign-in or company, and keeps it for its owner", async () => {
    let who: SessionObservation = { state: "confirmed", scope: OWNER };
    const r = rig({ session: async () => who });
    await r.engine.enroll();
    await r.engine.syncOnce();   // nothing queued yet: binds nothing
    await r.completed("S0");
    await r.engine.syncOnce();   // the owner sends one: the queue is bound to them
    expect(r.submits()).toBe(1);
    const s = await r.completed("S1");
    who = { state: "confirmed", scope: { userRef: "user:9", tenantId: "ORG-A" } };
    const out = await r.engine.syncOnce();
    expect(out).toMatchObject({ scope: "switch", sessions: { sent: 0 } });
    expect(r.submits()).toBe(1);
    expect((await r.store.getAttestSession(s.localId))!.state).toBe("queued");
    who = { state: "revoked" };
    expect(await r.engine.syncOnce()).toMatchObject({ scope: "revoked", sessions: { sent: 0 } });
    expect(r.submits()).toBe(1);
  });

  it("sends nothing while the queue is held, forced or not", async () => {
    const r = rig();
    await r.engine.enroll();
    await r.completed();
    await r.store.setMeta("syncHold", "reauth");
    await r.store.setMeta("syncHoldReason", "session expired");
    expect(await r.engine.syncOnce({ force: true })).toMatchObject({ next: "reauth", sessions: { sent: 0 } });
    expect(r.submits()).toBe(0);
  });

  it("a lost connection stops the pass and backs off; the session stays queued; a forced pass sends it and resets the back-off", async () => {
    const r = rig({ submit: n => (n === 1 ? new Error("ECONNRESET: connection dropped") : null) });
    await r.engine.enroll();
    const a = await r.completed("S1");
    const b = await r.completed("S2");
    const dropped = await r.engine.syncOnce();
    expect(dropped).toMatchObject({ attempted: true, next: "retry", retryAt: expect.any(String), sessions: { sent: 0 } });
    expect(r.submits()).toBe(1);   // the pass stopped at the first device-wide failure; S2 was not sent into it
    for (const s of [a, b]) expect((await r.store.getAttestSession(s.localId))!.state).toBe("queued");
    expect(await r.engine.syncOnce()).toMatchObject({ next: "retry", sessions: { sent: 0 } });   // inside the back-off
    expect(r.submits()).toBe(1);
    const forced = await r.engine.syncOnce({ force: true });
    expect(forced).toMatchObject({ next: null, sessions: { sent: 2, accepted: 2 } });
    expect(await r.store.getMeta("syncNotBefore")).toBe("");
  });

  it("an expired sign-in while sending a session holds the queue for re-authentication", async () => {
    const r = rig({ submit: () => trpcError("UNAUTHORIZED", 401) });
    await r.engine.enroll();
    const s = await r.completed();
    expect(await r.engine.syncOnce()).toMatchObject({ next: "reauth", sessions: { sent: 0 } });
    expect((await r.engine.hold())?.hold).toBe("reauth");
    expect((await r.store.getAttestSession(s.localId))!).toMatchObject({ state: "queued", lastError: "UNAUTHORIZED" });
  });

  it("a refusal that is not device-wide leaves that session queued and carries on with the next", async () => {
    const r = rig({ submit: n => (n === 1 ? trpcError("FORBIDDEN", 403) : null) });
    await r.engine.enroll();
    const a = await r.completed("S1");
    await r.completed("S2");
    const out = await r.engine.syncOnce();
    expect(out).toMatchObject({ next: null, sessions: { sent: 1, accepted: 1 } });
    expect((await r.store.getAttestSession(a.localId))!).toMatchObject({ state: "queued", lastError: "FORBIDDEN" });
  });
});
