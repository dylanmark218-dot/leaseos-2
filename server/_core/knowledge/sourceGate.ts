/**
 * LeaseOS — the source licence gate.
 *
 * Every scraper, RAG importer, API connector and AI agent passes through here.
 * A source with no assessment can do nothing; a source with an assessment can
 * do exactly what the assessment says and nothing adjacent to it.
 *
 * The 511 Alberta assessment is the first real record, and it is a useful one
 * because the answer is not a simple no. Alberta's terms permit non-commercial
 * educational reproduction and require written permission for commercial use;
 * the developer API exists but does not obviously override that; and the
 * companion manual says plainly it is not to be reproduced or sold for
 * commercial gain. So linking is fine, metadata is fine, and almost everything
 * else waits for a letter.
 *
 * The invariant the assessment asks for, made mechanical:
 *
 *   "Do not change `commercial_reuse_authorized` to true until written
 *    permission or an applicable explicit licence is stored with the source
 *    record."
 *
 * `authorizeCommercialUse` will not return an authorized record without a
 * permission document reference. There is no other way to set the flag.
 */

import type { AllowedUses, KnowledgeAuthority } from "./admission";

/* ------------------------------------------------------------------ */
/* The assessment record                                               */
/* ------------------------------------------------------------------ */

export type LicenceStatusCode =
  | "blocked_pending_written_permission"
  | "authorized_commercial"
  | "authorized_non_commercial_only"
  | "link_and_metadata_only"
  | "prohibited";

/** The shape of a stored assessment. Field names follow the assessment record. */
export type SourceLicenceRecord = {
  assessment_id: string;
  source_id: string;
  source_name: string;
  jurisdiction: string;
  owner: string;
  assessed_at: string;
  /** True when LeaseOS's use of it is part of a paid product. */
  commercial_product: boolean;
  status: LicenceStatusCode;

  commercial_reuse_authorized: boolean;
  api_production_authorized: boolean;
  rag_ingestion_authorized: boolean;
  model_training_authorized: boolean;
  linking_authorized: boolean;
  metadata_only_authorized: boolean;

  /** The written permission or explicit licence. Null means none is held. */
  permission_document_id: string | null;

  reasons: readonly string[];
  conditions_to_unblock: readonly string[];
  sources: readonly string[];
  /**
   * What the licence requires LeaseOS to do while it relies on it. A permission that comes with
   * conditions is only honoured if the conditions travel with it into the product, so they are
   * typed codes that code can enforce, not prose filed beside the flags.
   */
  obligations?: readonly LicenceObligation[];
};

export type LicenceObligation =
  /** Every reproduction shown to a person carries `text`: it is not the official version. */
  | { code: "LABEL_UNOFFICIAL"; text: string }
  /** Reproduced text must be checked for accuracy before it is relied on; `text` says how LeaseOS does it. */
  | { code: "VERIFY_ACCURACY"; text: string };

/* ------------------------------------------------------------------ */
/* The registry                                                        */
/* ------------------------------------------------------------------ */

/**
 * 511 Alberta, as assessed.
 *
 * Recorded rather than summarised: the reasons travel with the decision so a
 * future reader does not have to re-derive why it was blocked, and the
 * conditions travel with it so they know what would change it.
 */
