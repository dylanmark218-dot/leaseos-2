/**
 * Integration Checkpoint 2 — the source profile's rules, pure. No database: the service
 * (`server/sourceProfileService.ts`) reads the rows, asks these, and writes inside one transaction.
 *
 * Three kinds of statement are kept apart, never blended into one answer:
 *   client-supplied   the client said it (a named contact, or a named person);
 *   machine-extracted a machine read it from a document — a suggestion, admitted only with the document, the
 *                     extractor and its confidence, and never anything more until a person verifies it;
 *   staff-recorded    a member of staff recorded it.
 * A fact becomes "verified" only by a second person's review, and a regulatory fact (an SDS, a UN number, a
 * class, a packing group, a shipping name, TDG status) only with a document behind it. Nothing here looks a
 * UN number up, chooses a class, or computes a placard: values are checked for shape against what the
 * repository already knows (TDG_CLASS_KNOWLEDGE, the waste-stream vocabulary) and otherwise taken as said.
 */
import { wasteCodeSchema } from "../../shared/facilities";
import {
  FACT_KEYS, PACKING_GROUPS, TDG_STATUSES, isRegulatoryFact,
  type FactKey, type FactSourceKind, type KeyState, type VerificationStatus,
} from "../../shared/sourceProfileVocabulary";
import { TDG_CLASS_KNOWLEDGE } from "./complianceSecretary";

export type Normalized = { ok: true; value: string } | { ok: false; reason: string };

/** The compatibility groups the TDG and UN lists use; I, M, O, P, Q and R are not among them. */
const COMPATIBILITY_GROUP = /^[A-HJKLNS]$/;
/**
 * One class or division. Explosives carry a division (1.1 to 1.6) and, after it, a compatibility group; every
 * other class is one of the codes TDG_CLASS_KNOWLEDGE already lists, exactly. A subsidiary class carries no group.
 */
function tdgClass(v: string, allowGroup: boolean): Normalized {
  const m = v.match(/^(\d)(?:\.(\d))?([A-Z])?$/);
  if (!m) return { ok: false, reason: `${v || "an empty value"} is not a class or division as printed, such as 3, 2.1 or 6.1` };
  const [, cls, div, group] = m;
  if (group && (!allowGroup || cls !== "1")) return { ok: false, reason: "Only a Class 1 division carries a compatibility group" };
  if (cls === "1") {
    if (div && (Number(div) < 1 || Number(div) > 6)) return { ok: false, reason: "Class 1 divisions run 1.1 to 1.6" };
    if (group && !div) return { ok: false, reason: "A compatibility group follows a division, such as 1.4S" };
    if (group && !COMPATIBILITY_GROUP.test(group)) return { ok: false, reason: `${group} is not a compatibility group` };
    return { ok: true, value: v };
  }
  const code = div ? `${cls}.${div}` : cls!;
  return TDG_CLASS_KNOWLEDGE.some(k => k.classCode === code) ? { ok: true, value: code } : { ok: false, reason: `${code} is not a TDG class or division` };
}

const text = (raw: string, what: string): Normalized => {
  const v = raw.replace(/\s+/g, " ").trim();
  if (v.length < 2) return { ok: false, reason: `${what} needs at least two characters` };
  if (v.length > 255) return { ok: false, reason: `${what} is longer than 255 characters` };
  return { ok: true, value: v };
};

/**
 * The value as stored. Shape only — a well-formed UN number is not thereby a correct one; correctness is what
 * the document and the second person's review are for.
 */
