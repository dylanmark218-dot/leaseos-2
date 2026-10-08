/**
 * T3 — rule proposals: how a person-verified rule reaches the ledger for a family other than requirements
 * (owner ruling T3-D1, a narrow carve-out under D-01).
 *
 * `promoteRule` already decides what a verified rule is: a named proposer, a named verifier who is not the
 * proposer, a distinct second verifier for a dispatch-blocking statute, a citation on a recognized
 * authority's domain. It takes all three people in one call, so on its own it can only be fed by a script
 * that claims to speak for three people. This module is the record in between: one immutable proposal
 * (`ruleProposals`) and an append-only event per step (`ruleProposalEvents`), each repeating the proposal's
 * content hash, so every approval is provably of the content that was proposed. The approval that
 * completes the threshold promotes through the ledger in the same transaction; a ledger refusal writes
 * nothing. The model is C1b-2b's (`requirementVerification.ts`), not a second one.
 *
 * What the server decides, never the caller:
 *   - the rule ref: `<jurisdiction>@<proposer's organization>` (`axleRuleRef`), the same function the
 *     route reader uses, so a rule verified by one organization governs only that organization's units;
 *   - the domain and dispatch effect, from the family;
 *   - the number of verifiers, from the ledger's own rule (`requiresSecondVerifier`).
 *
 * Scope (T3-D1): only the axle-load family may be proposed; only citation verification is offered; no rule
 * is seeded; AI is never a verifier — every step is a person's request, and the ledger refuses an id that
 * is not a person.
 */
import { createHash } from "node:crypto";
import { and, eq } from "drizzle-orm";
import { ruleProposalEvents, ruleProposals, sourceVerificationPolicies, type RuleProposalEventRow, type RuleProposalRow } from "../drizzle/schema";
import type { DispatchEffect, FindingDomain } from "./_core/complianceFinding";
import { maxEffectFor, requiresSecondVerifier } from "./_core/knowledge/admission";
import { checkCitation } from "./_core/knowledge/citationGuard";
import { promoteRule, tierOf, type BindingAuthority } from "./_core/knowledge/promotionLedger";
import { getDb } from "./db";
import { resolvePolicy } from "./requirementVerification";
import { AXLE_LOAD_RULE_FAMILY, axleRuleRef, provinceCode } from "./routeLegality";

export type RuleProposalLevel = "UNVERIFIED" | "CITATION_VERIFIED" | "WITHDRAWN";

export class RuleProposalError extends Error {
  constructor(readonly code:
    | "FAMILY_NOT_PROPOSABLE" | "NO_ALLOWANCES" | "INVALID_ALLOWANCE" | "JURISDICTION_UNRESOLVABLE"
    | "CITATION_INVALID" | "NO_AUTHORITY_TIER" | "EFFECT_EXCEEDS_AUTHORITY" | "EFFECTIVE_WINDOW_INVALID"
    | "NOT_FOUND" | "CONTENT_HASH_MISMATCH" | "ALREADY_PROMOTED" | "WITHDRAWN" | "SELF_VERIFICATION"
    | "SAME_VERIFIER" | "STEP_OUT_OF_ORDER" | "SECOND_APPROVAL_NOT_REQUIRED" | "SOURCE_DOCUMENT_REQUIRED"
    | "LEDGER_REFUSED", message: string) { super(message); }
}

/* ------------------------------------------------------------------ */
/* Families that may be proposed (T3-D1: axle-load only)               */
/* ------------------------------------------------------------------ */

const GROUP_TYPES = ["single", "tandem", "tridem"] as const;
type AxlePayload = { groups: Partial<Record<(typeof GROUP_TYPES)[number], number>>; unit: "kg" };

type Family = {
  domain: FindingDomain;
  dispatchEffect: DispatchEffect;
  /** The canonical payload, or the reason it is refused. */
  payload(raw: unknown): { ok: true; value: unknown } | { ok: false; code: "NO_ALLOWANCES" | "INVALID_ALLOWANCE"; reason: string };
  /** The ledger ref the route reader will look up. */
  ruleRef(jurisdiction: string, orgRef: string): string;
};