export const AB_511: SourceLicenceRecord = {
  assessment_id: "LIC-AB-511-2026-09-13",
  source_id: "gov-ab-511",
  source_name: "511 Alberta / Alberta Carrier Training",
  jurisdiction: "CA-AB",
  owner: "Government of Alberta — Alberta Transportation and Economic Corridors",
  assessed_at: "2026-09-13",
  commercial_product: true,
  status: "blocked_pending_written_permission",

  commercial_reuse_authorized: false,
  api_production_authorized: false,
  rag_ingestion_authorized: false,
  model_training_authorized: false,
  linking_authorized: true,
  metadata_only_authorized: true,

  permission_document_id: null,

  reasons: [
    "511 Alberta public terms permit non-commercial/educational reproduction but require written permission for commercial reproduction/distribution.",
    "Public API documentation supports developer access but does not clearly provide a separate commercial licence overriding the general commercial-reproduction restriction.",
    "Alberta Carrier Training shows Government of Alberta copyright and no separate commercial reuse licence was located.",
    "Commercial Vehicle Safety Compliance in Alberta manual states it is not intended to be reproduced or sold for commercial purposes or financial gain.",
  ],
  conditions_to_unblock: [
    "Store written permission or explicit licence covering LeaseOS commercial use.",
    "Confirm API caching, offline, historical storage, redisplay, derivative-use and attribution conditions.",
    "Confirm camera-image and third-party data rights.",
    "Confirm whether AI/RAG indexing is permitted.",
    "Confirm whether course content may be commercially reproduced.",
  ],
  sources: [
    "https://511.alberta.ca/about/about",
    "https://511.alberta.ca/developers/doc",
    "https://commercial-driver-training.511.alberta.ca/",
    "https://www.alberta.ca/education-manual-for-commercial-carriers",
    "https://www.alberta.ca/open-government-program",
  ],
};

/**
 * The registry.
 *
 * A government being the publisher does not make a source assessable in bulk —
 * Alberta's Open Government program licenses some material separately, so each
 * source is assessed on its own. `gov-ab-511` blocked says nothing about any
 * other Alberta dataset.
 */
/* ------------------------------------------------------------------ */
/* Intelligence Engine seed sources, assessed 2026-10-08               */
/* ------------------------------------------------------------------ */

const SI_97_5 = "https://laws-lois.justice.gc.ca/eng/regulations/SI-97-5/page-1.html";

/**
 * The federal hours-of-service regulation, under the Reproduction of Federal Law Order.
 *
 * SI/97-5 is an explicit licence for exactly this, and it is quoted here rather than summarised:
 *
 *   "Anyone may, without charge or request for permission, reproduce enactments and consolidations
 *    of enactments of the Government of Canada, … provided due diligence is exercised in ensuring
 *    the accuracy of the materials reproduced and the reproduction is not represented as an
 *    official version."
 *
 * It has no commercial carve-out, so it is recorded as the permission document and the commercial
 * flags follow from it. The flags are exactly what `authorizeCommercialUse` returns for a
 * permission scoped to linking, metadata, rag_ingestion and commercial_redisplay — a test pins
 * that equality, so this literal cannot grant anything that path would not.
 *
 * **Model training is not authorized.** The Order licenses reproduction. Training a model on the
 * text is a different act the Order does not clearly cover, and it was deliberately left out.
 *
 * Its two conditions are obligations, enforced where the text is used:
 *   - not represented as official → `LABEL_UNOFFICIAL`, attached to every passage the assistant
 *     returns from this source (`reproductionNoticeFor`) and rendered with it;
 *   - accuracy due diligence → `VERIFY_ACCURACY`: no rule may be promoted from a revision a named
 *     person has not verified (`promotionLedger`), and a detected amendment sends rules back to a
 *     person (`rulesOnStaleSources`).
 */
