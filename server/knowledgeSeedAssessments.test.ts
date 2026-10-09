/**
 * The 2026-10-08 licence assessments of the six Intelligence Engine seed sources.
 *
 * Each decision is pinned here so that a change to it is a visible, reviewed act: the federal
 * regulation authorized under the Reproduction of Federal Law Order (SI/97-5) for everything but
 * model training, with the Order's two conditions carried as obligations; the two Alberta pages
 * and three AER items held at linking and metadata until written permission arrives.
 */
import { describe, expect, it } from "vitest";
import {
  AB_511, AB_TEC_CARRIER_REQUIREMENTS, AB_TEC_COMMERCIAL_CARRIERS, AER_DIRECTIVE_047, AER_DIRECTIVE_058, AER_ST107,
  CA_SOR_2005_313, authorizeCommercialUse, checkAssistantPassageUse, checkSourceGate, licenceFor, registeredSources,
  reproductionNoticeFor, type IngestionPurpose, type SourceLicenceRecord,
} from "./_core/knowledge/sourceGate";
import { SEED_CATALOGUE } from "./_core/knowledge/sourceCatalogue";

const BLOCKED = [AB_TEC_COMMERCIAL_CARRIERS, AB_TEC_CARRIER_REQUIREMENTS, AER_DIRECTIVE_047, AER_DIRECTIVE_058, AER_ST107];
const allowed = (id: string, p: IngestionPurpose) => checkSourceGate(id, p).allowed;