const FAMILIES: Readonly<Record<string, Family>> = {
  [AXLE_LOAD_RULE_FAMILY]: {
    domain: "route",
    // A legal axle allowance is what a road ban is a fraction of; exceeding it is a FAIL in routing.
    dispatchEffect: "BLOCK",
    payload(raw) {
      const p = raw as { groups?: unknown; unit?: unknown } | null;
      if (!p || typeof p !== "object" || p.unit !== "kg" || !p.groups || typeof p.groups !== "object") {
        return { ok: false, code: "INVALID_ALLOWANCE", reason: "an axle-load rule states { groups: { single?, tandem?, tridem? }, unit: \"kg\" }" };
      }
      const groups: AxlePayload["groups"] = {};
      for (const [k, v] of Object.entries(p.groups as Record<string, unknown>)) {
        if (!(GROUP_TYPES as readonly string[]).includes(k)) return { ok: false, code: "INVALID_ALLOWANCE", reason: `"${k}" is not an axle group type (single, tandem, tridem)` };
        if (typeof v !== "number" || !Number.isInteger(v) || v <= 0 || v > 100_000) return { ok: false, code: "INVALID_ALLOWANCE", reason: `the ${k} allowance must be a whole number of kilograms above zero` };
        groups[k as (typeof GROUP_TYPES)[number]] = v;
      }
      if (!Object.keys(groups).length) return { ok: false, code: "NO_ALLOWANCES", reason: "the rule states no axle-group allowance; a ban against it could apply to nothing" };
      // Canonical key order, so the same allowances always hash the same.
      const ordered = Object.fromEntries(GROUP_TYPES.filter(t => groups[t] != null).map(t => [t, groups[t]]));
      return { ok: true, value: { groups: ordered, unit: "kg" } };
    },
    ruleRef: axleRuleRef,
  },
};

export const proposableFamilies = (): string[] => Object.keys(FAMILIES);

/* ------------------------------------------------------------------ */
/* Pure rules                                                          */
/* ------------------------------------------------------------------ */

const sec = (d: Date) => new Date(Math.floor(d.getTime() / 1000) * 1000);
const ref = (p: string) => `${p}-${Date.now().toString(36).toUpperCase()}-${Math.random().toString(36).slice(2, 8).toUpperCase()}`;
const BINDING = ["law", "official_guidance", "recognized_standard", "manufacturer"] as const;

type Content = Pick<RuleProposalRow,
  "orgRef" | "ruleFamily" | "ruleRef" | "jurisdiction" | "domain" | "dispatchEffect" | "payloadJson" | "authorityType"
  | "instrumentTitle" | "issuingAuthority" | "sourceSection" | "citationUrl" | "instrumentVersion" | "targetLevel"
  | "sourceRevisionRef" | "effectiveFrom" | "effectiveUntil" | "correctsPromotionRef" | "proposedByUserId">;

/** The fingerprint of what was proposed. Every event repeats it; a stored row that no longer matches is refused. */
export function contentHashOf(c: Content): string {
  return createHash("sha256").update(JSON.stringify([
    c.orgRef, c.ruleFamily, c.ruleRef, c.jurisdiction, c.domain, c.dispatchEffect, c.payloadJson, c.authorityType,
    c.instrumentTitle, c.issuingAuthority, c.sourceSection, c.citationUrl, c.instrumentVersion ?? null, c.targetLevel,
    c.sourceRevisionRef ?? null, c.effectiveFrom ? sec(c.effectiveFrom).toISOString() : null,
    c.effectiveUntil ? sec(c.effectiveUntil).toISOString() : null, c.correctsPromotionRef ?? null, c.proposedByUserId,
  ])).digest("hex");
}

/** Two independent verifiers when the ledger would require them; otherwise one. Same rule, same answer. */
export function approvalsRequired(c: Pick<RuleProposalRow, "authorityType" | "dispatchEffect">): 1 | 2 {
  const tier = tierOf({ authorityType: c.authorityType as BindingAuthority });
  return tier && requiresSecondVerifier(tier, c.dispatchEffect as DispatchEffect) ? 2 : 1;
}

export function levelOf(events: readonly RuleProposalEventRow[]): RuleProposalLevel {
  if (events.some(e => e.eventType === "withdrawn")) return "WITHDRAWN";
  if (events.some(e => e.eventType === "promoted")) return "CITATION_VERIFIED";
  return "UNVERIFIED";
}

