/**
 * v22.20 — one place that decides whether a qualification counts.
 *
 * Pure. No network.
 *
 * `documentValidity` was written as the canonical answer to "is this in force"
 * and then nothing imported it, while four routers each decided the same
 * question inline: open shifts, readiness, the crew forecast and the calendar.
 * Four correct-looking implementations of one rule is how they stop agreeing —
 * the same shape as two receipt vocabularies and two never-automatic floors,
 * and this one was already live.
 *
 * A holding is not a document version, so this adapts rather than pretends:
 * a qualification row carries the same three facts the engine needs — was it
 * verified, from when, until when — and the engine decides from those.
 */

import { validityOf, type DocumentVersion, type Validity } from "./documentValidity";
import type { DocumentType } from "./documentExtraction";

/** The columns of `workerQualifications` this rule actually reads. */
export type QualificationHolding = {
  holdingRef: string;
  code: string;
  verificationState: "unverified" | "extracted" | "verified" | "rejected" | "superseded";
  issuedAt: Date | null;
  expiresAt: Date | null;
  recordedAt: Date;
};

/**
 * Present a holding to the engine as the version it is.
 *
 * `recordedAt` becomes the version ordinal because holdings have no version
 * number: the most recently recorded one is the current claim, which is what
 * the routers were each computing by hand.
 */
const asVersion = (h: QualificationHolding, index: number): DocumentVersion => ({
  documentRef: h.holdingRef,
  version: index + 1,
  type: h.code as DocumentType,
  subjectRef: h.code,
  // The engine calls the not-yet-checked state `uploaded`; the column calls it
  // `unverified`. Same fact, two words, and this adapter is the only place they
  // meet — a mismatch that would otherwise be translated at each call site.
  state: h.verificationState === "unverified" ? "uploaded" : h.verificationState,
  effectiveFrom: h.issuedAt,
  expiresAt: h.expiresAt,
  verifiedByUserId: null,
  verifiedAt: null,
  supersededByVersion: null,
  uploadedAt: h.recordedAt,
});

/**
 * Oldest first. `recordedAt` is stored to the second, so a renewal recorded in the same second as the
 * holding it replaces ties with it; a superseded holding was replaced by a later one, so on a tie it
 * sorts first and the replacement is the current claim. (0172 — found when a renewal test recorded
 * both inside one second and the superseded row came back as current.)
 */
export const byRecordedThenSuperseded = (a: QualificationHolding, b: QualificationHolding) =>
  a.recordedAt.getTime() - b.recordedAt.getTime()
  || (a.verificationState === "superseded" ? -1 : 0) - (b.verificationState === "superseded" ? -1 : 0);

/**
 * Whether a person holds a given qualification at a moment.
 *
 * Returns the engine's own verdict, so "verified with no expiry recorded" comes
 * back as `in_force` or not by the same rule everywhere rather than by whatever
 * each caller remembered.
 */
export function qualificationValidity(holdings: readonly QualificationHolding[], code: string, at: Date): Validity {
  const forCode = holdings
    .filter(h => h.code === code)
    .sort(byRecordedThenSuperseded)
    .map(asVersion);
  return validityOf(forCode, at);
}

/**
 * The qualification read adapter and the wallet use `heldFromValidity` for the
 * operational verdict on Academy and legacy records.
 *
 * A ticket the work requires counts only while it is in force *and* has an
 * establishable end — currency that cannot be established is not currency.
 * `validityOf` now says the same thing itself (`incomplete`, unless the type is
 * named in `EXPIRY_OPTIONAL_TYPES`); the `expiresAt == null` check below stays so
 * that a type ever added to that list still cannot clear a ticket this path needs
 * a date for.
 */
export type NotHeldCode = "unknown" | "unverified" | "expired" | "rejected";

type QualificationVerdict = { held: boolean; reason: string; code: NotHeldCode | null };

/**
 * The operational reading of any qualification verdict (C1b-3: shared by the legacy holdings below and
 * the Academy-first read adapter, so both sources are held to one rule). `unverifiedWord` names which
 * not-yet-checked state it is.
 */
export function heldFromValidity(v: Validity, code: string, unverifiedWord = "unverified"): QualificationVerdict {
  if (v.state === "none") return { held: false, code: "unknown", reason: `No ${code} on record — unknown is not satisfied` };
  if (v.state === "rejected") return { held: false, code: "rejected", reason: `${code} was reviewed and rejected` };
  if (v.state === "unverified") {
    return { held: false, code: "unverified", reason: `${code} is on file but ${unverifiedWord}; nobody has checked it against the certificate` };
  }
  // Checked, but its effective date has not come: not held yet. The code stays "unverified", which
  // is what this case reported before the engine named it separately.
  if (v.state === "not_yet_effective") return { held: false, code: "unverified", reason: `${code} ${v.reason.replace(/^Version \d+ /, "")}` };
  if (v.state === "incomplete" || v.expiresAt == null) return { held: false, code: "unknown", reason: `${code} is verified with no expiry recorded — currency cannot be established` };
  if (v.state === "expired") return { held: false, code: "expired", reason: `${code} expired ${Math.abs(v.daysRemaining ?? 0)} day(s) before this` };
  return { held: true, code: null, reason: v.reason };
}

