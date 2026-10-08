/**
 * SPINE item 4, Commit B — the route jurisdiction set, read by dispatch readiness.
 *
 * Pure. The composer resolves the set (`routeCommunicationGeography.routeJurisdictionsOf`, the one
 * answer from Commit A) for the in-scope route approval and hands it here; this maps it onto
 * readiness in the existing vocabulary and nothing more:
 *
 *   complete, probable/confirmed  → no blocker; the set is recorded in the fingerprint
 *   incomplete (unknown segment, rejected code, no geography) → `route_jurisdiction_unknown`
 *   ambiguous (conflicting evidence, a crossing segment)       → `route_jurisdiction_unknown`
 *
 * `route_jurisdiction_unknown` is classified with the other route unknowns (`complianceFinding`
 * `route.unknown`: UNKNOWN / BLOCK / APPROVED_POLICY_ONLY) — the class `route_data_unverified`
 * already has. It is separate from `communication_geometry_missing`, which is the radio-authorization
 * unknown and stays a communications WARN.
 *
 * Nothing here reads a permit (there is no permit model), an HOS profile or a priority: emergency
 * stays out of readiness.
 */

import { canonicalJson, sha256 } from "./auditPackage";
import type { DispatchBlocker } from "./dispatchReadiness";
import type { RouteJurisdictionResult } from "./routeJurisdiction";

/** The fingerprint value when no in-scope route was evaluated: there is no set to record. */
export const NO_ROUTE_JURISDICTION = "none";

export type RouteJurisdictionReadiness = {
  /** Enters `EligibilityFacts.routeJurisdictionVersion`. */
  version: string;
  blocker: DispatchBlocker | null;
};

/**
 * The decision-bearing fields of the set. `evidenceRefs` are left out on purpose: a source
 * re-imported under a new run ref describes the same route, and must not make every check stale.
 * The aggregation already sorts each list, so segment order cannot move this either.
 */
function decisionOf(set: RouteJurisdictionResult) {
  return {
    jurisdictions: set.jurisdictions,
    confidence: set.confidence,
    complete: set.complete,
    segmentCount: set.segmentCount,
    unknownSegments: [...set.unknownSegments].sort(),
    conflictingSegments: set.conflictingSegments.map(c => [c.segmentId, c.candidates.join("|")]).sort(),
    rejectedCodes: set.rejectedCodes.map(c => [c.segmentId, c.code]).sort(),
  };
}

export function routeJurisdictionReadiness(set: RouteJurisdictionResult): RouteJurisdictionReadiness {
  const version = sha256(canonicalJson(decisionOf(set)));
  const settled = set.complete && (set.confidence === "confirmed" || set.confidence === "probable");
  if (settled) return { version, blocker: null };

  const known = set.jurisdictions.length ? set.jurisdictions.join(", ") : "none";
  const label = set.confidence === "ambiguous"
    ? `Route jurisdiction is in conflict — the evidence names more than one province for ${set.conflictingSegments.length || "a"} segment(s) (known: ${known}); it is UNKNOWN, not assumed`
    : set.segmentCount === 0
      ? "Route jurisdiction is not established — the route has no resolvable geography; it is UNKNOWN, not assumed"
      : `Route jurisdiction is not established for ${set.unknownSegments.length + set.rejectedCodes.length} of ${set.segmentCount} segment(s) (known: ${known}); it is UNKNOWN, not assumed`;
  return {
    version,
    blocker: { code: "route_jurisdiction_unknown", label, severity: "unknown", subject: "route", overridable: true, overrideAuthority: "manager" },
  };
}
