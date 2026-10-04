/**
 * Secure Field Runtime — the contracts.
 *
 * The rule: no internet stops synchronization, not the worker. Everything a
 * worker captures is saved locally first, encrypted, queued, and synced when
 * it can be. The UI must always be able to say which of these a record is:
 *
 *   saved_locally  on this device, not yet queued (a draft the worker is editing)
 *   queued         complete, waiting for a connection
 *   syncing        being sent now
 *   synchronized   the server has it, verified against the seal
 *   failed         the server refused it or the hash did not match — retained, never deleted
 *   conflict       the server had a different version — both retained, a person decides
 *
 * The platform pieces this container cannot run — an encrypted SQLite
 * database, an encrypted file store, a hardware keystore, camera, GPS,
 * biometrics — are behind these interfaces. `adapters/memory.ts` implements
 * them for tests and as the browser fallback; `adapters/capacitor.ts` is the
 * native binding and is exercised only on a device.
 */

import type { AttestFieldType, AttestInputKind, AttestMarkKind, AttestSessionSubmitResponse } from "@shared/attest";

export type SyncState = "saved_locally" | "queued" | "syncing" | "synchronized" | "failed" | "conflict";

/** What the device knew at the moment of capture. This is historical evidence, not server authorization. */
export type CaptureAuthorizationClaim = "authorized" | "unauthorized" | "unknown";

export type CaptureKind =
  | "pretrip" | "posttrip" | "hos_event" | "job_accept" | "load_ticket" | "disposal_ticket" | "fuel_receipt"
  | "expense_receipt" | "photo" | "signature" | "incident" | "defect_report" | "tailgate" | "tdg_document" | "voice_note"
  // v22.20 — a roadside enforcement document and the order it carries.
  | "roadside_enforcement" | "oos_order"
  // A document put through the page scanner whose type nobody has established.
  // A scan the classifier DID place is saved under that kind instead, so a
  // scanned disposal ticket syncs at ticket priority rather than at this one.
  | "scanned_document"
  // 0205/0206 — a board message, an acknowledgement of one, a response to open work.
  | "board_message" | "board_acknowledgement" | "shift_response";

/**
 * 0205/0206 — captures sent DIRECTLY to their own tRPC procedure with the capture's `localId` as
 * the client mutation id, never packaged for `sync.receivePackage`. A chat message is not evidence:
 * sealing one would make a conversation an evidence record, and the package protocol would upload
 * it as a file. They share the outbox, the six states and the store; they do not share the channel.
 * Each relates to a channel, a message or a post rather than to a job or a unit.
 */
export const DIRECT_CAPTURE_KINDS: readonly CaptureKind[] = ["board_message", "board_acknowledgement", "shift_response"];
export const isDirectCapture = (kind: CaptureKind): boolean => DIRECT_CAPTURE_KINDS.includes(kind);

export type GpsFix = { latitude: number; longitude: number; accuracyM: number | null; fixedAt: string; source: "device_gps" | "network" | "manual" };

export type LocalCapture = {
  /** Device-scoped id; the server sees `${deviceRef}:${localId}` as the capture reference. */
  localId: string;
  kind: CaptureKind;
  /** The server form this becomes on sync, where one exists (the AI Secretary forms), or null for pure evidence. */
  formKey: string | null;
  title: string;
  category: string;
  fields: Record<string, unknown>;
  /** Encrypted files in the vault: photos, signatures, audio. */
  files: { vaultRef: string; fileName: string; mimeType: string; bytes: number; contentHash: string }[];
  /** When the worker captured it — the device's clock, kept even if it is wrong; the server records its own receipt time. */
  capturedAt: string;
  gps: GpsFix | null;
  jobId: number | null;
  unitId: number | null;
  /**
   * The device's historical claim about whether an authorization context was
   * available at capture time. UNKNOWN is the default. A later successful sync
   * never upgrades this field: recording and authorization are separate facts.
   */
  captureAuthorizationClaim: CaptureAuthorizationClaim;
  captureAuthorizationReason: string | null;
  syncState: SyncState;
  attempts: number;
  lastError: string | null;
  /** Assigned by the server when the upload is acknowledged; the idempotent retry returns the same id. */
  serverEvidenceId: number | null;
  sealed: boolean;
  /** The server's manifest hash from the seal — what the device declares in the package. */
  sealManifestHash: string | null;
  packagedIn: string | null;
  createdAt: string;
  updatedAt: string;
  /**
   * Checkpoint 5 — whose it is: the organization and the signed-in person it was written under. Set
   * on direct captures (board messages, acknowledgements, open-work responses), which are sent as
   * that person into that organization; absent on evidence captures, which the vault and the
   * device's enrolment already scope. A capture is listed and sent only under the scope that wrote it.
   */
  scope?: CaptureScope | null;
};