export const CA_SOR_2005_313: SourceLicenceRecord = {
  assessment_id: "LIC-CA-SOR-2005-313-2026-10-08",
  source_id: "ca-justice-sor-2005-313",
  source_name: "Commercial Vehicle Drivers Hours of Service Regulations (SOR/2005-313)",
  jurisdiction: "CA-FEDERAL",
  owner: "Government of Canada — Department of Justice (Justice Laws Website)",
  assessed_at: "2026-10-08",
  commercial_product: true,
  status: "authorized_commercial",

  commercial_reuse_authorized: true,
  api_production_authorized: false,
  rag_ingestion_authorized: true,
  model_training_authorized: false,
  linking_authorized: true,
  metadata_only_authorized: true,

  permission_document_id: "SI/97-5",

  reasons: [
    "Reproduction of Federal Law Order, SI/97-5: \"Anyone may, without charge or request for permission, reproduce enactments and consolidations of enactments of the Government of Canada … provided due diligence is exercised in ensuring the accuracy of the materials reproduced and the reproduction is not represented as an official version.\"",
    "The Order contains no commercial carve-out; storing the text, answering from it and showing it in a paid product are reproduction within its terms.",
    "Model training is not authorized: the Order licenses reproduction, and training a model on the text is a different act it does not clearly cover.",
    "Two independent readings of SI/97-5 (the owner's research and the operative text read on 2026-10-08) agree. This is an operational licence assessment, not legal advice.",
  ],
  conditions_to_unblock: [
    "Model training: obtain an explicit licence or a written legal opinion that SI/97-5 covers training, and record it here.",
  ],
  sources: [SI_97_5, "https://laws-lois.justice.gc.ca/eng/regulations/SOR-2005-313/"],
  obligations: [
    { code: "LABEL_UNOFFICIAL",
      text: "Reproduced from the Justice Laws Website under the Reproduction of Federal Law Order (SI/97-5). This is not an official version. The official version: https://laws-lois.justice.gc.ca/eng/regulations/SOR-2005-313/" },
    { code: "VERIFY_ACCURACY",
      text: "A named person verifies each source revision before any rule relies on it, and a detected amendment returns those rules to a person (promotionLedger.verifySourceRevision, rulesOnStaleSources)." },
  ],
};

/**
 * A source whose publisher allows non-commercial reproduction and requires prior written
 * permission for commercial reproduction. LeaseOS is a paid product, so until permission arrives
 * it may link to the page and record metadata — and fingerprint the page to notice changes, which
 * keeps no text — but may not store, answer from or redisplay the text.
 */
const blockedPendingPermission = (o: {
  source_id: string; source_name: string; owner: string; terms: string; termsUrl: string;
  pageUrl: string; ask: string;
}): SourceLicenceRecord => ({
  assessment_id: `LIC-${o.source_id.toUpperCase()}-2026-10-08`,
  source_id: o.source_id,
  source_name: o.source_name,
  jurisdiction: "CA-AB",
  owner: o.owner,
  assessed_at: "2026-10-08",
  commercial_product: true,
  status: "blocked_pending_written_permission",
  commercial_reuse_authorized: false,
  api_production_authorized: false,
  rag_ingestion_authorized: false,
  model_training_authorized: false,
  linking_authorized: true,
  metadata_only_authorized: true,
  permission_document_id: null,
  reasons: [
    o.terms,
    "LeaseOS is a commercial product: storing this text to answer questions, or showing it to customers, is commercial reproduction and needs that permission.",
    "Linking and metadata are not reproduction of the material. Change detection hashes the extracted text in memory and stores only the hash, so no text is kept.",
    "This is an operational licence assessment, not legal advice.",
  ],
  conditions_to_unblock: [
    `Written permission from ${o.ask} covering: storing the text, answering questions from it, and showing it to customers inside a paid product.`,
    "Record the permission document id here, through authorizeCommercialUse, scoped to exactly the uses the letter grants.",
    "Request drafted in docs/P6_DATA_PERMISSION_REQUESTS.md (not yet sent).",
  ],
  sources: [o.termsUrl, o.pageUrl],
});

const ALBERTA_TERMS =
  "alberta.ca Disclaimer and copyright: \"This website (and materials on it) may not be copied and/or distributed for commercial purposes without prior written permission from Communications and Public Engagement.\" Non-commercial reproduction is permitted without charge. The King's Printer permission for statutes and regulations does not apply: these are guidance pages.";
const ALBERTA_ASK = "Government of Alberta, Communications and Public Engagement (alberta.ca general inquiries, topic \"Copyright permission\")";

const AER_TERMS =
  "AER Copyright and Disclaimer: \"Reproduction of multiple copies of materials on this site, in whole or in part, for the purposes of commercial redistribution is prohibited except with prior written permission of the AER.\" Non-commercial or educational reproduction is permitted without charge.";
const AER_ASK = "the Alberta Energy Regulator, Integrated Communications (media@aer.ca)";
const AER_TERMS_URL = "https://www.aer.ca/node/2584";

