/**
 * v22.20 — deciding which province a road is in.
 *
 * Pure. No network, no database, and — deliberately — no boundary data.
 *
 * Everything upstream has spent three checkpoints refusing to manufacture
 * jurisdiction: a dataset published by Alberta proves who published it, a
 * device reporting "AB" is making a claim, and a polyline that crosses a line
 * is neither side. All three now answer `probable` or `ambiguous`, which is
 * honest and also useless — nothing can ever reach `confirmed`.
 *
 * This is the piece that makes `confirmed` reachable. It does not make it
 * true: it takes boundary polygons somebody has loaded and verified, and it
 * decides. With no layer loaded it returns exactly what the system returns
 * today, so installing this changes no answer until a person loads a real
 * boundary file and a second person verifies it.
 *
 * What it will not do:
 *
 *   - Treat an unverified boundary layer as proof. An unverified polygon is
 *     evidence like any other unverified row, and caps the answer at
 *     `probable`.
 *   - Guess at a vertex that falls outside every polygon. That is a hole in
 *     the layer or a road in the ocean, and either way it is `unknown`.
 *   - Invent a crossing time. A segment that spans two provinces is
 *     `ambiguous` with both named, and the time it crossed is not a fact this
 *     module has.
 */

import type { LngLat } from "./geoImport";
import type { JurisdictionConfidence } from "./commRoute";

export type VerificationStatus = "unverified" | "verified" | "superseded";

/**
 * One province or territory as a set of rings. Holes are not modelled: no
 * Canadian provincial boundary needs one, and a ring set that did would be
 * silently wrong rather than loudly unsupported, so `ringsAreOuter` records the
 * claim rather than assuming it.
 */
export type BoundaryPolygon = {
  province: string;
  rings: readonly (readonly LngLat[])[];
  ringsAreOuter: boolean;
  sourceKey: string;
  sourceCitation: string;
  verificationStatus: VerificationStatus;
};

export type JurisdictionReason =
  | "wholly_inside"
  | "boundary_crossing"
  | "no_boundary_layer"
  | "layer_unverified"
  | "outside_all_boundaries"
  | "unsupported_geometry";

export type JurisdictionDecision = {
  province: string | null;
  confidence: JurisdictionConfidence;
  /** Every jurisdiction found along the geometry, in traversal order; optional for legacy decision producers. */
  jurisdictionCandidates?: string[];
  /** True only when jurisdiction is established well enough to grant a permission. */
  authorizationEligible: boolean;
  crossing: { detected: boolean; fromProvince: string | null; toProvince: string | null } | null;
  reason: JurisdictionReason;
  /** What was actually consulted, in a dispatcher's words. */
  evidence: string[];
};

/* ------------------------------------------------------------------ */

/** Ray casting. A point exactly on an edge is counted inside — the conservative direction for a boundary. */
export function pointInRing(p: LngLat, ring: readonly LngLat[]): boolean {
  if (ring.length < 3) return false;
  const [x, y] = p;
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i];
    const [xj, yj] = ring[j];
    if (yi === yj) continue;
    const intersects = yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi;
    if (intersects) inside = !inside;
  }
  return inside;
}

export const pointInPolygon = (p: LngLat, poly: BoundaryPolygon): boolean => poly.rings.some(r => pointInRing(p, r));

/** The province containing a point, or null when no loaded polygon does. */
export function provinceAt(p: LngLat, boundaries: readonly BoundaryPolygon[]): string | null {
  for (const b of boundaries) if (b.verificationStatus !== "superseded" && pointInPolygon(p, b)) return b.province;
  return null;
}

function provincesAt(p: LngLat, boundaries: readonly BoundaryPolygon[]): string[] {
  return Array.from(new Set(boundaries.filter(b => pointInPolygon(p, b)).map(b => b.province)));
}

const midpoint = (a: LngLat, b: LngLat): LngLat => [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];

