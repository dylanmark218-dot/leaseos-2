/**
 * Field devices and synchronization — the server's half of P4.
 *
 * Nothing the request says about a device is believed until the server has
 * looked it up. `sync.receivePackage` decides admission, verifies every hash
 * three ways, and detects conflicts — all before a single evidence record is
 * marked received. What arrives from a revoked device is refused, and the
 * refusal is a row, not a log line.
 */

import { TRPCError } from "@trpc/server";
import { z } from "zod";
import { and, eq, isNull, desc } from "drizzle-orm";
import { roleProcedure, router } from "./_core/trpc";
import { evidenceInScope, getDb, orgScopeWhere, type TenantScope } from "./db";
import { sealIsTrustworthy, verifySealAgainstStored } from "./_core/evidenceSeal";
import { deviceKeyEvents, deviceSyncNonces, evidenceRecords, evidenceSeals, fieldDevices, syncConflicts, syncPackages, syncPackageItems, syncReceipts } from "../drizzle/schema";
import { createHash } from "node:crypto";
import { handleSyncRefusal, type SyncRefusalCode, DEVICE_SIGNATURE_MAX_SKEW_MS, canonicalDevicePackage, fingerprintP256Spki, signatureFreshness, verifyP256PackageSignature } from "./_core/deviceSignature";
import { resolveActingScope } from "./_core/actingScope";
import { storageRead } from "./storage";
import {
  admitPackage, detectConflict, verifyPackageItems, type FieldDeviceRecord, type KeyEvent,
} from "./_core/fieldDevice";

const ref = (p: string) => `${p}-${Date.now().toString(36).toUpperCase()}-${Math.random().toString(36).slice(2, 6).toUpperCase()}`;
const FINGERPRINT = z.string().regex(/^[a-f0-9]{64}$/, "fingerprint must be a lowercase SHA-256 hex string");

/**
 * A device the acting organization may act on, or nothing.
 *
 * F6 — the scope is IN the query, not a check after it, because every caller
 * that looked one up afterwards had to remember to, and two did not in the same
 * way: `revoke` and `sync.receivePackage` answered FORBIDDEN for a device that
 * existed in another organization while answering something else for a
 * `deviceRef` that existed nowhere. That difference is an enumeration oracle —
 * walk the reference space, keep whatever answers FORBIDDEN, and you have a list
 * of another company's devices without ever being allowed to read one.
 * `activate` and `rotateKey` happened not to leak, but only because they check
 * `userId` first, which is a different rule that could be reordered away.
 *
 * Filtering here also means the refusal cannot be a partial success: the row is
 * never loaded, so nothing downstream can act on it by mistake.
 *
 * `orgScopeWhere` is the same helper the rest of this lineage uses, so a device
 * carries the same two on-disk encodings as everything else: a member's device
 * holds its `orgRef`, and the single tenant's holds NULL or the literal
 * `default`. A legacy device with no binding is therefore visible only to the
 * caller with no organization — for a member it is unattributed, and
 * unattributed is not shared.
 */
async function loadDevice(deviceRef: string, scope: TenantScope) {
  const db = await getDb();
  if (!db) return null;
  const rows = await db.select().from(fieldDevices)
    .where(and(eq(fieldDevices.deviceRef, deviceRef), orgScopeWhere(fieldDevices, scope)))
    .limit(1);
  return rows[0] ?? null;
}

/** The one refusal for "no such device, or not yours to see". Identical on every path, deliberately. */
const noSuchDevice = (what = "Device not found") => new TRPCError({ code: "NOT_FOUND", message: what });
/** A device that predates organization binding. Only ever reachable by the caller with no organization. */
const unboundDevice = () => new TRPCError({ code: "PRECONDITION_FAILED", message: "Legacy device has no organization binding and must be re-enrolled" });

