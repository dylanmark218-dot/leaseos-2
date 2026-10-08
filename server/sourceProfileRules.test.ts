/**
 * Integration Checkpoint 2 — the source profile's rules (`_core/sourceProfile.ts`), without a database.
 *
 * The rules check shape against what the repository already knows and otherwise take a value as said; they
 * never look a UN number up, choose a class, or compute a placard. Provenance is required and exclusive, a
 * review is a second person's, and a key resolves by who said what — a machine reading never reads as a fact.
 */
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { normalizeFactValue, recordRefusal, resolveProfile, reviewRefusal, supersessionRefusal, type FactFacts } from "./_core/sourceProfile";
import { FACT_KEYS, REGULATORY_FACT_KEYS } from "../shared/sourceProfileVocabulary";
import { TDG_CLASS_KNOWLEDGE } from "./_core/complianceSecretary";

const ok = (k: Parameters<typeof normalizeFactValue>[0], raw: string) => { const n = normalizeFactValue(k, raw); return n.ok ? n.value : `!${n.reason}`; };

describe("values are checked for shape and stored as printed, never looked up", () => {
  it("writes a UN number as UN and four digits, and refuses anything else", () => {
    expect([ok("un_number", "1267"), ok("un_number", "un 1267"), ok("un_number", "UN1267")]).toEqual(["UN1267", "UN1267", "UN1267"]);
    for (const bad of ["12670", "UN12", "NA1993", "UN-1267", ""]) expect(ok("un_number", bad)).toMatch(/^!/);
  });

  it("accepts exactly the TDG classes the repository already knows, and Class 1's divisions and real compatibility groups", () => {
    for (const k of TDG_CLASS_KNOWLEDGE) expect(ok("dg_class", k.classCode)).toBe(k.classCode);
    expect([ok("dg_class", "Class 3"), ok("dg_class", " 6.1 "), ok("dg_class", "1.4s"), ok("dg_class", "1.1D")]).toEqual(["3", "6.1", "1.4S", "1.1D"]);
    // I, M, O, P, Q and R are not compatibility groups; a group follows a division.
    for (const bad of ["6", "2.4", "10", "3A", "1.7", "corrosive", "1.4Q", "1.3I", "1S", "6.1S"]) expect(ok("dg_class", bad), bad).toMatch(/^!/);
  });

  it("keeps a subsidiary class with the primary one, each part checked, in one canonical form", () => {
    expect([ok("dg_class", "3 (6.1)"), ok("dg_class", "Class 3(6.1)"), ok("dg_class", "3 (6.1, 8)"), ok("dg_class", "2.1 (2.3)")]).toEqual(["3 (6.1)", "3 (6.1)", "3 (6.1, 8)", "2.1 (2.3)"]);
    for (const bad of ["3 (6)", "3 (3)", "3 (6.1, 6.1)", "3 (1.4S)", "3 (", "(6.1)", "3 (6.1) (8)"]) expect(ok("dg_class", bad), bad).toMatch(/^!/);
  });

  it("writes a packing group in Roman numerals, and checks TDG status and waste streams against their lists", () => {
    expect([ok("packing_group", "pg ii"), ok("packing_group", "3"), ok("packing_group", "I")]).toEqual(["II", "III", "I"]);
    expect(ok("packing_group", "IV")).toMatch(/^!/);
    expect([ok("tdg_status", "regulated"), ok("tdg_status", "not_regulated")]).toEqual(["regulated", "not_regulated"]);
    expect(ok("tdg_status", "exempt")).toMatch(/^!/);
    expect(ok("waste_stream_code", "produced_water")).toBe("produced_water");
    expect(ok("waste_stream_code", "Produced Water")).toMatch(/^!/);
    expect(ok("material_name", "  Produced \n water ")).toBe("Produced water");
    expect(ok("proper_shipping_name", "x")).toMatch(/^!/);
  });

  it("has no fact for a placard or a disposal authorization, and no code that would produce one", () => {
    expect(FACT_KEYS as readonly string[]).not.toContain("placard");
    expect(FACT_KEYS.some(k => /placard|disposal|authori[sz]ation/.test(k))).toBe(false);
    const rules = readFileSync("server/_core/sourceProfile.ts", "utf8").replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");
    expect(rules).not.toMatch(/placard|ergGuide|SCHEDULE_1|unNumberFor|classFor/i);
    expect([...REGULATORY_FACT_KEYS].sort()).toEqual(["dg_class", "packing_group", "proper_shipping_name", "sds_document", "tdg_status", "un_number"]);
  });
});

