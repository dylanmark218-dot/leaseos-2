/**
 * SPINE item 4a, Commit A — what jurisdictions does this route traverse? One answer, as a SET.
 *
 * `aggregateRouteJurisdictions` turns per-segment jurisdiction evidence (from the one route-geography
 * resolver, which asks `decideJurisdiction` per segment) into a canonical, deterministically ordered set
 * with confidence, completeness and evidence. It answers geography only: no database, no permission,
 * no permit, no HOS. Unknown stays unknown; a dataset tag never becomes route certainty.
 */
import { describe, expect, it } from "vitest";
import { aggregateRouteJurisdictions, canonicalJurisdiction, type SegmentJurisdictionEvidence } from "./_core/routeJurisdiction";

const seg = (segmentId: string, province: string | null, o: Partial<SegmentJurisdictionEvidence> = {}): SegmentJurisdictionEvidence => ({
  segmentId, province, confidence: province ? "probable" : "unknown", sourceVerified: true, crossing: null, evidenceRefs: [`src:${segmentId}`], ...o,
});

describe("code normalization — one canonical value, nothing invented", () => {
  it("AB and CA-AB are the same jurisdiction; case and spacing do not matter", () => {
    for (const raw of ["AB", "CA-AB", " ca-ab ", "ab"]) expect(canonicalJurisdiction(raw), raw).toBe("AB");
    expect(canonicalJurisdiction("CA-BC")).toBe("BC");
    expect(canonicalJurisdiction("NU")).toBe("NU");
  });
  it("an invalid or unsupported code is unknown — never Alberta", () => {
    for (const raw of [null, undefined, "", "CA-ZZ", "ZZ", "Alberta", "CA", "US-MT", "CA-AB-X"]) expect(canonicalJurisdiction(raw), String(raw)).toBeNull();
  });
});

describe("the route jurisdiction set", () => {
  it("one jurisdiction: verified AB evidence only → [AB], complete, at the evidence's confidence", () => {
    const r = aggregateRouteJurisdictions([seg("s1", "AB"), seg("s2", "CA-AB")]);
    expect(r).toMatchObject({ jurisdictions: ["AB"], complete: true, confidence: "probable", unknownSegments: [], conflictingSegments: [] });
    expect(aggregateRouteJurisdictions([seg("s1", "AB", { confidence: "confirmed" })]).confidence).toBe("confirmed");
  });
  it("two jurisdictions: AB + BC segments → [AB, BC], whatever the order", () => {
    expect(aggregateRouteJurisdictions([seg("s1", "AB"), seg("s2", "BC")]).jurisdictions).toEqual(["AB", "BC"]);
    expect(aggregateRouteJurisdictions([seg("s2", "BC"), seg("s1", "AB")]).jurisdictions).toEqual(["AB", "BC"]);
  });
  it("a third crossed jurisdiction is kept — the set is not collapsed to its endpoints", () => {
    const r = aggregateRouteJurisdictions([seg("s1", "AB"), seg("s2", "SK"), seg("s3", "MB")]);
    expect(r.jurisdictions).toEqual(["AB", "MB", "SK"]);
    expect(r.jurisdictions).toHaveLength(3);
  });
  it("duplicate evidence counts once", () => {
    expect(aggregateRouteJurisdictions([seg("s1", "AB"), seg("s2", "AB"), seg("s3", "CA-AB")]).jurisdictions).toEqual(["AB"]);
  });
  it("a known AB segment plus an unknown segment is NOT an AB-only route: incomplete, unknown overall", () => {
    const r = aggregateRouteJurisdictions([seg("s1", "AB"), seg("s2", null)]);
    expect(r.jurisdictions).toEqual(["AB"]);           // what is known is reported…
    expect(r.complete).toBe(false);                    // …and that it is not the whole route
    expect(r.confidence).toBe("unknown");
    expect(r.unknownSegments).toEqual(["s2"]);
  });
  it("conflicting evidence for the same segment is ambiguous, and neither candidate is asserted", () => {
    const r = aggregateRouteJurisdictions([seg("s1", "AB"), seg("s1", "BC"), seg("s2", "AB")]);
    expect(r.confidence).toBe("ambiguous");
    expect(r.complete).toBe(false);
    expect(r.conflictingSegments).toEqual([{ segmentId: "s1", candidates: ["AB", "BC"] }]);
    expect(r.jurisdictions).toEqual(["AB"]);            // from s2 only
  });
  it("a segment that itself crosses a boundary contributes both sides, ambiguously", () => {
    const r = aggregateRouteJurisdictions([seg("s1", null, { confidence: "ambiguous", crossing: { fromProvince: "AB", toProvince: "BC" } })]);
    expect(r.jurisdictions).toEqual(["AB", "BC"]);
    expect(r.confidence).toBe("ambiguous");
  });
  it("a crossing segment reports every candidate beyond its legacy first and last endpoints", () => {
    const r = aggregateRouteJurisdictions([seg("s1", null, {
      confidence: "ambiguous",
      crossing: { fromProvince: "AB", toProvince: "BC" },
      jurisdictionCandidates: ["AB", "BC", "MB"],
    })]);
    expect(r.jurisdictions).toEqual(["AB", "BC", "MB"]);
    expect(r.confidence).toBe("ambiguous");
  });
  it("an unverified source hint never yields confirmed", () => {
    const r = aggregateRouteJurisdictions([seg("s1", "AB", { confidence: "confirmed", sourceVerified: false })]);
    expect(r.confidence).toBe("probable");
  });
  it("an invalid code is rejected evidence — unknown, never Alberta", () => {
    const r = aggregateRouteJurisdictions([seg("s1", "CA-ZZ")]);
    expect(r.jurisdictions).toEqual([]);
    expect(r.complete).toBe(false);
    expect(r.confidence).toBe("unknown");
    expect(r.rejectedCodes).toEqual([{ segmentId: "s1", code: "CA-ZZ" }]);
  });
  it("no route geography at all is unknown, never a guess", () => {
    expect(aggregateRouteJurisdictions([])).toMatchObject({ jurisdictions: [], complete: false, confidence: "unknown" });
  });
  it("is deterministic: every permutation of the evidence gives the identical result", () => {
    const ev = [seg("s3", "MB"), seg("s1", "AB"), seg("s2", null), seg("s4", "SK"), seg("s1", "CA-AB")];
    const baseline = JSON.stringify(aggregateRouteJurisdictions(ev));
    const perms = [[...ev].reverse(), [ev[2]!, ev[0]!, ev[4]!, ev[1]!, ev[3]!], [ev[4]!, ev[3]!, ev[2]!, ev[1]!, ev[0]!]];
    for (const p of perms) expect(JSON.stringify(aggregateRouteJurisdictions(p))).toBe(baseline);
  });
  it("answers geography only — no permission, permit, HOS or authorization field", () => {
    const r = aggregateRouteJurisdictions([seg("s1", "AB")]);
    for (const k of ["authorized", "authorizationEligible", "permit", "permitRequired", "hos", "allowed", "ready"]) expect(r).not.toHaveProperty(k);
  });
});
