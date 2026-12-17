/**
 * The qualification read adapter (C1b-3; owner decision D-05). READ ONLY.
 *
 * D-05: `academyQualifications` is the authority for qualifications and competency;
 * `complianceDocuments` is the authority for the documents they rest on; legacy stores stay readable
 * through adapters; `workerQualifications` may not remain an independent source of truth. Four readers
 * (shift readiness, crews, open shifts, the calendar) each read `workerQualifications` directly. They
 * now read this, and nothing else.
 *
 * **Precedence, per person and qualification code** (deterministic; nothing is merged silently):
 *
 *   1. `academyQualifications` rows for the code — the canonical answer, decided by the same engine as
 *      everything else (`documentValidity`). When there are any, they decide, even when a legacy row
 *      would read better: canonical never loses to a more permissive legacy record.
 *   2. Where the governing Academy row rests on an external credential (`complianceDocumentId`), that
 *      document is read as its evidence through `complianceDocumentValidity`. A credential that is not
 *      in force does not support the qualification: it is not held, and the result says why.
 *   3. `workerQualifications` for the code, only when no Academy row exists: marked
 *      `source = LEGACY_WORKER_QUALIFICATION`, `legacyFallback: true`. A legacy row that says `verified`
 *      without a recorded verifier has no provenance for that claim and reads UNKNOWN, not held.
 *
 * Where canonical and legacy disagree, the canonical result is returned with a `discrepancies` entry
 * naming the legacy holding. No record is rewritten, and no legacy row is deleted.
 *
 * **Tenancy.** The organization is the caller's acting scope, from the server. A person outside it is
 * not read at all (every requested code reads UNKNOWN). Academy rows carry no organization column;
 * they are reached only through a person already established in scope. Legacy rows are read only for
 * the acting organization's `tenantId`, or with no `tenantId` for the single-tenant fallback — never
 * across organizations.
 */
import { and, eq, inArray, isNull, or } from "drizzle-orm";
import { academyQualifications, complianceDocuments, workerQualifications } from "../drizzle/schema";
import { SINGLE_TENANT_ID } from "./_core/actingScope";
import { complianceDocumentValidity } from "./_core/complianceDocumentValidity";
import type { DbOrTx } from "./_core/dbTypes";
import type { DocumentType } from "./_core/documentExtraction";
import { type Validity, type ValidityState } from "./_core/documentValidity";
import { academyVerdict, byRecordedThenSuperseded, heldFromValidity, qualificationValidity, type NotHeldCode, type QualificationHolding } from "./_core/qualificationValidity";
import { userInScope } from "./db";

export type QualificationSource = "ACADEMY_QUALIFICATION" | "LEGACY_WORKER_QUALIFICATION";

export type QualificationDiscrepancy = {
  kind: "LEGACY_DISAGREES" | "EVIDENCE_NOT_IN_FORCE" | "ACADEMY_STATUS_EXPIRED";
  detail: string;
  ref?: string;
};

/** One person's standing on one qualification code, with where it came from. */
export type EffectiveQualification = {
  userId: number;
  code: string;
  /** The acting organization the read was made for (server scope, never input). */
  orgRef: string;
  /** Null when nothing is on record (or the person is outside the organization). */
  source: QualificationSource | null;
  sourceRef: string | null;
  legacyFallback: boolean;
  /** The engine's verdict: in_force | expiring | expired | unverified | rejected | none. */
  state: ValidityState;
  /** The operational reading every reader used before: held only when verified, in date and with an establishable end. */
  held: boolean;
  notHeld: NotHeldCode | null;
  reason: string;
  issuedAt: Date | null;
  recordedAt: Date | null;
  expiresAt: Date | null;
  /** The source's own verification word: Academy `status` or legacy `verificationState`. */
  verification: string | null;
  verifiedByUserId: number | null;
  /** Who stands behind it: the Academy source kind, or the legacy record. */
  issuer: string | null;
  certificateNumber: string | null;
  academyQualificationRef: string | null;
  evidence: { complianceDocumentId: number; docType: string | null; state: ValidityState } | null;
  discrepancies: QualificationDiscrepancy[];
};

type AcademyRow = typeof academyQualifications.$inferSelect;
type LegacyRow = typeof workerQualifications.$inferSelect;
type DocRow = typeof complianceDocuments.$inferSelect;