describe("provenance is required and exclusive", () => {
  const base = { factKey: "un_number" as const, value: "UN1267" };
  it("names who at the client said a client-supplied fact, and nobody else names a supplier", () => {
    expect(recordRefusal({ ...base, sourceKind: "client_supplied" })?.code).toBe("CLIENT_UNNAMED");
    expect(recordRefusal({ ...base, sourceKind: "client_supplied", suppliedByName: "   " })?.code).toBe("CLIENT_UNNAMED");
    expect(recordRefusal({ ...base, sourceKind: "client_supplied", suppliedByContactId: 4 })).toBeNull();
    expect(recordRefusal({ ...base, sourceKind: "client_supplied", suppliedByName: "Pat" })).toBeNull();
    expect(recordRefusal({ ...base, sourceKind: "staff_recorded", suppliedByContactId: 4 })?.code).toBe("SUPPLIER_MISMATCH");
  });

  it("admits a machine reading only with its document, extractor and confidence, and never as a correction", () => {
    const m = { ...base, sourceKind: "machine_extracted" as const, extractorRef: "ocr:sds-v1", confidence: "medium" as const, evidenceRecordId: 9 };
    expect(recordRefusal(m)).toBeNull();
    for (const missing of [{ evidenceRecordId: null }, { extractorRef: null }, { extractorRef: " " }, { confidence: null }]) {
      expect(recordRefusal({ ...m, ...missing })?.code, JSON.stringify(missing)).toBe("MACHINE_UNTRACEABLE");
    }
    expect(recordRefusal({ ...m, supersedes: true })?.code).toBe("MACHINE_CANNOT_SUPERSEDE");
    expect(recordRefusal({ ...base, sourceKind: "staff_recorded", extractorRef: "ocr" })?.code).toBe("EXTRACTOR_MISMATCH");
  });

  it("refuses an SDS without its document, an impossible date and an expiry before it takes effect", () => {
    expect(recordRefusal({ factKey: "sds_document", value: "Produced water SDS", sourceKind: "staff_recorded" })?.code).toBe("SDS_WITHOUT_DOCUMENT");
    expect(recordRefusal({ ...base, sourceKind: "staff_recorded", expiresOn: "2026-02-30" })?.code).toBe("DATE_INVALID");
    expect(recordRefusal({ ...base, sourceKind: "staff_recorded", effectiveFrom: "2026-05-01", expiresOn: "2026-04-30" })?.code).toBe("DATES_INVERTED");
    expect(recordRefusal({ ...base, value: "1267x", sourceKind: "staff_recorded" })?.code).toBe("VALUE_INVALID");
  });
});

const fact = (o: Partial<FactFacts> & { id: number }): FactFacts => ({ factKey: "un_number", value: "UN1267", sourceKind: "client_supplied", verificationStatus: "unverified", recordedByUserId: 1, evidenceRecordId: 5, effectiveFrom: null, expiresOn: null, supersededAt: null, ...o });
const TODAY = "2026-10-08";
/** Any moment will do: only whether a fact was superseded is read, never when. The file reads no real clock. */
const SUPERSEDED_AT = new Date("2026-10-01T12:00:00Z");

