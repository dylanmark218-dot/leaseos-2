/**
 * SPINE item 4, Commit B — dispatch readiness consumes the canonical route jurisdiction set.
 *
 * `routeJurisdictionReadiness` maps the set from Commit A onto readiness in the existing vocabulary:
 * a complete set adds no blocker; an incomplete or ambiguous set is `route_jurisdiction_unknown`,
 * classified with the other route unknowns (UNKNOWN / BLOCK / APPROVED_POLICY_ONLY). Its `version`
 * enters the eligibility fingerprint, built from the decision fields only, so evidence refs and
 * segment order never move it. No permit, no HOS, no emergency input.
 */
import { describe, expect, it } from "vitest";
import { aggregateRouteJurisdictions, type SegmentJurisdictionEvidence } from "./_core/routeJurisdiction";
import { routeJurisdictionReadiness } from "./_core/routeJurisdictionReadiness";
import { classifyBlocker } from "./_core/complianceFinding";
import { computeEligibilityFingerprint, type EligibilityFacts } from "./_core/dispatchAward";

const seg = (segmentId: string, province: string | null, o: Partial<SegmentJurisdictionEvidence> = {}): SegmentJurisdictionEvidence => ({
  segmentId, province, confidence: province ? "probable" : "unknown", sourceVerified: true, crossing: null, evidenceRefs: [`src:${segmentId}`], ...o,
});
const set = (...ev: SegmentJurisdictionEvidence[]) => aggregateRouteJurisdictions(ev);
const AT = new Date("2026-10-08T12:00:00Z");

describe("route jurisdiction → readiness", () => {
  it("a complete set (probable or confirmed) adds no blocker", () => {
    expect(routeJurisdictionReadiness(set(seg("s1", "AB"))).blocker).toBeNull();
    expect(routeJurisdictionReadiness(set(seg("s1", "AB"), seg("s2", "BC"))).blocker).toBeNull();
    expect(routeJurisdictionReadiness(set(seg("s1", "AB", { confidence: "confirmed" }))).blocker).toBeNull();
  });

  it("an incomplete set is route_jurisdiction_unknown — unknown, never a guess", () => {
    const { blocker } = routeJurisdictionReadiness(set(seg("s1", "AB"), seg("s2", null)));
    expect(blocker).toMatchObject({ code: "route_jurisdiction_unknown", severity: "unknown", subject: "route", overridable: true });
    expect(blocker!.label).toContain("1 of 2");
  });

  it("an invalid code and an empty route are incomplete too", () => {
    expect(routeJurisdictionReadiness(set(seg("s1", "CA-ZZ"))).blocker?.code).toBe("route_jurisdiction_unknown");
    expect(routeJurisdictionReadiness(set()).blocker?.code).toBe("route_jurisdiction_unknown");
  });

  it("an ambiguous set (conflicting evidence) is the same code, labelled as a conflict, never ready", () => {
    const { blocker } = routeJurisdictionReadiness(set(seg("s1", "AB"), seg("s1", "BC")));
    expect(blocker).toMatchObject({ code: "route_jurisdiction_unknown", severity: "unknown" });
    expect(blocker!.label).toMatch(/conflict/i);
  });

  it("is classified with the route unknowns: UNKNOWN / BLOCK / APPROVED_POLICY_ONLY", () => {
    const f = classifyBlocker(routeJurisdictionReadiness(set(seg("s1", null))).blocker!, AT);
    expect(f).toMatchObject({ domain: "route", result: "UNKNOWN", dispatchEffect: "BLOCK", overrideClass: "APPROVED_POLICY_ONLY" });
  });

  it("leaves communication_geometry_missing as it was: communications, WARN", () => {
    const f = classifyBlocker({ code: "communication_geometry_missing", label: "x", severity: "unknown", subject: "route", overridable: true, overrideAuthority: "manager" }, AT);
    expect(f).toMatchObject({ domain: "communications", dispatchEffect: "WARN" });
  });
});

describe("the fingerprint version", () => {
  const v = (...ev: SegmentJurisdictionEvidence[]) => routeJurisdictionReadiness(set(...ev)).version;

  it("AB-only and AB+BC give different versions", () => {
    expect(v(seg("s1", "AB"))).not.toBe(v(seg("s1", "AB"), seg("s2", "BC")));
  });
  it("segment order does not move it", () => {
    expect(v(seg("s1", "AB"), seg("s2", "BC"))).toBe(v(seg("s2", "BC"), seg("s1", "AB")));
  });
  it("new evidence refs alone do not move it (a source re-import must not churn checks)", () => {
    expect(v(seg("s1", "AB"))).toBe(v(seg("s1", "AB", { evidenceRefs: ["src:s1:run-2", "other"] })));
  });
  it("completeness moves it: the same known provinces with an unknown segment are a different answer", () => {
    expect(v(seg("s1", "AB"))).not.toBe(v(seg("s1", "AB"), seg("s2", null)));
  });
  it("is a stable hash string", () => {
    expect(v(seg("s1", "AB"))).toMatch(/^[0-9a-f]{64}$/);
  });

  it("moves the eligibility fingerprint, so a stale check is refused at award", () => {
    const facts = { routeJurisdictionVersion: v(seg("s1", "AB")) } as unknown as EligibilityFacts;
    const changed = { routeJurisdictionVersion: v(seg("s1", "AB"), seg("s2", "BC")) } as unknown as EligibilityFacts;
    expect(computeEligibilityFingerprint(facts)).not.toBe(computeEligibilityFingerprint(changed));
  });

  it("answers no permit, HOS or priority question", () => {
    const r = routeJurisdictionReadiness(set(seg("s1", "AB")));
    expect(Object.keys(r).sort()).toEqual(["blocker", "version"]);
  });
});