/** Approvals since the last rejection, oldest first. A rejection sends the proposal back to its first approval. */
export function pendingApprovals(events: readonly RuleProposalEventRow[]): RuleProposalEventRow[] {
  const ordered = [...events].sort((a, b) => a.id - b.id);
  let lastReset = -1;
  ordered.forEach((e, i) => { if (e.eventType === "rejected") lastReset = i; });
  return ordered.slice(lastReset + 1).filter(e => e.eventType === "approved");
}

/** May this person record this step? Every identity check is here, against user ids in the record. */
export function approvalCheck(args: { row: RuleProposalRow; events: readonly RuleProposalEventRow[]; actorUserId: number; step: 1 | 2 }):
  { ok: true; pending: RuleProposalEventRow[]; completes: boolean } | { ok: false; code: RuleProposalError["code"]; reason: string } {
  const { row, events, actorUserId, step } = args;
  const level = levelOf(events);
  if (level === "WITHDRAWN") return { ok: false, code: "WITHDRAWN", reason: "a withdrawn proposal cannot be verified" };
  if (level === "CITATION_VERIFIED") return { ok: false, code: "ALREADY_PROMOTED", reason: "this proposal is already in the ledger; a change is a new proposal" };
  if (row.proposedByUserId === actorUserId) return { ok: false, code: "SELF_VERIFICATION", reason: "the person who proposed a rule never verifies it" };
  const pending = pendingApprovals(events);
  if (pending.some(p => p.actorUserId === actorUserId)) return { ok: false, code: "SAME_VERIFIER", reason: "one person cannot give both approvals; a second, independent verifier is required" };
  const needed = approvalsRequired(row);
  if (step === 2 && needed === 1) return { ok: false, code: "SECOND_APPROVAL_NOT_REQUIRED", reason: "this rule is verified by one independent verifier" };
  if (step === 1 && pending.length > 0) return { ok: false, code: "STEP_OUT_OF_ORDER", reason: "the first approval is already recorded; this is the second approval" };
  if (step === 2 && pending.length === 0) return { ok: false, code: "STEP_OUT_OF_ORDER", reason: "the second approval needs a first approval" };
  return { ok: true, pending, completes: pending.length + 1 >= needed };
}

/* ------------------------------------------------------------------ */
/* Persistence                                                         */
/* ------------------------------------------------------------------ */

const dbOrThrow = async () => {
  const db = await getDb();
  if (!db) throw new Error("Database unavailable");
  return db;
};

export type RuleProposalInput = {
  ruleFamily: string; jurisdiction: string; payload: unknown;
  authorityType: string; instrumentTitle: string; issuingAuthority: string; sourceSection: string; citationUrl: string;
  instrumentVersion?: string | null; effectiveFrom?: Date | null; effectiveUntil?: Date | null; correctsPromotionRef?: string | null;
};

/**
 * Propose a rule revision. Always UNVERIFIED. `orgRef` is the proposer's acting organization from server
 * scope, never input; the rule ref, domain and dispatch effect are the family's, never input.
 */
