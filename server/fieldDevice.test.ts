import type { z } from "zod";
import { beforeAll, describe, expect, it, vi } from "vitest";
import type { ITEM, RECORD_UPDATE } from "./deviceRouter";
import mysql from "mysql2/promise";
import { createHash } from "node:crypto";

// v21.6 — the server now computes an evidence hash from the bytes in storage,
// never from the device's word for it. The object store is remote, so these
// scenarios keep bytes in memory and the pushes below refer to real uploads.
//
// The double appends a unique suffix to every key, as the real storagePut does (appendHashSuffix in
// server/storage.ts). Without it, two same-named uploads in one millisecond shared a key here, the
// second overwrote the first, and this suite failed whenever the clock was coarse — a defect of the
// double, not of production, which CI-0.2 first misreported as one (corrected in CI-0.2a).
const objects = new Map<string, Buffer>();
let putSeq = 0;
vi.mock("./storage", () => ({
  storagePut: async (relKey: string, data: Buffer | Uint8Array | string) => { const key = `${relKey}_${(++putSeq).toString(16).padStart(8, "0")}`; objects.set(key, Buffer.from(data as never)); return { key, url: `mem://${key}` }; },
  storageGet: async (relKey: string) => ({ key: relKey, url: `mem://${relKey}` }),
  storageGetSignedUrl: async (relKey: string) => `mem://${relKey}`,
  storageRead: async (relKey: string) => { const b = objects.get(relKey); if (!b) throw new Error(`no object ${relKey}`); return b; },
}));
import {
  admitPackage, detectConflict, planStoragePressure, roadsidePackagePermits,
  verifyPackageItems, KEY_ROTATION_GRACE_HOURS, type FieldDeviceRecord, type KeyEvent, type LocalRecord,
} from "./_core/fieldDevice";
import { appRouter } from "./routers";
import { __seedServerVersion } from "./deviceRouter";
import { grantUserRole } from "./db";
import { UNIVERSAL_PERMISSIONS, authorize, type DomainRole } from "./_core/recordsAuthorization";

const sha = (s: string) => createHash("sha256").update(s).digest("hex");
const NOW = new Date("2026-09-10T12:00:00Z");
const KEY_A = sha("key-a"), KEY_B = sha("key-b"), KEY_X = sha("key-x");

const device = (over: Partial<FieldDeviceRecord> = {}): FieldDeviceRecord => ({
  deviceRef: "DEV-1", userId: 9, status: "active", keyFingerprint: KEY_A,
  encryptedStorageAttested: true, keystoreAttestation: "hardware", ...over,
});

/* ------------------------------------------------------------------ */
/* Admission                                                            */
/* ------------------------------------------------------------------ */

describe("a package is admitted before any byte is examined", () => {
  const hist: KeyEvent[] = [{ keyFingerprint: KEY_A, eventType: "enrolled", validFrom: new Date("2026-01-01T00:00:00Z") }];

  it("admits an active device signing with its current key", () => {
    expect(admitPackage({ device: device(), claimedUserId: 9, signedWithFingerprint: KEY_A, keyHistory: hist, now: NOW }).admitted).toBe(true);
  });

  it("refuses unknown, revoked, suspended and not-yet-activated devices", () => {
    expect(admitPackage({ device: null, claimedUserId: 9, signedWithFingerprint: KEY_A, keyHistory: [], now: NOW }).admitted).toBe(false);
    for (const status of ["revoked", "suspended", "enrolled"] as const) {
      const r = admitPackage({ device: device({ status }), claimedUserId: 9, signedWithFingerprint: KEY_A, keyHistory: hist, now: NOW });
      expect(r.admitted, status).toBe(false);
      if (!r.admitted) expect(r.disposition).toBe("rejected");
    }
  });

  it("refuses a device enrolled to another user, whatever it signs with", () => {
    const r = admitPackage({ device: device({ userId: 4 }), claimedUserId: 9, signedWithFingerprint: KEY_A, keyHistory: hist, now: NOW });
    expect(r.admitted).toBe(false);
    if (!r.admitted) expect(r.reason).toContain("another user");
  });

  it("refuses a key the device never held, and a key reported compromised", () => {
    expect(admitPackage({ device: device(), claimedUserId: 9, signedWithFingerprint: KEY_X, keyHistory: hist, now: NOW }).admitted).toBe(false);
    const comp: KeyEvent[] = [...hist, { keyFingerprint: KEY_A, eventType: "compromised", validFrom: NOW, validUntil: NOW }];
    const r = admitPackage({ device: device(), claimedUserId: 9, signedWithFingerprint: KEY_A, keyHistory: comp, now: NOW });
    expect(r.admitted).toBe(false);
    if (!r.admitted) expect(r.reason).toContain("compromised");
  });

  it("accepts a just-retired key inside the grace window and refuses it outside", () => {
    const retiredAt = new Date(NOW.getTime() - 10 * 3_600_000);
    const rotated: KeyEvent[] = [
      { keyFingerprint: KEY_A, eventType: "retired", validFrom: retiredAt, validUntil: retiredAt },
      { keyFingerprint: KEY_B, eventType: "rotated", validFrom: retiredAt },
    ];
    const inside = admitPackage({ device: device({ keyFingerprint: KEY_B }), claimedUserId: 9, signedWithFingerprint: KEY_A, keyHistory: rotated, now: NOW });
    expect(inside.admitted).toBe(true);
    const late = new Date(retiredAt.getTime() + (KEY_ROTATION_GRACE_HOURS + 1) * 3_600_000);
    const outside = admitPackage({ device: device({ keyFingerprint: KEY_B }), claimedUserId: 9, signedWithFingerprint: KEY_A, keyHistory: rotated, now: late });
    expect(outside.admitted).toBe(false);
  });

  it("admits but flags a device that has not attested encrypted storage", () => {
    const r = admitPackage({ device: device({ encryptedStorageAttested: false }), claimedUserId: 9, signedWithFingerprint: KEY_A, keyHistory: hist, now: NOW });
    expect(r.admitted).toBe(true);
    if (r.admitted) expect(r.note).toContain("not attested");
  });
});

