/**
 * Sign & Attest SA2 — the pad's output signed offline, synchronized through the real router.
 *
 * docs/sign-attest/SIGN_ATTEST_DESIGN.md §15, the rows SA1 left to SA2: offline signing, offline
 * synchronization, duplicate sync, conflicting offline signatures, voided while offline, device
 * revoked and clock wrong between capture and sync, a witnessed mark on the driver's tablet, the
 * caller who may not witness, and a device that lies about its render. The device side is the memory
 * runtime (the same runtime the field tests prove); the server side is `attest.submitSession`.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

// The object store is remote; here it keeps exactly the bytes it was given, so the server can read
// the sealed strokes back and recompute the render.
const objects = new Map<string, Buffer>();
vi.mock("./storage", () => ({
  storagePut: async (relKey: string, data: Buffer | Uint8Array | string) => { objects.set(relKey, Buffer.from(data as never)); return { key: relKey, url: `mem://${relKey}` }; },
  storageGet: async (relKey: string) => ({ key: relKey, url: `mem://${relKey}` }),
  storageGetSignedUrl: async (relKey: string) => `mem://${relKey}`,
  storageRead: async (relKey: string) => { const b = objects.get(relKey); if (!b) throw new Error(`no object ${relKey}`); return b; },
}));

import mysql from "mysql2/promise";
import { createHash, generateKeyPairSync } from "node:crypto";
import { appRouter } from "./routers";
import { FlagConnectivity, MemoryKeystore, MemoryStore, MemoryVault, SettableClock, memoryProbes } from "../client/src/runtime/adapters/memory";
import { captureGate } from "../client/src/runtime/capabilities";
import { NotOnDeviceError } from "../client/src/runtime/contracts";
import { SyncEngine } from "../client/src/runtime/syncEngine";
import { AttestSigning } from "../client/src/runtime/attestSession";
import { StrokeCapture } from "../client/src/attest/strokeCapture";
import type { LocalSignableRevision, Transport } from "../client/src/runtime/contracts";
import { serializeStrokeDocument, type AttestSessionSubmitResponse } from "../shared/attest";
import { normaliseStrokeDocument, renderStrokeSvg } from "../shared/attestStrokes";

/** No database: the capture gate refuses a drawn mark on a device without the encrypted vault (SPINE item 3). */
describe("the signing flow is gated like every capture path", () => {
  it("refuses the first drawn mark on a device with no file vault, in the runtime's words, and saves nothing", async () => {
    const clock = new SettableClock(new Date("2026-10-04T08:00:00Z"));
    const keystore = new MemoryKeystore(clock);
    const store = new MemoryStore();
    const vault = new MemoryVault(keystore);
    const noVault = { ...memoryProbes(), fileVault: async () => false };
    const signing = new AttestSigning({ store, vault, keystore, clock, gate: captureGate({ probes: noVault, connectivity: new FlagConnectivity(false) }) });
    await store.setMeta("deviceRef", "DEV-T");
    const field = { fieldRef: "ATF-1", fieldKey: "sig", fieldType: "signature" as const, page: 1, xFrac: 0.1, yFrac: 0.1, widthFrac: 0.3, heightFrac: 0.08, signerRef: "ATS-1", required: true, signingOrder: null, subjectLineRef: null, state: "pending" };
    await signing.cacheRevision({ revisionRef: "ATR-1", revisionId: null, revisionHash: "ab".repeat(32), instanceRef: "EV-1", subjectType: "evidence_record", subjectRef: "evidence:1", title: "Scan", pageCount: 1, pageGeometry: null, pageImages: [], fields: [field], signers: [{ signerRef: "ATS-1", displayName: "Dana", partyKind: "internal_user", signerRole: "driver", requiredAuth: "session_login", userId: 7, state: "active" }], jobId: 1, unitId: null });
    const s = await signing.start({ revisionRef: "ATR-1", signerRef: "ATS-1" });
    const pad = new StrokeCapture({ widthPx: 600, heightPx: 200, devicePixelRatio: 2, fieldRef: "ATF-1", widthFrac: 0.3, heightFrac: 0.08 }, () => clock.now());
    pad.begin("touch", 10, 10, 0.5, 0); pad.extend(80, 60, 0.5, 16); pad.end();
    await expect(signing.addDrawnMark(s.localId, "sig", pad.document()!)).rejects.toBeInstanceOf(NotOnDeviceError);
    expect(await store.listCaptures()).toHaveLength(0);
    expect((await store.getAttestSession(s.localId))!.marks).toHaveLength(0);
  });
});

const DB_URL = process.env.DATABASE_URL;
const d = DB_URL ? describe : describe.skip;
let pool: mysql.Pool;
let seq = 293_000_000 + Math.floor(Math.random() * 50_000);
const rnd = () => Math.random().toString(36).slice(2, 9).toUpperCase();
const sha = (s: string | Buffer) => createHash("sha256").update(s).digest("hex");
beforeAll(() => { if (DB_URL) pool = mysql.createPool({ uri: DB_URL, connectionLimit: 6 }); });
afterAll(async () => { await pool?.end(); });
const callerFor = (userId: number) => appRouter.createCaller({ req: {} as never, res: {} as never, user: { id: userId, role: "user" } as never });

async function org() { const orgRef = `ORG-${rnd()}`; await pool.execute("INSERT INTO organizations (orgRef, name, status) VALUES (?,?,'active')", [orgRef, `o ${orgRef}`]); return orgRef; }
async function member(orgRef: string, roles: string[]) {
  const userId = seq++;
  await pool.execute("INSERT INTO organizationMemberships (membershipRef, orgRef, userId, membershipType, status, effectiveFrom, createdByUserId) VALUES (?,?,?,'employee','active','2020-01-01',1)", [`MEM-${rnd()}`, orgRef, userId]);
  for (const role of roles) await pool.execute("INSERT INTO userRoleAssignments (userId, role, scopeType, grantedByUserId, grantedAt) VALUES (?,?,'global',1,NOW())", [userId, role]);
  return userId;
}
async function sealedEvidence(orgRef: string) {
  const [j] = await pool.execute<mysql.ResultSetHeader>("INSERT INTO jobs (jobCode, type, customer, location, status, orgRef) VALUES (?,?,?,?,'dispatched',?)", [`JOB-${rnd()}`, "Hydrovac", "Fixture Energy", "10-22-045-06-W5", orgRef]);
  const jobId = j.insertId;
  // The stored bytes hash to the seal: SA3's finalization reads them and refuses a subject that no longer matches its fingerprint.
  const scan = Buffer.from(`scan-${rnd()}`);
  const contentHash = sha(scan);
  const storageKey = `test/evidence/${rnd()}`;
  objects.set(storageKey, scan);
  const [e] = await pool.execute<mysql.ResultSetHeader>("INSERT INTO evidenceRecords (jobId, title, category, mimeType, storageKey, capturedAt, capturedBy, status, trackingNumber, recordType, sealState, currentVersion) VALUES (?,?,?,?,?,NOW(),1,'verified',?,'disposal_ticket','sealed',1)", [jobId, "Facility ticket 773621", "disposal", "application/octet-stream", storageKey, `EV-${rnd()}`]);
  await pool.execute("INSERT INTO evidenceSeals (evidenceRecordId, version, canonicalManifest, contentHash, manifestHash, sealedAt, sealedByUserId, verificationResult) VALUES (?,1,'{}',?,?,NOW(),1,'verified')", [e.insertId, contentHash, sha(`manifest-${contentHash}`)]);
  return { evidenceId: e.insertId, contentHash, jobId, subjectRef: `evidence:${e.insertId}` };
}
const box = (i: number) => ({ page: 1, xFrac: 0.1, yFrac: 0.05 + i * 0.1, widthFrac: 0.3, heightFrac: 0.06 });
async function rows<T extends mysql.RowDataPacket = mysql.RowDataPacket>(sql: string, params: (string | number | null)[] = []) { const [r] = await pool.execute<T[]>(sql, params); return r; }

