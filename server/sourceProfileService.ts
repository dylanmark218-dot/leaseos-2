/**
 * Integration Checkpoint 2 — the source profile's database half.
 *
 * The rules live in `_core/sourceProfile.ts`; this file reads rows under the customer's money scope and
 * writes inside one transaction. It stands on the commercial boundary rather than drawing a new one:
 *
 *   - The scope is `commercialScope` (customerCommercialService): the caller's acting organization and the
 *     books it owns. A profile copies its customer account's book, and a profile outside the scope is NOT
 *     FOUND, never FORBIDDEN — the same answer a missing row gets.
 *   - A document is an evidence record the caller's tenant may see (`evidenceInScope`); a supplier is a
 *     contact on the profile's own customer account. Anything else is NOT FOUND.
 *   - Every fact is a new row. A review is written once, by a second person, with the profile row locked so
 *     two reviewers cannot both make a value current; verifying a value supersedes the one it replaces.
 *   - Who did what is the fact row itself (recordedBy, reviewedBy, the supersession pointers, which the
 *     0251 triggers keep from being rewritten) plus the authorization decision every gated call records.
 */
import { TRPCError } from "@trpc/server";
import { and, asc, desc, eq, inArray, isNull, sql } from "drizzle-orm";
import type { MySqlColumn } from "drizzle-orm/mysql-core";
import { customerAccounts, customerContacts, facilities, locationIdentities, sourceProfileFacts, sourceProfiles, type SourceProfileFactRow, type SourceProfileRow } from "../drizzle/schema";
import { evidenceInScope } from "./db";
import { notFound } from "./_core/entityScope";
import type { DbOrTx } from "./_core/dbTypes";
import { accountInScope, type Actor, type CommercialScope } from "./customerCommercialService";
import { normalizeFactValue, recordRefusal, resolveProfile, reviewRefusal, supersessionRefusal, type Refusal } from "./_core/sourceProfile";
import type { FactKey, FactSourceKind, SourceKind } from "../shared/sourceProfileVocabulary";

const ref = (p: string) => `${p}-${Date.now().toString(36).toUpperCase()}-${Math.random().toString(36).slice(2, 8).toUpperCase()}`;
const refused = (r: Refusal, code: "BAD_REQUEST" | "PRECONDITION_FAILED" | "FORBIDDEN" = "BAD_REQUEST") => new TRPCError({ code, message: `${r.code}: ${r.message}` });
const inScope = (s: CommercialScope, col: MySqlColumn) => (s.entityIds.length ? inArray(col, s.entityIds) : sql`1 = 0`);
const today = (at: Date) => at.toISOString().slice(0, 10);

/* ----------------------------------------------------------------- reads */

async function profileInScope(s: CommercialScope, profileRef: string, d: DbOrTx = s.db, lock = false): Promise<SourceProfileRow> {
  const q = d.select().from(sourceProfiles).where(and(eq(sourceProfiles.profileRef, profileRef), inScope(s, sourceProfiles.financialEntityId))).limit(1);
  const p = (lock ? await q.for("update") : await q)[0];
  if (!p) throw notFound(`Source profile ${profileRef}`);
  return p;
}

type SiteView = { kind: "location"; id: number; label: string; surfaceLsd: string; uwi: string | null; operator: string | null; lease: string | null } | { kind: "facility"; id: number; label: string; facilityKey: string | null };

async function sitesFor(d: DbOrTx, rows: Pick<SourceProfileRow, "locationIdentityId" | "facilityId">[]): Promise<(r: Pick<SourceProfileRow, "locationIdentityId" | "facilityId">) => SiteView | null> {
  const locIds = Array.from(new Set(rows.map(r => r.locationIdentityId).filter((x): x is number => x != null)));
  const facIds = Array.from(new Set(rows.map(r => r.facilityId).filter((x): x is number => x != null)));
  const locs = locIds.length ? await d.select({ id: locationIdentities.id, name: locationIdentities.name, surfaceLsd: locationIdentities.surfaceLsd, uwi: locationIdentities.uwi, operator: locationIdentities.operator, lease: locationIdentities.lease }).from(locationIdentities).where(inArray(locationIdentities.id, locIds)) : [];
  const facs = facIds.length ? await d.select({ id: facilities.id, name: facilities.name, facilityKey: facilities.facilityKey }).from(facilities).where(inArray(facilities.id, facIds)) : [];
  return r => {
    if (r.locationIdentityId != null) { const l = locs.find(x => x.id === r.locationIdentityId); return l ? { kind: "location", id: l.id, label: `${l.name} (${l.surfaceLsd})`, surfaceLsd: l.surfaceLsd, uwi: l.uwi, operator: l.operator, lease: l.lease } : null; }
    const f = facs.find(x => x.id === r.facilityId); return f ? { kind: "facility", id: f.id, label: f.name, facilityKey: f.facilityKey } : null;
  };
}

