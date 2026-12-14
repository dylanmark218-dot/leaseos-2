/**
 * v22.20 — what it takes to say `confirmed`.
 *
 * The polygons here are synthetic squares invented for the test. No real
 * provincial boundary is asserted anywhere in this file, and none is seeded in
 * the product: the resolver is the mechanism, and a real layer is a thing a
 * person has to load and a second person has to verify.
 */
import { describe, expect, it } from "vitest";
import { decideJurisdiction, pointInRing, provinceAt, type BoundaryPolygon } from "./_core/jurisdiction";

/** A square, labelled as the fiction it is. */
const square = (province: string, west: number, east: number, south: number, north: number, o: Partial<BoundaryPolygon> = {}): BoundaryPolygon => ({
  province,
  rings: [[[west, south], [east, south], [east, north], [west, north], [west, south]]],
  ringsAreOuter: true,
  sourceKey: "test_fixture",
  sourceCitation: "synthetic test polygon — not a real boundary",
  verificationStatus: "verified",
  ...o,
});

// Two squares meeting at -114.0. Nothing here claims to be Alberta or BC.
const EAST = square("AB", -114.0, -110.0, 49.0, 60.0);
const WEST = square("BC", -120.0, -114.0, 49.0, 60.0);

describe("point in polygon", () => {
  it("finds a point inside, outside, and reports the containing province", () => {
    const ring = EAST.rings[0];
    expect(pointInRing([-112.0, 53.0], ring)).toBe(true);
    expect(pointInRing([-118.0, 53.0], ring)).toBe(false);
    expect(provinceAt([-112.0, 53.0], [EAST, WEST])).toBe("AB");
    expect(provinceAt([-118.0, 53.0], [EAST, WEST])).toBe("BC");
    expect(provinceAt([-100.0, 53.0], [EAST, WEST])).toBeNull();
  });
});

describe("confirmed is reachable, and only from a verified layer", () => {
  it("confirms a road that lies wholly inside one polygon, and says it may authorize", () => {
    const d = decideJurisdiction({ path: [[-112.5, 53.0], [-112.0, 53.4]], boundaries: [EAST, WEST] });
    expect(d).toMatchObject({ province: "AB", confidence: "confirmed", authorizationEligible: true, reason: "wholly_inside" });
    expect(d.evidence[0]).toContain("verified boundary layer");
  });

  it("refuses to confirm from a layer nobody has verified, and falls back to probable at most", () => {
    const unverified = [square("AB", -114.0, -110.0, 49.0, 60.0, { verificationStatus: "unverified" })];
    const d = decideJurisdiction({ path: [[-112.5, 53.0]], boundaries: unverified, fallbackProvince: "AB" });
    expect(d).toMatchObject({ confidence: "probable", authorizationEligible: false, reason: "layer_unverified" });
    expect(d.evidence[0]).toContain("evidence, not proof");
  });

  it("changes no answer at all when no layer is loaded — installing this is not a behaviour change", () => {
    expect(decideJurisdiction({ path: [[-112.5, 53.0]], boundaries: [], fallbackProvince: "AB" }))
      .toMatchObject({ province: "AB", confidence: "probable", authorizationEligible: false, reason: "no_boundary_layer" });
    expect(decideJurisdiction({ path: [[-112.5, 53.0]], boundaries: [] }))
      .toMatchObject({ province: null, confidence: "unknown", authorizationEligible: false });
  });
});

