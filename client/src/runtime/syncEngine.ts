/**
 * The sync engine — the device's half of the v20.20 protocol.
 *
 * For each queued capture, in order: upload the bytes (idempotent by the
 * device's reference — a retry returns the same id), seal (a retry that finds
 * it already sealed is a success), then send a signed package whose items
 * declare the hashes the device computed. The server recomputes and verifies
 * against the seal; the receipt decides each item's state.
 *
 * A revoked device is told so once and stops trying — its captures are
 * retained as failed with the reason, for recapture on an enrolled device.
 * Key rotation happens here too, before the push, when the key is old.
 *
 * A send that does not complete is handled by the HS5 queue rules
 * (`shared/clientContract.ts`): a lost connection or a busy server leaves the
 * capture queued and backs the engine off; an expired session or a refused app
 * version holds the whole queue until it is cleared; a lost versioned write is
 * a conflict; only a real refusal is `failed`. The first device-wide failure
 * stops the pass — sending the rest into the same dead connection would only
 * mark them too.
 */

import { ATTEST_ENVELOPE_FORMAT, ATTEST_SESSION_FORMAT, attestRefusalIsSettled, type AttestEnvelope, type OfflineAttestMark } from "@shared/attest";
import { classifySendFailure, queueDisposition, retryDelayMs, scopeTransition, type QueueDisposition, type ScopeTransition, type SessionObservation, type SessionScope } from "@shared/clientContract";
import { isDirectCapture, type CaptureKind, type Clock, type Connectivity, type FileVault, type Keystore, type LocalAttestSession, type LocalCapture, type LocalStore, type Transport } from "./contracts";
import { canonicalJson, sha256Hex, sha256HexOfString, toBase64 } from "./crypto";
import { Outbox } from "./outbox";

/** The queue is held until the user signs in again, or the app is updated. */
export type SyncHold = "reauth" | "upgrade";

const errorMessage = (e: unknown) => (e instanceof Error ? e.message : String(e));

export const KEY_ROTATION_DAYS = 30;
export const MAX_ITEMS_PER_PACKAGE = 500;
/**
 * Safety and legal-state evidence outruns bulk media. Age orders records only
 * inside a tier, so 500 old photos can never starve a newly queued HOS event.
 */
export function captureSyncPriority(kind: CaptureKind): number {
  switch (kind) {
    // A prohibition binds before the server hears about it, and it must reach
    // the server first when signal returns. Nothing outranks an out-of-service
    // order — not photographs, and not an HOS event.
    case "roadside_enforcement":
    case "oos_order":
    case "hos_event":
    case "incident":
    case "defect_report":
      return 0;
    case "pretrip":
    case "posttrip":
    case "tdg_document":
    case "job_accept":
    case "tailgate":
    case "signature":
      return 10;
    case "load_ticket":
    case "disposal_ticket":
    case "fuel_receipt":
    case "expense_receipt":
    case "voice_note":
    // An unclassified scan rides with the tickets rather than with the photos:
    // nobody has established what it is, and a disposal ticket nobody has
    // classified is still a disposal ticket.
    case "scanned_document":
      return 20;
    case "photo":
      return 40;
    // 0205/0206 — never packaged (see DIRECT_CAPTURE_KINDS); ranked only so the switch is total.
    // Their own sender orders them: acknowledgements first.
    case "board_acknowledgement":
    case "board_message":
    case "shift_response":
      return 10;
  }
}

export function prioritizeQueuedCaptures(captures: readonly LocalCapture[]): LocalCapture[] {
  return [...captures].sort((a, b) =>
    captureSyncPriority(a.kind) - captureSyncPriority(b.kind)
    || a.capturedAt.localeCompare(b.capturedAt)
    || a.localId.localeCompare(b.localId)
  );
}


/** SA2 — what happened to the signing sessions waiting on the device: sent, settled, refused, or still waiting for their marks. */
export type AttestSessionSyncOutcome = { sent: number; accepted: number; rejected: number; waiting: number };