/** The device talks to the real router. `beforeSubmit` is the hand that acts between the marks' arrival and the session's. */
function transportFor(userId: number, hooks: { beforeSubmit?: () => Promise<void>; dropSubmit?: boolean; duplicateConcurrently?: boolean } = {}) {
  const c = callerFor(userId);
  const t = {
    lastEnvelope: null as Parameters<Transport["submitAttestSession"]>[0] | null,
    /** Every answer the server gave, including the duplicate's, when a delivery was doubled on the wire. */
    answers: [] as AttestSessionSubmitResponse[],
    async enroll(i: Parameters<Transport["enroll"]>[0]) { const r = await c.device.enroll({ platform: i.platform, publicKeySpkiBase64: i.publicKeySpkiBase64, keystoreAttestation: i.keystoreAttestation, displayName: i.displayName ?? null }); return { deviceRef: r.deviceRef, status: r.status }; },
    async activate(i: { deviceRef: string }) { const r = await c.device.activate(i); return { status: r.status }; },
    async rotateKey(i: Parameters<Transport["rotateKey"]>[0]) { const r = await c.device.rotateKey(i); return { status: String((r as { status?: string }).status ?? "rotated") }; },
    async uploadEvidence(i: Parameters<Transport["uploadEvidence"]>[0]) {
      const r = await c.fieldRoute.evidence.upload({ title: i.title, category: i.category, fileName: i.fileName, mimeType: i.mimeType, dataBase64: i.dataBase64, latitude: i.latitude, longitude: i.longitude, notes: i.notes, clientCaptureRef: i.clientCaptureRef, capturedAt: i.capturedAt });
      return { id: Number(r.id), alreadyUploaded: (r as { alreadyUploaded?: boolean }).alreadyUploaded };
    },
    async sealEvidence(i: Parameters<Transport["sealEvidence"]>[0]) {
      try { const r = await c.records.evidence.seal({ evidenceId: i.evidenceId, contentHash: i.contentHash, recordType: i.recordType, relationships: i.relationships as never, deviceId: i.deviceId, devicePlatform: i.devicePlatform }); return { ok: true as const, alreadySealed: false, manifestHash: (r as { manifestHash?: string }).manifestHash ?? null }; }
      catch (e) {
        if (/already (sealed|amended)/i.test(e instanceof Error ? e.message : "")) { const r = await rows("SELECT manifestHash FROM evidenceSeals WHERE evidenceRecordId = ? ORDER BY version DESC LIMIT 1", [i.evidenceId]); return { ok: true as const, alreadySealed: true, manifestHash: r[0] ? String(r[0].manifestHash) : null }; }
        throw e;
      }
    },
    async receivePackage(i: Parameters<Transport["receivePackage"]>[0]) { return c.sync.receivePackage(i) as never; },
    async submitAttestSession(i: Parameters<Transport["submitAttestSession"]>[0]): Promise<AttestSessionSubmitResponse> {
      t.lastEnvelope = i;
      if (hooks.dropSubmit) throw new Error("ECONNRESET: connection dropped before the envelope was sent");
      if (hooks.beforeSubmit) await hooks.beforeSubmit();
      if (hooks.duplicateConcurrently) {
        // A proxy that retries: the very same bytes, delivered twice at once. The device sees one answer.
        const both = await Promise.all([c.attest.submitSession(i), c.attest.submitSession(i)]);
        t.answers.push(...both);
        return both[1];
      }
      const r = await c.attest.submitSession(i);
      t.answers.push(r);
      return r;
    },
  };
  return t satisfies Transport & { lastEnvelope: unknown };
}

const REAL = () => new Date(Math.floor(Date.now() / 1000) * 1000);
/** A tablet: enrolled and activated online, its clock eight hours behind the real one, like `fieldRuntime.test.ts`. */
async function tablet(userId: number, hooks: Parameters<typeof transportFor>[1] = {}) {
  const clock = new SettableClock(new Date(REAL().getTime() - 8 * 3_600_000));
  const keystore = new MemoryKeystore(clock);
  const vault = new MemoryVault(keystore);
  const store = new MemoryStore();
  const net = new FlagConnectivity(true);
  const transport = transportFor(userId, hooks);
  const engine = new SyncEngine({ store, vault, keystore, transport, connectivity: net, clock, platform: "android" });
  const enrolled = await engine.enroll("Tablet");
  await engine.activate();
  // SPINE item 3: the signing flow's outbox is gated like every other capture path.
  const signing = new AttestSigning({ store, vault, keystore, clock, gate: captureGate({ probes: memoryProbes(), connectivity: net }) });
  return { clock, keystore, vault, store, net, transport, engine, signing, deviceRef: enrolled.deviceRef };
}

/** What a device downloads while online (§6.1): `attest.view`, kept with the job the marks are sealed against. */
async function download(userId: number, revisionRef: string, jobId: number, signing: AttestSigning): Promise<LocalSignableRevision> {
  const v = await callerFor(userId).attest.view({ revisionRef });
  return signing.cacheRevision({
    revisionRef, revisionId: null, revisionHash: v.revision.revisionHash, instanceRef: v.revision.instanceRef, subjectType: v.revision.subjectType, subjectRef: v.revision.subjectRef, title: `Document ${v.revision.instanceRef}`,
    pageCount: v.revision.pageCount, pageGeometry: v.revision.pageGeometry, pageImages: [],
    fields: v.fields.map(f => ({ fieldRef: f.fieldRef, fieldKey: f.fieldKey, fieldType: f.fieldType as never, page: f.page, xFrac: f.xFrac, yFrac: f.yFrac, widthFrac: f.widthFrac, heightFrac: f.heightFrac, signerRef: f.signerRef, required: f.required, signingOrder: f.signingOrder, subjectLineRef: f.subjectLineRef, state: f.state })),
    signers: v.signers.map(s => ({ signerRef: s.signerRef, displayName: s.displayName, partyKind: s.partyKind, signerRole: s.signerRole, requiredAuth: s.requiredAuth, userId: s.userId ?? null, state: s.state })),
    jobId, unitId: null,
  });
}