export function normalizeFactValue(key: FactKey, raw: string): Normalized {
  switch (key) {
    case "un_number": {
      const m = raw.replace(/\s+/g, "").toUpperCase().match(/^(?:UN)?(\d{4})$/);
      return m ? { ok: true, value: `UN${m[1]}` } : { ok: false, reason: "A UN number is UN followed by four digits, as printed on the document" };
    }
    case "dg_class": {
      // The primary class as printed, then any subsidiary classes in parentheses: "3", "6.1", "1.4S", "3 (6.1)", "3 (6.1, 8)".
      // A subsidiary hazard is part of the classification, so it is recorded with it rather than dropped.
      const v = raw.replace(/\s+/g, "").toUpperCase().replace(/^CLASS/, "");
      const m = v.match(/^([^()]+)(?:\(([^()]+)\))?$/);
      if (!m) return { ok: false, reason: "A dangerous-goods class is a class or division as printed, such as 3, 2.1 or 6.1, with any subsidiary class in parentheses: 3 (6.1)" };
      const primary = tdgClass(m[1]!, true);
      if (!primary.ok || !m[2]) return primary;
      const subsidiaries: string[] = [];
      for (const part of m[2].split(/[,;]/)) {
        const c = tdgClass(part.replace(/^CLASS/, ""), false);
        if (!c.ok) return { ok: false, reason: `Subsidiary class: ${c.reason}` };
        if (c.value === primary.value || subsidiaries.includes(c.value)) return { ok: false, reason: "A subsidiary class is listed once and differs from the primary class" };
        subsidiaries.push(c.value);
      }
      return { ok: true, value: `${primary.value} (${subsidiaries.join(", ")})` };
    }
    case "packing_group": {
      const v = raw.replace(/\s+/g, "").toUpperCase().replace(/^PG/, "");
      const roman = ({ "1": "I", "2": "II", "3": "III" } as Record<string, string>)[v] ?? v;
      return (PACKING_GROUPS as readonly string[]).includes(roman) ? { ok: true, value: roman } : { ok: false, reason: "A packing group is I, II or III" };
    }
    case "tdg_status":
      return (TDG_STATUSES as readonly string[]).includes(raw.trim()) ? { ok: true, value: raw.trim() } : { ok: false, reason: "TDG status is regulated or not_regulated" };
    case "waste_stream_code": {
      const p = wasteCodeSchema.safeParse(raw.trim());
      return p.success ? { ok: true, value: p.data } : { ok: false, reason: "A waste stream is one of the waste-stream vocabulary's codes" };
    }
    case "material_name": return text(raw, "A material name");
    case "proper_shipping_name": return text(raw, "A proper shipping name");
    case "sds_document": return text(raw, "An SDS is recorded under its product name or title, which");
  }
}

/** One statement as somebody records it. */
export type FactStatement = {
  factKey: FactKey; value: string; sourceKind: FactSourceKind;
  suppliedByContactId?: number | null; suppliedByName?: string | null;
  extractorRef?: string | null; confidence?: "low" | "medium" | "high" | null;
  evidenceRecordId?: number | null;
  effectiveFrom?: string | null; expiresOn?: string | null; revisionDate?: string | null;
  supersedes?: boolean;
};
export type Refusal = { code: string; message: string };
const refuse = (code: string, message: string): Refusal => ({ code, message });

/** Why a statement cannot be recorded as given, or null. */
export function recordRefusal(s: FactStatement): Refusal | null {
  const n = normalizeFactValue(s.factKey, s.value);
  if (!n.ok) return refuse("VALUE_INVALID", n.reason);
  const supplier = s.suppliedByContactId != null || !!s.suppliedByName?.trim();
  if (s.sourceKind === "client_supplied" && !supplier) return refuse("CLIENT_UNNAMED", "A client-supplied fact names who at the client supplied it: a contact on the account, or a name");
  if (s.sourceKind !== "client_supplied" && supplier) return refuse("SUPPLIER_MISMATCH", "Only a client-supplied fact names a supplier at the client");
  const machineDetail = !!s.extractorRef?.trim() || s.confidence != null;
  if (s.sourceKind === "machine_extracted") {
    if (s.evidenceRecordId == null || !s.extractorRef?.trim() || s.confidence == null) {
      return refuse("MACHINE_UNTRACEABLE", "A machine-extracted value names the document it was read from, the extractor that read it and its confidence; without them it is not admitted");
    }
    if (s.supersedes) return refuse("MACHINE_CANNOT_SUPERSEDE", "A machine suggestion stands beside what was said; it never replaces it");
  } else if (machineDetail) {
    return refuse("EXTRACTOR_MISMATCH", "Only a machine-extracted value carries an extractor and a confidence");
  }
  if (s.factKey === "sds_document" && s.evidenceRecordId == null) return refuse("SDS_WITHOUT_DOCUMENT", "An SDS fact is the document itself: attach it");
  for (const [k, v] of [["effectiveFrom", s.effectiveFrom], ["expiresOn", s.expiresOn], ["revisionDate", s.revisionDate]] as const) {
    if (v != null && !isDay(v)) return refuse("DATE_INVALID", `${k} is a calendar date (YYYY-MM-DD)`);
  }
  if (s.effectiveFrom && s.expiresOn && s.expiresOn < s.effectiveFrom) return refuse("DATES_INVERTED", "A document cannot expire before it takes effect");
  return null;
}