describe("a review is a second person's, once, against a document", () => {
  it("refuses the recorder, a reviewed fact, a superseded one, and a regulatory verification with no document", () => {
    expect(reviewRefusal(fact({ id: 1 }), 1, "verified", TODAY)?.code).toBe("SELF_REVIEW");
    expect(reviewRefusal(fact({ id: 1 }), 2, "verified", TODAY)).toBeNull();
    expect(reviewRefusal(fact({ id: 1, verificationStatus: "rejected" }), 2, "verified", TODAY)?.code).toBe("ALREADY_REVIEWED");
    expect(reviewRefusal(fact({ id: 1, supersededAt: SUPERSEDED_AT }), 2, "rejected", TODAY)?.code).toBe("SUPERSEDED");
    for (const k of REGULATORY_FACT_KEYS) expect(reviewRefusal(fact({ id: 1, factKey: k, evidenceRecordId: null }), 2, "verified", TODAY)?.code, k).toBe("EVIDENCE_REQUIRED");
    // Rejecting needs no document, and a material name is verified on a person's word.
    expect(reviewRefusal(fact({ id: 1, evidenceRecordId: null }), 2, "rejected", TODAY)).toBeNull();
    expect(reviewRefusal(fact({ id: 1, factKey: "material_name", evidenceRecordId: null }), 2, "verified", TODAY)).toBeNull();
  });

  it("does not verify a revision before the day it takes effect, and lets it be rejected at any time", () => {
    expect(reviewRefusal(fact({ id: 1, effectiveFrom: "2026-10-09" }), 2, "verified", TODAY)?.code).toBe("NOT_YET_EFFECTIVE");
    expect(reviewRefusal(fact({ id: 1, effectiveFrom: TODAY }), 2, "verified", TODAY)).toBeNull();
    expect(reviewRefusal(fact({ id: 1, effectiveFrom: "2026-10-09" }), 2, "rejected", TODAY)).toBeNull();
  });

  it("corrects only an open claim about the same thing on the same source", () => {
    const target = { sourceProfileId: 7, factKey: "un_number" as const, verificationStatus: "unverified" as const, supersededAt: null };
    expect(supersessionRefusal(target, 7, "un_number")).toBeNull();
    expect(supersessionRefusal(target, 8, "un_number")?.code).toBe("SUPERSEDES_OTHER");
    expect(supersessionRefusal(target, 7, "dg_class")?.code).toBe("SUPERSEDES_OTHER");
    expect(supersessionRefusal({ ...target, verificationStatus: "verified" }, 7, "un_number")?.code).toBe("SUPERSEDES_REVIEWED");
    expect(supersessionRefusal({ ...target, supersededAt: SUPERSEDED_AT }, 7, "un_number")?.code).toBe("ALREADY_SUPERSEDED");
  });
});

describe("a key resolves by who said what — a machine reading never reads as a fact", () => {
  const stateOf = (facts: FactFacts[], asOf = "2026-10-08") => resolveProfile(facts, asOf).find(k => k.factKey === "un_number")!;
  it("says not supplied, then by the strongest unverified source, then verified", () => {
    expect(stateOf([]).state).toBe("not_supplied");
    expect(stateOf([fact({ id: 1, sourceKind: "machine_extracted" })]).state).toBe("machine_suggested");
    expect(stateOf([fact({ id: 1, sourceKind: "machine_extracted" }), fact({ id: 2, sourceKind: "staff_recorded" })]).state).toBe("staff_recorded");
    expect(stateOf([fact({ id: 1, sourceKind: "machine_extracted" }), fact({ id: 2, sourceKind: "client_supplied" })]).state).toBe("client_supplied");
    const v = stateOf([fact({ id: 1, verificationStatus: "verified" }), fact({ id: 2, sourceKind: "machine_extracted" })]);
    expect(v).toMatchObject({ state: "verified", current: { id: 1 }, open: [{ id: 2 }] });
  });

  it("calls any disagreement a conflict, ignores what was rejected or superseded, and marks an expired document", () => {
    expect(stateOf([fact({ id: 1, verificationStatus: "verified" }), fact({ id: 2, value: "UN1268", sourceKind: "machine_extracted" })]).state).toBe("conflict");
    expect(stateOf([fact({ id: 1 }), fact({ id: 2, value: "UN1268" })]).state).toBe("conflict");
    expect(stateOf([fact({ id: 1 }), fact({ id: 2, value: "UN1268", verificationStatus: "rejected" })]).state).toBe("client_supplied");
    expect(stateOf([fact({ id: 1, verificationStatus: "verified", supersededAt: SUPERSEDED_AT }), fact({ id: 2, value: "UN1268", verificationStatus: "verified" })])).toMatchObject({ state: "verified", current: { id: 2 } });
    expect(stateOf([fact({ id: 1, verificationStatus: "verified", expiresOn: "2026-10-07" })]).state).toBe("verified_expired");
    expect(stateOf([fact({ id: 1, verificationStatus: "verified", expiresOn: "2026-10-08" })]).state).toBe("verified");
  });

  it("answers every key, in the screen's order", () => {
    expect(resolveProfile([], "2026-10-08").map(k => k.factKey)).toEqual([...FACT_KEYS]);
  });
});