/** Split a straight [longitude, latitude] segment at every polygon-ring edge. */
const GEOMETRY_EPSILON = 1e-10;
const cross = (a: LngLat, b: LngLat): number => a[0] * b[1] - a[1] * b[0];
const subtract = (a: LngLat, b: LngLat): LngLat => [a[0] - b[0], a[1] - b[1]];
function segmentBoundaryParameters(a: LngLat, b: LngLat, c: LngLat, d: LngLat): number[] {
  const r = subtract(b, a);
  const s = subtract(d, c);
  const q = subtract(c, a);
  const denominator = cross(r, s);
  const scale = Math.max(1, Math.abs(r[0] * s[1]), Math.abs(r[1] * s[0]));
  const epsilon = GEOMETRY_EPSILON * scale;
  const lengthSquared = r[0] * r[0] + r[1] * r[1];
  if (lengthSquared <= GEOMETRY_EPSILON * GEOMETRY_EPSILON) return [];

  if (Math.abs(denominator) > epsilon) {
    const t = cross(q, s) / denominator;
    const u = cross(q, r) / denominator;
    if (t < -GEOMETRY_EPSILON || t > 1 + GEOMETRY_EPSILON || u < -GEOMETRY_EPSILON || u > 1 + GEOMETRY_EPSILON) return [];
    return [Math.max(0, Math.min(1, t))];
  }

  // Parallel, non-collinear edges do not meet. For a collinear overlap, split
  // at both overlap ends so the covered interval is never skipped.
  if (Math.abs(cross(q, r)) > GEOMETRY_EPSILON * Math.max(1, Math.abs(q[0] * r[1]), Math.abs(q[1] * r[0]))) return [];
  const t0 = (q[0] * r[0] + q[1] * r[1]) / lengthSquared;
  const da = subtract(d, a);
  const t1 = (da[0] * r[0] + da[1] * r[1]) / lengthSquared;
  const start = Math.max(0, Math.min(t0, t1));
  const end = Math.min(1, Math.max(t0, t1));
  return end < start - GEOMETRY_EPSILON ? [] : [Math.max(0, Math.min(1, start)), Math.max(0, Math.min(1, end))];
}
function pointOnBoundary(p: LngLat, boundaries: readonly BoundaryPolygon[]): boolean {
  for (const boundary of boundaries) {
    for (const ring of boundary.rings) {
      for (let i = 0; i < ring.length; i++) {
        const a = ring[i]!;
        const b = ring[(i + 1) % ring.length]!;
        const ab = subtract(b, a);
        const ap = subtract(p, a);
        const tolerance = GEOMETRY_EPSILON * Math.max(1, Math.abs(ab[0]), Math.abs(ab[1]));
        if (Math.abs(cross(ab, ap)) <= tolerance
          && p[0] >= Math.min(a[0], b[0]) - GEOMETRY_EPSILON
          && p[0] <= Math.max(a[0], b[0]) + GEOMETRY_EPSILON
          && p[1] >= Math.min(a[1], b[1]) - GEOMETRY_EPSILON
          && p[1] <= Math.max(a[1], b[1]) + GEOMETRY_EPSILON) return true;
      }
    }
  }
  return false;
}
function partitionedSamples(path: readonly LngLat[], boundaries: readonly BoundaryPolygon[]): { samples: LngLat[]; touchesBoundary: boolean } {
  if (path.length === 1) return { samples: [...path], touchesBoundary: pointOnBoundary(path[0]!, boundaries) };
  const samples: LngLat[] = [path[0]!];
  let touchesBoundary = path.some(point => pointOnBoundary(point, boundaries));
  for (let i = 0; i < path.length - 1; i++) {
    const a = path[i]!;
    const b = path[i + 1]!;
    const parameters = [0, 1];
    for (const boundary of boundaries) {
      for (const ring of boundary.rings) {
        for (let j = 0; j < ring.length; j++) {
          const contacts = segmentBoundaryParameters(a, b, ring[j]!, ring[(j + 1) % ring.length]!);
          if (contacts.length) touchesBoundary = true;
          parameters.push(...contacts);
        }
      }
    }
    parameters.sort((left, right) => left - right);
    const unique = parameters.filter((value, index) => index === 0 || Math.abs(value - parameters[index - 1]!) > GEOMETRY_EPSILON);
    for (let j = 0; j < unique.length - 1; j++) {
      const t = (unique[j]! + unique[j + 1]!) / 2;
      samples.push([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]);
    }
    samples.push(b);
  }
  return { samples, touchesBoundary };
}