/* ------------------------------------------------------------------ */
/* Three-way hashes                                                     */
/* ------------------------------------------------------------------ */

describe("nothing altered on the way back", () => {
  const c = sha("photo-bytes"), m = sha("manifest");
  const item = (over: Partial<Parameters<typeof verifyPackageItems>[0]["items"][number]> = {}) => ({
    evidenceRecordId: 1, declaredContentHash: c, declaredManifestHash: m, computedContentHash: c, computedManifestHash: m, ...over,
  });

  it("verifies when declared, received and sealed agree", () => {
    const seals = new Map([[1, { evidenceRecordId: 1, contentHash: c, manifestHash: m }]]);
    const r = verifyPackageItems({ items: [item()], seals });
    expect(r.packageOutcome).toBe("hash_verified");
    expect(r.verdicts[0].reason).toContain("sealed hashes agree");
  });

  it("rejects bytes that differ from what the device declared", () => {
    const r = verifyPackageItems({ items: [item({ computedContentHash: sha("tampered") })], seals: new Map() });
    expect(r.packageOutcome).toBe("failed");
    expect(r.verdicts[0].reason).toContain("altered in transit or on device");
  });

  it("rejects bytes that match the declaration but not the seal on record", () => {
    // Device and transit agree with each other — and both disagree with what
    // was sealed at capture. The seal wins.
    const seals = new Map([[1, { evidenceRecordId: 1, contentHash: sha("original"), manifestHash: m }]]);
    const r = verifyPackageItems({ items: [item()], seals });
    expect(r.packageOutcome).toBe("failed");
    expect(r.verdicts[0].reason).toContain("seal on record");
  });

  it("fails the whole package if any one item fails", () => {
    const r = verifyPackageItems({ items: [item(), item({ evidenceRecordId: 2, computedManifestHash: sha("x") })], seals: new Map() });
    expect(r.packageOutcome).toBe("failed");
    expect(r.verdicts.map(v => v.outcome)).toEqual(["verified", "rejected"]);
  });
});

/* ------------------------------------------------------------------ */
/* Conflicts                                                            */
/* ------------------------------------------------------------------ */

describe("a conflict is a person's decision, not a merge", () => {
  const base = { version: 3, values: { netKg: 22800, note: "ok" } };

  it("fast-forwards when the server is unchanged", () => {
    const r = detectConflict({ deviceBase: base, deviceNow: { version: 3, values: { netKg: 22800, note: "edited" } }, server: base, materialFields: ["netKg"] });
    expect(r.conflict).toBe(false);
    if (!r.conflict) expect(r.fastForward).toBe(true);
  });

  it("merges when the two sides changed different fields", () => {
    const r = detectConflict({
      deviceBase: base, deviceNow: { version: 3, values: { netKg: 22800, note: "edited" } },
      server: { version: 4, values: { netKg: 22790, note: "ok" } }, materialFields: ["netKg"],
    });
    expect(r.conflict).toBe(false);
  });

  it("conflicts when both sides changed a material field differently", () => {
    const r = detectConflict({
      deviceBase: base, deviceNow: { version: 3, values: { netKg: 22700, note: "ok" } },
      server: { version: 4, values: { netKg: 22790, note: "ok" } }, materialFields: ["netKg"],
    });
    expect(r.conflict).toBe(true);
    if (r.conflict) {
      expect(r.material).toBe(true);
      expect(r.conflictingFields).toEqual(["netKg"]);
      expect(r.deviceValues.netKg).toBe(22700);
      expect(r.serverValues.netKg).toBe(22790);
    }
  });

  it("does not conflict when both sides made the same change", () => {
    const r = detectConflict({ deviceBase: base, deviceNow: { version: 3, values: { netKg: 22790, note: "ok" } }, server: { version: 4, values: { netKg: 22790, note: "ok" } }, materialFields: ["netKg"] });
    expect(r.conflict).toBe(false);
  });

  it("refuses to guess when the device claims a base the server never reached", () => {
    const r = detectConflict({ deviceBase: { version: 9, values: {} }, deviceNow: { version: 9, values: {} }, server: { version: 4, values: {} }, materialFields: [] });
    expect(r.conflict).toBe(true);
    if (r.conflict) expect(r.reason).toContain("refusing to guess");
  });
});

/* ------------------------------------------------------------------ */
/* Storage pressure                                                     */
/* ------------------------------------------------------------------ */