/** A pen signature drawn on the pad for a field. */
function drawn(rev: LocalSignableRevision, fieldKey: string, clock: SettableClock, kind: "pen" | "touch" = "pen") {
  const f = rev.fields.find(x => x.fieldKey === fieldKey)!;
  const pad = new StrokeCapture({ widthPx: 600, heightPx: 200, devicePixelRatio: 2, fieldRef: f.fieldRef, widthFrac: f.widthFrac, heightFrac: f.heightFrac }, () => clock.now());
  pad.begin(kind, 20, 100, 0.4, 0); pad.extend(60, 60, 0.5, 16); pad.extend(120, 120, 0.9, 33); pad.extend(200, 80, 0.8, 50); pad.end();
  pad.begin(kind, 240, 110, 0.5, 400); pad.extend(300, 90, 0.6, 420); pad.end();
  return pad.document()!;
}

d("a driver signs a field ticket offline on a tablet, and the office receives the signature exactly once", () => {
  it("captures strokes and a typed name offline, syncs marks then the session, binds everything to the revision hash, and answers a duplicate idempotently", async () => {
    const A = await org();
    const office = await member(A, ["office"]), driver = await member(A, ["driver"]);
    const ev = await sealedEvidence(A);
    const opened = await callerFor(office).attest.open({
      subjectType: "evidence_record", subjectRef: ev.subjectRef,
      fields: [
        { fieldKey: "driver_sig", fieldType: "signature", ...box(0), signerRole: "driver" },
        { fieldKey: "driver_name", fieldType: "printed_name", ...box(1), signerRole: "driver" },
        { fieldKey: "signed_on", fieldType: "date_signed", ...box(2), signerRole: "driver" },
      ],
      signers: [{ partyKind: "internal_user", userId: driver, displayName: "Dana Driver", signerRole: "driver", requiredAuth: "device_auth", fieldKeys: ["driver_sig", "driver_name", "signed_on"] }],
    });
    const signerRef = opened.signers[0]!.signerRef;
    const T = await tablet(driver);
    const rev = await download(driver, opened.revisionRef, ev.jobId, T.signing);
    expect(rev.fields.filter(f => f.signerRef === signerRef)).toHaveLength(3);

    // Out of coverage for the day.
    T.net.isOnline = false;
    await expect(T.signing.start({ revisionRef: "ATR-NOT-HERE", signerRef })).rejects.toThrow(/not on this device/);
    const s = await T.signing.start({ revisionRef: rev.revisionRef, signerRef, gps: { latitude: 53.5, longitude: -113.4 } });
    expect(s.sessionRef).toBe(`${T.deviceRef}:${s.localId}`);
    const doc = drawn(rev, "driver_sig", T.clock);
    const mark = await T.signing.addDrawnMark(s.localId, "driver_sig", doc, "authorized");
    expect(mark).toMatchObject({ markKind: "drawn", inputKind: "pen", pressureAvailable: true, strokeCount: 2, pointCount: 6 });
    expect(mark.strokeHash).toBe(sha(serializeStrokeDocument(normaliseStrokeDocument(doc))));
    expect(mark.renderedHash).toBe(sha(renderStrokeSvg(normaliseStrokeDocument(doc))));
    await expect(T.signing.complete(s.localId)).rejects.toThrow(/driver_name/);   // required, not yet marked
    await T.signing.addValueMark(s.localId, "driver_name", "typed_name", "Dana Driver");
    await T.signing.addValueMark(s.localId, "signed_on", "date", null, "none");
    T.clock.set(new Date(T.clock.now().getTime() + 90_000));
    const done = await T.signing.complete(s.localId);
    expect(done.state).toBe("queued");
    expect(done.deviceSignature?.keyFingerprint).toBe(await T.keystore.fingerprint());
    await expect(T.signing.addValueMark(s.localId, "driver_name", "typed_name", "Somebody Else")).rejects.toThrow(/signed and cannot change/);
    const off = await T.engine.syncOnce();
    expect(off.attempted).toBe(false);
    expect(off.reason).toContain("Offline");
    expect(await T.signing.status()).toMatchObject({ queued: 1 });

    // Signal returns. Marks first, then the session — one pass.
    T.net.isOnline = true;
    T.clock.set(REAL());
    const on = await T.engine.syncOnce();
    expect(on.synchronized, JSON.stringify(on)).toBe(2);
    expect(on.sessions).toEqual({ sent: 1, accepted: 1, rejected: 0, waiting: 0 });
    const local = (await T.store.getAttestSession(s.localId))!;
    expect(local.state).toBe("synchronized");
    expect((local.serverResult as AttestSessionSubmitResponse).state).toBe("accepted");

    // The server's rows: the session names the device, the method, the skew, and that it was captured offline; the mark names its sealed strokes.
    const [sess] = await rows("SELECT authMethod, state, capturedOffline, deviceRef, keyFingerprint, clockSkewMs, deviceClockAt, actorUserId, completedAt FROM attestSigningSessions WHERE sessionRef = ?", [s.sessionRef]);
    expect(sess).toMatchObject({ authMethod: "device_auth", state: "completed", capturedOffline: 1, deviceRef: T.deviceRef, keyFingerprint: await T.keystore.fingerprint(), actorUserId: driver });
    expect(sess!.deviceClockAt).not.toBeNull();
    expect(Math.abs(Number(sess!.clockSkewMs))).toBeLessThan(60_000);
    expect(Math.abs(new Date(sess!.completedAt).getTime() - new Date(done.completedAt!).getTime())).toBeLessThan(1000);   // the device's time, not the server's
    const marks = await rows("SELECT f.fieldKey, m.markKind, m.inputKind, m.strokeHash, m.renderedHash, m.strokeEvidenceRecordId, m.renderedEvidenceRecordId, m.pointCount, m.strokeCount, m.pressureAvailable, m.canvasWidthPx, m.valueText FROM attestMarks m JOIN attestFields f ON f.id = m.fieldId JOIN attestSigningSessions s ON s.id = m.sessionId WHERE s.sessionRef = ? ORDER BY f.fieldKey", [s.sessionRef]);
    expect(marks.map(m => [m.fieldKey, m.markKind, m.inputKind])).toEqual([["driver_name", "typed_name", "keyboard"], ["driver_sig", "drawn", "pen"], ["signed_on", "date", "none"]]);
    const sig = marks.find(m => m.fieldKey === "driver_sig")!;
    expect(sig).toMatchObject({ strokeHash: mark.strokeHash, renderedHash: mark.renderedHash, pointCount: 6, strokeCount: 2, pressureAvailable: 1, canvasWidthPx: 600 });
    expect(sig.strokeEvidenceRecordId).not.toBeNull();
    expect(sig.renderedEvidenceRecordId).not.toBeNull();
    const evs = await rows("SELECT id, clientCaptureRef, sealState, mimeType FROM evidenceRecords WHERE id IN (?, ?)", [sig.strokeEvidenceRecordId, sig.renderedEvidenceRecordId]);
    expect(evs.every(e => e.sealState === "sealed" && String(e.clientCaptureRef).startsWith(`${T.deviceRef}:`))).toBe(true);
    expect(evs.map(e => e.mimeType).sort()).toEqual(["application/json", "image/svg+xml"]);
    expect(marks.find(m => m.fieldKey === "driver_name")!.valueText).toBe("Dana Driver");
    const events = await rows("SELECT e.eventType, e.clockSource, e.deviceRef FROM attestEvents e JOIN attestDocumentRevisions r ON r.id = e.revisionId WHERE r.revisionRef = ? ORDER BY e.sequence", [opened.revisionRef]);
    expect(events.filter(e => e.eventType === "field_signed")).toMatchObject([{ clockSource: "device", deviceRef: T.deviceRef }]);
    expect(events.map(e => e.eventType)).toContain("document_completed");
    const view = await callerFor(office).attest.view({ revisionRef: opened.revisionRef });
    expect(view.revision.state).toBe("completed");
    expect(view.fields.every(f => f.state === "completed")).toBe(true);
    expect((await callerFor(office).attest.verify({ revisionRef: opened.revisionRef })).verified).toBe(true);

    // Duplicate sync: the device never saw the answer, so it sends the session again with a fresh nonce — one act, no second row.
    const eventCount = async () => Number((await rows("SELECT COUNT(*) AS n FROM attestEvents e JOIN attestDocumentRevisions r ON r.id = e.revisionId WHERE r.revisionRef = ?", [opened.revisionRef]))[0]!.n);
    const payloadHashes = async () => (await rows("SELECT m.markRef, m.payloadHash FROM attestMarks m JOIN attestSigningSessions s ON s.id = m.sessionId WHERE s.sessionRef = ? ORDER BY m.id", [s.sessionRef])).map(r => `${r.markRef}=${r.payloadHash}`);
    const eventsBefore = await eventCount(), hashesBefore = await payloadHashes();
    const firstAnswer = local.serverResult as AttestSessionSubmitResponse & { state: "accepted" };
    await T.store.putAttestSession({ ...local, state: "queued" });
    const again = await T.engine.syncOnce();
    expect(again.sessions).toMatchObject({ sent: 1, accepted: 1 });
    const againAnswer = (await T.store.getAttestSession(s.localId))!.serverResult as AttestSessionSubmitResponse & { state: "already_recorded" };
    expect(againAnswer.state).toBe("already_recorded");
    // The idempotent answer names the same marks with the same payload hashes as the first.
    expect([...againAnswer.marks].sort((a, b) => a.markRef.localeCompare(b.markRef))).toEqual([...firstAnswer.marks].sort((a, b) => a.markRef.localeCompare(b.markRef)));
    // The very same bytes, replayed: the nonce is spent and the answer is still the recorded session.
    const replayed = await T.transport.submitAttestSession(T.transport.lastEnvelope!);
    expect(replayed.state).toBe("already_recorded");
    expect(Number((await rows("SELECT COUNT(*) AS n FROM attestSigningSessions WHERE sessionRef = ?", [s.sessionRef]))[0]!.n)).toBe(1);
    expect(Number((await rows("SELECT COUNT(*) AS n FROM attestMarks m JOIN attestSigningSessions s ON s.id = m.sessionId WHERE s.sessionRef = ?", [s.sessionRef]))[0]!.n)).toBe(3);
    expect(await eventCount()).toBe(eventsBefore);   // a replay appends nothing to the chain
    expect(await payloadHashes()).toEqual(hashesBefore);

    // The office finalizes; the receipt says the session was captured offline, with the skew.
    const fin = await callerFor(office).attest.finalize({ revisionRef: opened.revisionRef });
    const receipt = JSON.parse((await callerFor(office).attest.exportReceipt({ revisionRef: opened.revisionRef })).manifestJson) as { sessions: { sessionRef: string; capturedOffline: boolean; clockSkewMs: number | null; authMethod: string }[] };
    expect(fin.state).toBe("finalized");
    expect(receipt.sessions.find(x => x.sessionRef === s.sessionRef)).toMatchObject({ capturedOffline: true, authMethod: "device_auth" });

    // After finalization, a late resend of the same session (fresh nonce) and a byte-identical replay
    // both reconcile to the recorded session: nothing is appended, nothing is re-finalized, the receipt
    // and the artifact do not move.
    const artifactsBefore = await rows("SELECT a.artifactRef, a.contentHash FROM attestArtifacts a JOIN attestDocumentRevisions r ON r.id = a.revisionId WHERE r.revisionRef = ? ORDER BY a.id", [opened.revisionRef]);
    const finalizedEvents = await eventCount();
    await T.store.putAttestSession({ ...(await T.store.getAttestSession(s.localId))!, state: "queued" });
    expect((await T.engine.syncOnce()).sessions).toMatchObject({ sent: 1, accepted: 1 });
    expect(((await T.store.getAttestSession(s.localId))!.serverResult as AttestSessionSubmitResponse).state).toBe("already_recorded");
    expect((await T.transport.submitAttestSession(T.transport.lastEnvelope!)).state).toBe("already_recorded");
    expect(await callerFor(office).attest.finalize({ revisionRef: opened.revisionRef })).toMatchObject({ alreadyFinalized: true, receiptHash: fin.receiptHash, eventChainHead: fin.eventChainHead, artifactRef: fin.artifactRef });
    expect(await eventCount()).toBe(finalizedEvents);
    expect(await rows("SELECT a.artifactRef, a.contentHash FROM attestArtifacts a JOIN attestDocumentRevisions r ON r.id = a.revisionId WHERE r.revisionRef = ? ORDER BY a.id", [opened.revisionRef])).toEqual(artifactsBefore);
    expect((await callerFor(office).attest.view({ revisionRef: opened.revisionRef })).revision).toMatchObject({ state: "finalized", receiptHash: fin.receiptHash, eventChainHead: fin.eventChainHead });
  }, 180_000);
});