/** The organization key (`orgRef`, or `default` for the historical single tenant) and the person. */
export type CaptureScope = { orgKey: string; userId: number };
export const sameScope = (a: CaptureScope | null | undefined, b: CaptureScope | null | undefined): boolean =>
  !!a && !!b && a.orgKey === b.orgKey && a.userId === b.userId;

export type LocalPackage = { packageRef: string; captureIds: string[]; queuedAt: string; state: "queued" | "sent" | "accepted" | "rejected" | "partial"; receipt: unknown; attempts: number };

export interface LocalStore {
  putCapture(c: LocalCapture): Promise<void>;
  getCapture(localId: string): Promise<LocalCapture | null>;
  listCaptures(filter?: { syncState?: SyncState | SyncState[] }): Promise<LocalCapture[]>;
  putPackage(p: LocalPackage): Promise<void>;
  listPackages(): Promise<LocalPackage[]>;
  getMeta(key: string): Promise<string | null>;
  setMeta(key: string, value: string): Promise<void>;
  // SA2 — Sign & Attest (docs/sign-attest/SIGN_ATTEST_DESIGN.md §6.1–6.2).
  putSignableRevision(r: LocalSignableRevision): Promise<void>;
  getSignableRevision(revisionRef: string): Promise<LocalSignableRevision | null>;
  listSignableRevisions(): Promise<LocalSignableRevision[]>;
  putAttestSession(s: LocalAttestSession): Promise<void>;
  getAttestSession(localId: string): Promise<LocalAttestSession | null>;
  listAttestSessions(filter?: { state?: AttestSessionSyncState | AttestSessionSyncState[] }): Promise<LocalAttestSession[]>;
}

/* ------------------------------------------------------------------ */
/* Sign & Attest on the device (SA2)                                     */
/* ------------------------------------------------------------------ */

export type LocalSignableField = {
  fieldRef: string; fieldKey: string; fieldType: AttestFieldType; page: number;
  xFrac: number; yFrac: number; widthFrac: number; heightFrac: number;
  signerRef: string | null; required: boolean; signingOrder: number | null; subjectLineRef: string | null; state: string;
};
export type LocalSignableSigner = { signerRef: string; displayName: string; partyKind: string; signerRole: string; requiredAuth: string; userId: number | null; state: string };

/**
 * A document revision the device downloaded to sign where there is no signal (§6.1). The hash is the
 * server's; the page images sit in the vault; a revision not in this store cannot be signed offline,
 * and the UI says so rather than letting a session start against nothing.
 */
export type LocalSignableRevision = {
  revisionRef: string;
  /** The server row id, when known — lets the device relate its mark files to the revision at sealing. */
  revisionId: number | null;
  revisionHash: string;
  instanceRef: string;
  subjectType: string;
  subjectRef: string;
  title: string;
  pageCount: number;
  pageGeometry: unknown;
  pageImages: { page: number; vaultRef: string; contentHash: string; mimeType: string }[];
  fields: LocalSignableField[];
  signers: LocalSignableSigner[];
  /** What the mark files are sealed against: the vault refuses a record that relates to nothing. */
  jobId: number | null;
  unitId: number | null;
  fetchedAt: string;
  scope?: CaptureScope | null;
};

export type LocalAttestMark = {
  fieldKey: string; fieldRef: string; fieldType: AttestFieldType;
  markKind: AttestMarkKind; inputKind: AttestInputKind; valueText: string | null;
  /** The `signature` captures holding the stroke document and its render, when drawn. */
  strokeCaptureId: string | null; strokeHash: string | null;
  renderCaptureId: string | null; renderedHash: string | null;
  canvas: { widthPx: number; heightPx: number; devicePixelRatio: number; orientation: "portrait" | "landscape" } | null;
  pointCount: number | null; strokeCount: number | null; durationMs: number | null; pressureAvailable: boolean | null;
  recordedAt: string;
};