describe("a device under pressure never deletes what the office has not accepted", () => {
  const past = new Date("2026-08-01T00:00:00Z"), future = new Date("2026-12-01T00:00:00Z");
  const rec = (over: Partial<LocalRecord>): LocalRecord => ({ evidenceRecordId: 1, bytes: 1_000_000, syncState: "office_accepted", hashVerified: true, deviceRetainUntil: past, legalHold: false, ...over });

  it("deletes only accepted, verified, past-retention, unheld records — largest first", () => {
    const plan = planStoragePressure({ freeBytes: 100, targetFreeBytes: 2_000_100, now: NOW, records: [
      rec({ evidenceRecordId: 1, bytes: 1_500_000 }),
      rec({ evidenceRecordId: 2, bytes: 3_000_000, syncState: "queued" }),          // unsynced
      rec({ evidenceRecordId: 3, bytes: 2_000_000, hashVerified: false }),          // not verified
      rec({ evidenceRecordId: 4, bytes: 2_000_000, deviceRetainUntil: future }),    // still retained
      rec({ evidenceRecordId: 5, bytes: 2_000_000, legalHold: true }),              // held
      rec({ evidenceRecordId: 6, bytes: 800_000 }),
    ]});
    expect(plan.deletable).toEqual([1, 6]);
    expect(plan.bytesFreed).toBe(2_300_000);
    expect(plan.stillShort).toBe(0);
  });

  it("runs out of room and says why rather than widening the criteria", () => {
    const plan = planStoragePressure({ freeBytes: 0, targetFreeBytes: 10_000_000, now: NOW, records: [
      rec({ evidenceRecordId: 1, bytes: 1_000_000 }),
      rec({ evidenceRecordId: 2, bytes: 9_000_000, syncState: "waiting_for_service" }),
    ]});
    expect(plan.deletable).toEqual([1]);
    expect(plan.stillShort).toBe(9_000_000);
    expect(plan.blockedReason).toContain("will not be deleted");
    expect(plan.blockedReason).toContain("synchronize to free space");
  });

  it("does nothing when not under pressure", () => {
    expect(planStoragePressure({ freeBytes: 5, targetFreeBytes: 1, now: NOW, records: [rec({})] }).deletable).toEqual([]);
  });
});

describe("the roadside package is allowlisted", () => {
  it("permits registration, insurance proof, inspection, permits, HOS and shipping documents", () => {
    for (const c of ["vehicle_registration", "insurance_proof", "inspection_certificate", "hos_current", "tdg_document"]) expect(roadsidePackagePermits(c), c).toBe(true);
  });
  it("never includes payroll, billing, premiums or claims reserves", () => {
    for (const c of ["payroll", "billing", "premium", "claims_reserve", "rate_card", "anything_else"]) expect(roadsidePackagePermits(c), c).toBe(false);
  });
});

/* ------------------------------------------------------------------ */
/* Permissions and the flow, end to end                                 */
/* ------------------------------------------------------------------ */

const ALL_ROLES: DomainRole[] = ["driver","dispatcher","mechanic","shop_lead","safety","office","management","hr","legal","auditor","bookkeeper","payroll_admin","tax_preparer","controller","external_accountant"];

describe("own-device permissions are universal; revocation is not", () => {
  it("adds three self-scoped device permissions to the universal list", () => {
    expect(UNIVERSAL_PERMISSIONS.slice(0, 5)).toEqual(["tax.read_personal_own", "portal.compose_own", "device.enroll_own", "device.rotate_own", "sync.push_own"]);
  });
  it("reserves device revocation to safety, management and controller", () => {
    const holders = ALL_ROLES.filter(r => authorize({ userId: 1, roles: [r], permission: "device.manage" }).allowed);
    expect(holders.sort()).toEqual(["controller", "management", "safety"]);
  });
});

const URL = process.env.DATABASE_URL;
const d = URL ? describe : describe.skip;
let pool: mysql.Pool;
let userSeq = 480000 + Math.floor(Math.random() * 50000);
const nextUser = () => userSeq++;
const key = (p: string) => `${p}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 5)}`;

/* ---- 0110 device cryptographic binding: a real P-256 signer for the tests ----
 * The security-runtime commit changed enrol/rotate/receive to require an SPKI
 * public key and a P1363 signature over the canonical package, and left these
 * tests on the old fingerprint-only protocol. Signed here with real keys. */
import { createPrivateKey, generateKeyPairSync, sign as cryptoSign } from "node:crypto";
import { canonicalDevicePackage, fingerprintP256Spki } from "./_core/deviceSignature";
type DeviceKey = { spki: string; fingerprint: string; pem: string };
function deviceKey(): DeviceKey {
  const { publicKey, privateKey } = generateKeyPairSync("ec", { namedCurve: "prime256v1" });
  const spki = publicKey.export({ format: "der", type: "spki" }).toString("base64");
  return { spki, fingerprint: fingerprintP256Spki(spki), pem: privateKey.export({ format: "pem", type: "pkcs8" }).toString() };
}
/** A fully signed receivePackage input, signed with `k` and claiming `k`'s fingerprint. */
/*
 * The item and record-update shapes come from the router's own schemas. They were `unknown[]`,
 * which meant nothing checked that what this helper SIGNS is what the procedure accepts — and the
 * signature covers the items, so a drift between the two would have been a failing signature with
 * no hint of why. Taking the type from the schema means the drift is a compile error instead.
 */
type PackageItem = z.infer<typeof ITEM>;
type PackageRecordUpdate = z.infer<typeof RECORD_UPDATE>;