d("what the server refuses when the world moved while the tablet was offline", () => {
  it("keeps both marks and completes the field once when two devices sign it; refuses a voided document; names a revoked device; holds the queue for a wrong clock", async () => {
    const A = await org();
    const office = await member(A, ["office"]), driver = await member(A, ["driver"]);
    const openFor = async () => {
      const ev = await sealedEvidence(A);
      const o = await callerFor(office).attest.open({ subjectType: "evidence_record", subjectRef: ev.subjectRef, fields: [{ fieldKey: "sig", fieldType: "signature", ...box(0), signerRole: "driver" }], signers: [{ partyKind: "internal_user", userId: driver, displayName: "Dana Driver", signerRole: "driver", fieldKeys: ["sig"] }] });
      return { ...o, jobId: ev.jobId, signerRef: o.signers[0]!.signerRef };
    };
    const signOffline = async (T: Awaited<ReturnType<typeof tablet>>, o: Awaited<ReturnType<typeof openFor>>) => {
      const rev = await download(driver, o.revisionRef, o.jobId, T.signing);
      T.net.isOnline = false;
      const s = await T.signing.start({ revisionRef: rev.revisionRef, signerRef: o.signerRef });
      await T.signing.addDrawnMark(s.localId, "sig", drawn(rev, "sig", T.clock, "touch"));
      return T.signing.complete(s.localId);
    };
    const sync = async (T: Awaited<ReturnType<typeof tablet>>) => { T.net.isOnline = true; T.clock.set(REAL()); return T.engine.syncOnce(); };

    // 1. The same field, signed independently on two tablets (§6.5 race 3).
    const race = await openFor();
    const T1 = await tablet(driver), T2 = await tablet(driver);
    const s1 = await signOffline(T1, race), s2 = await signOffline(T2, race);
    expect((await sync(T1)).sessions).toMatchObject({ accepted: 1 });
    const second = await sync(T2);
    expect(second.synchronized).toBe(2);   // the marks are evidence of the attempt and are kept
    expect(second.sessions).toMatchObject({ sent: 1, rejected: 1 });
    const l2 = (await T2.store.getAttestSession(s2.localId))!;
    expect(l2).toMatchObject({ state: "failed", lastCode: "FIELD_ALREADY_COMPLETED" });
    expect((l2.serverResult as AttestSessionSubmitResponse & { state: "rejected" }).handling.action).toBe("stop_and_escalate");
    const sessions = await rows("SELECT sessionRef, state, rejectionCode FROM attestSigningSessions WHERE sessionRef IN (?, ?) ORDER BY id", [s1.sessionRef, s2.sessionRef]);
    expect(sessions.map(s => [s.state, s.rejectionCode])).toEqual([["completed", null], ["rejected", "FIELD_ALREADY_COMPLETED"]]);
    const view = await callerFor(office).attest.view({ revisionRef: race.revisionRef });
    expect(view.fields[0]!.mark?.strokeHash).toBe(s1.marks[0]!.strokeHash);

    // 2. Voided while the tablet was out of coverage (§6.5 race 2).
    const voided = await openFor();
    const T3 = await tablet(driver);
    const s3 = await signOffline(T3, voided);
    await callerFor(office).attest.void({ revisionRef: voided.revisionRef, reason: "Ticket raised against the wrong well; a new one follows" });
    const r3 = await sync(T3);
    expect(r3.sessions).toMatchObject({ rejected: 1 });
    expect(await T3.store.getAttestSession(s3.localId)).toMatchObject({ state: "failed", lastCode: "DOCUMENT_VOIDED" });
    expect((await rows("SELECT rejectionCode FROM attestSigningSessions WHERE sessionRef = ?", [s3.sessionRef]))[0]).toMatchObject({ rejectionCode: "DOCUMENT_VOIDED" });

    // 3. The device was revoked after its marks arrived and before its session did (§6.5 race 8).
    const revokedRev = await openFor();
    let T4: Awaited<ReturnType<typeof tablet>>;
    T4 = await tablet(driver, { beforeSubmit: async () => { await pool.execute("UPDATE fieldDevices SET status = 'revoked', revokedAt = NOW() WHERE deviceRef = ?", [T4.deviceRef]); } });
    const s4 = await signOffline(T4, revokedRev);
    const r4 = await sync(T4);
    expect(r4.synchronized).toBe(2);
    expect(r4.sessions).toMatchObject({ rejected: 1 });
    expect(await T4.store.getAttestSession(s4.localId)).toMatchObject({ state: "failed", lastCode: "DEVICE_NOT_ACTIVE" });
    expect(await T4.store.getMeta("deviceStatus")).toBe("revoked");
    expect((await rows("SELECT COUNT(*) AS n FROM attestSigningSessions WHERE sessionRef = ?", [s4.sessionRef]))[0]!.n).toBe(0);   // a device refusal is not a session row
    expect((await sync(T4)).deviceStatus).toBe("revoked");

    // 4. A wrong clock at send time holds the queue with the instruction; a fixed clock sends the same session (§6.5 race 9).
    const clockRev = await openFor();
    const T5 = await tablet(driver, { dropSubmit: true });
    const s5 = await signOffline(T5, clockRev);
    const dropped = await sync(T5);   // marks land; the envelope's connection drops
    expect(dropped.synchronized).toBe(2);
    expect(dropped.sessions).toMatchObject({ sent: 0 });
    expect(await T5.store.getAttestSession(s5.localId)).toMatchObject({ state: "queued", lastError: expect.stringContaining("ECONNRESET") });
    const T5b = new SyncEngine({ store: T5.store, vault: T5.vault, keystore: T5.keystore, transport: transportFor(driver), connectivity: T5.net, clock: T5.clock, platform: "android" });
    T5.clock.set(new Date(REAL().getTime() + 2 * 86_400_000));
    const skewed = await T5b.syncOnce();
    expect(skewed.sessions).toMatchObject({ sent: 1, rejected: 1 });
    const held = (await T5.store.getAttestSession(s5.localId))!;
    expect(held).toMatchObject({ state: "queued", lastCode: "CLOCK_SKEW_TOO_LARGE" });
    expect((held.serverResult as AttestSessionSubmitResponse & { state: "rejected" }).handling).toMatchObject({ action: "stop_and_prompt", title: "This device's clock is wrong" });
    expect((await rows("SELECT COUNT(*) AS n FROM attestSigningSessions WHERE sessionRef = ?", [s5.sessionRef]))[0]!.n).toBe(0);
    T5.clock.set(REAL());
    expect((await T5b.syncOnce()).sessions).toMatchObject({ accepted: 1 });
    expect((await rows("SELECT state, clockSkewMs FROM attestSigningSessions WHERE sessionRef = ?", [s5.sessionRef]))[0]).toMatchObject({ state: "completed" });
  }, 300_000);
});