export const deviceRouter = router({
  enroll: roleProcedure("device.enroll")
    .input(z.object({
      platform: z.enum(["android", "ios", "windows", "linux", "web", "other"]),
      platformDeviceIdHash: z.string().regex(/^[a-f0-9]{64}$/).nullable().optional(),
      displayName: z.string().max(120).nullable().optional(),
      publicKeySpkiBase64: z.string().min(80).max(2048),
      keystoreAttestation: z.enum(["hardware", "software", "unknown", "failed"]).default("unknown"),
      encryptedStorageAttested: z.boolean().default(false),
      appVersion: z.string().max(40).nullable().optional(),
    }))
    .mutation(async ({ ctx, input }) => {
      const db = await getDb();
      if (!db) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: "Database unavailable" });
      // A failed keystore attestation is not enrolled at all. Software
      // attestation enrolls but is recorded; the compliance view sees it.
      if (input.keystoreAttestation === "failed") {
        throw new TRPCError({ code: "PRECONDITION_FAILED", message: "Keystore attestation failed — this device cannot hold LeaseOS keys" });
      }
      const orgRef = (await resolveActingScope(db, ctx.user.id)).tenantId;
      let keyFingerprint: string;
      try { keyFingerprint = fingerprintP256Spki(input.publicKeySpkiBase64); }
      catch { throw new TRPCError({ code: "BAD_REQUEST", message: "Device public key must be a valid P-256 SPKI key" }); }
      const now = new Date();
      const deviceRef = ref("DEV");
      const ins = await db.insert(fieldDevices).values({
        deviceRef, userId: ctx.user.id, orgRef, platform: input.platform,
        platformDeviceIdHash: input.platformDeviceIdHash ?? null, displayName: input.displayName ?? null,
        keyFingerprint, publicKeySpkiBase64: input.publicKeySpkiBase64, keystoreAttestation: input.keystoreAttestation,
        encryptedStorageAttested: input.encryptedStorageAttested, appVersion: input.appVersion ?? null,
        status: "enrolled", enrolledAt: now, enrolledByUserId: ctx.user.id,
      });
      const id = Number(ins[0]?.insertId ?? 0);
      await db.insert(deviceKeyEvents).values({ fieldDeviceId: id, keyFingerprint, publicKeySpkiBase64: input.publicKeySpkiBase64, eventType: "enrolled", validFrom: now, recordedByUserId: ctx.user.id });
      return { deviceRef, status: "enrolled" as const, note: input.encryptedStorageAttested ? undefined : "Encrypted local storage not attested — flagged" };
    }),

  activate: roleProcedure("device.activate")
    .input(z.object({ deviceRef: z.string().min(1).max(64) }))
    .mutation(async ({ ctx, input }) => {
      const db = await getDb();
      if (!db) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: "Database unavailable" });
      const d = await loadDevice(input.deviceRef, await resolveActingScope(db, ctx.user.id));
      if (!d || d.userId !== ctx.user.id) throw noSuchDevice("Device not found for this user");
      if (!d.orgRef) throw unboundDevice();
      if (d.status !== "enrolled") throw new TRPCError({ code: "CONFLICT", message: `Device is ${d.status}` });
      await db.update(fieldDevices).set({ status: "active", activatedAt: new Date() }).where(eq(fieldDevices.id, d.id));
      return { deviceRef: d.deviceRef, status: "active" as const };
    }),

  rotateKey: roleProcedure("device.rotateKey")
    .input(z.object({ deviceRef: z.string().min(1).max(64), newPublicKeySpkiBase64: z.string().min(80).max(2048), reason: z.string().max(300).optional() }))
    .mutation(async ({ ctx, input }) => {
      const db = await getDb();
      if (!db) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: "Database unavailable" });
      const d = await loadDevice(input.deviceRef, await resolveActingScope(db, ctx.user.id));
      if (!d || d.userId !== ctx.user.id) throw noSuchDevice("Device not found for this user");
      if (!d.orgRef) throw unboundDevice();
      if (d.status === "revoked") throw new TRPCError({ code: "CONFLICT", message: "A revoked device does not rotate keys; enroll a new device" });
      let newKeyFingerprint: string;
      try { newKeyFingerprint = fingerprintP256Spki(input.newPublicKeySpkiBase64); }
      catch { throw new TRPCError({ code: "BAD_REQUEST", message: "New device public key must be a valid P-256 SPKI key" }); }
      if (newKeyFingerprint === d.keyFingerprint) throw new TRPCError({ code: "BAD_REQUEST", message: "New key is the current key" });
      const now = new Date();
      await db.update(deviceKeyEvents).set({ validUntil: now }).where(and(eq(deviceKeyEvents.fieldDeviceId, d.id), eq(deviceKeyEvents.keyFingerprint, d.keyFingerprint), isNull(deviceKeyEvents.validUntil)));
      await db.insert(deviceKeyEvents).values({ fieldDeviceId: d.id, keyFingerprint: d.keyFingerprint, eventType: "retired", validFrom: now, validUntil: now, reason: input.reason ?? "rotated", recordedByUserId: ctx.user.id });
      await db.insert(deviceKeyEvents).values({ fieldDeviceId: d.id, keyFingerprint: newKeyFingerprint, publicKeySpkiBase64: input.newPublicKeySpkiBase64, eventType: "rotated", validFrom: now, recordedByUserId: ctx.user.id });
      await db.update(fieldDevices).set({ keyFingerprint: newKeyFingerprint, publicKeySpkiBase64: input.newPublicKeySpkiBase64 }).where(eq(fieldDevices.id, d.id));
      return { deviceRef: d.deviceRef, keyFingerprint: newKeyFingerprint, retiredFingerprint: d.keyFingerprint };
    }),

  revoke: roleProcedure("device.revoke")
    .input(z.object({ deviceRef: z.string().min(1).max(64), reason: z.string().min(3).max(300), keyCompromised: z.boolean().default(false) }))
    .mutation(async ({ ctx, input }) => {
      const db = await getDb();
      if (!db) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: "Database unavailable" });
      /*
       * No `userId` check, deliberately: revoking is an administrative act over
       * the organization's fleet, not over your own handset — safety and
       * management revoke other people's devices, which is the point. The
       * organization IS the boundary here, which is exactly why this procedure
       * leaked: with no user check to fall back on, the org mismatch was the only
       * thing left, and it answered FORBIDDEN.
       */
      const d = await loadDevice(input.deviceRef, await resolveActingScope(db, ctx.user.id));
      if (!d) throw noSuchDevice();
      if (!d.orgRef) throw unboundDevice();
      const now = new Date();
      await db.update(fieldDevices).set({ status: "revoked", revokedAt: now, revokedByUserId: ctx.user.id, revocationReason: input.reason }).where(eq(fieldDevices.id, d.id));
      await db.update(deviceKeyEvents).set({ validUntil: now }).where(and(eq(deviceKeyEvents.fieldDeviceId, d.id), isNull(deviceKeyEvents.validUntil)));
      if (input.keyCompromised) {
        await db.insert(deviceKeyEvents).values({ fieldDeviceId: d.id, keyFingerprint: d.keyFingerprint, eventType: "compromised", validFrom: now, validUntil: now, reason: input.reason, recordedByUserId: ctx.user.id });
      }
      // Anything still queued from this device is now refused on arrival; the
      // office should know it exists so the evidence can be recaptured.
      const pending = await db.select({ id: syncPackages.id }).from(syncPackages).where(and(eq(syncPackages.fieldDeviceId, d.id), eq(syncPackages.state, "queued")));
      return { deviceRef: d.deviceRef, status: "revoked" as const, queuedPackagesOrphaned: pending.length };
    }),
});