export type SyncOutcome = {
  attempted: boolean;
  reason: string;
  packageRef: string | null;
  synchronized: number;
  failed: number;
  conflicts: number;
  deviceStatus: "active" | "revoked" | "unknown";
  rotatedKey: boolean;
  /** Set when the pass stopped on a device-wide failure: what the queue does next. */
  next: Extract<QueueDisposition, "retry" | "reauth" | "upgrade"> | null;
  /** For `retry`: the earliest time an automatic pass will try again. */
  retryAt: string | null;
  /**
   * Set when the pass did not send because of who the device is acting for
   * (`scopeTransition`): `switch` — the queue belongs to another sign-in or
   * company; `hold` — the session is not confirmed; `revoked` — access was
   * withdrawn, so the shell should also stop showing cached records.
   */
  scope?: Exclude<ScopeTransition, "keep">;
  /** SA2 — the signing sessions this pass sent after the captures (none when the pass stopped first). */
  sessions: AttestSessionSyncOutcome;
};

const NO_SESSIONS: AttestSessionSyncOutcome = { sent: 0, accepted: 0, rejected: 0, waiting: 0 };

export class SyncEngine {
  private outbox: Outbox;
  constructor(private deps: { store: LocalStore; vault: FileVault; keystore: Keystore; transport: Transport; connectivity: Connectivity; clock: Clock; platform: "android" | "ios" | "web"; jitter?: () => number;
    /**
     * Asks the server who this session is and which company it acts for —
     * `observeSession` over `session.context`. When given, nothing is sent
     * unless that answer matches the person and company the queue was
     * captured under. The shell supplies it; a test rig may leave it out.
     */
    session?: () => Promise<SessionObservation> }) {
    this.outbox = new Outbox(deps.store, deps.vault, deps.clock);
  }

  /** Why the queue is held, if it is. Cleared by `clearHold` once the user has signed in again or the app has updated. */
  async hold(): Promise<{ hold: SyncHold; reason: string } | null> {
    const hold = (await this.deps.store.getMeta("syncHold")) as SyncHold | "" | null;
    return hold ? { hold, reason: (await this.deps.store.getMeta("syncHoldReason")) ?? "" } : null;
  }

  async clearHold(): Promise<void> {
    await this.deps.store.setMeta("syncHold", "");
    await this.deps.store.setMeta("syncHoldReason", "");
  }

  /** Stop at a device-wide failure: hold the queue, or back off before the next automatic pass. */
  private async stopFor(next: NonNullable<SyncOutcome["next"]>, reason: string): Promise<string | null> {
    if (next !== "retry") {
      await this.deps.store.setMeta("syncHold", next);
      await this.deps.store.setMeta("syncHoldReason", reason);
      return null;
    }
    const streak = Number((await this.deps.store.getMeta("syncRetryStreak")) ?? "0") + 1;
    await this.deps.store.setMeta("syncRetryStreak", String(streak));
    const retryAt = new Date(this.deps.clock.now().getTime() + retryDelayMs(streak - 1, (this.deps.jitter ?? Math.random)())).toISOString();
    await this.deps.store.setMeta("syncNotBefore", retryAt);
    return retryAt;
  }

  private async clearBackoff(): Promise<void> {
    await this.deps.store.setMeta("syncRetryStreak", "0");
    await this.deps.store.setMeta("syncNotBefore", "");
  }

  /** Back to `queued`, keeping what was learned (server id, seal) so the retry is cheap and idempotent. */
  private async requeue(localId: string, reason: string): Promise<void> {
    const latest = await this.deps.store.getCapture(localId);
    if (latest?.syncState === "syncing") await this.deps.store.putCapture({ ...latest, syncState: "queued", lastError: reason, updatedAt: this.deps.clock.now().toISOString() });
  }

  /** The person and company this device's queue was captured under, once bound. */
  async boundScope(): Promise<Pick<SessionScope, "userRef" | "tenantId"> | null> {
    const userRef = await this.deps.store.getMeta("scopeUserRef");
    const tenantId = await this.deps.store.getMeta("scopeTenantId");
    return userRef && tenantId ? { userRef, tenantId } : null;
  }