/**
 * The Academy's verdict for one code, through the engine. Lives in `_core/qualificationValidity` beside
 * the legacy adapter, so only the canonical modules reach `validityOf` (complianceValidityGuard).
 */
export { academyVerdict } from "./_core/qualificationValidity";

/**
 * The legacy verdict for one code. A holding marked verified with no recorded verifier is not evidence
 * of verification: it is presented to the engine as extracted, and the verdict says UNKNOWN.
 */
export function legacyVerdict(rows: readonly LegacyRow[], code: string, at: Date): { held: ReturnType<typeof heldFromValidity>; validity: Validity; chosen: LegacyRow | null; insufficient: boolean } {
  const forCode = rows.filter((r) => r.code === code);
  const holdings: QualificationHolding[] = forCode.map((r) => ({
    holdingRef: r.holdingRef, code: r.code,
    verificationState: r.supersededByHoldingRef ? "superseded"
      : r.verificationState === "verified" && (r.verifiedByUserId == null || r.verifiedAt == null) ? "extracted" : r.verificationState,
    issuedAt: r.issuedAt, expiresAt: r.expiresAt, recordedAt: r.recordedAt,
  }));
  const validity = qualificationValidity(holdings, code, at);
  const ordered = holdings.map((holding, i) => ({ holding, row: forCode[i]! }))
    .sort((a, b) => byRecordedThenSuperseded(a.holding, b.holding)).map(pair => pair.row);
  const chosen = validity.version ? ordered[validity.version - 1] ?? null : ordered[ordered.length - 1] ?? null;
  const insufficient = !!chosen && chosen.verificationState === "verified" && (chosen.verifiedByUserId == null || chosen.verifiedAt == null);
  const held = insufficient
    ? { held: false, code: "unknown" as const, reason: `${code} is a legacy holding marked verified with no recorded verifier — its provenance is insufficient to establish it` }
    : heldFromValidity(validity, code, chosen?.verificationState === "extracted" ? "extracted" : "unverified");
  return { held, validity, chosen, insufficient };
}

const NOT_IN_FORCE_CODE: Partial<Record<ValidityState, NotHeldCode>> = { expired: "expired", rejected: "rejected", unverified: "unverified", none: "unknown" };

/**
 * Everyone's standing on the requested codes (or on every code on record when `codes` is omitted),
 * for one person, in the caller's organization, at `at`.
 */