export async function proposeRule(input: RuleProposalInput, proposerUserId: number, orgRef: string, at: Date) {
  const family = FAMILIES[input.ruleFamily];
  if (!family) throw new RuleProposalError("FAMILY_NOT_PROPOSABLE", `${input.ruleFamily} cannot be proposed here; only ${proposableFamilies().join(", ")} (owner ruling T3-D1)`);
  const payload = family.payload(input.payload);
  if (!payload.ok) throw new RuleProposalError(payload.code, payload.reason);
  const prov = provinceCode(input.jurisdiction);
  if (!prov) throw new RuleProposalError("JURISDICTION_UNRESOLVABLE", `"${input.jurisdiction}" is not a jurisdiction a road ban can name (e.g. CA-AB)`);
  const jurisdiction = `CA-${prov.toUpperCase()}`;
  const cited = checkCitation(input.citationUrl, "OFFICIAL_CITATION");
  if (!cited.ok) throw new RuleProposalError("CITATION_INVALID", `${cited.code}: ${cited.reason}`);
  if (!(BINDING as readonly string[]).includes(input.authorityType)) throw new RuleProposalError("NO_AUTHORITY_TIER", `${input.authorityType} is not an authority level (law, official guidance, standard, manufacturer)`);
  const authorityType = input.authorityType as BindingAuthority;
  const tier = tierOf({ authorityType });
  if (!tier) throw new RuleProposalError("NO_AUTHORITY_TIER", `${authorityType} has no tier on the authority ladder`);
  if (family.dispatchEffect === "BLOCK" && maxEffectFor(tier, authorityType) !== "BLOCK") {
    throw new RuleProposalError("EFFECT_EXCEEDS_AUTHORITY", `${authorityType} cannot back a rule that blocks dispatch; cite the binding instrument`);
  }
  const effectiveFrom = input.effectiveFrom ? sec(input.effectiveFrom) : null;
  const effectiveUntil = input.effectiveUntil ? sec(input.effectiveUntil) : null;
  if (effectiveFrom && effectiveUntil && effectiveUntil <= effectiveFrom) throw new RuleProposalError("EFFECTIVE_WINDOW_INVALID", "the rule must end after it begins");

  const content: Content = {
    orgRef, ruleFamily: input.ruleFamily, ruleRef: family.ruleRef(jurisdiction, orgRef), jurisdiction,
    domain: family.domain, dispatchEffect: family.dispatchEffect, payloadJson: JSON.stringify(payload.value), authorityType,
    instrumentTitle: input.instrumentTitle.trim(), issuingAuthority: input.issuingAuthority.trim(), sourceSection: input.sourceSection.trim(),
    citationUrl: input.citationUrl.trim(), instrumentVersion: input.instrumentVersion?.trim() || null,
    // T3 offers the citation level only. Binding to an admitted source document is the requirement path's, not built here.
    targetLevel: "CITATION_VERIFIED", sourceRevisionRef: null,
    effectiveFrom, effectiveUntil, correctsPromotionRef: input.correctsPromotionRef ?? null, proposedByUserId: proposerUserId,
  };
  const contentHash = contentHashOf(content);
  const proposalRef = ref("RPR");
  const db = await dbOrThrow();
  await db.insert(ruleProposals).values({ ...content, proposalRef, contentHash, createdAt: sec(at) });
  return { proposalRef, ruleRef: content.ruleRef, jurisdiction, level: "UNVERIFIED" as const, contentHash, approvalsRequired: approvalsRequired(content) };
}

/** The proposal, scoped to the caller's organization. Another organization's proposal is "not found". */
async function proposalInScope(proposalRef: string, orgRef: string) {
  const db = await dbOrThrow();
  const row = (await db.select().from(ruleProposals).where(and(eq(ruleProposals.proposalRef, proposalRef), eq(ruleProposals.orgRef, orgRef))).limit(1))[0];
  if (!row) throw new RuleProposalError("NOT_FOUND", "Rule proposal not found");
  const events = await db.select().from(ruleProposalEvents).where(eq(ruleProposalEvents.proposalId, row.id)).orderBy(ruleProposalEvents.id);
  return { db, row, events };
}

export type RuleApprovalInput = { proposalRef: string; step: 1 | 2; decision: "approve" | "reject"; reason: string };

/**
 * Record one verification step. The approval that completes the threshold promotes the proposal through
 * the ledger in the same transaction; a ledger refusal writes nothing, not even the approval.
 */