  /**
   * Null when the pass may send. The first confirmed session binds the queue;
   * from then on only that person in that company can hand it over. Another
   * sign-in gets `switch` — the shell opens a separate store for it under
   * `localNamespace` — and this queue waits for its owner. It is never
   * re-attributed by sending it under whoever is signed in now.
   */
  private async checkScope(): Promise<{ transition: Exclude<ScopeTransition, "keep">; reason: string; next: SyncOutcome["next"] } | null> {
    if (!this.deps.session) return null;
    let observed: SessionObservation;
    try { observed = await this.deps.session(); }
    catch (e) { observed = classifySendFailure(e) === "unauthenticated" ? { state: "unconfirmed", why: "sign_in" } : { state: "unreachable" }; }
    const bound = await this.boundScope();
    const transition = scopeTransition(bound, observed);
    if (transition === "keep") return null;
    if (transition === "switch" && !bound && observed.state === "confirmed") {
      await this.deps.store.setMeta("scopeUserRef", observed.scope.userRef);
      await this.deps.store.setMeta("scopeTenantId", observed.scope.tenantId);
      return null;
    }
    if (transition === "revoked") return { transition, reason: "Your access to this company was withdrawn — captures stay on the device for an administrator and are not sent", next: null };
    if (transition === "switch") return { transition, reason: "These captures were made under another sign-in or company — they wait for that person and are not sent under this one", next: null };
    const why = observed.state === "unconfirmed" ? observed.why : "unreachable";
    return {
      transition,
      reason: why === "sign_in" ? "Sign in again to send — captures stay queued on the device" : why === "choose_organization" ? "Choose which company you are working for to send — captures stay queued on the device" : "Could not confirm your session — captures stay queued on the device",
      next: why === "sign_in" ? "reauth" : null,
    };
  }

  /** Enroll once; the server assigns the device reference and the office activates it. */
  async enroll(displayName?: string): Promise<{ deviceRef: string; status: string }> {
    const existing = await this.deps.store.getMeta("deviceRef");
    if (existing) return { deviceRef: existing, status: (await this.deps.store.getMeta("deviceStatus")) ?? "enrolled" };
    const r = await this.deps.transport.enroll({ platform: this.deps.platform, publicKeySpkiBase64: await this.deps.keystore.publicKeySpkiBase64(), keystoreAttestation: await this.deps.keystore.attestation(), displayName });
    await this.deps.store.setMeta("deviceRef", r.deviceRef);
    await this.deps.store.setMeta("deviceStatus", r.status);
    return r;
  }

  /** Activation is the device's own second step — the worker completes enrolment from the tablet. */
  async activate(): Promise<{ status: string }> {
    const deviceRef = await this.deps.store.getMeta("deviceRef");
    if (!deviceRef) throw new Error("Enroll before activating");
    const r = await this.deps.transport.activate({ deviceRef });
    await this.deps.store.setMeta("deviceStatus", r.status);
    return r;
  }

  /** The manifest the device signs for a capture: what it is, when, where, and its files' hashes. */
  static manifestOf(c: LocalCapture): string {
    return canonicalJson({ kind: c.kind, formKey: c.formKey, title: c.title, category: c.category, fields: c.fields, capturedAt: c.capturedAt, gps: c.gps, jobId: c.jobId, unitId: c.unitId, files: c.files.map(f => ({ fileName: f.fileName, mimeType: f.mimeType, bytes: f.bytes, contentHash: f.contentHash })) });
  }