export type ProfileFilter = { accountRef?: string; locationIdentityId?: number; facilityId?: number };

/** How many profiles one read returns. The scope is in the WHERE clause, so the limit counts only the caller's own rows. */
export const PROFILE_LIST_LIMIT = 200;

/**
 * The profiles the caller's books hold, with where each key stands, newest first. The book is proven in the query
 * itself (the caller's entity ids, from `commercialScope`) before ordering and the limit apply, so another
 * organization's rows can neither appear nor push the caller's own out of the page. `truncated` says when there are
 * more than one read returns, so the screen can say so rather than look complete.
 */
export async function profileList(s: CommercialScope, filter: ProfileFilter = {}, at = new Date()) {
  const where = [inScope(s, sourceProfiles.financialEntityId)];
  if (filter.accountRef) where.push(eq(sourceProfiles.customerAccountId, (await accountInScope(s, filter.accountRef)).id));
  if (filter.locationIdentityId != null) where.push(eq(sourceProfiles.locationIdentityId, filter.locationIdentityId));
  if (filter.facilityId != null) where.push(eq(sourceProfiles.facilityId, filter.facilityId));
  const page = await s.db.select().from(sourceProfiles).where(and(...where)).orderBy(desc(sourceProfiles.id)).limit(PROFILE_LIST_LIMIT + 1);
  const truncated = page.length > PROFILE_LIST_LIMIT;
  const rows = page.slice(0, PROFILE_LIST_LIMIT);
  // Every customer that owns a source in the caller's books, archived or not and however old its sources: the list's
  // filter, so a page cut short can always be narrowed to any customer's sources.
  const owning = await s.db.selectDistinct({ accountRef: customerAccounts.accountRef, name: customerAccounts.name, archivedAt: customerAccounts.archivedAt })
    .from(sourceProfiles).innerJoin(customerAccounts, eq(customerAccounts.id, sourceProfiles.customerAccountId))
    .where(inScope(s, sourceProfiles.financialEntityId)).orderBy(asc(customerAccounts.name));
  const customers = owning.map(c => ({ accountRef: c.accountRef, name: c.name, archived: c.archivedAt != null }));
  if (!rows.length) return { profiles: [], truncated, customers };
  const accounts = await s.db.select({ id: customerAccounts.id, accountRef: customerAccounts.accountRef, name: customerAccounts.name }).from(customerAccounts).where(inArray(customerAccounts.id, Array.from(new Set(rows.map(r => r.customerAccountId)))));
  const live = await s.db.select().from(sourceProfileFacts).where(and(inArray(sourceProfileFacts.sourceProfileId, rows.map(r => r.id)), isNull(sourceProfileFacts.supersededAt)));
  const siteOf = await sitesFor(s.db, rows);
  const profiles = rows.map(r => {
    const resolved = resolveProfile(live.filter(f => f.sourceProfileId === r.id), today(at));
    const a = accounts.find(x => x.id === r.customerAccountId);
    return {
      profileRef: r.profileRef, sourceKind: r.sourceKind, label: r.label, clientIdentifier: r.clientIdentifier, createdAt: r.createdAt,
      customer: a ? { accountRef: a.accountRef, name: a.name } : null, site: siteOf(r),
      summary: {
        verified: resolved.filter(k => k.state === "verified").length,
        awaitingReview: resolved.reduce((n, k) => n + k.open.length, 0),
        conflicts: resolved.filter(k => k.state === "conflict").length,
        expired: resolved.filter(k => k.state === "verified_expired").length,
      },
    };
  });
  return { profiles, truncated, customers };
}