export const AB_TEC_COMMERCIAL_CARRIERS = blockedPendingPermission({
  source_id: "ab-tec-commercial-carriers",
  source_name: "Alberta commercial carriers (NSC, audits, certificates, operating status)",
  owner: "Government of Alberta — Transportation and Economic Corridors", terms: ALBERTA_TERMS,
  termsUrl: "https://www.alberta.ca/disclaimer", pageUrl: "https://www.alberta.ca/commercial-carriers", ask: ALBERTA_ASK,
});
export const AB_TEC_CARRIER_REQUIREMENTS = blockedPendingPermission({
  source_id: "ab-tec-carrier-requirements",
  source_name: "Alberta commercial carrier requirements (hours of service and permits)",
  owner: "Government of Alberta — Transportation and Economic Corridors", terms: ALBERTA_TERMS,
  termsUrl: "https://www.alberta.ca/disclaimer", pageUrl: "https://www.alberta.ca/commercial-carrier-requirements-alberta", ask: ALBERTA_ASK,
});
export const AER_DIRECTIVE_047 = blockedPendingPermission({
  source_id: "aer-directive-047",
  source_name: "AER Directive 047 — Waste Reporting Requirements for Oilfield Waste Management Facilities",
  owner: "Alberta Energy Regulator", terms: AER_TERMS, termsUrl: AER_TERMS_URL,
  pageUrl: "https://www.aer.ca/regulating-development/rules-and-directives/directives/directive-047", ask: AER_ASK,
});
export const AER_DIRECTIVE_058 = blockedPendingPermission({
  source_id: "aer-directive-058",
  source_name: "AER Directive 058 — Oilfield Waste Management Requirements for the Upstream Petroleum Industry",
  owner: "Alberta Energy Regulator", terms: AER_TERMS, termsUrl: AER_TERMS_URL,
  pageUrl: "https://www.aer.ca/regulating-development/rules-and-directives/directives/directive-058", ask: AER_ASK,
});
export const AER_ST107 = blockedPendingPermission({
  source_id: "aer-st107",
  source_name: "AER ST107 — Approved oilfield waste management facilities",
  owner: "Alberta Energy Regulator", terms: AER_TERMS, termsUrl: AER_TERMS_URL,
  pageUrl: "https://www.aer.ca/providing-information/data-and-reports/statistical-reports/st107", ask: AER_ASK,
});

const REGISTRY = new Map<string, SourceLicenceRecord>([
  AB_511, CA_SOR_2005_313,
  AB_TEC_COMMERCIAL_CARRIERS, AB_TEC_CARRIER_REQUIREMENTS, AER_DIRECTIVE_047, AER_DIRECTIVE_058, AER_ST107,
].map((r) => [r.source_id, r]));
/* The real assessments, snapshotted before any test seam can add to the map. __clearTestAssessments
 * restores exactly this set, so adding a second real assessment above does not silently make it
 * something tests delete. */
const REAL_SOURCE_IDS: ReadonlySet<string> = new Set(REGISTRY.keys());

export const licenceFor = (sourceId: string): SourceLicenceRecord | null => REGISTRY.get(sourceId) ?? null;

/**
 * The notice a reproduction from this source must carry when shown to a person, or null when its
 * licence requires none. Every surface that returns a source's text calls this; a licence that
 * permits redisplay only on condition of a label is not honoured by a surface that drops the label.
 */
export function reproductionNoticeFor(sourceId: string | null | undefined): string | null {
  if (!sourceId) return null;
  const o = licenceFor(sourceId)?.obligations?.find((x) => x.code === "LABEL_UNOFFICIAL");
  return o ? o.text : null;
}

/**
 * A test seam, in the style of `setWebhookPoster`. The registry holds real assessments of real
 * sources, and the only one assessed so far refuses both of the rights the passage library needs —
 * which means a test written against it cannot tell "refused because ingestion is denied" from
 * "refused because redisplay is denied". A synthetic record with one right and not the other is the
 * only way to prove the composite gate asks both questions rather than one twice.
 *
 * It refuses to run outside a test runner, so it cannot become a way to grant a licence at runtime.
 */