describe("a crossing is ambiguous, and names both sides", () => {
  it("detects a road spanning two polygons and refuses to pick the province of either end", () => {
    const d = decideJurisdiction({ path: [[-112.0, 53.0], [-116.0, 53.0]], boundaries: [EAST, WEST] });
    expect(d).toMatchObject({ province: null, confidence: "ambiguous", authorizationEligible: false, reason: "boundary_crossing" });
    expect(d.crossing).toMatchObject({ detected: true, fromProvince: "AB", toProvince: "BC" });
    expect(d.evidence[0]).toContain("crossing time is not established");
  });

  it("reports every jurisdiction on a route crossing three polygons while keeping the legacy endpoints", () => {
    // Synthetic adjacent polygons only; these are not real provincial boundaries.
    const MB = square("MB", -124, -120, 49, 60);
    const path: [number, number][] = [[-110.5, 53], [-123.5, 53]];
    const decision = decideJurisdiction({ path, boundaries: [EAST, WEST, MB] });
    expect(decision.jurisdictionCandidates).toEqual(["AB", "BC", "MB"]);
    expect(decision.crossing).toEqual({ detected: true, fromProvince: "AB", toProvince: "MB" });
    expect(decision).toMatchObject({ province: null, confidence: "ambiguous", authorizationEligible: false });
  });

  it("catches a crossing whose two endpoints sit in the same polygon", () => {
    // Out of AB, across the line, and back — both ends in AB, the middle in BC.
    // Vertex sampling alone would have called this wholly inside AB.
    const outAndBack: [number, number][] = [[-113.0, 53.0], [-115.0, 53.0], [-113.0, 53.2]];
    expect(decideJurisdiction({ path: outAndBack, boundaries: [EAST, WEST] }).confidence).toBe("ambiguous");
  });

  it("finds a third-province crossing between endpoints and the old edge midpoint", () => {
    const AB_WITH_A_GAP: BoundaryPolygon = {
      ...EAST,
      // Two AB outer rings leave a narrow gap containing the synthetic BC polygon.
      rings: [
        [[-114, 49], [-113.3, 49], [-113.3, 60], [-114, 60], [-114, 49]],
        [[-113.1, 49], [-110, 49], [-110, 60], [-113.1, 60], [-113.1, 49]],
      ],
    };
    const BC_IN_GAP = square("BC", -113.3, -113.1, 49, 60);
    const path: [number, number][] = [[-113.8, 53], [-112, 53]];
    // Both ends and the single midpoint used by the old resolver are in AB.
    const oldSamples: [number, number][] = [path[0]!, path[1]!, [-112.9, 53]];
    expect(oldSamples.map(p => provinceAt(p, [AB_WITH_A_GAP, BC_IN_GAP])))
      .toEqual(["AB", "AB", "AB"]);
    const decision = decideJurisdiction({ path, boundaries: [AB_WITH_A_GAP, BC_IN_GAP] });
    expect(decision).toMatchObject({
      province: null,
      confidence: "ambiguous",
      authorizationEligible: false,
      reason: "boundary_crossing",
      crossing: { detected: true, fromProvince: "AB", toProvince: "BC" },
    });
  });

  it("does not let polygon input order hide overlapping verified jurisdictions", () => {
    const BC_OVERLAP = square("BC", -113.25, -112.9, 49, 60);
    const path: [number, number][] = [[-113.8, 53], [-112.4, 53]];
    const oldSamples: [number, number][] = [path[0]!, path[1]!, [-113.1, 53]];
    expect(oldSamples.map(p => provinceAt(p, [EAST, BC_OVERLAP])))
      .toEqual(["AB", "AB", "AB"]);
    expect(decideJurisdiction({ path, boundaries: [EAST, BC_OVERLAP] })).toMatchObject({
      province: null,
      confidence: "ambiguous",
      authorizationEligible: false,
      reason: "boundary_crossing",
      crossing: { detected: true, fromProvince: "AB", toProvince: "BC" },
    });
  });

  it("does not authorize a road that follows a verified boundary", () => {
    const decision = decideJurisdiction({ path: [[-114, 52], [-114, 54]], boundaries: [EAST, WEST], fallbackProvince: "AB" });
    expect(decision.authorizationEligible).toBe(false);
    expect(decision.confidence).not.toBe("confirmed");
  });

  it("keeps segments wholly inside one province confirmed after exact interval partitioning", () => {
    // Both edges stay away from every boundary intersection, so interval partitioning adds no crossing.
    const spanning: [number, number][] = [[-113.0, 53.0], [-113.0, 53.1]];
    expect(decideJurisdiction({ path: spanning, boundaries: [EAST, WEST] }).confidence).toBe("confirmed");
    const wide: [number, number][] = [[-113.5, 53.0], [-113.5, 53.1]];
    expect(decideJurisdiction({ path: wide, boundaries: [EAST, WEST] }).confidence).toBe("confirmed");
  });
});

describe("it will not answer from what it cannot read", () => {
  it("is unknown where the layer does not cover the road, rather than snapping to the nearest province", () => {
    const d = decideJurisdiction({ path: [[-100.0, 53.0], [-99.0, 53.0]], boundaries: [EAST, WEST], fallbackProvince: "AB" });
    expect(d).toMatchObject({ province: null, confidence: "unknown", reason: "outside_all_boundaries" });
    expect(d.evidence[0]).toContain("cannot be assumed into the nearest province");
  });

  it("declines a layer that declares inner rings instead of guessing around the holes", () => {
    const holed = [square("AB", -114.0, -110.0, 49.0, 60.0, { ringsAreOuter: false })];
    expect(decideJurisdiction({ path: [[-112.5, 53.0]], boundaries: holed, fallbackProvince: "AB" }))
      .toMatchObject({ confidence: "probable", reason: "unsupported_geometry" });
  });

  it("is unknown for a segment with no geometry", () => {
    expect(decideJurisdiction({ path: [], boundaries: [EAST, WEST] }))
      .toMatchObject({ province: null, confidence: "unknown", reason: "unsupported_geometry" });
  });
});
