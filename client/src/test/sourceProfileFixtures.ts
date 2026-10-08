/**
 * Fixtures for the source-profile view — shared by its jsdom suite and the accessibility suite, so both render
 * the same states. One profile carries every standing a key can have: verified, verified with an expired
 * document, client-supplied, staff-recorded, a machine suggestion, a conflict, and nothing supplied.
 */
import type { FactRow, ProfileDetail, SourceProfileRow, SourceProfilesViewProps } from "../pages/SourceProfilesView";

export const fact = (over: Partial<FactRow> & Pick<FactRow, "factRef" | "factKey" | "value">): FactRow => ({
  sourceKind: "client_supplied", suppliedByContactId: 41, suppliedByName: null, extractorRef: null, confidence: null,
  evidenceRecordId: null, evidenceSection: null, revisionLabel: null, revisionDate: null, effectiveFrom: null, expiresOn: null,
  recordedByUserId: 7, recordedAt: "2026-10-01T15:00:00Z", verificationStatus: "unverified", reviewedByUserId: null, reviewedAt: null, reviewNote: null,
  supersedesFactRef: null, supersededByFactRef: null, supersededAt: null, ...over,
});

/** A client's earlier UN number, corrected: it was superseded when the correction (SPF-UN) was verified, never itself reviewed. */
const unOld = fact({ factRef: "SPF-UN0", factKey: "un_number", value: "UN1268", suppliedByContactId: null, suppliedByName: "Pat Field (phone)", supersededByFactRef: "SPF-UN", supersededAt: "2026-10-02T16:00:00Z" });
const un = fact({ factRef: "SPF-UN", factKey: "un_number", value: "UN1267", supersedesFactRef: "SPF-UN0", evidenceRecordId: 301, evidenceSection: "SDS §14", revisionLabel: "Rev 4", revisionDate: "2026-02-01", verificationStatus: "verified", reviewedByUserId: 9, reviewedAt: "2026-10-02T16:00:00Z", reviewNote: "UN1267 in SDS rev 4 §14 matches" });
const sds = fact({ factRef: "SPF-SDS", factKey: "sds_document", value: "Crude oil SDS", sourceKind: "staff_recorded", suppliedByContactId: null, evidenceRecordId: 300, revisionLabel: "Rev 2", effectiveFrom: "2019-01-01", expiresOn: "2022-01-01", verificationStatus: "verified", reviewedByUserId: 9, reviewedAt: "2026-10-02T16:00:00Z", reviewNote: "genuine, but past its date" });
const material = fact({ factRef: "SPF-MAT", factKey: "material_name", value: "Crude oil emulsion" });
const waste = fact({ factRef: "SPF-WST", factKey: "waste_stream_code", value: "oily_water_emulsion", sourceKind: "staff_recorded", suppliedByContactId: null });
const cls = fact({ factRef: "SPF-CLS", factKey: "dg_class", value: "3", sourceKind: "machine_extracted", suppliedByContactId: null, extractorRef: "ocr:sds-v1", confidence: "high", evidenceRecordId: 301, evidenceSection: "SDS §14" });
/** The client, by phone, correcting the machine's reading: both stay open, a conflict, until a person verifies one. */
const pgA = fact({ factRef: "SPF-PG2", factKey: "packing_group", value: "I", suppliedByContactId: null, suppliedByName: "Pat Field (phone)", supersedesFactRef: "SPF-PG3" });
const pgB = fact({ factRef: "SPF-PG3", factKey: "packing_group", value: "III", sourceKind: "machine_extracted", suppliedByContactId: null, extractorRef: "ocr:sds-v1", confidence: "low", evidenceRecordId: 301 });

export const profileDetail = (over: Partial<ProfileDetail> = {}): ProfileDetail => ({
  profileRef: "SRC-TANK3", sourceKind: "tank", label: "Tank 3 — crude emulsion", clientIdentifier: "T-3", createdAt: "2026-10-01T14:00:00Z",
  customer: { accountRef: "CUST-1", name: "Northline Energy", customerNumber: "CN-000014" },
  site: { kind: "location", id: 12, label: "North Ridge 102 (04-12-034-05W5)" },
  contacts: [{ id: 41, displayName: "Pat Field" }], suppliers: [{ id: 41, displayName: "Pat Field", status: "active" }], asOf: "2026-10-08",
  resolved: [
    { factKey: "material_name", state: "client_supplied", current: null, open: [material] },
    { factKey: "waste_stream_code", state: "staff_recorded", current: null, open: [waste] },
    { factKey: "sds_document", state: "verified_expired", current: sds, open: [] },
    { factKey: "tdg_status", state: "not_supplied", current: null, open: [] },
    { factKey: "un_number", state: "verified", current: un, open: [] },
    { factKey: "proper_shipping_name", state: "not_supplied", current: null, open: [] },
    { factKey: "dg_class", state: "machine_suggested", current: null, open: [cls] },
    { factKey: "packing_group", state: "conflict", current: null, open: [pgA, pgB] },
  ],
  history: [pgA, pgB, cls, waste, material, un, unOld, sds],
  ...over,
});

export const profileRow = (over: Partial<SourceProfileRow> = {}): SourceProfileRow => ({
  profileRef: "SRC-TANK3", sourceKind: "tank", label: "Tank 3 — crude emulsion", clientIdentifier: "T-3", customer: { accountRef: "CUST-1", name: "Northline Energy" },
  site: { kind: "location", id: 12, label: "North Ridge 102 (04-12-034-05W5)" }, summary: { verified: 1, awaitingReview: 5, conflicts: 1, expired: 1 }, ...over,
});

const noop = () => {};
export const sourceProfileProps = (over: Partial<SourceProfilesViewProps> = {}): SourceProfilesViewProps => ({
  offline: false,
  list: { kind: "loaded", data: [profileRow(), profileRow({ profileRef: "SRC-PIT", sourceKind: "pit", label: "Flare pit", clientIdentifier: null, summary: { verified: 0, awaitingReview: 0, conflicts: 0, expired: 0 } })] },
  selected: "SRC-TANK3", onSelect: noop, profile: { kind: "loaded", data: profileDetail() },
  customers: [{ value: "CUST-1", label: "Northline Energy" }], locations: [{ value: "12", label: "North Ridge 102 (04-12-034-05W5)" }], facilities: [{ value: "5", label: "Battery 7" }],
  truncated: false, customerFilter: "", onCustomerFilter: noop, filterCustomers: [{ accountRef: "CUST-1", name: "Northline Energy", archived: false }, { accountRef: "CUST-9", name: "Zeta Energy", archived: true }],
  canWrite: true, canVerify: true, canChooseCustomer: true,
  onCreate: noop, creating: false, onRecord: noop, recording: false, onCapture: noop, captureRuntime: false, draftOwner: 7, onReview: noop, reviewing: false,
  ...over,
});