  /**
   * One pass: the queued captures as a signed package, then (SA2) every signing session whose mark
   * files are now on the server, as its own signed envelope. A session is never sent ahead of its
   * marks: the server verifies the strokes it holds, so it must hold them first (§6.2 step 4).
   * Sessions obey the same queue rules as captures: nothing is sent while the device is offline,
   * unenrolled, revoked, held, backing off, stopped on a device-wide failure, or signed in as anyone
   * but the person and company the queue was captured under. `force` is for a person pressing
   * "sync now" or the connection coming back: it skips the retry back-off, never a hold.
   */
  async syncOnce(opts: { force?: boolean } = {}): Promise<SyncOutcome> {
    const captures = await this.syncCaptures(opts);
    const done = (sessions: AttestSessionSyncOutcome = NO_SESSIONS): SyncOutcome => ({ ...captures, sessions });
    if (captures.next || captures.scope || captures.deviceStatus === "revoked") return done();
    if (!(await this.deps.connectivity.online())) return done();
    const deviceRef = await this.deps.store.getMeta("deviceRef");
    if (!deviceRef || (await this.deps.store.getMeta("deviceStatus")) === "revoked") return done();
    const queued = await this.completedQueuedSessions();
    if (queued.length === 0) return done();
    // With no captures to send, the capture pass never asked who this device is acting for; a session needs that answer too.
    if (!captures.attempted) {
      const scope = await this.checkScope();
      if (scope) return { ...captures, reason: scope.reason, next: scope.next, scope: scope.transition, sessions: NO_SESSIONS };
    }
    const { outcome: sessions, stop, answered } = await this.sendAttestSessions(deviceRef, queued);
    const attempted = captures.attempted || sessions.sent > 0 || stop !== null;
    let next: SyncOutcome["next"] = captures.next;
    let retryAt: string | null = captures.retryAt;
    if (stop) { next = stop.next; retryAt = await this.stopFor(stop.next, stop.reason); }
    else if (answered && !captures.attempted) await this.clearBackoff();   // the server answered: the connection is good
    const reason = stop ? `Signing sessions stay queued (${stop.reason})`
      : captures.attempted ? captures.reason
      : sessions.sent > 0 ? `Sent ${sessions.sent} signing session(s)`
      : sessions.waiting > 0 ? `${sessions.waiting} signing session(s) waiting for their marks to synchronize`
      : captures.reason;
    return { ...captures, attempted, reason, next, retryAt, sessions };
  }

  /**
   * SA2 — the session envelope (§6.2–6.3). Built from the session the device key signed at completion
   * plus the evidence ids its marks received when they synchronized; signed again by the current key
   * at send time with a fresh nonce; sent as exact bytes. The answer is a code: settled sessions
   * (accepted, already recorded, replayed) become synchronized; anything else is retained as failed
   * with the office's reason, because retrying cannot change a superseded document.
   */
  async pushAttestSessions(deviceRef: string): Promise<AttestSessionSyncOutcome> {
    return (await this.sendAttestSessions(deviceRef, await this.completedQueuedSessions())).outcome;
  }

  private async completedQueuedSessions(): Promise<LocalAttestSession[]> {
    return (await this.deps.store.listAttestSessions({ state: "queued" })).filter(s => s.deviceSignature && s.completedAt);
  }