export function __registerAssessmentForTest(record: SourceLicenceRecord): void {
  if (!process.env.VITEST && process.env.NODE_ENV !== "test") {
    throw new Error("__registerAssessmentForTest is a test seam; a licence is granted by an assessment, not by code");
  }
  REGISTRY.set(record.source_id, record);
}

/** Undo the seam, so one test's synthetic licence cannot authorize another's source. */
export function __clearTestAssessments(): void {
  for (const key of Array.from(REGISTRY.keys())) if (!REAL_SOURCE_IDS.has(key)) REGISTRY.delete(key);
}
export const registeredSources = (): readonly string[] => Array.from(REGISTRY.keys());

/* ------------------------------------------------------------------ */
/* Ingestion lifecycle                                                 */
/* ------------------------------------------------------------------ */

/**
 * Where a fetched document can be.
 *
 * `QUARANTINED` is the only entry point. Nothing is created `PUBLISHED`, and
 * the transition out of quarantine is the licence gate.
 */
export const INGESTION_STATES = [
  "QUARANTINED", "LICENCE_CHECKED", "PARSED", "CLASSIFIED", "VERIFIED", "PUBLISHED", "REJECTED",
] as const;

export type IngestionState = (typeof INGESTION_STATES)[number];

/** What an ingestion job intends to do with a source. */
export type IngestionPurpose =
  | "link_only"            // store a URL and a title
  | "metadata_only"        // plus author, date, section headings
  | "rag_ingestion"        // chunk and embed the text
  | "api_production"       // call the live API in a paid product
  | "api_dev_testing"      // call it in development
  | "model_training"       // fine-tune on it
  | "commercial_redisplay";// show its content to paying customers

export type GateDecision =
  | { allowed: true; purpose: IngestionPurpose; note: string }
  | { allowed: false; purpose: IngestionPurpose; code: GateRefusal; reason: string; conditions: readonly string[] };

export type GateRefusal =
  | "NO_LICENCE_ASSESSMENT"
  | "NOT_AUTHORIZED_FOR_PURPOSE"
  | "COMMERCIAL_USE_UNAUTHORIZED"
  | "PROHIBITED_SOURCE";

/**
 * May this job do this, with this source?
 *
 * Fail closed on every unknown. An unregistered source is not "probably fine";
 * it is a source nobody has looked at.
 */
export function checkSourceGate(sourceId: string, purpose: IngestionPurpose): GateDecision {
  const record = licenceFor(sourceId);

  if (!record) {
    return {
      allowed: false, purpose, code: "NO_LICENCE_ASSESSMENT",
      reason: `"${sourceId}" has no stored licence assessment; nothing may be ingested from it`,
      conditions: ["Create a licence assessment for this source and store it in the registry."],
    };
  }

  if (record.status === "prohibited") {
    return { allowed: false, purpose, code: "PROHIBITED_SOURCE",
      reason: `"${record.source_name}" is prohibited`, conditions: record.conditions_to_unblock };
  }

  const authorized: Readonly<Record<IngestionPurpose, boolean>> = {
    link_only: record.linking_authorized,
    metadata_only: record.metadata_only_authorized,
    rag_ingestion: record.rag_ingestion_authorized,
    api_production: record.api_production_authorized,
    // Development testing is not a free pass — the developer-key terms still
    // apply — but it is not commercial redisplay either, so it is separable.
    // (Prohibited sources returned above, so reaching here means not prohibited.)
    api_dev_testing: true,
    model_training: record.model_training_authorized,
    commercial_redisplay: record.commercial_reuse_authorized,
  };

  if (!authorized[purpose]) {
    // For a commercial product, a blocked *content* use is a commercial
    // refusal, not a generic one. The reason 511 blocks RAG ingestion is
    // commercial reuse, and coding it as "not authorized for purpose" would
    // hide why — and hide what would unblock it.
    const commercialPurpose =
      purpose === "commercial_redisplay" || purpose === "api_production" ||
      purpose === "rag_ingestion" || purpose === "model_training";
    const commercial = commercialPurpose && record.commercial_product;
    return {
      allowed: false, purpose,
      code: commercial ? "COMMERCIAL_USE_UNAUTHORIZED" : "NOT_AUTHORIZED_FOR_PURPOSE",
      reason: `"${record.source_name}" is not authorized for ${purpose} — ${record.reasons[0] ?? "see the assessment"}`,
      conditions: record.conditions_to_unblock,
    };
  }

  // Commercial product plus any content use means the commercial flag governs,
  // whatever the narrower flag says.
  const contentUse = purpose === "rag_ingestion" || purpose === "model_training" || purpose === "commercial_redisplay";
  if (record.commercial_product && contentUse && !record.commercial_reuse_authorized) {
    return {
      allowed: false, purpose, code: "COMMERCIAL_USE_UNAUTHORIZED",
      reason: `LeaseOS is a commercial product and "${record.source_name}" has no commercial reuse authorization`,
      conditions: record.conditions_to_unblock,
    };
  }

  return { allowed: true, purpose, note: `authorized by ${record.assessment_id}` };
}