describe("the federal HOS regulation, under SI/97-5", () => {
  const ID = CA_SOR_2005_313.source_id;

  it("grants exactly what authorizeCommercialUse grants for a permission scoped to these four uses — the literal cannot grant more", () => {
    const base: SourceLicenceRecord = {
      ...CA_SOR_2005_313, status: "link_and_metadata_only", permission_document_id: null,
      commercial_reuse_authorized: false, rag_ingestion_authorized: false, api_production_authorized: false,
      model_training_authorized: false, linking_authorized: false, metadata_only_authorized: false,
    };
    const granted = authorizeCommercialUse(base, {
      documentId: "SI/97-5", scope: ["link_only", "metadata_only", "rag_ingestion", "commercial_redisplay"], recordedByUserId: 1,
    });
    expect(granted.authorized).toBe(true);
    if (granted.authorized) expect(granted.record).toEqual(CA_SOR_2005_313);
  });

  it("permits linking, metadata, storing text for answers, and showing it in the paid product", () => {
    for (const p of ["link_only", "metadata_only", "rag_ingestion", "commercial_redisplay"] as const) expect(allowed(ID, p), p).toBe(true);
    expect(checkAssistantPassageUse(ID)).toMatchObject({ allowed: true, assessmentId: "LIC-CA-SOR-2005-313-2026-10-08" });
  });

  it("does not permit model training — the Order licenses reproduction, and training is a different act", () => {
    expect(CA_SOR_2005_313.model_training_authorized).toBe(false);
    expect(checkSourceGate(ID, "model_training")).toMatchObject({ allowed: false, code: "COMMERCIAL_USE_UNAUTHORIZED" });
    expect(CA_SOR_2005_313.conditions_to_unblock.join(" ")).toMatch(/Model training/);
  });

  it("does not permit API production use — nothing about an HTML regulation page is an API grant", () => {
    expect(allowed(ID, "api_production")).toBe(false);
  });

  it("quotes the Order rather than paraphrasing it, and names it as the permission document", () => {
    expect(CA_SOR_2005_313.permission_document_id).toBe("SI/97-5");
    expect(CA_SOR_2005_313.reasons[0]).toMatch(/"Anyone may, without charge or request for permission, reproduce enactments/);
    expect(CA_SOR_2005_313.reasons[0]).toMatch(/not represented as an official version\."$/);
    expect(CA_SOR_2005_313.sources).toContain("https://laws-lois.justice.gc.ca/eng/regulations/SI-97-5/page-1.html");
  });

  it("carries both of the Order's conditions as obligations, and the label reaches the passage surface", () => {
    expect(CA_SOR_2005_313.obligations?.map((o) => o.code)).toEqual(["LABEL_UNOFFICIAL", "VERIFY_ACCURACY"]);
    const notice = reproductionNoticeFor(ID);
    expect(notice).toMatch(/This is not an official version\./);
    expect(notice).toContain("https://laws-lois.justice.gc.ca/eng/regulations/SOR-2005-313/");
    expect(CA_SOR_2005_313.obligations?.find((o) => o.code === "VERIFY_ACCURACY")?.text).toMatch(/verifySourceRevision/);
  });
});

describe("the Alberta pages and AER items, pending written permission", () => {
  it.each(BLOCKED.map((r) => [r.source_id, r] as const))("%s: linking and metadata only", (id, r) => {
    expect(r.status).toBe("blocked_pending_written_permission");
    expect(r.permission_document_id).toBeNull();
    expect(allowed(id, "link_only")).toBe(true);
    expect(allowed(id, "metadata_only")).toBe(true);
    for (const p of ["rag_ingestion", "commercial_redisplay", "model_training", "api_production"] as const) {
      expect(allowed(id, p), p).toBe(false);
    }
    expect(checkAssistantPassageUse(id).allowed).toBe(false);
    expect(reproductionNoticeFor(id)).toBeNull();
  });

  it("quotes each publisher's own commercial-reproduction term and names who to ask", () => {
    for (const r of [AB_TEC_COMMERCIAL_CARRIERS, AB_TEC_CARRIER_REQUIREMENTS]) {
      expect(r.reasons[0]).toMatch(/may not be copied and\/or distributed for commercial purposes without prior written permission from Communications and Public Engagement/);
      expect(r.reasons[0]).toMatch(/King's Printer permission for statutes and regulations does not apply/);
      expect(r.conditions_to_unblock[0]).toMatch(/Communications and Public Engagement/);
      expect(r.sources).toContain("https://www.alberta.ca/disclaimer");
    }
    for (const r of [AER_DIRECTIVE_047, AER_DIRECTIVE_058, AER_ST107]) {
      expect(r.reasons[0]).toMatch(/for the purposes of commercial redistribution is prohibited except with prior written permission of the AER/);
      expect(r.conditions_to_unblock[0]).toMatch(/media@aer\.ca/);
      expect(r.sources).toContain("https://www.aer.ca/node/2584");
    }
  });

  it("says change detection keeps no text, which is why fetching is within linking and metadata", () => {
    for (const r of BLOCKED) expect(r.reasons.join(" ")).toMatch(/stores only the hash, so no text is kept/);
  });
});

describe("the registry as a whole", () => {
  it("assesses every seed source, with matching names and jurisdictions", () => {
    for (const e of SEED_CATALOGUE) {
      const r = licenceFor(e.sourceId);
      expect(r, e.sourceId).not.toBeNull();
      expect(r!.jurisdiction).toBe(e.jurisdiction);
      expect(r!.source_name).toBe(e.sourceName);
    }
    expect(registeredSources()).toHaveLength(7);
  });

  it("leaves 511 Alberta exactly as it was assessed", () => {
    expect(licenceFor("gov-ab-511")).toBe(AB_511);
    expect(AB_511.status).toBe("blocked_pending_written_permission");
  });

  it("holds the invariants for every record: no commercial authority without a permission document, and SI/97-5 never without its label", () => {
    for (const id of registeredSources()) {
      const r = licenceFor(id)!;
      if (r.commercial_reuse_authorized || r.rag_ingestion_authorized) expect(r.permission_document_id, id).toBeTruthy();
      if (r.permission_document_id === "SI/97-5") expect(r.obligations?.some((o) => o.code === "LABEL_UNOFFICIAL"), id).toBe(true);
      expect(r.reasons.length, id).toBeGreaterThan(0);
      expect(r.sources.length, id).toBeGreaterThan(0);
    }
  });
});