const isDay = (v: string) => /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(`${v}T00:00:00Z`)) && new Date(`${v}T00:00:00Z`).toISOString().slice(0, 10) === v;

/** The parts of a stored fact the rules read. */
export type FactFacts = {
  id: number; factKey: FactKey; value: string; sourceKind: FactSourceKind; verificationStatus: VerificationStatus;
  recordedByUserId: number; evidenceRecordId: number | null; effectiveFrom: string | null; expiresOn: string | null; supersededAt: Date | string | null;
};

/**
 * Why this person may not review this fact this way, as of a calendar day (YYYY-MM-DD), or null. A revision that
 * has not yet taken effect is not verified early: verifying makes a value the one in force, so until its effective
 * date the value in force stays current (the documentValidity rule: not yet effective is not valid).
 */
export function reviewRefusal(f: FactFacts, reviewerUserId: number, decision: "verified" | "rejected", asOf: string): Refusal | null {
  if (f.supersededAt != null) return refuse("SUPERSEDED", "A superseded fact is history; review the fact that replaced it");
  if (f.verificationStatus !== "unverified") return refuse("ALREADY_REVIEWED", `This fact was already ${f.verificationStatus}; record a new fact rather than re-reviewing`);
  if (f.recordedByUserId === reviewerUserId) return refuse("SELF_REVIEW", "The person who recorded a fact does not review it — a second person does");
  if (decision === "verified" && isRegulatoryFact(f.factKey) && f.evidenceRecordId == null) {
    return refuse("EVIDENCE_REQUIRED", "A regulatory fact is verified against a document; this one has none. Record it again with the document attached");
  }
  if (decision === "verified" && f.effectiveFrom != null && f.effectiveFrom > asOf) {
    return refuse("NOT_YET_EFFECTIVE", `This takes effect on ${f.effectiveFrom}; it is verified on or after that day, and until then the value in force stays current`);
  }
  return null;
}

/**
 * Why a new fact may not correct this one, or null. Only an open claim is corrected; a verified fact is replaced by
 * verifying another. The claim corrected stays open until the correction is verified — a correction that is
 * rejected leaves the original standing — so recording one never erases what somebody else said.
 */
export function supersessionRefusal(target: { sourceProfileId: number; factKey: FactKey; verificationStatus: VerificationStatus; supersededAt: Date | string | null }, profileId: number, key: FactKey): Refusal | null {
  if (target.sourceProfileId !== profileId || target.factKey !== key) return refuse("SUPERSEDES_OTHER", "A correction replaces a claim about the same thing on the same source");
  if (target.supersededAt != null) return refuse("ALREADY_SUPERSEDED", "That claim has already been replaced");
  if (target.verificationStatus !== "unverified") return refuse("SUPERSEDES_REVIEWED", "Only an open claim is corrected this way; a verified fact is replaced by verifying a new one, and a rejected one needs no correction");
  return null;
}

export type ResolvedKey<F extends FactFacts> = {
  factKey: FactKey; state: KeyState;
  /** The verified value in force: verified and not superseded. */
  current: F | null;
  /** Open claims: unverified and not superseded, oldest first. */
  open: F[];
};

/** Where every key stands, from every fact recorded about one source, as of a calendar day (YYYY-MM-DD). */
export function resolveProfile<F extends FactFacts>(facts: readonly F[], asOf: string): ResolvedKey<F>[] {
  return FACT_KEYS.map(factKey => {
    const live = facts.filter(f => f.factKey === factKey && f.supersededAt == null).sort((a, b) => a.id - b.id);
    const current = live.filter(f => f.verificationStatus === "verified").at(-1) ?? null;
    const open = live.filter(f => f.verificationStatus === "unverified");
    const values = new Set([...(current ? [current.value] : []), ...open.map(f => f.value)]);
    let state: KeyState;
    if (values.size > 1) state = "conflict";
    else if (current) state = current.expiresOn != null && current.expiresOn < asOf ? "verified_expired" : "verified";
    else if (open.some(f => f.sourceKind === "client_supplied")) state = "client_supplied";
    else if (open.some(f => f.sourceKind === "staff_recorded")) state = "staff_recorded";
    else if (open.length) state = "machine_suggested";
    else state = "not_supplied";
    return { factKey, state, current, open };
  });
}