/**
 * The SA2 closure review (docs/sign-attest/checkpoints/SA_IMPLEMENTATION_RECORD.md, "Closure review"):
 * replay across an interrupted request and a doubled delivery, a superseded document, a signer who
 * declined, a person whose membership ended, and key rotation between capture and sync. Authority is
 * judged at SUBMIT (design §6.5 races 7–8): what the device believed at capture is recorded, never obeyed.
 */
d("SA2 closure review — replay, supersede, authority at submit, key rotation", () => {
  it("never settles a delivery whose nonce was spent with nothing recorded, and a doubled delivery records one session", async () => {
    const A = await org();
    const office = await member(A, ["office"]), driver = await member(A, ["driver"]);
    const openFor = async () => {
      const ev = await sealedEvidence(A);
      const o = await callerFor(office).attest.open({ subjectType: "evidence_record", subjectRef: ev.subjectRef, fields: [{ fieldKey: "sig", fieldType: "signature", ...box(0), signerRole: "driver" }], signers: [{ partyKind: "internal_user", userId: driver, displayName: "Dana Driver", signerRole: "driver", fieldKeys: ["sig"] }] });
      return { ...o, jobId: ev.jobId, signerRef: o.signers[0]!.signerRef };
    };
    const signOffline = async (T: Awaited<ReturnType<typeof tablet>>, o: Awaited<ReturnType<typeof openFor>>) => {
      const rev = await download(driver, o.revisionRef, o.jobId, T.signing);
      T.net.isOnline = false;
      const s = await T.signing.start({ revisionRef: rev.revisionRef, signerRef: o.signerRef });
      await T.signing.addDrawnMark(s.localId, "sig", drawn(rev, "sig", T.clock));
      return T.signing.complete(s.localId);
    };
    const sync = async (T: Awaited<ReturnType<typeof tablet>>) => { T.net.isOnline = true; T.clock.set(REAL()); return T.engine.syncOnce(); };
    const sessionRows = (ref: string) => rows("SELECT state FROM attestSigningSessions WHERE sessionRef = ?", [ref]);

    // An interrupted request: its nonce is in the database (it survives any restart) and its session never committed.
    const o1 = await openFor();
    let spentOnce = false;
    let T1: Awaited<ReturnType<typeof tablet>>;
    T1 = await tablet(driver, { beforeSubmit: async () => {
      if (spentOnce) return;
      spentOnce = true;
      const env = JSON.parse(T1.transport.lastEnvelope!.signedPayloadJson) as { nonce: string; signedAt: string };
      const [dev] = await rows("SELECT id, orgRef FROM fieldDevices WHERE deviceRef = ?", [T1.deviceRef]);
      await pool.execute("INSERT INTO deviceSyncNonces (fieldDeviceId, orgRef, nonce, signedAt, packageRef, receivedAt) VALUES (?,?,?,?,?,NOW())", [dev!.id, dev!.orgRef, env.nonce, new Date(env.signedAt), "interrupted"]);
    } });
    const s1 = await signOffline(T1, o1);
    const first = await sync(T1);
    expect(first.sessions).toMatchObject({ sent: 1, accepted: 0, rejected: 0, waiting: 1 });
    expect(await T1.store.getAttestSession(s1.localId)).toMatchObject({ state: "queued", lastCode: "IN_FLIGHT" });   // NOT synchronized
    expect(await sessionRows(s1.sessionRef)).toHaveLength(0);
    expect((await sync(T1)).sessions).toMatchObject({ accepted: 1 });   // the resend carries a fresh nonce
    expect(await T1.store.getAttestSession(s1.localId)).toMatchObject({ state: "synchronized" });
    expect((await sessionRows(s1.sessionRef)).map(r => r.state)).toEqual(["completed"]);

    // A proxy that doubles the very same bytes, concurrently: one session, one mark, at most one "accepted".
    const o2 = await openFor();
    const T2 = await tablet(driver, { duplicateConcurrently: true });
    const s2 = await signOffline(T2, o2);
    await sync(T2);
    expect(T2.transport.answers).toHaveLength(2);
    expect(T2.transport.answers.filter(a => a.state === "accepted").length).toBe(1);
    for (const a of T2.transport.answers) expect(a.state === "accepted" || a.state === "already_recorded" || (a.state === "rejected" && a.code === "IN_FLIGHT")).toBe(true);
    if ((await T2.store.getAttestSession(s2.localId))!.state === "queued") await sync(T2);   // the device saw IN_FLIGHT: it resends and settles
    expect(await T2.store.getAttestSession(s2.localId)).toMatchObject({ state: "synchronized" });
    expect((await sessionRows(s2.sessionRef)).map(r => r.state)).toEqual(["completed"]);
    expect(Number((await rows("SELECT COUNT(*) AS n FROM attestMarks m JOIN attestSigningSessions s ON s.id = m.sessionId WHERE s.sessionRef = ?", [s2.sessionRef]))[0]!.n)).toBe(1);
  }, 240_000);

  it("refuses a mark on a superseded revision and never transplants it onto the successor; judges signer and membership at submit", async () => {
    const A = await org();
    const office = await member(A, ["office"]), driver = await member(A, ["driver"]);
    const ev = await sealedEvidence(A);
    const openOn = async (subjectRef: string) => {
      const o = await callerFor(office).attest.open({ subjectType: "evidence_record", subjectRef, fields: [{ fieldKey: "sig", fieldType: "signature", ...box(0), signerRole: "driver" }], signers: [{ partyKind: "internal_user", userId: driver, displayName: "Dana Driver", signerRole: "driver", fieldKeys: ["sig"] }] });
      return { ...o, signerRef: o.signers[0]!.signerRef };
    };
    const signOffline = async (T: Awaited<ReturnType<typeof tablet>>, revisionRef: string, signerRef: string, jobId: number) => {
      const rev = await download(driver, revisionRef, jobId, T.signing);
      T.net.isOnline = false;
      const s = await T.signing.start({ revisionRef: rev.revisionRef, signerRef });
      await T.signing.addDrawnMark(s.localId, "sig", drawn(rev, "sig", T.clock));
      return T.signing.complete(s.localId);
    };
    const sync = async (T: Awaited<ReturnType<typeof tablet>>) => { T.net.isOnline = true; T.clock.set(REAL()); return T.engine.syncOnce(); };

    // 1. Revision A downloaded; the scan is amended (a second seal) and A is superseded by B while the tablet is offline.
    const revA = await openOn(ev.subjectRef);
    const T1 = await tablet(driver);
    const sA = await signOffline(T1, revA.revisionRef, revA.signerRef, ev.jobId);
    const amendedHash = sha(`amended-${rnd()}`);
    await pool.execute("INSERT INTO evidenceSeals (evidenceRecordId, version, canonicalManifest, contentHash, manifestHash, sealedAt, sealedByUserId, verificationResult) VALUES (?,2,'{}',?,?,NOW(),1,'verified')", [ev.evidenceId, amendedHash, sha(`manifest-${amendedHash}`)]);
    await pool.execute("UPDATE evidenceRecords SET currentVersion = 2, sealState = 'amended' WHERE id = ?", [ev.evidenceId]);
    const revB = await callerFor(office).attest.supersede({ revisionRef: revA.revisionRef, reason: "The ticket was re-scanned after a correction at the facility" });
    expect(revB.revisionHash).toBe(amendedHash);
    const r1 = await sync(T1);
    expect(r1.sessions).toMatchObject({ rejected: 1 });
    expect(await T1.store.getAttestSession(sA.localId)).toMatchObject({ state: "failed", lastCode: "DOCUMENT_SUPERSEDED" });
    expect((await rows("SELECT rejectionCode FROM attestSigningSessions WHERE sessionRef = ?", [sA.sessionRef]))[0]).toMatchObject({ rejectionCode: "DOCUMENT_SUPERSEDED" });
    const viewB = await callerFor(office).attest.view({ revisionRef: revB.revisionRef });
    expect(viewB.fields.map(f => [f.fieldKey, f.state, f.mark])).toEqual([["sig", "pending", null]]);   // nothing transplanted
    expect(Number((await rows("SELECT COUNT(*) AS n FROM attestMarks m JOIN attestSigningSessions s ON s.id = m.sessionId JOIN attestDocumentRevisions r ON r.id = s.revisionId WHERE r.revisionRef = ?", [revB.revisionRef]))[0]!.n)).toBe(0);
    expect((await callerFor(office).attest.view({ revisionRef: revA.revisionRef })).fields[0]!.state).toBe("voided");

    // 2. The signer declined from another device before this tablet's session arrived: refused, and a row.
    const ev2 = await sealedEvidence(A);
    const revC = await openOn(ev2.subjectRef);
    const T2 = await tablet(driver);
    const sC = await signOffline(T2, revC.revisionRef, revC.signerRef, ev2.jobId);
    await callerFor(driver).attest.decline({ revisionRef: revC.revisionRef, signerRef: revC.signerRef, reason: "The hours on this ticket are not what I worked" });
    expect((await sync(T2)).sessions).toMatchObject({ rejected: 1 });
    expect(await T2.store.getAttestSession(sC.localId)).toMatchObject({ state: "failed", lastCode: "SIGNER_NOT_AUTHENTICATED" });

    // 3. The driver's membership ended after the marks arrived and before the session did: the gate refuses
    //    at submit, nothing is recorded, and the device keeps the session (a refused call is not a settled one).
    const ev3 = await sealedEvidence(A);
    const revD = await openOn(ev3.subjectRef);
    const T3 = await tablet(driver, { beforeSubmit: async () => { await pool.execute("UPDATE organizationMemberships SET status = 'ended' WHERE userId = ? AND orgRef = ?", [driver, A]); } });
    const sD = await signOffline(T3, revD.revisionRef, revD.signerRef, ev3.jobId);
    const r3 = await sync(T3);
    expect(r3.synchronized).toBe(2);   // the strokes and their render, before the membership ended
    expect(r3.sessions).toMatchObject({ accepted: 0, rejected: 0 });
    expect(await T3.store.getAttestSession(sD.localId)).toMatchObject({ state: "queued", lastError: expect.stringMatching(/membership/i) });
    expect((await rows("SELECT COUNT(*) AS n FROM attestSigningSessions WHERE sessionRef = ?", [sD.sessionRef]))[0]!.n).toBe(0);
    expect((await callerFor(office).attest.view({ revisionRef: revD.revisionRef })).fields[0]!.state).toBe("pending");
  }, 240_000);

  it("accepts a session signed with a key the device rotated out on reconnect, and refuses an envelope signed with a key retired beyond the grace window", async () => {
    const A = await org();
    const office = await member(A, ["office"]), driver = await member(A, ["driver"]);
    const openFor = async () => {
      const ev = await sealedEvidence(A);
      const o = await callerFor(office).attest.open({ subjectType: "evidence_record", subjectRef: ev.subjectRef, fields: [{ fieldKey: "sig", fieldType: "signature", ...box(0), signerRole: "driver" }], signers: [{ partyKind: "internal_user", userId: driver, displayName: "Dana Driver", signerRole: "driver", fieldKeys: ["sig"] }] });
      return { ...o, jobId: ev.jobId, signerRef: o.signers[0]!.signerRef };
    };
    const signOffline = async (T: Awaited<ReturnType<typeof tablet>>, o: Awaited<ReturnType<typeof openFor>>) => {
      const rev = await download(driver, o.revisionRef, o.jobId, T.signing);
      T.net.isOnline = false;
      const s = await T.signing.start({ revisionRef: rev.revisionRef, signerRef: o.signerRef });
      await T.signing.addDrawnMark(s.localId, "sig", drawn(rev, "sig", T.clock));
      return T.signing.complete(s.localId);
    };
    const sync = async (T: Awaited<ReturnType<typeof tablet>>) => { T.net.isOnline = true; T.clock.set(REAL()); return T.engine.syncOnce(); };

    // 1. Completed offline with key K1; on reconnect the tablet rotates to K2 before pushing (the engine's own path):
    //    the session carries K1's signature, the envelope K2's. Accepted, and the row names the key that signed the session.
    const o1 = await openFor();
    const T1 = await tablet(driver);
    const s1 = await signOffline(T1, o1);
    const k1 = await T1.keystore.fingerprint();
    T1.net.isOnline = true;
    const rot = await T1.keystore.rotate();
    await T1.transport.rotateKey({ deviceRef: T1.deviceRef, newPublicKeySpkiBase64: rot.newPublicKeySpkiBase64, reason: "scheduled" });
    expect(rot.oldFingerprint).toBe(k1);
    expect((await sync(T1)).sessions).toMatchObject({ accepted: 1 });
    expect(T1.transport.lastEnvelope!.signedWithFingerprint).toBe(rot.newFingerprint);
    expect((await rows("SELECT keyFingerprint, state FROM attestSigningSessions WHERE sessionRef = ?", [s1.sessionRef]))[0]).toMatchObject({ keyFingerprint: k1, state: "completed" });

    // 2. The office rotated the device's key elsewhere (the tablet never learned the new one) and the tablet keeps
    //    signing with the retired key. Inside the rotation grace window that is the sync protocol's rule; beyond it, refused.
    const o2 = await openFor();
    const T2 = await tablet(driver, { dropSubmit: true });
    const s2 = await signOffline(T2, o2);
    const other = generateKeyPairSync("ec", { namedCurve: "P-256" }).publicKey.export({ type: "spki", format: "der" }).toString("base64");
    await callerFor(driver).device.rotateKey({ deviceRef: T2.deviceRef, newPublicKeySpkiBase64: other, reason: "reissued by the office" });
    const droppedT2 = await sync(T2);
    expect(droppedT2.synchronized).toBe(2);   // marks land under the just-retired key (inside the grace window); the envelope's connection drops
    expect(droppedT2).toMatchObject({ next: "retry", retryAt: expect.any(String) });   // a lost connection backs the queue off (HS5), sessions as captures
    await pool.execute("UPDATE deviceKeyEvents k JOIN fieldDevices d ON d.id = k.fieldDeviceId SET k.validUntil = DATE_SUB(NOW(), INTERVAL 4 DAY) WHERE d.deviceRef = ? AND k.keyFingerprint = ?", [T2.deviceRef, await T2.keystore.fingerprint()]);
    const T2b = new SyncEngine({ store: T2.store, vault: T2.vault, keystore: T2.keystore, transport: transportFor(driver), connectivity: T2.net, clock: T2.clock, platform: "android" });
    T2.clock.set(REAL());
    expect((await T2b.syncOnce()).sessions).toMatchObject({ sent: 0 });   // still inside the back-off: nothing is sent
    expect((await T2b.syncOnce({ force: true })).sessions).toMatchObject({ sent: 1, rejected: 1 });   // the connection comes back
    const refused = (await T2.store.getAttestSession(s2.localId))!;
    expect(refused).toMatchObject({ state: "failed", lastCode: "KEY_FINGERPRINT_MISMATCH", lastError: expect.stringContaining("grace window") });
    expect((await rows("SELECT COUNT(*) AS n FROM attestSigningSessions WHERE sessionRef = ?", [s2.sessionRef]))[0]!.n).toBe(0);   // an envelope refusal is not a session row
  }, 240_000);
});