  private async sendAttestSessions(deviceRef: string, queued: LocalAttestSession[]): Promise<{ outcome: AttestSessionSyncOutcome; stop: { next: NonNullable<SyncOutcome["next"]>; reason: string } | null; answered: boolean }> {
    const out: AttestSessionSyncOutcome = { sent: 0, accepted: 0, rejected: 0, waiting: 0 };
    let stop: { next: NonNullable<SyncOutcome["next"]>; reason: string } | null = null;
    let answered = false;
    const put = async (s: LocalAttestSession, patch: Partial<LocalAttestSession>) => { await this.deps.store.putAttestSession({ ...s, ...patch, updatedAt: this.deps.clock.now().toISOString() }); };
    for (const s of queued) {
      if (!s.deviceSignature || !s.completedAt) continue;   // not completed: nothing to send
      const marks: OfflineAttestMark[] = [];
      let ready = true;
      for (const m of s.marks) {
        const ids: (number | null)[] = [];
        for (const capId of [m.strokeCaptureId, m.renderCaptureId]) {
          if (!capId) { ids.push(null); continue; }
          const c = await this.deps.store.getCapture(capId);
          if (!c || c.syncState !== "synchronized" || c.serverEvidenceId == null) { ready = false; break; }
          ids.push(c.serverEvidenceId);
        }
        if (!ready) break;
        marks.push({
          fieldKey: m.fieldKey, markKind: m.markKind, inputKind: m.inputKind, valueText: m.valueText,
          strokeEvidenceRecordId: ids[0] ?? null, strokeHash: m.strokeHash, renderedEvidenceRecordId: ids[1] ?? null, renderedHash: m.renderedHash,
          canvas: m.canvas, pointCount: m.pointCount, strokeCount: m.strokeCount, durationMs: m.durationMs, pressureAvailable: m.pressureAvailable,
        });
      }
      if (!ready) { out.waiting++; continue; }
      const nowIso = this.deps.clock.now().toISOString();
      const nonce = Array.from(globalThis.crypto.getRandomValues(new Uint8Array(24))).map(b => b.toString(16).padStart(2, "0")).join("");
      const envelope: AttestEnvelope = {
        format: ATTEST_ENVELOPE_FORMAT, deviceRef, nonce, signedAt: nowIso, deviceClockAt: nowIso,
        session: {
          format: ATTEST_SESSION_FORMAT, sessionRef: s.sessionRef, revisionRef: s.revisionRef, revisionHashAtStart: s.revisionHashAtStart, signerRef: s.signerRef,
          authMethod: s.authMethod, consentVersion: s.consentVersion, marks, startedAt: s.startedAt, completedAt: s.completedAt, gps: s.gps, capturedOffline: true, deviceSignature: s.deviceSignature,
        },
      };
      const signedPayloadJson = canonicalJson(envelope);
      const signatureP1363Base64 = await this.deps.keystore.signP1363(new TextEncoder().encode(signedPayloadJson));
      await put(s, { state: "syncing", attempts: s.attempts + 1 });
      let r: Awaited<ReturnType<Transport["submitAttestSession"]>>;
      try {
        r = await this.deps.transport.submitAttestSession({ deviceRef, signedWithFingerprint: await this.deps.keystore.fingerprint(), signatureP1363Base64, signedPayloadJson });
      } catch (e) {
        // A send that did not complete is never a refusal of the session: it stays queued, reason kept,
        // the same session next time. A device-wide failure (lost connection, expired sign-in, refused
        // app version) also stops the pass under the HS5 queue rules, exactly as it does for captures.
        await put(s, { state: "queued", attempts: s.attempts + 1, lastError: errorMessage(e) });
        const disposition = queueDisposition(classifySendFailure(e));
        if (disposition === "retry" || disposition === "reauth" || disposition === "upgrade") { stop = { next: disposition, reason: errorMessage(e) }; break; }
        continue;
      }
      answered = true;
      out.sent++;
      if (r.state !== "rejected") { out.accepted++; await put(s, { state: "synchronized", attempts: s.attempts + 1, lastError: null, lastCode: null, serverResult: r }); continue; }
      if (attestRefusalIsSettled(r.code)) { out.accepted++; await put(s, { state: "synchronized", attempts: s.attempts + 1, lastError: null, lastCode: r.code, serverResult: r }); continue; }
      if (r.handling.action === "retry") {
        // Nothing is wrong with the session: an earlier delivery of the same bytes has not landed yet.
        // Keep it queued; the next pass sends it with a fresh nonce and `sessionRef` makes that one act.
        out.waiting++;
        await put(s, { state: "queued", attempts: s.attempts + 1, lastError: r.reason, lastCode: r.code, serverResult: r });
        continue;
      }
      out.rejected++;
      if (r.handling.action === "stop_and_prompt") {
        // A wrong clock refuses every envelope the same way: hold this session as queued with the
        // instruction, stop sending, and let the person fix the device. Nothing is lost.
        await put(s, { state: "queued", attempts: s.attempts + 1, lastError: r.reason, lastCode: r.code, serverResult: r });
        break;
      }
      if (r.code === "DEVICE_NOT_ACTIVE" || r.code === "DEVICE_NOT_ENROLLED") await this.deps.store.setMeta("deviceStatus", "revoked");
      await put(s, { state: "failed", attempts: s.attempts + 1, lastError: r.reason, lastCode: r.code, serverResult: r });
    }
    return { outcome: out, stop, answered };
  }