export async function effectiveQualifications(
  d: DbOrTx, args: { tenantId: string; userId: number; at: Date; codes?: readonly string[] },
): Promise<EffectiveQualification[]> {
  const blank = (code: string, reason: string): EffectiveQualification => ({
    userId: args.userId, code, orgRef: args.tenantId, source: null, sourceRef: null, legacyFallback: false,
    state: "none", held: false, notHeld: "unknown", reason, issuedAt: null, recordedAt: null, expiresAt: null, verification: null,
    verifiedByUserId: null, issuer: null, certificateNumber: null, academyQualificationRef: null, evidence: null, discrepancies: [],
  });

  // Fail closed: a person outside the acting organization is not read from any store.
  if (!(await userInScope(args.userId, { tenantId: args.tenantId }))) {
    return (args.codes ?? []).map((c) => blank(c, `No ${c} on record for this person in this organization — unknown is not satisfied`));
  }

  const codeFilter = args.codes?.length ? args.codes : null;
  const academy = await d.select().from(academyQualifications).where(and(
    eq(academyQualifications.userId, args.userId),
    codeFilter ? inArray(academyQualifications.qualificationCode, [...codeFilter]) : undefined,
  ));
  const legacy = await d.select().from(workerQualifications).where(and(
    eq(workerQualifications.userId, args.userId),
    codeFilter ? inArray(workerQualifications.code, [...codeFilter]) : undefined,
    args.tenantId === SINGLE_TENANT_ID
      ? or(eq(workerQualifications.tenantId, SINGLE_TENANT_ID), isNull(workerQualifications.tenantId))
      : eq(workerQualifications.tenantId, args.tenantId),
  )).limit(500);
  const docIds = Array.from(new Set(academy.map((a) => a.complianceDocumentId).filter((x): x is number => x != null)));
  const docs = docIds.length ? await d.select().from(complianceDocuments).where(inArray(complianceDocuments.id, docIds)) : [];
  const docById = new Map<number, DocRow>(docs.map((x) => [x.id, x]));

  const codes = codeFilter ?? Array.from(new Set([...academy.map((a) => a.qualificationCode), ...legacy.map((l) => l.code)])).sort();
  return codes.map((code) => {
    const academyRows = academy.filter((a) => a.qualificationCode === code);
    const legacyRead = legacy.some((l) => l.code === code) ? legacyVerdict(legacy, code, args.at) : null;

    if (academyRows.length) {
      const { validity, chosen } = academyVerdict(academyRows, args.at);
      let held = heldFromValidity(validity, code, chosen?.status === "pending" ? "pending" : "unverified");
      const discrepancies: QualificationDiscrepancy[] = [];
      if (chosen?.status === "expired" && validity.reason.startsWith("The Academy records")) {
        discrepancies.push({ kind: "ACADEMY_STATUS_EXPIRED", detail: `status is expired while its dates read ${chosen.expiresAt ? "later" : "open-ended"}`, ref: chosen.qualificationRef });
      }
      let evidence: EffectiveQualification["evidence"] = null;
      if (chosen?.complianceDocumentId != null) {
        const doc = docById.get(chosen.complianceDocumentId);
        const ev = doc
          ? complianceDocumentValidity([doc], doc.docType, args.at)
          : null;
        evidence = { complianceDocumentId: chosen.complianceDocumentId, docType: doc?.docType ?? null, state: ev?.state ?? "none" };
        const docInForce = ev && (ev.state === "in_force" || ev.state === "expiring");
        if (chosen.sourceKind === "external_credential" && !docInForce) {
          held = { held: false, code: NOT_IN_FORCE_CODE[ev?.state ?? "none"] ?? "unknown", reason: `${code} rests on external credential ${chosen.complianceDocumentId}, which is ${ev?.state ?? "not on record"}` };
          discrepancies.push({ kind: "EVIDENCE_NOT_IN_FORCE", detail: `evidence document is ${ev?.state ?? "missing"}`, ref: String(chosen.complianceDocumentId) });
        }
      }
      if (legacyRead?.chosen && (legacyRead.held.held !== held.held ||
          (legacyRead.chosen.expiresAt?.getTime() ?? null) !== (chosen?.expiresAt?.getTime() ?? null))) {
        discrepancies.push({
          kind: "LEGACY_DISAGREES", ref: legacyRead.chosen.holdingRef,
          detail: `legacy holding reads ${legacyRead.held.held ? "held" : legacyRead.held.code}${legacyRead.chosen.expiresAt ? ` until ${legacyRead.chosen.expiresAt.toISOString().slice(0, 10)}` : ""}; the Academy record governs`,
        });
      }
      return {
        userId: args.userId, code, orgRef: args.tenantId, source: "ACADEMY_QUALIFICATION", sourceRef: chosen?.qualificationRef ?? null,
        legacyFallback: false, state: validity.state, held: held.held, notHeld: held.code, reason: held.reason,
        issuedAt: chosen?.validFrom ?? null, recordedAt: chosen?.createdAt ?? null, expiresAt: chosen?.expiresAt ?? null, verification: chosen?.status ?? null,
        verifiedByUserId: chosen?.verifiedByUserId ?? null, issuer: chosen ? `academy:${chosen.sourceKind}` : null,
        certificateNumber: null, academyQualificationRef: chosen?.qualificationRef ?? null, evidence, discrepancies,
      };
    }

    if (legacyRead) {
      const c = legacyRead.chosen;
      return {
        userId: args.userId, code, orgRef: args.tenantId, source: "LEGACY_WORKER_QUALIFICATION", sourceRef: c?.holdingRef ?? null,
        legacyFallback: true, state: legacyRead.insufficient ? "unverified" : legacyRead.validity.state,
        held: legacyRead.held.held, notHeld: legacyRead.held.code, reason: legacyRead.held.reason,
        issuedAt: c?.issuedAt ?? null, recordedAt: c?.recordedAt ?? null, expiresAt: c?.expiresAt ?? null, verification: c?.verificationState ?? null,
        verifiedByUserId: c?.verifiedByUserId ?? null, issuer: c ? `legacy:recordedBy:${c.recordedByUserId}` : null,
        certificateNumber: c?.certificateNumber ?? null, academyQualificationRef: null, evidence: null, discrepancies: [],
      };
    }

    return blank(code, `No ${code} on record — unknown is not satisfied`);
  });
}