function signedPackage(k: DeviceKey, i: { deviceRef: string; packageRef: string; queuedAt: Date; items: PackageItem[]; recordUpdates?: PackageRecordUpdate[]; claimFingerprint?: string }) {
  const signedAt = new Date();
  const nonce = key("n").padEnd(24, "0");
  const recordUpdates = i.recordUpdates ?? [];
  const payload = canonicalDevicePackage({ deviceRef: i.deviceRef, packageRef: i.packageRef, queuedAt: i.queuedAt, signedAt, nonce, items: i.items, recordUpdates });
  const signatureP1363Base64 = cryptoSign("sha256", payload, { key: createPrivateKey(k.pem), dsaEncoding: "ieee-p1363" }).toString("base64");
  return { deviceRef: i.deviceRef, packageRef: i.packageRef, queuedAt: i.queuedAt, signedWithFingerprint: i.claimFingerprint ?? k.fingerprint, signedAt, nonce, signatureP1363Base64, items: i.items, recordUpdates };
}

beforeAll(async () => {
  if (!URL) return;
  pool = mysql.createPool({ uri: URL, connectionLimit: 6 });
});
const callerFor = (userId: number) => appRouter.createCaller({ req: {} as never, res: {} as never, user: { id: userId, role: "user" } as never });
async function withRole(role: DomainRole) { const id = nextUser(); await grantUserRole({ userId: id, role, scopeType: "global", grantedByUserId: 1, grantedAt: new Date() }); return id; }