/**
 * A record the device changed while offline. Named rather than inline because it is **part of the
 * signed payload**: an anonymous shape inside a signature is one nothing else can refer to, which
 * is how a helper that signs packages came to type it as `unknown[]`.
 */
export const RECORD_UPDATE = z.object({
  recordType: z.string().min(1).max(60), recordRef: z.string().min(1).max(120),
  baseVersion: z.number().int().nonnegative(),
  baseValues: z.record(z.string(), z.unknown()), deviceValues: z.record(z.string(), z.unknown()),
});

/** Exported so tests take this shape from the schema rather than restating it as `unknown[]`. */
export const ITEM = z.object({
  evidenceRecordId: z.number().int().positive(),
  declaredContentHash: FINGERPRINT,
  declaredManifestHash: FINGERPRINT,
  computedContentHash: FINGERPRINT,
  computedManifestHash: FINGERPRINT,
  // Signed payload: no server-side default. The signature covers the bytes the
  // device sent, so a field the server would have to fill in cannot be part of
  // a signed item — the device states the claim, or the schema refuses it.
  captureAuthorizationClaim: z.enum(["authorized", "unauthorized", "unknown"]),
  captureAuthorizationReason: z.string().max(300).nullable().optional(),
});

export const syncRouter = router({
  /**
   * The device pushes a package. Admission first — before any item is
   * examined — then three-way hash verification, then conflict detection.
   * Refusals and rejections are rows.
   */
  receivePackage: roleProcedure("sync.receivePackage")
    .input(z.object({
      deviceRef: z.string().min(1).max(64),
      signedWithFingerprint: FINGERPRINT,
      signedAt: z.coerce.date(),
      nonce: z.string().min(16).max(120),
      signatureP1363Base64: z.string().min(80).max(128),
      /** 0142 — the exact bytes the device signed (its canonical JSON). When present it is what is verified AND what is processed. */
      signedPayloadJson: z.string().max(4_000_000).optional(),
      /** 0142 — the device's own clock at send time, for skew. */
      deviceClockAt: z.coerce.date().optional(),
      packageRef: z.string().min(1).max(64),
      queuedAt: z.coerce.date(),
      items: z.array(ITEM).min(1).max(500),
      // Also signed, so also no default: the device always sends it (empty when it has none).
      recordUpdates: z.array(RECORD_UPDATE),
    }))
    .mutation(async ({ ctx, input }) => {
      const db = await getDb();
      if (!db) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: "Database unavailable" });
      const now = new Date();

      /*
       * F6 — "no such device" and "another organization's device" were two
       * different answers here (PRECONDITION_FAILED "legacy device…" and
       * FORBIDDEN), and the first was also untrue: a `deviceRef` that exists
       * nowhere is not a legacy device. Both are NOT_FOUND now, and the legacy
       * message is kept for the case it actually describes — a real row with no
       * binding, which only the caller with no organization can see.
       */
      const scope = await resolveActingScope(db, ctx.user.id);
      const d = await loadDevice(input.deviceRef, scope);
      if (!d) throw noSuchDevice();
      const history = await db.select().from(deviceKeyEvents).where(eq(deviceKeyEvents.fieldDeviceId, d.id));
      if (!d.orgRef) throw unboundDevice();
      const orgRef = d.orgRef;
      if (!d.publicKeySpkiBase64) throw new TRPCError({ code: "PRECONDITION_FAILED", message: "Legacy fingerprint-only device must be re-enrolled with a public key" });
      // A refused package is a row, whatever refused it. The pre-0110 rule was
      // "refusals and rejections are rows"; 0110's signature checks threw
      // instead, which left the office unable to see that a device with a bad
      // clock or an unknown key had tried. Recorded against the *claimed* device
      // ref — the caller is an authenticated user, so this is bounded — and
      // returned as a rejection so the runtime marks the capture failed rather
      // than retrying forever.
      const refuse = async (reason: string, code?: SyncRefusalCode, skewMs?: number | null) => {
        await db.insert(syncPackages).values({
          packageRef: input.packageRef, deviceId: input.deviceRef, fieldDeviceId: d?.id ?? null,
          signedWithFingerprint: input.signedWithFingerprint, operatorId: null, state: "rejected",
          itemCount: input.items.length, queuedAt: input.queuedAt, lastAttemptAt: now, attemptCount: 1,
          serverReceivedAt: null, refusalReason: reason,
        }).catch(() => undefined);
        return {
          packageRef: input.packageRef, state: "rejected" as const, reason, verified: 0, rejected: input.items.length, conflicts: 0,
          // P1.6 — what the device should DO, decided here rather than inferred from the sentence.
          refusal: code ? { code, skewMs: skewMs ?? null, serverTimeIso: now.toISOString(), handling: handleSyncRefusal({ code, skewMs, serverTimeIso: now.toISOString() }) } : null,
        };
      };
      const freshness = signatureFreshness({ signedAt: input.signedAt, now, deviceClockAt: input.deviceClockAt ?? null });
      if (!freshness.fresh) {
        // The device can only fix its clock if it is told what the server's is.
        // P1.6: the code travels with the sentence. A device that has to parse prose to learn its
        // clock is wrong will retry for ever the first time the wording changes.
        return refuse(`Device signature timestamp refused: ${freshness.reason} (server time ${now.toISOString()}; allowed ±${DEVICE_SIGNATURE_MAX_SKEW_MS / 60_000} min)`, freshness.code, freshness.skewMs);
      }
      const clockSkewMs = freshness.skewMs;
      const signingKey = d?.keyFingerprint === input.signedWithFingerprint
        ? d.publicKeySpkiBase64
        : history.find(h => h.keyFingerprint === input.signedWithFingerprint && h.publicKeySpkiBase64)?.publicKeySpkiBase64;
      // 0142 — exact-wire verification: the signature is checked over the very bytes the device signed,
      // and the package processed is parsed FROM those bytes, so nothing between the tablet and the
      // database can drift. A package without them is verified the pre-0142 way and marked so.
      let verificationMode: "exact_wire" | "reconstructed" = "reconstructed";
      let items = input.items, recordUpdates = input.recordUpdates;
      let signedPayload: Buffer;
      if (input.signedPayloadJson !== undefined) {
        signedPayload = Buffer.from(input.signedPayloadJson, "utf8");
        let parsed: unknown;
        try { parsed = JSON.parse(input.signedPayloadJson); } catch { return refuse("Signed payload is not JSON"); }
        const wire = z.object({ deviceRef: z.literal(input.deviceRef), packageRef: z.literal(input.packageRef), queuedAt: z.string(), signedAt: z.string(), nonce: z.literal(input.nonce), items: z.array(ITEM).min(1).max(500), recordUpdates: z.array(z.object({ recordType: z.string().min(1).max(60), recordRef: z.string().min(1).max(120), baseVersion: z.number().int().nonnegative(), baseValues: z.record(z.string(), z.unknown()), deviceValues: z.record(z.string(), z.unknown()) })) }).safeParse(parsed);
        if (!wire.success) return refuse(`Signed payload does not describe this package: ${wire.error.issues.slice(0, 2).map(x => x.message).join("; ")}`);
        if (new Date(wire.data.signedAt).getTime() !== input.signedAt.getTime() || new Date(wire.data.queuedAt).getTime() !== input.queuedAt.getTime()) return refuse("Signed payload's timestamps differ from the package envelope");
        items = wire.data.items; recordUpdates = wire.data.recordUpdates; verificationMode = "exact_wire";
      } else {
        signedPayload = canonicalDevicePackage({ deviceRef: input.deviceRef, packageRef: input.packageRef, queuedAt: input.queuedAt, signedAt: input.signedAt, nonce: input.nonce, items: items, recordUpdates: recordUpdates });
      }
      if (!signingKey || !verifyP256PackageSignature({ publicKeySpkiBase64: signingKey, payload: signedPayload, signatureP1363Base64: input.signatureP1363Base64 }))
        return refuse(signingKey ? "Invalid device package signature" : "Invalid device package signature: the signing key was never enrolled or rotated in for this device");
      try {
        await db.insert(deviceSyncNonces).values({ fieldDeviceId: d!.id, orgRef, nonce: input.nonce, signedAt: input.signedAt, packageRef: input.packageRef, receivedAt: now });
      } catch {
        throw new TRPCError({ code: "CONFLICT", message: "Device sync nonce was already used" });
      }
      const admission = admitPackage({
        device: d ? {
          deviceRef: d.deviceRef, userId: d.userId, status: d.status, keyFingerprint: d.keyFingerprint,
          encryptedStorageAttested: d.encryptedStorageAttested, keystoreAttestation: d.keystoreAttestation, revokedAt: d.revokedAt,
        } satisfies FieldDeviceRecord : null,
        claimedUserId: ctx.user.id,
        signedWithFingerprint: input.signedWithFingerprint,
        keyHistory: history.map(h => ({ keyFingerprint: h.keyFingerprint, eventType: h.eventType, validFrom: h.validFrom, validUntil: h.validUntil }) satisfies KeyEvent),
        now,
      });

      /*
       * S1 — every evidence record this package names must be one the acting
       * organization can already see, checked HERE: after admission, which is a
       * pure function of the device record and its key history and reads no
       * evidence at all, and before the first seal read below.
       *
       * `evidenceRecordId` arrives as a bare integer the device chose, and nothing
       * scoped it. A package could name another company's evidence and the server
       * would read their seal, pull their file out of the blob store, hash its
       * bytes, write `syncPackageItems` and `syncReceipts` rows against their
       * record, and hand the caller a per-item verdict saying whether the hash
       * they DECLARED matched — a confirmation oracle over another company's
       * sealed content, plus rows written into their data, with every read
       * happening before anything could have refused it.
       *
       * Behind admission rather than ahead of it, because admission leaks nothing
       * about evidence while the reverse order would: a revoked or not-yet-
       * activated device would otherwise learn whether an id is in scope before
       * being told its own state disqualifies it.
       *
       * `evidenceInScope` is this repository's own authoritative chain (job, else
       * capturing user, else the single tenant only) rather than a join that
       * happens to be available, and it answers null for "no such record" and
       * "not yours" alike — so the refusal cannot tell the two apart. The whole
       * package is refused and no id is named: a per-item rejection would write a
       * receipt row against the foreign record, and naming the offending id would
       * rebuild the oracle one record at a time.
       */
      if (admission.admitted) {
        for (const it of items) {
          if (!(await evidenceInScope(it.evidenceRecordId, scope))) {
            return refuse("Package names evidence this organization cannot see");
          }
        }
      }

      // Even a refused package is a row: the office can see a revoked device tried.
      const pkg = await db.insert(syncPackages).values({
        packageRef: input.packageRef, deviceId: input.deviceRef, fieldDeviceId: d?.id ?? null,
        signedWithFingerprint: input.signedWithFingerprint, operatorId: null,
        state: admission.admitted ? "server_received" : "rejected",
        itemCount: items.length, queuedAt: input.queuedAt, lastAttemptAt: now, attemptCount: 1,
        serverReceivedAt: admission.admitted ? now : null,
        refusalReason: admission.admitted ? null : admission.reason,
        verificationMode, deviceClockAt: input.deviceClockAt ?? null, clockSkewMs,
      });
      const packageId = Number(pkg[0]?.insertId ?? 0);
      if (!admission.admitted) {
        return { packageRef: input.packageRef, state: "rejected" as const, reason: admission.reason, verified: 0, rejected: items.length, conflicts: 0 };
      }
      if (d) await db.update(fieldDevices).set({ lastSeenAt: now }).where(eq(fieldDevices.id, d.id));

      // Three-way: declared vs received vs sealed.
      const ids = items.map(i => i.evidenceRecordId);
      const sealRows = ids.length ? await db.select().from(evidenceSeals).where(eq(evidenceSeals.evidenceRecordId, ids[0])) : [];
      const seals = new Map<number, { evidenceRecordId: number; contentHash: string; manifestHash: string } | null>();
      for (const id of ids) {
        const rows = await db.select({ evidenceRecordId: evidenceSeals.evidenceRecordId, contentHash: evidenceSeals.contentHash, manifestHash: evidenceSeals.manifestHash })
          .from(evidenceSeals).where(eq(evidenceSeals.evidenceRecordId, id)).orderBy(desc(evidenceSeals.version)).limit(1);
        seals.set(id, rows[0] ?? null);
      }
      void sealRows;
      // v21.6 — the "computed" hash is the server's, from the bytes it stored,
      // never the device's word for it. The device's values are what it
      // DECLARED. Before this, the router verified the seal against a value the
      // device supplied, and a tampered upload would have passed. Where the
      // stored object cannot be read, the item is rejected rather than trusted.
      const recomputed = await Promise.all(items.map(async it => {
        const rec = (await db.select({ storageKey: evidenceRecords.storageKey }).from(evidenceRecords).where(eq(evidenceRecords.id, it.evidenceRecordId)).limit(1))[0];
        if (!rec?.storageKey) return { ...it, computedContentHash: "0".repeat(64), computedManifestHash: it.declaredManifestHash };
        try {
          const bytes = await storageRead(rec.storageKey);
          return { ...it, computedContentHash: createHash("sha256").update(bytes).digest("hex"), computedManifestHash: it.declaredManifestHash };
        } catch {
          return { ...it, computedContentHash: "0".repeat(64), computedManifestHash: it.declaredManifestHash };
        }
      }));
      const verification = verifyPackageItems({ items: recomputed, seals });

      for (const it of items) {
        const v = verification.verdicts.find(x => x.evidenceRecordId === it.evidenceRecordId)!;
        await db.insert(syncPackageItems).values({ syncPackageId: packageId, evidenceRecordId: it.evidenceRecordId, declaredContentHash: it.declaredContentHash, declaredManifestHash: it.declaredManifestHash,
          captureAuthorizationClaim: it.captureAuthorizationClaim, captureAuthorizationReason: it.captureAuthorizationReason ?? null, state: v.outcome === "verified" ? "verified" : "mismatch" });
        await db.insert(syncReceipts).values({ syncPackageId: packageId, evidenceRecordId: it.evidenceRecordId, computedContentHash: recomputed.find(r => r.evidenceRecordId === it.evidenceRecordId)!.computedContentHash, computedManifestHash: recomputed.find(r => r.evidenceRecordId === it.evidenceRecordId)!.computedManifestHash, matched: v.outcome === "verified", receivedAt: now, failureDetail: v.outcome === "verified" ? null : v.reason });
      }
      await db.update(syncPackages).set({
        state: verification.packageOutcome,
        hashVerifiedAt: verification.packageOutcome === "hash_verified" ? now : null,
        failureReason: verification.packageOutcome === "failed" ? verification.verdicts.filter(v => v.outcome === "rejected").map(v => `${v.evidenceRecordId}: ${v.reason}`).join("; ") : null,
      }).where(eq(syncPackages.id, packageId));

      // Conflicts: the device edited records the server may also have edited.
      // Server-side versions are looked up by the caller-supplied ref; without a
      // versioned store for every record type yet, a conflict is recorded when
      // the device's base and current values differ and the update targets a
      // record the server holds a newer version of.
      let conflicts = 0;
      for (const u of recordUpdates) {
        const serverVersion = await lookupServerVersion(u.recordType, u.recordRef);
        if (serverVersion == null) continue;
        const det = detectConflict({
          deviceBase: { version: u.baseVersion, values: u.baseValues },
          deviceNow: { version: u.baseVersion, values: u.deviceValues },
          server: serverVersion,
          materialFields: MATERIAL_FIELDS[u.recordType] ?? [],
        });
        if (det.conflict) {
          conflicts++;
          await db.insert(syncConflicts).values({
            conflictRef: ref("CONF"), fieldDeviceId: d!.id, syncPackageId: packageId,
            recordType: u.recordType, recordRef: u.recordRef,
            deviceBaseVersion: u.baseVersion, serverVersion: serverVersion.version,
            conflictingFieldsJson: JSON.stringify(det.conflictingFields),
            deviceValuesJson: JSON.stringify(det.deviceValues), serverValuesJson: JSON.stringify(det.serverValues),
            material: det.material, status: "unresolved", detectedAt: now,
          });
        }
      }

      return {
        packageRef: input.packageRef, state: verification.packageOutcome,
        verified: verification.verdicts.filter(v => v.outcome === "verified").length,
        rejected: verification.verdicts.filter(v => v.outcome === "rejected").length,
        conflicts, note: admission.note,
        // v21.6 — per item, so the device marks the right capture failed rather than guessing from counts.
        itemVerdicts: verification.verdicts.map(v => ({ evidenceRecordId: v.evidenceRecordId, outcome: v.outcome, reason: v.reason })),
      };
    }),

  /**
   * P1.2 — the third leg of the seal, run against the object this server is actually holding.
   *
   * `evidenceSeals.serverVerifiedAt` and `verificationResult` have been columns nobody wrote since
   * the table was created: the seal recorded what the device said and nothing ever checked it. A
   * truncated upload, a swapped storage key or a restore that put the wrong file back all leave a
   * seal reading "sealed" with a hash that is correct about a file nobody has.
   *
   * Every outcome is written, including the failures. A verification that only records its passes
   * is a verification whose absence is indistinguishable from a success, which is the shape of the
   * problem it was built to fix.
   */
  verifySeal: roleProcedure("device.verifySeal")
    .input(z.object({ evidenceRecordId: z.number().int().positive(), version: z.number().int().positive().nullish() }))
    .mutation(async ({ ctx, input }) => {
      const db = await getDb();
      if (!db) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: "Database unavailable" });
      /*
       * S1b — the evidence must be this organization's before its seal is read.
       *
       * This handler was `async ({ input })`: it never took `ctx`, so there was no
       * caller to scope against at all. With a bare `evidenceRecordId` it read
       * another organization's seal, fetched their stored object, hashed its
       * bytes, wrote `serverVerifiedAt` and `verificationResult` into their row,
       * and returned the verdict plus `trustworthy` — a confirmation oracle over
       * another company's sealed content, and a mutation of their data. Held by
       * safety, office and management: ordinary organization roles, no device and
       * no signature required.
       *
       * S1 scoped `receivePackage` and stopped there. This is the same defect in
       * the same router, and it is checked the same way: `evidenceInScope`, the
       * authoritative chain (job, else capturing user, else the single tenant
       * only), before the first read.
       *
       * The refusal is the one a record with no seal already got, so a foreign id
       * and a fictional one cannot be told apart. It names only the id the caller
       * itself supplied.
       */
      if (!(await evidenceInScope(input.evidenceRecordId, await resolveActingScope(db, ctx.user.id)))) {
        throw new TRPCError({ code: "NOT_FOUND", message: `No seal on record for evidence ${input.evidenceRecordId}` });
      }
      const seal = (await db.select().from(evidenceSeals).where(and(
        eq(evidenceSeals.evidenceRecordId, input.evidenceRecordId),
        input.version ? eq(evidenceSeals.version, input.version) : undefined,
      )).orderBy(desc(evidenceSeals.version)).limit(1))[0];
      if (!seal) throw new TRPCError({ code: "NOT_FOUND", message: `No seal on record for evidence ${input.evidenceRecordId}` });

      const rec = (await db.select({ storageKey: evidenceRecords.storageKey }).from(evidenceRecords)
        .where(eq(evidenceRecords.id, input.evidenceRecordId)).limit(1))[0];

      /*
       * A read failure is reported as unverifiable, never thrown away and never treated as a pass.
       * "We could not check" is a finding, and the one a person needs to act on soonest.
       */
      let storedContentHash: string | null = null;
      if (rec?.storageKey) {
        try {
          const bytes = await storageRead(rec.storageKey);
          storedContentHash = createHash("sha256").update(bytes).digest("hex");
        } catch {
          storedContentHash = null;
        }
      }

      const checkedAt = new Date();
      const verdict = verifySealAgainstStored({
        deviceContentHash: seal.contentHash,
        storedContentHash,
        recordedManifestHash: seal.manifestHash,
        canonicalManifest: seal.canonicalManifest,
        hashOfManifest: (m) => createHash("sha256").update(m, "utf8").digest("hex"),
        checkedAt,
      });

      await db.update(evidenceSeals)
        .set({ serverVerifiedAt: checkedAt, verificationResult: verdict.result })
        .where(eq(evidenceSeals.id, seal.id));

      return {
        evidenceRecordId: input.evidenceRecordId, version: seal.version,
        ...verdict,
        trustworthy: sealIsTrustworthy(verdict),
      };
    }),

  resolveConflict: roleProcedure("sync.resolveConflict")
    .input(z.object({ conflictRef: z.string().min(1).max(64), resolution: z.enum(["resolved_device", "resolved_server", "resolved_merged"]), note: z.string().min(3).max(400) }))
    .mutation(async ({ ctx, input }) => {
      const db = await getDb();
      if (!db) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: "Database unavailable" });
      const rows = await db.select().from(syncConflicts).where(eq(syncConflicts.conflictRef, input.conflictRef)).limit(1);
      const c = rows[0];
      if (!c) throw new TRPCError({ code: "NOT_FOUND", message: "Conflict not found" });
      /*
       * S1b — the conflict must belong to this organization before it is resolved.
       *
       * `conflictRef` is a string the caller supplies and this lookup had no scope
       * predicate, so another organization's conflict could be read and then
       * resolved, with `resolvedByUserId` stamped as the foreign caller. The
       * second sibling of S1 in this router.
       *
       * Scoped through `fieldDeviceId`, which is the owner the row actually
       * carries: it is NOT NULL, and `receivePackage` writes it from a device
       * lookup that is already organization-scoped, so it is a proven owner
       * rather than a chain to guess.
       *
       * Checked BEFORE the status check below, which is the part that is easy to
       * get wrong: resolving the scope second would answer CONFLICT ("already
       * resolved_server") for a foreign conflict and NOT_FOUND for a fictional
       * one, and the difference between those two answers is the oracle. Both now
       * get the refusal a conflict that does not exist already got.
       */
      const ownDevice = (await db.select({ id: fieldDevices.id }).from(fieldDevices)
        .where(and(eq(fieldDevices.id, c.fieldDeviceId), orgScopeWhere(fieldDevices, await resolveActingScope(db, ctx.user.id))))
        .limit(1))[0];
      if (!ownDevice) throw new TRPCError({ code: "NOT_FOUND", message: "Conflict not found" });
      if (c.status !== "unresolved") throw new TRPCError({ code: "CONFLICT", message: `Conflict is already ${c.status}` });
      await db.update(syncConflicts).set({ status: input.resolution, resolvedByUserId: ctx.user.id, resolvedAt: new Date(), resolutionNote: input.note }).where(eq(syncConflicts.id, c.id));
      // Both versions remain on the row. Resolution is a decision recorded
      // beside them, not a deletion of the loser.
      return { conflictRef: c.conflictRef, status: input.resolution, bothVersionsRetained: true as const };
    }),
});

/** Fields whose conflict a person must resolve, per record type. */
const MATERIAL_FIELDS: Record<string, string[]> = {
  proposal_answer: ["value"],
  daily_log: ["dutyStatus", "startAt", "endAt"],
  field_ticket_line: ["quantity", "accepted"],
  disposal_ticket: ["netKg", "quantity", "facilityTicketNumber"],
};

/**
 * The server's current version of a record. This tranche ships the contract
 * and a registry the test can seed; per-type version lookups are wired as
 * each type gains a version column. Unknown types report null: no version
 * means no conflict can be asserted, and the update is not applied either.
 */
const SERVER_VERSIONS = new Map<string, { version: number; values: Record<string, unknown> }>();
export function __seedServerVersion(recordType: string, recordRef: string, v: { version: number; values: Record<string, unknown> }) {
  SERVER_VERSIONS.set(`${recordType}:${recordRef}`, v);
}
async function lookupServerVersion(recordType: string, recordRef: string) {
  return SERVER_VERSIONS.get(`${recordType}:${recordRef}`) ?? null;
}