  private async syncCaptures(opts: { force?: boolean }): Promise<Omit<SyncOutcome, "sessions">> {
    const none = (reason: string, deviceStatus: SyncOutcome["deviceStatus"] = "unknown", next: SyncOutcome["next"] = null, retryAt: string | null = null): Omit<SyncOutcome, "sessions"> => ({ attempted: false, reason, packageRef: null, synchronized: 0, failed: 0, conflicts: 0, deviceStatus, rotatedKey: false, next, retryAt });
    if (!(await this.deps.connectivity.online())) return none("Offline — captures are queued on the device and will sync when a connection returns");
    const deviceRef = await this.deps.store.getMeta("deviceRef");
    if (!deviceRef) return none("Device not enrolled");
    if ((await this.deps.store.getMeta("deviceStatus")) === "revoked") return none("This device was revoked — recapture on an enrolled device", "revoked");
    const held = await this.hold();
    if (held) return none(held.hold === "reauth" ? `Sign in again to send — captures stay queued on the device (${held.reason})` : `Update the app to send — captures stay queued on the device (${held.reason})`, "unknown", held.hold);
    const notBefore = await this.deps.store.getMeta("syncNotBefore");
    if (!opts.force && notBefore && new Date(notBefore).getTime() > this.deps.clock.now().getTime()) return none(`Waiting to retry — captures stay queued on the device until ${notBefore}`, "unknown", "retry", notBefore);

    // 0205/0206 — direct captures (a message, an acknowledgement, a response to open work) go to
    // their own procedure through BoardQueue. Packaging one would upload a conversation as evidence.
    const queued = prioritizeQueuedCaptures((await this.deps.store.listCaptures({ syncState: "queued" })).filter(c => !isDirectCapture(c.kind))).slice(0, MAX_ITEMS_PER_PACKAGE);
    if (queued.length === 0) return none("Nothing to sync", "active");
    // Asked only when there is something to send: who is signed in, and for which company.
    const scope = await this.checkScope();
    if (scope) return { ...none(scope.reason, "unknown", scope.next), scope: scope.transition };

    // Rotate an old key before pushing with it.
    let rotated = false;
    const keyAge = (this.deps.clock.now().getTime() - new Date(await this.deps.keystore.createdAt()).getTime()) / 86_400_000;
    if (keyAge >= KEY_ROTATION_DAYS) {
      const r = await this.deps.keystore.rotate();
      await this.deps.transport.rotateKey({ deviceRef, newPublicKeySpkiBase64: r.newPublicKeySpkiBase64, reason: `Scheduled rotation at ${Math.floor(keyAge)} days` });
      rotated = true;
    }

    // A package reference is unique by a durable per-device sequence, never by
    // the clock — a device clock can stall, jump, or be set back.
    const seq = Number((await this.deps.store.getMeta("packageSeq")) ?? "0") + 1;
    await this.deps.store.setMeta("packageSeq", String(seq));
    const packageRef = `PKG-${deviceRef}-${seq.toString(36).padStart(6, "0")}`;
    const queuedAt = this.deps.clock.now();
    const items: Parameters<Transport["receivePackage"]>[0]["items"] = [];
    const byEvidenceId = new Map<number, LocalCapture>();
    let failed = 0;
    let conflicts = 0;
    let stoppedBy: { next: NonNullable<SyncOutcome["next"]>; reason: string } | null = null;

    for (const c of queued) {
      await this.outbox.markSyncing(c.localId, packageRef);
      try {
        // 1. Upload — idempotent by the device's reference.
        let evidenceId = c.serverEvidenceId;
        if (evidenceId == null) {
          const primary = c.files[0] ?? null;
          const bytes = primary ? await this.deps.vault.get(primary.vaultRef) : new TextEncoder().encode(SyncEngine.manifestOf(c));
          const up = await this.deps.transport.uploadEvidence({
            title: c.title, category: c.category, fileName: primary?.fileName ?? `${c.kind}.json`, mimeType: primary?.mimeType ?? "application/json", dataBase64: toBase64(bytes),
            latitude: c.gps?.latitude, longitude: c.gps?.longitude, notes: c.formKey ? `form:${c.formKey}` : undefined, clientCaptureRef: `${deviceRef}:${c.localId}`, capturedAt: new Date(c.capturedAt),
          });
          evidenceId = up.id;
          await this.outbox.setServerEvidenceId(c.localId, evidenceId);
        }
        // 2. Seal with the hash the device computed. Already sealed is success.
        const contentHash = c.files[0]?.contentHash ?? (await sha256HexOfString(SyncEngine.manifestOf(c)));
        let sealManifestHash = c.sealManifestHash;
        if (!c.sealed) {
          const sealed = await this.deps.transport.sealEvidence({ evidenceId, contentHash, recordType: c.kind, relationships: [...(c.jobId ? [{ entityType: "job", entityId: c.jobId, relation: "captured_for" }] : []), ...(c.unitId ? [{ entityType: "unit", entityId: c.unitId, relation: "captured_on" }] : [])], deviceId: deviceRef, devicePlatform: this.deps.platform });
          sealManifestHash = sealed.manifestHash ?? sealManifestHash;
          await this.outbox.setSealed(c.localId, sealManifestHash);
        }
        // 3. The package item: what the device declares — the content hash it sealed with, and the
        //    seal's own manifest hash as the server returned it. The server recomputes the content
        //    hash from the bytes it stored; the device's "computed" value is only its declaration.
        const declaredManifestHash = sealManifestHash ?? (await sha256HexOfString(SyncEngine.manifestOf(c)));
        items.push({
          evidenceRecordId: evidenceId, declaredContentHash: contentHash, declaredManifestHash,
          computedContentHash: contentHash, computedManifestHash: declaredManifestHash,
          captureAuthorizationClaim: c.captureAuthorizationClaim,
          captureAuthorizationReason: c.captureAuthorizationReason,
        });
        byEvidenceId.set(evidenceId, c);
      } catch (e) {
        const disposition = queueDisposition(classifySendFailure(e));
        if (disposition === "failed") { failed++; await this.outbox.markFailed(c.localId, errorMessage(e)); continue; }
        if (disposition === "needs_person") { conflicts++; await this.outbox.markConflict(c.localId, errorMessage(e)); continue; }
        // Device-wide: this capture goes back to the queue and the pass stops here.
        await this.requeue(c.localId, errorMessage(e));
        stoppedBy = { next: disposition, reason: errorMessage(e) };
        break;
      }
    }

    // A held session or app cannot send a package either; what was prepared goes back to the queue
    // with its server id and seal kept. A lost connection still tries: the package may get through.
    if (stoppedBy && stoppedBy.next !== "retry") {
      for (const c of Array.from(byEvidenceId.values())) await this.requeue(c.localId, stoppedBy.reason);
      await this.stopFor(stoppedBy.next, stoppedBy.reason);
      return { attempted: true, reason: stoppedBy.reason, packageRef, synchronized: 0, failed, conflicts, deviceStatus: "active", rotatedKey: rotated, next: stoppedBy.next, retryAt: null };
    }
    if (items.length === 0) {
      const retryAt = stoppedBy ? await this.stopFor("retry", stoppedBy.reason) : null;
      return { attempted: true, reason: stoppedBy ? `Connection lost — captures stay queued (${stoppedBy.reason})` : "Every item failed before packaging", packageRef, synchronized: 0, failed, conflicts, deviceStatus: "active", rotatedKey: rotated, next: stoppedBy ? "retry" : null, retryAt };
    }

    // 4. Sign the complete canonical package with the non-exportable device key.
    // WebCrypto ECDSA emits IEEE-P1363 r||s; the server verifies that exact format.
    const signedAt = this.deps.clock.now();
    const nonceBytes = globalThis.crypto.getRandomValues(new Uint8Array(24));
    const nonce = Array.from(nonceBytes).map(b => b.toString(16).padStart(2, "0")).join("");
    const recordUpdates: Parameters<Transport["receivePackage"]>[0]["recordUpdates"] = [];
    const payload = canonicalJson({ deviceRef, packageRef, queuedAt: queuedAt.toISOString(), signedAt: signedAt.toISOString(), nonce, items, recordUpdates });
    const signatureP1363Base64 = await this.deps.keystore.signP1363(new TextEncoder().encode(payload));
    let receipt: Awaited<ReturnType<Transport["receivePackage"]>>;
    try {
      receipt = await this.deps.transport.receivePackage({ deviceRef, packageRef, queuedAt, signedWithFingerprint: await this.deps.keystore.fingerprint(), signedAt, nonce, signatureP1363Base64, items, recordUpdates });
    } catch (e) {
      // Upload/seal may have succeeded before the send failed; each prepared capture keeps its
      // server id and seal, so whatever happens next is an idempotent retry, never a duplicate.
      const reason = errorMessage(e);
      const disposition = queueDisposition(classifySendFailure(e));
      const prepared = Array.from(byEvidenceId.values());
      if (disposition === "failed" || disposition === "needs_person") {
        for (const c of prepared) {
          if (disposition === "failed") await this.outbox.markFailed(c.localId, reason);
          else await this.outbox.markConflict(c.localId, reason);
        }
        return { attempted: true, reason, packageRef, synchronized: 0, failed: failed + (disposition === "failed" ? prepared.length : 0), conflicts: conflicts + (disposition === "needs_person" ? prepared.length : 0), deviceStatus: "active", rotatedKey: rotated, next: null, retryAt: null };
      }
      for (const c of prepared) await this.requeue(c.localId, reason);
      const retryAt = await this.stopFor(disposition, reason);
      return { attempted: true, reason, packageRef, synchronized: 0, failed, conflicts, deviceStatus: "active", rotatedKey: rotated, next: disposition, retryAt };
    }
    await this.deps.store.putPackage({ packageRef, captureIds: Array.from(byEvidenceId.values()).map(c => c.localId), queuedAt: queuedAt.toISOString(), state: receipt.state === "rejected" ? "rejected" : receipt.rejected > 0 ? "partial" : "accepted", receipt, attempts: 1 });

    if (receipt.state === "rejected") {
      const revoked = /revoked|not enrolled|unknown device|suspended/i.test(receipt.reason ?? "");
      if (revoked) await this.deps.store.setMeta("deviceStatus", "revoked");
      for (const c of Array.from(byEvidenceId.values())) await this.outbox.markFailed(c.localId, receipt.reason ?? "Package rejected");
      return { attempted: true, reason: receipt.reason ?? "Package rejected", packageRef, synchronized: 0, failed: failed + byEvidenceId.size, conflicts, deviceStatus: revoked ? "revoked" : "active", rotatedKey: rotated, next: null, retryAt: null };
    }
    let synchronized = 0;
    const verdicts = new Map((receipt.itemVerdicts ?? []).map(v => [v.evidenceRecordId, v]));
    for (const [id, c] of Array.from(byEvidenceId.entries())) {
      const v = verdicts.get(id);
      if (v && v.outcome === "rejected") { failed++; await this.outbox.markFailed(c.localId, v.reason ?? "Hash mismatch — the server received different bytes than the device sealed"); }
      else if (!v && receipt.rejected > 0 && receipt.verified === 0) { failed++; await this.outbox.markFailed(c.localId, "Package not verified"); }
      else { synchronized++; await this.outbox.markSynchronized(c.localId); }
    }
    // The server answered. If the pass stopped early on a lost connection, the rest of the queue
    // still waits out the back-off; otherwise the connection is good and the back-off resets.
    let retryAt: string | null = null;
    if (stoppedBy) retryAt = await this.stopFor("retry", stoppedBy.reason);
    else await this.clearBackoff();
    return { attempted: true, reason: stoppedBy ? `Sent ${items.length} item(s); connection lost before the rest — they stay queued (${stoppedBy.reason})` : `Sent ${items.length} item(s)`, packageRef, synchronized, failed, conflicts: conflicts + receipt.conflicts, deviceStatus: "active", rotatedKey: rotated, next: stoppedBy ? "retry" : null, retryAt };
  }
}

export { sha256Hex };