export type FactView = ReturnType<typeof factView>;
function factView(f: SourceProfileFactRow, refOf: (id: number | null) => string | null) {
  return {
    factRef: f.factRef, factKey: f.factKey, value: f.value, sourceKind: f.sourceKind,
    suppliedByContactId: f.suppliedByContactId, suppliedByName: f.suppliedByName, extractorRef: f.extractorRef, confidence: f.confidence,
    evidenceRecordId: f.evidenceRecordId, evidenceSection: f.evidenceSection, revisionLabel: f.revisionLabel, revisionDate: f.revisionDate, effectiveFrom: f.effectiveFrom, expiresOn: f.expiresOn,
    recordedByUserId: f.recordedByUserId, recordedAt: f.recordedAt,
    verificationStatus: f.verificationStatus, reviewedByUserId: f.reviewedByUserId, reviewedAt: f.reviewedAt, reviewNote: f.reviewNote,
    supersedesFactRef: refOf(f.supersedesFactId), supersededByFactRef: refOf(f.supersededByFactId), supersededAt: f.supersededAt,
  };
}

/** One profile: its customer and site, every fact ever recorded about it, and where each key stands today. */
export async function profileGet(s: CommercialScope, profileRef: string, at = new Date()) {
  const p = await profileInScope(s, profileRef);
  const account = (await s.db.select({ id: customerAccounts.id, accountRef: customerAccounts.accountRef, name: customerAccounts.name, customerNumber: customerAccounts.customerNumber }).from(customerAccounts).where(eq(customerAccounts.id, p.customerAccountId)).limit(1))[0]!;
  const facts = await s.db.select().from(sourceProfileFacts).where(eq(sourceProfileFacts.sourceProfileId, p.id)).orderBy(asc(sourceProfileFacts.id));
  // The picker offers active contacts; a fact keeps naming whoever supplied it, active or not.
  const contacts = await s.db.select({ id: customerContacts.id, displayName: customerContacts.displayName }).from(customerContacts).where(and(eq(customerContacts.customerAccountId, p.customerAccountId), eq(customerContacts.status, "active"))).orderBy(asc(customerContacts.displayName));
  const supplierIds = Array.from(new Set(facts.map(f => f.suppliedByContactId).filter((x): x is number => x != null)));
  const suppliers = supplierIds.length ? await s.db.select({ id: customerContacts.id, displayName: customerContacts.displayName, status: customerContacts.status }).from(customerContacts).where(and(eq(customerContacts.customerAccountId, p.customerAccountId), inArray(customerContacts.id, supplierIds))) : [];
  const byId = new Map(facts.map(f => [f.id, f]));
  const refOf = (id: number | null) => (id == null ? null : byId.get(id)?.factRef ?? null);
  const asOf = today(at);
  const resolved = resolveProfile(facts, asOf).map(k => ({ factKey: k.factKey, state: k.state, current: k.current ? factView(k.current, refOf) : null, open: k.open.map(f => factView(f, refOf)) }));
  return {
    profileRef: p.profileRef, sourceKind: p.sourceKind, label: p.label, clientIdentifier: p.clientIdentifier, createdAt: p.createdAt, createdByUserId: p.createdByUserId,
    customer: { accountRef: account.accountRef, name: account.name, customerNumber: account.customerNumber },
    site: (await sitesFor(s.db, [p]))(p),
    contacts, suppliers, asOf, resolved,
    history: facts.map(f => factView(f, refOf)).reverse(),
  };
}

/* ---------------------------------------------------------------- writes */

export type ProfileInput = { accountRef: string; site: { kind: "location"; locationIdentityId: number } | { kind: "facility"; facilityId: number }; sourceKind: SourceKind; label: string; clientIdentifier?: string | null };

