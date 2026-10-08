/**
 * Integration Checkpoint 2 — the source-profile vocabulary shared by server and client.
 *
 * The lists are the 0250 columns' enum values; `server/sourceProfile.db.test.ts` holds them equal to the
 * schema, so a value cannot be added in one place and not the other. The words a person reads are here too,
 * so the screen never renders an identifier.
 */

/** What the source is. A tank on a lease is the common case; a sump or a pit is a source too. */
export const SOURCE_KINDS = ["tank", "container", "vessel", "pit", "sump", "other"] as const;
export type SourceKind = (typeof SOURCE_KINDS)[number];

/** The things a profile records about a source, in the order the screen shows them. */
export const FACT_KEYS = ["material_name", "waste_stream_code", "sds_document", "tdg_status", "un_number", "proper_shipping_name", "dg_class", "packing_group"] as const;
export type FactKey = (typeof FACT_KEYS)[number];

/**
 * The regulatory facts: none of them is verified without a document behind it, in the service and in the
 * database (0250 CHECK). Placards and disposal authorizations are deliberately absent — LeaseOS does not
 * determine either, so there is no fact for either.
 */
export const REGULATORY_FACT_KEYS = ["sds_document", "tdg_status", "un_number", "proper_shipping_name", "dg_class", "packing_group"] as const satisfies readonly FactKey[];
export const isRegulatoryFact = (k: FactKey): boolean => (REGULATORY_FACT_KEYS as readonly string[]).includes(k);

/** Who asserted a fact. A machine-extracted value is a suggestion until a person verifies it. */
export const FACT_SOURCE_KINDS = ["client_supplied", "machine_extracted", "staff_recorded"] as const;
export type FactSourceKind = (typeof FACT_SOURCE_KINDS)[number];

export const FACT_CONFIDENCES = ["low", "medium", "high"] as const;
export const VERIFICATION_STATUSES = ["unverified", "verified", "rejected"] as const;
export type VerificationStatus = (typeof VERIFICATION_STATUSES)[number];
export const TDG_STATUSES = ["regulated", "not_regulated"] as const;
export const PACKING_GROUPS = ["I", "II", "III"] as const;

/**
 * Where a key stands once every fact about it is read:
 *   verified           a person verified the current value against its evidence;
 *   verified_expired   verified, but the document behind it has passed its expiry date;
 *   conflict           the current value and an open claim, or two open claims, disagree — a person decides;
 *   client_supplied    the client said it; nobody has verified it;
 *   staff_recorded     a member of staff recorded it; nobody has verified it;
 *   machine_suggested  only a machine reading supports it — a suggestion, not a fact;
 *   not_supplied       nothing is recorded.
 */
export const KEY_STATES = ["verified", "verified_expired", "conflict", "client_supplied", "staff_recorded", "machine_suggested", "not_supplied"] as const;
export type KeyState = (typeof KEY_STATES)[number];

export const SOURCE_KIND_LABEL: Record<SourceKind, string> = { tank: "Tank", container: "Container", vessel: "Vessel", pit: "Pit", sump: "Sump", other: "Other source" };
export const FACT_KEY_LABEL: Record<FactKey, string> = {
  material_name: "Material / product", waste_stream_code: "Waste stream", sds_document: "Safety data sheet (SDS)", tdg_status: "TDG status",
  un_number: "UN number", proper_shipping_name: "Proper shipping name", dg_class: "Dangerous-goods class", packing_group: "Packing group",
};
export const FACT_SOURCE_LABEL: Record<FactSourceKind, string> = { client_supplied: "Client-supplied", machine_extracted: "Machine suggestion", staff_recorded: "Staff-recorded" };
export const KEY_STATE_LABEL: Record<KeyState, string> = {
  verified: "Verified", verified_expired: "Verified — document expired", conflict: "Conflicting claims", client_supplied: "Client-supplied — not verified",
  staff_recorded: "Staff-recorded — not verified", machine_suggested: "Machine suggestion — not a fact", not_supplied: "Not supplied",
};
export const VERIFICATION_LABEL: Record<VerificationStatus, string> = { unverified: "Awaiting review", verified: "Verified", rejected: "Rejected" };
export const TDG_STATUS_LABEL: Record<(typeof TDG_STATUSES)[number], string> = { regulated: "Regulated dangerous goods", not_regulated: "Not regulated as dangerous goods" };