d("a witnessed mark on the driver's tablet, the caller who may not witness, and a device that lies", () => {
  it("accepts the consultant's drawing witnessed by the driver, refuses it from a mechanic, and refuses a session whose declared render is not what the strokes render to", async () => {
    const A = await org();
    const office = await member(A, ["office"]), driver = await member(A, ["driver"]), mechanic = await member(A, ["mechanic"]);
    const openWitnessed = async () => {
      const ev = await sealedEvidence(A);
      const o = await callerFor(office).attest.open({ subjectType: "evidence_record", subjectRef: ev.subjectRef, fields: [{ fieldKey: "consultant_sig", fieldType: "signature", ...box(0), signerRole: "consultant" }], signers: [{ partyKind: "named_witnessed", displayName: "M. Johnson", company: "ABC Energy", signerRole: "consultant", fieldKeys: ["consultant_sig"] }] });
      return { ...o, jobId: ev.jobId, signerRef: o.signers[0]!.signerRef };
    };
    // The office puts the revision on the tablet (a mechanic holds no attest.read); whose device it is decides nothing about who may witness.
    const witnessOffline = async (T: Awaited<ReturnType<typeof tablet>>, o: Awaited<ReturnType<typeof openWitnessed>>, mark: "drawn" | "ack" = "drawn") => {
      const rev = await download(office, o.revisionRef, o.jobId, T.signing);
      T.net.isOnline = false;
      const s = await T.signing.start({ revisionRef: rev.revisionRef, signerRef: o.signerRef });
      expect(s.authMethod).toBe("witnessed");   // a named signer with no account: witnessed, never device-authenticated
      if (mark === "drawn") await T.signing.addDrawnMark(s.localId, "consultant_sig", drawn(rev, "consultant_sig", T.clock));
      else await T.signing.addValueMark(s.localId, "consultant_sig", "electronic_ack", null, "none");
      return T.signing.complete(s.localId);
    };
    const sync = async (T: Awaited<ReturnType<typeof tablet>>) => { T.net.isOnline = true; T.clock.set(REAL()); return T.engine.syncOnce(); };

    const o1 = await openWitnessed();
    const T1 = await tablet(driver);
    const s1 = await witnessOffline(T1, o1);
    expect((await sync(T1)).sessions).toMatchObject({ accepted: 1 });
    expect((await rows("SELECT authMethod, witnessedByUserId, actorUserId, deviceRef, capturedOffline FROM attestSigningSessions WHERE sessionRef = ?", [s1.sessionRef]))[0]).toMatchObject({ authMethod: "witnessed", witnessedByUserId: driver, actorUserId: driver, deviceRef: T1.deviceRef, capturedOffline: 1 });

    // A mechanic holds no attest.witness: the envelope is refused, and the refusal is a row. (An
    // acknowledgement rather than a drawing, because a mechanic cannot seal evidence either — the
    // rule under test is the witness rule, not the vault's.)
    const o2 = await openWitnessed();
    const T2 = await tablet(mechanic);
    const s2 = await witnessOffline(T2, o2, "ack");
    const r2 = await sync(T2);
    expect(r2.sessions).toMatchObject({ rejected: 1 });
    expect(await T2.store.getAttestSession(s2.localId)).toMatchObject({ state: "failed", lastCode: "AUTH_METHOD_INSUFFICIENT" });
    expect((await rows("SELECT state, rejectionCode FROM attestSigningSessions WHERE sessionRef = ?", [s2.sessionRef]))[0]).toMatchObject({ state: "rejected", rejectionCode: "AUTH_METHOD_INSUFFICIENT" });
    expect((await callerFor(office).attest.view({ revisionRef: o2.revisionRef })).fields[0]!.state).toBe("pending");

    // A device that edits its session after signing it: the capture-time signature no longer verifies.
    const o3 = await openWitnessed();
    const T3 = await tablet(driver);
    const s3 = await witnessOffline(T3, o3);
    await T3.store.putAttestSession({ ...s3, marks: s3.marks.map(m => ({ ...m, renderedHash: sha("a different render") })) });
    const r3 = await sync(T3);
    expect(r3.sessions).toMatchObject({ rejected: 1 });
    expect(await T3.store.getAttestSession(s3.localId)).toMatchObject({ state: "failed", lastCode: "SIGNATURE_INVALID" });
    expect((await rows("SELECT rejectionCode FROM attestSigningSessions WHERE sessionRef = ?", [s3.sessionRef]))[0]).toMatchObject({ rejectionCode: "SIGNATURE_INVALID" });

    // A vault whose stored stroke bytes are not the sealed ones: the server recomputes and refuses.
    const o4 = await openWitnessed();
    let T4: Awaited<ReturnType<typeof tablet>>;
    T4 = await tablet(driver, { beforeSubmit: async () => {
      const env = JSON.parse(T4.transport.lastEnvelope!.signedPayloadJson) as { session: { marks: { strokeEvidenceRecordId: number }[] } };
      const [rec] = await rows("SELECT storageKey FROM evidenceRecords WHERE id = ?", [env.session.marks[0]!.strokeEvidenceRecordId]);
      objects.set(String(rec!.storageKey), Buffer.from(objects.get(String(rec!.storageKey))!.toString("utf8").replace('"durationMs"', '"durationMs"').replace("[20,100,0,", "[21,100,0,")));
    } });
    const s4 = await witnessOffline(T4, o4);
    const r4 = await sync(T4);
    expect(r4.sessions).toMatchObject({ rejected: 1 });
    expect(await T4.store.getAttestSession(s4.localId)).toMatchObject({ state: "failed", lastCode: "MARK_HASH_MISMATCH" });
    expect((await callerFor(office).attest.view({ revisionRef: o4.revisionRef })).fields[0]!.state).toBe("pending");
  }, 300_000);
});