export async function profileCreate(s: CommercialScope, actor: Actor, input: ProfileInput) {
  const account = await accountInScope(s, input.accountRef);
  if (account.archivedAt) throw new TRPCError({ code: "PRECONDITION_FAILED", message: "An archived customer is history; reactivate it before adding a source" });
  const label = input.label.replace(/\s+/g, " ").trim();
  if (!label) throw new TRPCError({ code: "BAD_REQUEST", message: "A source is named" });
  const site = input.site.kind === "location"
    ? (await s.db.select({ id: locationIdentities.id }).from(locationIdentities).where(eq(locationIdentities.id, input.site.locationIdentityId)).limit(1))[0]
    : (await s.db.select({ id: facilities.id }).from(facilities).where(eq(facilities.id, input.site.facilityId)).limit(1))[0];
  if (!site) throw notFound(input.site.kind === "location" ? `Location ${input.site.locationIdentityId}` : `Facility ${input.site.facilityId}`);
  const locationIdentityId = input.site.kind === "location" ? site.id : null, facilityId = input.site.kind === "facility" ? site.id : null;
  return s.db.transaction(async tx => {
    // The customer account row, locked: two creates for one customer are serialized. The duplicate read below is a
    // plain read taken after this lock is held, so its snapshot already includes the other create's committed row. It
    // is deliberately not a locking read: gap locks from two creates for DIFFERENT customers at one new site would
    // deadlock each other's inserts. The archive check is repeated under the lock, so an archive that lands between
    // the first read and here is seen.
    const locked = (await tx.select({ archivedAt: customerAccounts.archivedAt }).from(customerAccounts).where(eq(customerAccounts.id, account.id)).for("update"))[0];
    if (!locked || locked.archivedAt) throw new TRPCError({ code: "PRECONDITION_FAILED", message: "An archived customer is history; reactivate it before adding a source" });
    const dup = (await tx.select({ profileRef: sourceProfiles.profileRef }).from(sourceProfiles).where(and(
      eq(sourceProfiles.customerAccountId, account.id), eq(sourceProfiles.label, label),
      locationIdentityId != null ? eq(sourceProfiles.locationIdentityId, locationIdentityId) : isNull(sourceProfiles.locationIdentityId),
      facilityId != null ? eq(sourceProfiles.facilityId, facilityId) : isNull(sourceProfiles.facilityId),
    )).limit(1))[0];
    if (dup) throw new TRPCError({ code: "CONFLICT", message: `This customer already has a source named "${label}" at that site (${dup.profileRef})` });
    const profileRef = ref("SRC");
    await tx.insert(sourceProfiles).values({ profileRef, financialEntityId: account.financialEntityId, customerAccountId: account.id, locationIdentityId, facilityId, sourceKind: input.sourceKind, label, clientIdentifier: input.clientIdentifier?.trim() || null, createdByUserId: actor.userId });
    return { profileRef };
  });
}

export type FactInput = {
  profileRef: string; factKey: FactKey; value: string; sourceKind: FactSourceKind;
  suppliedByContactId?: number | null; suppliedByName?: string | null; extractorRef?: string | null; confidence?: "low" | "medium" | "high" | null;
  evidenceRecordId?: number | null; evidenceSection?: string | null; revisionLabel?: string | null; revisionDate?: string | null; effectiveFrom?: string | null; expiresOn?: string | null;
  supersedesFactRef?: string | null;
};

/**
 * Record what somebody said. Never verified on the way in: verification is a second person's act. A correction
 * names the open claim it corrects, and that claim stays open beside it until the correction is verified — so a
 * correction that is rejected leaves the original standing, and if their values differ the key reads as a conflict
 * until a person decides.
 */
export async function factRecord(s: CommercialScope, actor: Actor, input: FactInput) {
  const r = recordRefusal({ ...input, supersedes: !!input.supersedesFactRef });
  if (r) throw refused(r);
  const value = (normalizeFactValue(input.factKey, input.value) as { value: string }).value;
  const profile = await profileInScope(s, input.profileRef);
  if (input.evidenceRecordId != null && !(await evidenceInScope(input.evidenceRecordId, s.scope))) throw notFound(`Evidence record ${input.evidenceRecordId}`);
  if (input.suppliedByContactId != null) {
    const c = (await s.db.select({ id: customerContacts.id }).from(customerContacts).where(and(eq(customerContacts.id, input.suppliedByContactId), eq(customerContacts.customerAccountId, profile.customerAccountId))).limit(1))[0];
    if (!c) throw notFound(`Contact ${input.suppliedByContactId} on this customer`);
  }
  return s.db.transaction(async tx => {
    await profileInScope(s, input.profileRef, tx, true);
    let target: SourceProfileFactRow | undefined;
    if (input.supersedesFactRef) {
      target = (await tx.select().from(sourceProfileFacts).where(eq(sourceProfileFacts.factRef, input.supersedesFactRef)).for("update").limit(1))[0];
      if (!target || target.sourceProfileId !== profile.id) throw notFound(`Fact ${input.supersedesFactRef} on this source`);
      const sr = supersessionRefusal(target, profile.id, input.factKey);
      if (sr) throw refused(sr, "PRECONDITION_FAILED");
    }
    const factRef = ref("SPF");
    await tx.insert(sourceProfileFacts).values({
      factRef, sourceProfileId: profile.id, factKey: input.factKey, value, sourceKind: input.sourceKind,
      suppliedByContactId: input.suppliedByContactId ?? null, suppliedByName: input.suppliedByName?.trim() || null,
      extractorRef: input.extractorRef?.trim() || null, confidence: input.confidence ?? null,
      evidenceRecordId: input.evidenceRecordId ?? null, evidenceSection: input.evidenceSection?.trim() || null,
      revisionLabel: input.revisionLabel?.trim() || null, revisionDate: input.revisionDate ?? null, effectiveFrom: input.effectiveFrom ?? null, expiresOn: input.expiresOn ?? null,
      recordedByUserId: actor.userId, supersedesFactId: target?.id ?? null,
    });
    return { factRef, value, verificationStatus: "unverified" as const, corrects: target?.factRef ?? null };
  });
}