/**
 * `started` is on the device and may still change; `queued` is signed by the device key and waits
 * for its marks to synchronize and for a connection; the rest are the capture states with the same
 * meaning. A failed session is retained with its code — the office decides, never the device.
 */
export type AttestSessionSyncState = "started" | "queued" | "syncing" | "synchronized" | "failed";

export type LocalAttestSession = {
  localId: string;
  /** `${deviceRef}:${localId}` — minted here, signed here, unique on the server. */
  sessionRef: string;
  revisionRef: string;
  revisionHashAtStart: string;
  signerRef: string;
  authMethod: "device_auth" | "witnessed";
  consentVersion: string;
  marks: LocalAttestMark[];
  startedAt: string;
  completedAt: string | null;
  gps: { latitude: number; longitude: number } | null;
  /** The device key's signature over the session at completion (capture-time binding, §6.2 step 3). */
  deviceSignature: { keyFingerprint: string; signatureP1363Base64: string; signedAt: string } | null;
  state: AttestSessionSyncState;
  attempts: number;
  lastError: string | null;
  lastCode: string | null;
  /** The server's answer, kept verbatim: the per-mark verdicts or the refusal and its handling. */
  serverResult: unknown;
  createdAt: string;
  updatedAt: string;
};

export interface FileVault {
  /** Encrypts and stores; returns the vault reference and the SHA-256 of the plaintext. */
  put(bytes: Uint8Array, mimeType: string): Promise<{ vaultRef: string; contentHash: string; bytes: number }>;
  get(vaultRef: string): Promise<Uint8Array>;
  delete(vaultRef: string): Promise<void>;
  usageBytes(): Promise<number>;
}

export interface Keystore {
  /** The private device key never leaves the keystore. The public SPKI is enrolled server-side. */
  fingerprint(): Promise<string>;
  publicKeySpkiBase64(): Promise<string>;
  signP1363(payload: Uint8Array): Promise<string>;
  createdAt(): Promise<string>;
  attestation(): Promise<"hardware" | "software" | "unknown" | "failed">;
  /** Generates a new device key; the old one remains available for the rotation grace window. */
  rotate(): Promise<{ oldFingerprint: string; newFingerprint: string; newPublicKeySpkiBase64: string }>;
  wrapDataKey(raw: Uint8Array): Promise<Uint8Array>;
  unwrapDataKey(wrapped: Uint8Array): Promise<Uint8Array>;
}

export interface Transport {
  enroll(input: { platform: "android" | "ios" | "windows" | "linux" | "web" | "other"; publicKeySpkiBase64: string; keystoreAttestation: "hardware" | "software" | "unknown" | "failed"; displayName?: string }): Promise<{ deviceRef: string; status: string }>;
  activate(input: { deviceRef: string }): Promise<{ status: string }>;
  rotateKey(input: { deviceRef: string; newPublicKeySpkiBase64: string; reason?: string }): Promise<{ status: string }>;
  uploadEvidence(input: { title: string; category: string; fileName: string; mimeType: string; dataBase64: string; latitude?: number; longitude?: number; notes?: string; clientCaptureRef: string; capturedAt: Date }): Promise<{ id: number; alreadyUploaded?: boolean }>;
  sealEvidence(input: { evidenceId: number; contentHash: string; recordType: string; relationships: { entityType: string; entityId: number; relation: string }[]; deviceId: string; devicePlatform?: string }): Promise<{ ok: true; alreadySealed: boolean; manifestHash: string | null }>;
  receivePackage(input: { deviceRef: string; packageRef: string; queuedAt: Date; signedWithFingerprint: string; signedAt: Date; nonce: string; signatureP1363Base64: string; items: { evidenceRecordId: number; declaredContentHash: string; declaredManifestHash: string; computedContentHash: string; computedManifestHash: string; captureAuthorizationClaim: CaptureAuthorizationClaim; captureAuthorizationReason?: string | null }[]; recordUpdates: { recordType: string; recordRef: string; baseVersion: number; baseValues: Record<string, unknown>; deviceValues: Record<string, unknown> }[] }): Promise<{ packageRef: string; state: string; reason?: string; verified: number; rejected: number; conflicts: number; itemVerdicts?: { evidenceRecordId: number; outcome: "verified" | "rejected"; reason?: string }[] }>;
  /** SA2 — `attest.submitSession`: the exact bytes the device signed, and the signature. The answer is never thrown. */
  submitAttestSession(input: { deviceRef: string; signedWithFingerprint: string; signatureP1363Base64: string; signedPayloadJson: string }): Promise<AttestSessionSubmitResponse>;
}