d("enrol, activate, push, rotate, revoke — and the refusals between", () => {
  it("walks a device through its life and refuses at every wrong turn", async () => {
    const driver = await withRole("driver");
    const safety = await withRole("safety");
    const A = deviceKey(), B = deviceKey(), STRANGER = deviceKey();
    const kA = A.fingerprint, kB = B.fingerprint;
    const bytesText = key("bytes");
    const c = sha(bytesText), m = sha(key("manifest"));
    // Four real uploads whose stored bytes hash to `c`, and one whose stored bytes do not.
    // The server re-checks the offline policy against the operation its own seal recorded (SPINE item 3
    // follow-up), so every item is sealed the way a device seals it — as a `photo` capture declaring
    // the content hash `c` — and declares its own seal's manifest hash, as the sync engine does.
    const up = async (data: string) => Number((await callerFor(driver).fieldRoute.evidence.upload({ title: "e", category: "photo", fileName: "e.bin", mimeType: "application/octet-stream", dataBase64: Buffer.from(data).toString("base64"), clientCaptureRef: key("cap-________") })).id);
    const sealAsPhoto = async (id: number) => String((await callerFor(driver).records.evidence.seal({ evidenceId: id, contentHash: c, recordType: "photo", relationships: [{ entityType: "unit", entityId: 142 }] as never }) as { manifestHash: string }).manifestHash);
    const ev1 = await up(bytesText), ev2 = await up("tampered on the way in"), ev3 = await up(bytesText), ev4 = await up(bytesText), ev5 = await up(bytesText);
    const mOf = new Map<number, string>();
    for (const id of [ev1, ev2, ev3, ev4]) mOf.set(id, await sealAsPhoto(id));

    // Enrol. A failed attestation is refused outright.
    await expect(callerFor(driver).device.enroll({ platform: "android", publicKeySpkiBase64: A.spki, keystoreAttestation: "failed" })).rejects.toThrow(/cannot hold LeaseOS keys/);
    const en = await callerFor(driver).device.enroll({ platform: "android", publicKeySpkiBase64: A.spki, keystoreAttestation: "hardware", encryptedStorageAttested: true });
    expect(en.status).toBe("enrolled");

    // Pushing before activation is refused — and the refusal is a row.
    const early = await callerFor(driver).sync.receivePackage(signedPackage(A, { deviceRef: en.deviceRef, packageRef: key("PKG"), queuedAt: new Date(), items: [{ evidenceRecordId: 1, declaredContentHash: c, declaredManifestHash: m, computedContentHash: c, computedManifestHash: m, captureAuthorizationClaim: "unknown" }] }));
    expect(early.state).toBe("rejected");
    expect(early.reason).toContain("not yet activated");
    const [rej] = await pool.execute<mysql.RowDataPacket[]>("SELECT state, refusalReason FROM syncPackages WHERE packageRef = ?", [early.packageRef]);
    expect(rej[0].state).toBe("rejected");
    expect(rej[0].refusalReason).toContain("not yet activated");

    // Another user cannot activate it.
    const other = await withRole("driver");
    await expect(callerFor(other).device.activate({ deviceRef: en.deviceRef })).rejects.toThrow(/not found for this user/);
    await callerFor(driver).device.activate({ deviceRef: en.deviceRef });

    // A clean push verifies.
    const ok = await callerFor(driver).sync.receivePackage(signedPackage(A, { deviceRef: en.deviceRef, packageRef: key("PKG"), queuedAt: new Date(), items: [{ evidenceRecordId: ev1, declaredContentHash: c, declaredManifestHash: mOf.get(ev1)!, computedContentHash: c, computedManifestHash: mOf.get(ev1)!, captureAuthorizationClaim: "unknown" }] }));
    expect(ok.state).toBe("hash_verified");
    expect(ok.verified).toBe(1);

    // A tampered push is received — the device is fine — but the item is rejected.
    const bad = await callerFor(driver).sync.receivePackage(signedPackage(A, { deviceRef: en.deviceRef, packageRef: key("PKG"), queuedAt: new Date(), items: [{ evidenceRecordId: ev2, declaredContentHash: c, declaredManifestHash: mOf.get(ev2)!, computedContentHash: c, computedManifestHash: mOf.get(ev2)!, captureAuthorizationClaim: "unknown" }] })); // the device claims c; the server finds otherwise in storage
    expect(bad.state).toBe("failed");
    expect(bad.rejected).toBe(1);
    const [receipt] = await pool.execute<mysql.RowDataPacket[]>("SELECT matched, failureDetail FROM syncReceipts WHERE evidenceRecordId = ? AND syncPackageId = (SELECT id FROM syncPackages WHERE packageRef = ?)", [ev2, bad.packageRef]);
    expect(Number(receipt[0].matched)).toBe(0);
    // Before v21.6 the server compared the device's declared hash with the device's own "computed"
    // value; now it compares the declaration with what it stored, and the reason says so.
    expect(receipt[0].failureDetail).toMatch(/altered|differs/);

    // An item with no seal records no operation the server can classify: the offline-policy re-check
    // refuses it rather than verifying it on the device's say-so — fail closed.
    const unsealed = await callerFor(driver).sync.receivePackage(signedPackage(A, { deviceRef: en.deviceRef, packageRef: key("PKG"), queuedAt: new Date(), items: [{ evidenceRecordId: ev5, declaredContentHash: c, declaredManifestHash: m, computedContentHash: c, computedManifestHash: m, captureAuthorizationClaim: "unknown" }] }));
    expect(unsealed.state).toBe("failed");
    expect(unsealed.rejected).toBe(1);
    const [unsealedReceipt] = await pool.execute<mysql.RowDataPacket[]>("SELECT matched, failureDetail FROM syncReceipts WHERE evidenceRecordId = ? AND syncPackageId = (SELECT id FROM syncPackages WHERE packageRef = ?)", [ev5, unsealed.packageRef]);
    expect(Number(unsealedReceipt[0].matched)).toBe(0);
    expect(unsealedReceipt[0].failureDetail).toMatch(/offline policy/i);

    // Rotate. The old key works inside the grace window; a stranger's key never does.
    const rot = await callerFor(driver).device.rotateKey({ deviceRef: en.deviceRef, newPublicKeySpkiBase64: B.spki });
    expect(rot.retiredFingerprint).toBe(kA);
    const graced = await callerFor(driver).sync.receivePackage(signedPackage(A, { deviceRef: en.deviceRef, packageRef: key("PKG"), queuedAt: new Date(), items: [{ evidenceRecordId: ev3, declaredContentHash: c, declaredManifestHash: mOf.get(ev3)!, computedContentHash: c, computedManifestHash: mOf.get(ev3)!, captureAuthorizationClaim: "unknown" }] }));
    // Narrowed rather than asserted loosely: `note` lives on one branch of the result union, and
    // reading it off the union was the type error. The runtime behaviour is unchanged.
    if (graced.state !== "hash_verified") throw new Error(`expected hash_verified, got ${graced.state}`);
    expect(graced.note).toContain("grace window");
    // A package signed by a key the device never held is refused — and, as with
    // every other refusal, the refusal is a row the office can see.
    const stranger = await callerFor(driver).sync.receivePackage(signedPackage(STRANGER, { deviceRef: en.deviceRef, packageRef: key("PKG"), queuedAt: new Date(), items: [{ evidenceRecordId: ev3, declaredContentHash: c, declaredManifestHash: mOf.get(ev3)!, computedContentHash: c, computedManifestHash: mOf.get(ev3)!, captureAuthorizationClaim: "unknown" }] }));
    expect(stranger.state).toBe("rejected");
    expect(stranger.reason).toContain("never enrolled");
    const [strangerRow] = await pool.execute<mysql.RowDataPacket[]>("SELECT state, refusalReason FROM syncPackages WHERE packageRef = ?", [stranger.packageRef]);
    expect(strangerRow[0]?.state).toBe("rejected");

    // Revoke. The driver cannot; safety can. After that, nothing from it is received.
    await expect(callerFor(driver).device.revoke({ deviceRef: en.deviceRef, reason: "lost" })).rejects.toBeTruthy();
    const rv = await callerFor(safety).device.revoke({ deviceRef: en.deviceRef, reason: "Tablet reported lost", keyCompromised: true });
    expect(rv.status).toBe("revoked");
    const after = await callerFor(driver).sync.receivePackage(signedPackage(B, { deviceRef: en.deviceRef, packageRef: key("PKG"), queuedAt: new Date(), items: [{ evidenceRecordId: ev4, declaredContentHash: c, declaredManifestHash: mOf.get(ev4)!, computedContentHash: c, computedManifestHash: mOf.get(ev4)!, captureAuthorizationClaim: "unknown" }] }));
    expect(after.state).toBe("rejected");
    expect(after.reason).toContain("revoked");
    await expect(callerFor(driver).device.rotateKey({ deviceRef: en.deviceRef, newPublicKeySpkiBase64: deviceKey().spki })).rejects.toThrow(/revoked device/);
  });

  it("records a material conflict with both versions and lets office resolve it without deleting either", async () => {
    const driver = await withRole("driver");
    const office = await withRole("office");
    const K = deviceKey(), c = sha(key("b")), m = sha(key("m"));
    const en = await callerFor(driver).device.enroll({ platform: "android", publicKeySpkiBase64: K.spki, keystoreAttestation: "hardware", encryptedStorageAttested: true });
    await callerFor(driver).device.activate({ deviceRef: en.deviceRef });

    const recordRef = key("DSP");
    __seedServerVersion("disposal_ticket", recordRef, { version: 4, values: { netKg: 22790, facilityTicketNumber: "A-1" } });
    const r = await callerFor(driver).sync.receivePackage(signedPackage(K, {
      deviceRef: en.deviceRef, packageRef: key("PKG"), queuedAt: new Date(),
      items: [{ evidenceRecordId: 9, declaredContentHash: c, declaredManifestHash: m, computedContentHash: c, computedManifestHash: m, captureAuthorizationClaim: "unknown" }],
      recordUpdates: [{ recordType: "disposal_ticket", recordRef, baseVersion: 3, baseValues: { netKg: 22800, facilityTicketNumber: "A-1" }, deviceValues: { netKg: 22700, facilityTicketNumber: "A-1" } }],
    }));
    expect(r.conflicts).toBe(1);
    const [rows] = await pool.execute<mysql.RowDataPacket[]>("SELECT conflictRef, material, status, deviceValuesJson, serverValuesJson FROM syncConflicts WHERE recordRef = ?", [recordRef]);
    expect(Number(rows[0].material)).toBe(1);
    expect(rows[0].status).toBe("unresolved");
    expect(JSON.parse(rows[0].deviceValuesJson).netKg).toBe(22700);
    expect(JSON.parse(rows[0].serverValuesJson).netKg).toBe(22790);

    await expect(callerFor(driver).sync.resolveConflict({ conflictRef: rows[0].conflictRef, resolution: "resolved_device", note: "mine" })).rejects.toBeTruthy();
    const res = await callerFor(office).sync.resolveConflict({ conflictRef: rows[0].conflictRef, resolution: "resolved_server", note: "Scale re-read confirmed 22,790" });
    expect(res.bothVersionsRetained).toBe(true);
    const [afterRows] = await pool.execute<mysql.RowDataPacket[]>("SELECT status, deviceValuesJson, serverValuesJson, resolutionNote FROM syncConflicts WHERE conflictRef = ?", [rows[0].conflictRef]);
    expect(afterRows[0].status).toBe("resolved_server");
    // The loser is still there.
    expect(JSON.parse(afterRows[0].deviceValuesJson).netKg).toBe(22700);
  });
});