/**
 * Decide a segment's jurisdiction from whatever boundary layer is loaded.
 *
 * `fallback` is the province the system would otherwise have assumed — a
 * source tag or a device's claim. It is never promoted above `probable`, and
 * it is only used when no verified layer can answer.
 */
export function decideJurisdiction(args: {
  path: readonly LngLat[];
  boundaries: readonly BoundaryPolygon[];
  fallbackProvince?: string | null;
}): JurisdictionDecision {
  const { path, fallbackProvince = null } = args;
  const live = args.boundaries.filter(b => b.verificationStatus !== "superseded");
  const verified = live.filter(b => b.verificationStatus === "verified");

  const fallbackAnswer = (reason: JurisdictionReason, evidence: string[]): JurisdictionDecision =>
    fallbackProvince
      ? { province: fallbackProvince, confidence: "probable", jurisdictionCandidates: [fallbackProvince], authorizationEligible: false, crossing: null, reason, evidence }
      : { province: null, confidence: "unknown", jurisdictionCandidates: [], authorizationEligible: false, crossing: null, reason, evidence };

  if (!path.length) {
    return { province: null, confidence: "unknown", jurisdictionCandidates: [], authorizationEligible: false, crossing: null, reason: "unsupported_geometry", evidence: ["No geometry was supplied for this segment"] };
  }
  if (live.some(b => !b.ringsAreOuter)) {
    // A layer with holes would give confidently wrong answers around them.
    return fallbackAnswer("unsupported_geometry", ["A loaded boundary polygon declares inner rings, which this resolver does not model — it will not answer from a layer it cannot read correctly"]);
  }
  if (!live.length) return fallbackAnswer("no_boundary_layer", ["No province or territory boundary layer is loaded — jurisdiction cannot be established from the coordinate"]);
  if (!verified.length) {
    return fallbackAnswer("layer_unverified", [`A boundary layer is loaded from ${live[0].sourceCitation} but nobody has verified it — an unverified polygon is evidence, not proof`]);
  }

  const { samples, touchesBoundary } = partitionedSamples(path, verified);
  const found = samples.map(s => provincesAt(s, verified));
  if (found.some(provinces => provinces.length === 0)) {
    const n = found.filter(provinces => provinces.length === 0).length;
    return {
      province: null, confidence: "unknown", jurisdictionCandidates: [], authorizationEligible: false, crossing: null,
      reason: "outside_all_boundaries",
      evidence: [`${n} of ${samples.length} route intervals or vertices fall outside every loaded boundary — the layer does not cover this road, and a road cannot be assumed into the nearest province`],
    };
  }

  const distinct = Array.from(new Set(found.flat()));
  if (distinct.length === 1) {
    if (touchesBoundary) {
      return fallbackAnswer("unsupported_geometry", [
        "This road touches or follows a verified jurisdiction boundary, so the layer cannot prove that it stays wholly inside one jurisdiction",
      ]);
    }
    return {
      province: distinct[0], confidence: "confirmed", jurisdictionCandidates: distinct, authorizationEligible: true, crossing: null,
      reason: "wholly_inside",
      evidence: [`Every interval between verified boundary intersections lies inside ${distinct[0]}, from a verified boundary layer (${verified[0].sourceCitation})`],
    };
  }

  // Two or more. The road crosses. Preserve route start/end in the legacy
  // from/to fields; the full ordered set is carried separately above.
  return {
    province: null, confidence: "ambiguous", jurisdictionCandidates: distinct, authorizationEligible: false,
    crossing: { detected: true, fromProvince: distinct[0] ?? null, toProvince: distinct[distinct.length - 1] ?? null },
    reason: "boundary_crossing",
    evidence: [`This road crosses a provincial boundary — verified intervals fall in ${distinct.join(" and ")}. No single jurisdiction governs it, and the crossing time is not established by geometry alone.`],
  };
}