/**
 * The only transition out of quarantine.
 *
 * An ingestion job cannot reach `PUBLISHED` without passing the gate for the
 * purpose it actually intends. A job that lied about its purpose earlier fails
 * here, because this is checked at the transition rather than at the start.
 */
export function advance(
  from: IngestionState,
  sourceId: string,
  purpose: IngestionPurpose,
): { to: IngestionState; reason?: string } {
  if (from === "QUARANTINED") {
    const gate = checkSourceGate(sourceId, purpose);
    return gate.allowed
      ? { to: "LICENCE_CHECKED", reason: gate.note }
      : { to: "REJECTED", reason: gate.reason };
  }

  const next: Partial<Record<IngestionState, IngestionState>> = {
    LICENCE_CHECKED: "PARSED", PARSED: "CLASSIFIED", CLASSIFIED: "VERIFIED", VERIFIED: "PUBLISHED",
  };
  const to = next[from];
  return to ? { to } : { to: from, reason: `${from} is terminal` };
}

/* ------------------------------------------------------------------ */
/* Authorizing a source                                                */
/* ------------------------------------------------------------------ */

export type Authorization =
  | { authorized: true; record: SourceLicenceRecord }
  | { authorized: false; reason: string };

/**
 * Flip a source to commercially authorized.
 *
 * Requires a stored permission document. There is deliberately no other path,
 * and no argument that sets the flag directly — the assessment's condition is
 * that written permission exists, so the function takes the document or refuses.
 */
export function authorizeCommercialUse(
  record: SourceLicenceRecord,
  permission: { documentId: string; scope: readonly IngestionPurpose[]; recordedByUserId: number },
): Authorization {
  if (!permission.documentId.trim()) {
    return { authorized: false, reason: "a stored permission document is required; there is no other way to authorize commercial use" };
  }
  if (!Number.isInteger(permission.recordedByUserId) || permission.recordedByUserId < 1) {
    return { authorized: false, reason: "a named person must record the permission" };
  }
  if (permission.scope.length === 0) {
    return { authorized: false, reason: "the permission must name which uses it covers" };
  }

  const covers = (p: IngestionPurpose) => permission.scope.includes(p);

  return {
    authorized: true,
    record: {
      ...record,
      permission_document_id: permission.documentId,
      status: "authorized_commercial",
      // Each flag is granted only where the permission actually says so. A
      // letter about the API is not a licence for the course.
      commercial_reuse_authorized: covers("commercial_redisplay"),
      api_production_authorized: covers("api_production"),
      rag_ingestion_authorized: covers("rag_ingestion"),
      model_training_authorized: covers("model_training"),
      linking_authorized: true,
      metadata_only_authorized: true,
    },
  };
}

/* ------------------------------------------------------------------ */
/* Bridge to the knowledge admission gate                              */
/* ------------------------------------------------------------------ */