d("0142 — exact-wire verification and the tablet's clock", () => {
  it("verifies the bytes the device signed (an extra key survives the signature and is stripped only at parse), refuses one flipped byte as a row, admits a 15-minute-off tablet with its skew recorded, and refuses a day-off clock", async () => {
    const driver = await withRole("driver");
    const A = deviceKey();
    const bytesText = key("bytes"), c = sha(bytesText);
    const ev = Number((await callerFor(driver).fieldRoute.evidence.upload({ title: "e", category: "photo", fileName: "e.bin", mimeType: "application/octet-stream", dataBase64: Buffer.from(bytesText).toString("base64") } as never)).id);
    // Sealed as the device seals a photo, so the server's offline-policy re-check can classify it.
    const m = String((await callerFor(driver).records.evidence.seal({ evidenceId: ev, contentHash: c, recordType: "photo", relationships: [{ entityType: "unit", entityId: 142 }] as never }) as { manifestHash: string }).manifestHash);
    const en = await callerFor(driver).device.enroll({ platform: "android", publicKeySpkiBase64: A.spki, keystoreAttestation: "hardware", encryptedStorageAttested: true });
    await callerFor(driver).device.activate({ deviceRef: en.deviceRef });
    const item = { evidenceRecordId: ev, declaredContentHash: c, declaredManifestHash: m, computedContentHash: c, computedManifestHash: m, captureAuthorizationClaim: "authorized", captureAuthorizationReason: null, tabletOnlyKey: "the schema does not know this key; the tablet signed it anyway" };
    // The device's own canonical JSON — key order and all — is what it signs and what it sends.
    const wire = (packageRef: string, signedAt: Date, nonce: string, queuedAt: Date) => JSON.stringify({ deviceRef: en.deviceRef, packageRef, queuedAt: queuedAt.toISOString(), signedAt: signedAt.toISOString(), nonce, items: [item], recordUpdates: [] });
    const send = (opts: { deviceClockAt?: Date; signedAt?: Date; tamper?: boolean }) => {
      const signedAt = opts.signedAt ?? new Date(), queuedAt = new Date(Date.now() - 3_600_000), nonce = key("n").padEnd(24, "0"), packageRef = key("PKG");
      const json = wire(packageRef, signedAt, nonce, queuedAt);
      const signatureP1363Base64 = cryptoSign("sha256", Buffer.from(json, "utf8"), { key: createPrivateKey(A.pem), dsaEncoding: "ieee-p1363" }).toString("base64");
      const sent = opts.tamper ? json.replace("recordUpdates", "recordUpdatez") : json;
      return callerFor(driver).sync.receivePackage({ deviceRef: en.deviceRef, packageRef, queuedAt, signedWithFingerprint: A.fingerprint, signedAt, nonce, signatureP1363Base64, signedPayloadJson: sent, deviceClockAt: opts.deviceClockAt, items: [{ ...item, tabletOnlyKey: undefined }] as never, recordUpdates: [] });
    };
    // 1. Exact wire: verified over the tablet's bytes; processed from them; the package row says how.
    const ok = await send({});
    expect(ok.state).toBe("hash_verified");
    const [row] = await pool.execute<mysql.RowDataPacket[]>("SELECT verificationMode, clockSkewMs FROM syncPackages WHERE packageRef = ?", [ok.packageRef]);
    expect(row[0]).toMatchObject({ verificationMode: "exact_wire", clockSkewMs: null });
    // 2. One byte changed after signing: refused, and the refusal is a row.
    const bad = await send({ tamper: true });
    expect(bad.state).toBe("rejected");
    const [rej] = await pool.execute<mysql.RowDataPacket[]>("SELECT state, refusalReason FROM syncPackages WHERE packageRef = ?", [bad.packageRef]);
    expect(rej[0].state).toBe("rejected");
    expect(String(rej[0].refusalReason)).toMatch(/signature|payload/i);
    // 3. A tablet whose clock is 15 minutes slow signs "15 minutes ago" by our clock — fresh by its own; admitted, skew recorded.
    const slow = new Date(Date.now() - 15 * 60_000);
    const skewed = await send({ deviceClockAt: slow, signedAt: new Date(slow.getTime() - 30_000) });
    expect(skewed.state).toBe("hash_verified");
    const [sk] = await pool.execute<mysql.RowDataPacket[]>("SELECT verificationMode, clockSkewMs FROM syncPackages WHERE packageRef = ?", [skewed.packageRef]);
    expect(sk[0].verificationMode).toBe("exact_wire");
    expect(Number(sk[0].clockSkewMs)).toBeGreaterThan(14 * 60_000);
    // 4. The same 15-minute-old signature WITHOUT a device clock is stale under the server-clock rule.
    const stale = await send({ signedAt: new Date(Date.now() - 15 * 60_000) });
    expect(stale.state).toBe("rejected");
    expect(stale.reason).toContain("no device clock reported");
    // 5. A clock a day off is wrong, not skewed.
    const wrong = await send({ deviceClockAt: new Date(Date.now() - 26 * 3_600_000), signedAt: new Date(Date.now() - 26 * 3_600_000) });
    expect(wrong.state).toBe("rejected");
    expect(wrong.reason).toContain("beyond a day");
  }, 60_000);
});