/**
 * A second person's review: verified against its evidence, or rejected. Verifying replaces the value in force, and
 * closes the open claim this fact corrects (if it still is one); rejecting changes nothing else.
 */
export async function factReview(s: CommercialScope, actor: Actor, input: { factRef: string; decision: "verified" | "rejected"; note: string }) {
  const note = input.note.replace(/\s+/g, " ").trim();
  if (note.length < 10) throw new TRPCError({ code: "BAD_REQUEST", message: "A review says what was checked, in at least ten characters" });
  return s.db.transaction(async tx => {
    const peek = (await tx.select({ sourceProfileId: sourceProfileFacts.sourceProfileId }).from(sourceProfileFacts).where(eq(sourceProfileFacts.factRef, input.factRef)).limit(1))[0];
    if (!peek) throw notFound(`Fact ${input.factRef}`);
    // The profile first, locked: every review on one source is serialized, so only one value is ever current.
    const profile = (await tx.select().from(sourceProfiles).where(and(eq(sourceProfiles.id, peek.sourceProfileId), inScope(s, sourceProfiles.financialEntityId))).for("update").limit(1))[0];
    if (!profile) throw notFound(`Fact ${input.factRef}`);
    const fact = (await tx.select().from(sourceProfileFacts).where(eq(sourceProfileFacts.factRef, input.factRef)).for("update").limit(1))[0]!;
    const now = new Date();
    const rr = reviewRefusal(fact, actor.userId, input.decision, today(now));
    if (rr) throw refused(rr, rr.code === "SELF_REVIEW" ? "FORBIDDEN" : "PRECONDITION_FAILED");
    let replaced: string | null = null, corrected: string | null = null;
    if (input.decision === "verified") {
      const prior = (await tx.select().from(sourceProfileFacts).where(and(eq(sourceProfileFacts.sourceProfileId, profile.id), eq(sourceProfileFacts.factKey, fact.factKey), eq(sourceProfileFacts.verificationStatus, "verified"), isNull(sourceProfileFacts.supersededAt))).for("update"));
      for (const p of prior) { await tx.update(sourceProfileFacts).set({ supersededByFactId: fact.id, supersededAt: now }).where(eq(sourceProfileFacts.id, p.id)); replaced = p.factRef; }
      // The claims this fact corrects, all the way back: a correction of a correction closes the original too, so
      // verifying the last word does not leave the first one open. Each is closed only while it is still an open claim.
      const seen = new Set<number>([fact.id]);
      for (let next = fact.supersedesFactId; next != null && !seen.has(next);) {
        seen.add(next);
        const target = (await tx.select().from(sourceProfileFacts).where(and(eq(sourceProfileFacts.id, next), eq(sourceProfileFacts.sourceProfileId, profile.id))).for("update").limit(1))[0];
        if (!target) break;
        if (target.verificationStatus === "unverified" && target.supersededAt == null) {
          await tx.update(sourceProfileFacts).set({ supersededByFactId: fact.id, supersededAt: now }).where(eq(sourceProfileFacts.id, target.id));
          corrected ??= target.factRef;
        }
        next = target.supersedesFactId;
      }
    }
    await tx.update(sourceProfileFacts).set({ verificationStatus: input.decision, reviewedByUserId: actor.userId, reviewedAt: now, reviewNote: note }).where(eq(sourceProfileFacts.id, fact.id));
    return { factRef: fact.factRef, factKey: fact.factKey, verificationStatus: input.decision, replaced, corrected };
  });
}