/* ------------------------------------------------------------------ */
/* The Academy adapter (C1b-3 / D-05)                                   */
/* ------------------------------------------------------------------ */

/** The Academy grant fields the verdict reads. Structural, so this module stays free of the schema. */
export type AcademyGrantRow = {
  id: number; qualificationRef: string; qualificationCode: string;
  status: "current" | "expired" | "pending" | "rejected" | "revoked";
  validFrom: Date | null; expiresAt: Date | null; verifiedByUserId: number | null; verifiedAt: Date | null; createdAt: Date;
};

const ACADEMY_STATE: Readonly<Record<AcademyGrantRow["status"], DocumentVersion["state"]>> = {
  current: "verified", expired: "verified", pending: "uploaded", rejected: "rejected", revoked: "rejected",
};

/**
 * The Academy's verdict for one code, through the engine. Pure. Moved here from
 * `server/qualificationReads.ts` on merging main, so the canonical modules stay the only callers of
 * `validityOf`. The one thing it adds is stricter, never looser: an Academy status of `expired` is not
 * overruled into "in force" by its dates.
 */
export function academyVerdict<R extends AcademyGrantRow>(rows: readonly R[], at: Date): { validity: Validity; chosen: R | null } {
  const ordered = [...rows].sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime() || a.id - b.id);
  const versions: DocumentVersion[] = ordered.map((r, i) => ({
    documentRef: r.qualificationRef, version: i + 1, type: r.qualificationCode as DocumentType, subjectRef: r.qualificationCode,
    state: ACADEMY_STATE[r.status], effectiveFrom: r.validFrom, expiresAt: r.expiresAt,
    verifiedByUserId: r.verifiedByUserId, verifiedAt: r.verifiedAt, supersededByVersion: null, uploadedAt: r.createdAt,
  }));
  let validity = validityOf(versions, at);
  const chosen = validity.version ? ordered[validity.version - 1] ?? null : null;
  // The Academy said expired. Its dates cannot overrule that into "in force".
  if (chosen?.status === "expired" && (validity.state === "in_force" || validity.state === "expiring")) {
    validity = { ...validity, state: "expired", reason: `The Academy records ${chosen.qualificationCode} as expired` };
  }
  return { validity, chosen };
}

export function countsAsHeld(holdings: readonly QualificationHolding[], code: string, at: Date) {
  const validity = qualificationValidity(holdings, code, at);
  const latest = holdings.filter(h => h.code === code).sort(byRecordedThenSuperseded).at(-1);
  return heldFromValidity(validity, code, latest?.verificationState === "extracted" ? "extracted" : "unverified");
}

export type HoldingExpiryBasis = "actual_expiry_required" | "no_expiry_by_rule";
export type HeldPolicy = {
  expiryBasis: HoldingExpiryBasis;
  /** For `no_expiry_by_rule`: held only while at least one of these is held. */
  parentAnyOf?: readonly string[] | null;
};
export type RequirementScope = { interprovincial?: boolean };
export type HeldVerdict = { held: boolean; reason: string; code: NotHeldCode | "restricted" | null };

/** Restriction codes that mean "this province only". Kept as data; the wallet writes these. */
export const PROVINCIAL_RESTRICTION_CODES = ["PROVINCIAL_RESTRICTION", "AB_PROVINCIAL_RESTRICTION"] as const;

/** The holding the canonical rule considers in force, so its restrictions can be read. */
export function holdingInForce<T extends QualificationHolding>(holdings: readonly T[], code: string, at: Date): T | null {
  const v = qualificationValidity(holdings, code, at);
  if (v.version == null || (v.state !== "in_force" && v.state !== "expiring" && v.state !== "expired")) return null;
  const ordered = holdings.filter(h => h.code === code).sort(byRecordedThenSuperseded);
  return ordered[v.version - 1] ?? null;
}

export function countsAsHeldUnder(
  holdings: readonly (QualificationHolding & { restrictions?: readonly string[] | null })[],
  code: string,
  at: Date,
  policy?: HeldPolicy | null,
  scope?: RequirementScope | null,
): HeldVerdict {
  let verdict: HeldVerdict = countsAsHeld(holdings, code, at);
  if (!verdict.held && policy?.expiryBasis === "no_expiry_by_rule") {
    const v = qualificationValidity(holdings, code, at);
    if ((v.state === "in_force" || v.state === "expiring" || v.state === "incomplete") && v.expiresAt == null) {
      const parents = policy.parentAnyOf ?? [];
      const parent = parents.map(p => ({ p, r: countsAsHeld(holdings, p, at) })).find(x => x.r.held);
      verdict = parent
        ? { held: true, code: null, reason: `${code} verified; no renewal by rule, and ${parent.p} is held` }
        : parents.length
          ? { held: false, code: "unknown", reason: `${code} is verified and has no renewal by rule, but it is only valid on a current licence — none of ${parents.join(", ")} is held` }
          : verdict;
    }
  }
  if (verdict.held && scope?.interprovincial) {
    const h = holdingInForce(holdings, code, at);
    const restricted = (h?.restrictions ?? []).some(r => (PROVINCIAL_RESTRICTION_CODES as readonly string[]).includes(r));
    if (restricted) return { held: false, code: "restricted", reason: `${code} is provincially restricted; this work requires interprovincial operating authority` };
  }
  return verdict;
}