/**
 * Row access for the credential wallet. D-05 keeps every `from(workerQualifications)` in this file:
 * the verdict above is the only qualification decision, and these loaders only fetch rows. Callers
 * still decide nothing about whether a holding counts. Null `tenantId` rows are the pre-organization
 * single-tenant records; they are visible only in that tenant, never shared across organizations.
 */
export type LegacyHoldingRow = typeof workerQualifications.$inferSelect;

function legacyTenantScope(tenantId: string) {
  return tenantId === SINGLE_TENANT_ID
    ? or(eq(workerQualifications.tenantId, SINGLE_TENANT_ID), isNull(workerQualifications.tenantId))
    : eq(workerQualifications.tenantId, tenantId);
}

export async function legacyHoldingsForUsers(d: DbOrTx, tenantId: string, userIds: readonly number[]): Promise<LegacyHoldingRow[]> {
  if (!userIds.length) return [];
  return d.select().from(workerQualifications).where(and(
    legacyTenantScope(tenantId),
    inArray(workerQualifications.userId, Array.from(new Set(userIds))),
  )).limit(5000);
}

/** One holding in an organization, optionally only when it belongs to `userId`. */
export async function legacyHoldingInTenant(
  d: DbOrTx, args: { tenantId: string; holdingRef: string; userId?: number },
): Promise<LegacyHoldingRow | undefined> {
  return (await d.select().from(workerQualifications).where(and(
    eq(workerQualifications.holdingRef, args.holdingRef),
    args.userId != null ? eq(workerQualifications.userId, args.userId) : undefined,
    legacyTenantScope(args.tenantId),
  )).limit(1))[0];
}

/** Uploads a verifier still has to decide, oldest first. */
export async function legacyHoldingsAwaitingVerification(d: DbOrTx, tenantId: string): Promise<LegacyHoldingRow[]> {
  return d.select().from(workerQualifications).where(and(
    legacyTenantScope(tenantId),
    inArray(workerQualifications.verificationState, ["unverified", "extracted"]),
  )).orderBy(workerQualifications.recordedAt).limit(300);
}

/** Verified holdings in one organization, for the renewal sweep and its queue. */
export async function verifiedLegacyHoldings(d: DbOrTx, tenantId: string): Promise<LegacyHoldingRow[]> {
  return d.select().from(workerQualifications).where(and(
    legacyTenantScope(tenantId),
    eq(workerQualifications.verificationState, "verified"),
  )).limit(5000);
}

/** Verified, unverified and extracted holdings — the Exception Centre's wallet slice. */
export async function openLegacyHoldings(d: DbOrTx, tenantId: string): Promise<LegacyHoldingRow[]> {
  return d.select().from(workerQualifications).where(and(
    inArray(workerQualifications.verificationState, ["verified", "unverified", "extracted"]),
    legacyTenantScope(tenantId),
  )).limit(5000);
}

/** Distinct tenant ids present on holdings, including null for the historical single tenant. */
export async function legacyHoldingTenantIds(d: DbOrTx): Promise<(string | null)[]> {
  const rows = await d.select({ t: workerQualifications.tenantId }).from(workerQualifications).groupBy(workerQualifications.tenantId);
  return rows.map((r) => r.t);
}

/**
 * User ids on holdings whose `tenantId` equals `tenantId` exactly. Unlike the loaders above, a null
 * tenant id is not treated as the single tenant: the compliance dashboard already re-checks each
 * person with `userInScope`.
 */
export async function legacyHoldingUserIds(d: DbOrTx, tenantId: string): Promise<number[]> {
  const rows = await d.select({ u: workerQualifications.userId }).from(workerQualifications)
    .where(eq(workerQualifications.tenantId, tenantId)).limit(5000);
  return rows.map((r) => r.u);
}

/** Who a holding belongs to, with no tenant filter. The caller proves the organization. */
export async function legacyHoldingIdentity(d: DbOrTx, holdingRef: string): Promise<{ userId: number; tenantId: string | null } | undefined> {
  return (await d.select({ userId: workerQualifications.userId, tenantId: workerQualifications.tenantId })
    .from(workerQualifications).where(eq(workerQualifications.holdingRef, holdingRef)).limit(1))[0];
}