export interface Connectivity { online(): Promise<boolean>; }

/** HS1 (HS_CONTRACTS §1): what this runtime can physically do. Defined once in `shared/`; probed by `capabilities.ts`. */
export type { CapabilityMatrix, HardwareCapability } from "@shared/hardwareCapability";
export interface Clock { now(): Date; }

export class NotOnDeviceError extends Error {
  constructor(what: string) { super(`${what} is only available on a device with the native shell`); this.name = "NotOnDeviceError"; }
}

/* ------------------------------------------------------------------ */
/* The page scanner                                                     */
/* ------------------------------------------------------------------ */

/**
 * Scanning is three separate pieces of hardware-backed machinery, and they are
 * three interfaces because a device can have one without the others: a rugged
 * Android tablet shipped without Google Play Services has no ML Kit document
 * scanner and may still decode a barcode through the plain camera.
 *
 * Each is `available()`-first for the same reason the vault is: a capability
 * the device does not have must be declared unavailable in plain words at the
 * moment the worker reaches for it, not discovered at the edge of coverage
 * four hours later. `NotOnDeviceError` is thrown, never returned as a null
 * result that reads like "the page was blank".
 *
 * Expected plugins (not installed in this repository):
 *   @capacitor-mlkit/document-scanner   ML Kit Document Scanner (Android) / VisionKit (iOS)
 *   @capacitor-mlkit/barcode-scanning   ML Kit barcode, Android + iOS + Web
 *   (text recognition)                  ML Kit Text Recognition v2 / Apple Vision, on-device
 *
 * What must be true on the device and cannot be proven here:
 *   - recognition runs ON the device, so a photographed payroll document or a
 *     customer's rate sheet never leaves it to be read;
 *   - the bytes handed back are the scanner's own perspective-corrected output
 *     and nothing re-encodes them between the sensor and the vault;
 *   - the engine's confidences are the engine's, not a constant a binding
 *     invented to make the quality gate pass.
 */

/**
 * What the platform reports about its own capture.
 *
 * Every field is nullable and null means UNRECORDED, never good. The quality
 * gate treats an unreported signal as a signal it cannot judge and says so —
 * the alternative is a faded thermal ticket sailing through because the
 * platform declined to score it.
 */
export type CaptureQualitySignals = {
  widthPx: number | null;
  heightPx: number | null;
  /** 0–100, higher is sharper. */
  focusScore: number | null;
  /** 0–100, the share of the page the engine believes is blown out. */
  glarePercent: number | null;
  /** 0–100 confidence that the four page corners were actually found. */
  edgeConfidence: number | null;
  /** 0–100, how much of the frame the detected page fills. */
  pageCoveragePercent: number | null;
};

/** One page as the scanner handed it back: already edge-detected, deskewed, shadow-removed. */
export type ScannedPage = {
  bytes: Uint8Array;
  mimeType: string;
  quality: CaptureQualitySignals;
};

export interface DocumentScanner {
  available(): Promise<boolean>;
  /**
   * Opens the platform's own scanning UI and resolves with the pages the
   * worker accepted, or null if they backed out. Cancelling is an ordinary
   * outcome and not an error: a driver who opens the scanner by mistake has
   * not failed at anything.
   */
  scan(options: { maxPages: number; allowGallery: boolean }): Promise<ScannedPage[] | null>;
}

export type OcrBlock = {
  text: string;
  /** 0–100. null where the platform does not expose a per-block score. */
  confidence: number | null;
};

export type DeviceOcrResult = {
  engine: string;
  engineVersion: string | null;
  rawText: string;
  blocks: OcrBlock[];
  /** Mean of the block confidences, or null when the platform scored none of them. */
  meanConfidence: number | null;
};

export interface OcrEngine {
  available(): Promise<boolean>;
  /** On-device text recognition over one page. Nothing is uploaded to read it. */
  recognize(bytes: Uint8Array, mimeType: string): Promise<DeviceOcrResult>;
}

export type DecodedBarcode = {
  /** The symbology as the platform names it: QR_CODE, CODE_128, PDF417, … */
  format: string;
  value: string;
};

export interface BarcodeScanner {
  available(): Promise<boolean>;
  scanImage(bytes: Uint8Array, mimeType: string): Promise<DecodedBarcode[]>;
}