/**
 * Translate a licence record into the four permissions the answer gate reads.
 *
 * One source of truth: the assessment decides, and `admission.ts` enforces.
 * Without this the two could drift, and the drift would be invisible until
 * something got quoted that should not have been.
 */
export function allowedUsesFrom(record: SourceLicenceRecord): AllowedUses {
  return {
    search: record.linking_authorized || record.metadata_only_authorized,
    // Answering from content is reproduction of content.
    aiAnswer: record.rag_ingestion_authorized && record.commercial_reuse_authorized,
    training: record.model_training_authorized,
    reproduce: record.rag_ingestion_authorized && record.commercial_reuse_authorized,
  };
}

/** Build the authority stub a retrieved passage carries. */
export function authorityFrom(
  record: SourceLicenceRecord,
  o: { authorityLevel: KnowledgeAuthority["authorityLevel"]; sourceTitle: string; contentHash: string; sourceUrl?: string },
): KnowledgeAuthority {
  return {
    id: `${record.source_id}:${o.contentHash.slice(0, 8)}`,
    jurisdiction: record.jurisdiction,
    authorityLevel: o.authorityLevel,
    issuingAuthority: record.owner,
    sourceTitle: o.sourceTitle,
    ...(o.sourceUrl ? { sourceUrl: o.sourceUrl } : {}),
    contentHash: o.contentHash,
    licenceStatus: record.commercial_reuse_authorized ? "licensed" : "permission_required",
    allowedUses: allowedUsesFrom(record),
    confidence: "imported",
  };
}

/* ------------------------------------------------------------------ */
/* Composite use: the assistant's passage library                      */
/* ------------------------------------------------------------------ */

/**
 * The assistant's passage library does two licensable things to the same text, and a single
 * purpose describes neither completely:
 *
 *   it **stores and indexes** the reproduced text so it can be retrieved  → `rag_ingestion`
 *   it **returns that text to a person** using a paid product            → `commercial_redisplay`
 *
 * Those read different flags (`rag_ingestion_authorized`, `commercial_reuse_authorized`), so
 * clearing one says nothing about the other. Checking only redisplay — as the first version of
 * `assistant.addPassage` did — passes a source that may be shown but not stored; checking only
 * ingestion passes one that may be stored but not shown. Both are wrong, and neither failure is
 * visible from the row afterwards.
 *
 * This asks both questions and refuses on the first no. It redefines neither: each purpose keeps
 * the meaning `checkSourceGate` already gives it, and the refusal names which right was missing so
 * the answer is actionable rather than a flat denial.
 */
export type PassageUseDecision =
  | { allowed: true; assessmentId: string; sourceId: string; note: string }
  | { allowed: false; missing: readonly IngestionPurpose[]; code: GateRefusal; reason: string; conditions: readonly string[] };

export function checkAssistantPassageUse(sourceId: string): PassageUseDecision {
  const REQUIRED: readonly IngestionPurpose[] = ["rag_ingestion", "commercial_redisplay"];
  const decisions = REQUIRED.map((purpose) => ({ purpose, d: checkSourceGate(sourceId, purpose) }));
  const denied = decisions.filter((x) => !x.d.allowed);

  if (denied.length > 0) {
    const first = denied[0]!.d as Extract<GateDecision, { allowed: false }>;
    const missing = denied.map((x) => x.purpose);
    return {
      allowed: false,
      missing,
      code: first.code,
      // Both rights are named even when only one is missing: a reader should not have to infer
      // which of the two the library needs.
      reason: `The assistant's passage library needs both rag_ingestion (to store and index the text) and commercial_redisplay (to return it to a person). ${missing.join(" and ")} ${missing.length > 1 ? "are" : "is"} not authorized for ${sourceId}: ${first.reason}`,
      conditions: first.conditions,
    };
  }

  const record = licenceFor(sourceId)!;   // both decisions allowed, so a record exists
  return {
    allowed: true,
    assessmentId: record.assessment_id,
    sourceId: record.source_id,
    note: `rag_ingestion and commercial_redisplay both authorized by ${record.assessment_id}`,
  };
}