d("office receipt: a verified hash, not a 200, releases the device copy", () => {
  it("records receipt for every item, verification only for a matching one, first write wins, and the deletion gate follows", async () => {
    const driver = await withRole("driver");
    await pool.execute("INSERT INTO operators (name, userId, createdAt) VALUES (?, ?, NOW())", [`Op ${key("o")}`, driver]);
    const A = deviceKey();
    const en = await callerFor(driver).device.enroll({ platform: "android", publicKeySpkiBase64: A.spki, keystoreAttestation: "hardware", encryptedStorageAttested: true });
    await callerFor(driver).device.activate({ deviceRef: en.deviceRef });

    const good = key("bytes"), c = sha(good);
    const up = async (data: string) => Number((await callerFor(driver).fieldRoute.evidence.upload({ title: "ticket", category: "ticket", fileName: "t.bin", mimeType: "application/octet-stream", dataBase64: Buffer.from(data).toString("base64"), clientCaptureRef: key("cap-________") })).id);
    const ok = await up(good);
    const tampered = await up("not the bytes the device sealed");
    // Both are sealed claiming `c`; only `ok`'s stored bytes actually hash to it.
    const seal = (evidenceId: number) => callerFor(driver).records.evidence.seal({ evidenceId, contentHash: c, recordType: "load_ticket", relationships: [{ entityType: "unit", entityRef: "U-RCPT" }] });
    const mOk = (await seal(ok)).manifestHash, mBad = (await seal(tampered)).manifestHash;
    // Take the 14-day device clock out of the picture, so the office facts are all that decide.
    await pool.execute("UPDATE recordRetentionState SET deviceRetainUntil = DATE_SUB(NOW(), INTERVAL 1 DAY) WHERE evidenceRecordId IN (?, ?)", [ok, tampered]);

    const codes = async (id: number) => (await callerFor(driver).records.evidence.requestDeviceDeletion({ evidenceId: id })).blockers.map((b: { code: string }) => b.code);
    expect(await codes(ok)).toEqual(expect.arrayContaining(["office_not_received"]));

    const item = (id: number, m: string) => ({ evidenceRecordId: id, declaredContentHash: c, declaredManifestHash: m, computedContentHash: c, computedManifestHash: m, captureAuthorizationClaim: "unknown" as const });

    // Naming an id is not delivering a record. A package that names a record that does not exist, or one
    // with no stored object, leaves no receipt behind — otherwise the next record to take that id would
    // arrive already "received" (which is how the full gate caught the first version of this).
    const [maxRow] = await pool.query<mysql.RowDataPacket[]>("SELECT MAX(id) AS m FROM evidenceRecords");
    const ghost = Number(maxRow[0]!.m) + 100_000;
    const [meta] = await pool.execute<mysql.ResultSetHeader>("INSERT INTO evidenceRecords (title, category, capturedAt, capturedBy, status, createdAt) VALUES ('no bytes', 'ticket', NOW(), ?, 'needs_review', NOW())", [driver]);
    // Another company's record, with real stored bytes, is still not this caller's to mark received.
    const orgRef = `ORG-${key("x")}`.slice(0, 40);
    await pool.execute("INSERT INTO organizations (orgRef, name, status) VALUES (?, ?, 'active')", [orgRef, `o ${orgRef}`]);
    const [theirJob] = await pool.execute<mysql.ResultSetHeader>("INSERT INTO jobs (jobCode, type, customer, location, status, orgRef) VALUES (?, 'Hydrovac', 'Fixture', 'Elsewhere', 'dispatched', ?)", [key("JOB").slice(0, 40), orgRef]);
    const [theirs] = await pool.execute<mysql.ResultSetHeader>("INSERT INTO evidenceRecords (jobId, title, category, storageKey, capturedAt, status, createdAt) SELECT ?, 'theirs', 'ticket', storageKey, NOW(), 'needs_review', NOW() FROM evidenceRecords WHERE id = ?", [theirJob.insertId, ok]);
    await callerFor(driver).sync.receivePackage(signedPackage(A, { deviceRef: en.deviceRef, packageRef: key("PKG"), queuedAt: new Date(), items: [item(ghost, mOk), item(meta.insertId, mOk), item(theirs.insertId, mOk)] }));
    const [none] = await pool.execute<mysql.RowDataPacket[]>("SELECT COUNT(*) AS n FROM recordRetentionState WHERE evidenceRecordId IN (?, ?, ?)", [ghost, meta.insertId, theirs.insertId]);
    expect(Number(none[0]!.n)).toBe(0);
    const pushed = await callerFor(driver).sync.receivePackage(signedPackage(A, { deviceRef: en.deviceRef, packageRef: key("PKG"), queuedAt: new Date(), items: [item(ok, mOk), item(tampered, mBad)] }));
    expect(pushed).toMatchObject({ verified: 1, rejected: 1 });

    const state = async (id: number) => (await pool.execute<mysql.RowDataPacket[]>("SELECT officeReceivedAt, officeIntegrityVerifiedAt, officeReviewedAt FROM recordRetentionState WHERE evidenceRecordId = ?", [id]))[0][0];
    const first = await state(ok);
    expect(first.officeReceivedAt).not.toBeNull();
    expect(first.officeIntegrityVerifiedAt).not.toBeNull();
    // A tampered item is not a receipt at all: the office does not have the record that was sealed. What
    // arrived stays on the audit trail (syncReceipts, matched = 0), not in retention state.
    const bad = await state(tampered);   // the row exists — sealing wrote its retention dates — but no receipt is on it
    expect([bad.officeReceivedAt, bad.officeIntegrityVerifiedAt]).toEqual([null, null]);
    const [trail] = await pool.execute<mysql.RowDataPacket[]>("SELECT matched FROM syncReceipts WHERE evidenceRecordId = ?", [tampered]);
    expect(trail.map(r => Number(r.matched))).toEqual([0]);

    // A re-send after a lost acknowledgement moves nothing.
    await new Promise(r => setTimeout(r, 1100));
    await callerFor(driver).sync.receivePackage(signedPackage(A, { deviceRef: en.deviceRef, packageRef: key("PKG"), queuedAt: new Date(), items: [item(ok, mOk)] }));
    const again = await state(ok);
    expect(new Date(again.officeReceivedAt).getTime()).toBe(new Date(first.officeReceivedAt).getTime());
    expect(new Date(again.officeIntegrityVerifiedAt).getTime()).toBe(new Date(first.officeIntegrityVerifiedAt).getTime());

    // Received and intact is not accepted: the device keeps its copy until a person at the office accepts it.
    expect(await codes(tampered)).toEqual(["office_not_received"]);
    expect(await codes(ok)).toEqual(["office_not_accepted"]);
    // The driver cannot accept their own record; acceptance is the office's verification act.
    await expect(callerFor(driver).fieldRoute.evidence.verify({ id: ok })).rejects.toMatchObject({ code: "FORBIDDEN" });
    const office = await withRole("office");
    await callerFor(office).fieldRoute.evidence.verify({ id: ok });
    const accepted = await state(ok);
    expect(accepted.officeReviewedAt).not.toBeNull();
    // A record the office has seen fail integrity cannot be accepted by ordinary verification — and the
    // refusal writes nothing: no acceptance, no status change, no release.
    await expect(callerFor(office).fieldRoute.evidence.verify({ id: tampered })).rejects.toMatchObject({ code: "PRECONDITION_FAILED" });
    // Extra client input changes nothing: the procedure reads integrity from what the server recorded.
    await expect(callerFor(office).fieldRoute.evidence.verify({ id: tampered, integrity: "verified", override: true, force: true } as never)).rejects.toMatchObject({ code: "PRECONDITION_FAILED" });
    const refused = await state(tampered);
    expect(refused.officeReviewedAt).toBeNull();
    const [statusRow] = await pool.execute<mysql.RowDataPacket[]>("SELECT status FROM evidenceRecords WHERE id = ?", [tampered]);
    expect(statusRow[0]!.status).toBe("needs_review");
    expect(await codes(tampered)).toEqual(["office_not_received"]);

    // Received, verified, accepted, retention elapsed: the gate B20 built finally opens.
    const release = await callerFor(driver).records.evidence.requestDeviceDeletion({ evidenceId: ok });
    expect(release).toMatchObject({ allowed: true, officeVerified: true, officeAccepted: true, blockers: [] });
  }, 60_000);
});