export async function recordRuleApproval(input: RuleApprovalInput, actorUserId: number, orgRef: string, at: Date) {
  const now = sec(at);
  const { db, row, events } = await proposalInScope(input.proposalRef, orgRef);
  if (contentHashOf(row) !== row.contentHash) throw new RuleProposalError("CONTENT_HASH_MISMATCH", "the stored proposal does not match its own fingerprint");
  const check = approvalCheck({ row, events, actorUserId, step: input.step });
  if (!check.ok) throw new RuleProposalError(check.code, check.reason);

  // The organization's verification policy, as for requirements: where it requires an admitted source
  // document for this authority, domain or jurisdiction, the citation route is closed.
  const policies = await db.select().from(sourceVerificationPolicies).where(eq(sourceVerificationPolicies.orgRef, orgRef));
  const policy = resolvePolicy(policies, { orgRef, issuingAuthority: row.issuingAuthority, domain: row.domain, jurisdiction: row.jurisdiction }, now);
  if (policy.mode === "SOURCE_DOCUMENT_REQUIRED") {
    throw new RuleProposalError("SOURCE_DOCUMENT_REQUIRED", `policy ${policy.policyRef} requires an admitted source document for this authority; citation-only verification is closed, and source-document verification of rule proposals is not built (T3)`);
  }

  const base = { proposalId: row.id, orgRef, actorUserId, contentHash: row.contentHash, reason: input.reason, step: input.step, createdAt: now };
  if (input.decision === "reject") {
    await db.insert(ruleProposalEvents).values({ ...base, eventRef: ref("RPE"), eventType: "rejected" });
    return { outcome: "rejected" as const, level: levelOf(events) };
  }
  const approval = { ...base, eventRef: ref("RPE"), eventType: "approved" as const };
  if (!check.completes) {
    await db.insert(ruleProposalEvents).values(approval);
    return { outcome: "awaiting_second_approval" as const, level: levelOf(events) };
  }

  const verifiers = [...check.pending.map(p => ({ userId: p.actorUserId, at: p.createdAt })), { userId: actorUserId, at: now }];
  const [v1, v2] = verifiers;
  const outcome = await promoteRule({
    ruleFamily: row.ruleFamily, ruleRef: row.ruleRef, domain: row.domain as FindingDomain, dispatchEffect: row.dispatchEffect as DispatchEffect,
    payload: JSON.parse(row.payloadJson), jurisdiction: row.jurisdiction, authorityType: row.authorityType as BindingAuthority,
    instrumentTitle: row.instrumentTitle, issuingAuthority: row.issuingAuthority, sourceSection: row.sourceSection,
    citationUrl: row.citationUrl, instrumentVersion: row.instrumentVersion ?? undefined,
    verificationMethod: "OFFICIAL_CITATION", verificationLevel: "CITATION_VERIFIED", sourceRevisionRef: "",
    proposedByUserId: row.proposedByUserId, verifiedByUserId: v1!.userId, verifiedAt: v1!.at,
    secondVerifierUserId: v2?.userId, secondVerifiedAt: v2?.at,
    effectiveFrom: row.effectiveFrom ?? undefined, effectiveUntil: row.effectiveUntil ?? undefined,
    correctsPromotionRef: row.correctsPromotionRef ?? undefined,
  }, now, async (tx, promotionRef) => {
    // Serialize completions: lock the proposal and refuse a second promotion, so two verifiers completing
    // at once cannot both promote. Throwing here rolls the ledger row back too.
    await tx.select({ id: ruleProposals.id }).from(ruleProposals).where(eq(ruleProposals.id, row.id)).for("update");
    const already = await tx.select({ id: ruleProposalEvents.id }).from(ruleProposalEvents)
      .where(and(eq(ruleProposalEvents.proposalId, row.id), eq(ruleProposalEvents.eventType, "promoted"))).limit(1);
    if (already[0]) throw new RuleProposalError("ALREADY_PROMOTED", "this proposal was promoted concurrently");
    await tx.insert(ruleProposalEvents).values(approval);
    await tx.insert(ruleProposalEvents).values({
      ...base, step: null, eventRef: ref("RPE"), eventType: "promoted", promotionRef,
      verifierUserIdsJson: JSON.stringify(verifiers.map(v => v.userId)),
    });
  });
  if (!outcome.promoted) throw new RuleProposalError("LEDGER_REFUSED", `${outcome.code}: ${outcome.reason}`);
  return { outcome: "promoted" as const, level: "CITATION_VERIFIED" as const, promotionRef: outcome.promotionRef, verifierUserIds: verifiers.map(v => v.userId) };
}

/** Why LeaseOS trusts (or does not trust) a proposed rule: the proposal, its fingerprint and every event. */
export async function ruleProposalProvenance(proposalRef: string, orgRef: string) {
  const { row, events } = await proposalInScope(proposalRef, orgRef);
  return {
    proposalRef: row.proposalRef, ruleFamily: row.ruleFamily, ruleRef: row.ruleRef, jurisdiction: row.jurisdiction,
    payload: JSON.parse(row.payloadJson) as unknown, dispatchEffect: row.dispatchEffect,
    citation: { instrumentTitle: row.instrumentTitle, issuingAuthority: row.issuingAuthority, sourceSection: row.sourceSection, citationUrl: row.citationUrl, instrumentVersion: row.instrumentVersion },
    effectiveFrom: row.effectiveFrom, effectiveUntil: row.effectiveUntil,
    proposedByUserId: row.proposedByUserId, proposedAt: row.createdAt, contentHash: row.contentHash,
    contentIntact: contentHashOf(row) === row.contentHash,
    approvalsRequired: approvalsRequired(row), level: levelOf(events), events,
  };
}
