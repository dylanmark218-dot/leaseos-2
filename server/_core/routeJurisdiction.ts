/**
 * SPINE item 4a — the one answer to "what jurisdictions does this route traverse?".
 *
 * Pure. No database, no network. Its input is per-segment jurisdiction evidence from the one
 * route-geography resolver (`server/routeCommunicationGeography.ts`), which asks
 * `jurisdiction.decideJurisdiction` for each segment; its output is a SET, never one scalar province:
 * an Alberta → British Columbia trip is {AB, BC}, and a route through Saskatchewan to Manitoba keeps
 * Saskatchewan.
 *
 * It answers geography and nothing else. It grants no permission, decides no permit and selects no
 * HOS profile. These are different questions and are not aliases of one another:
 *
 *   route jurisdictions        — this module (where the road goes)
 *   HOS regulatory jurisdiction — `hos.selectProfile`, the carrier's authority, "not its position"
 *   licence jurisdiction       — the driver's licence and its provincial restriction
 *   facility province          — a facility record's own field
 *
 * Unknown stays unknown. A dataset's declared jurisdiction is evidence about a segment from that
 * dataset, never proof that a whole trip stays in one province; a segment with no established
 * jurisdiction makes the set incomplete, and an incomplete set is never reported as complete.
 */

import type { JurisdictionConfidence } from "./commRoute";

/** Canada's provinces and territories, as the two-letter code the route engines already carry. */
export const CANADIAN_JURISDICTIONS = ["AB", "BC", "MB", "NB", "NL", "NS", "NT", "NU", "ON", "PE", "QC", "SK", "YT"] as const;
export type CanadianJurisdiction = (typeof CANADIAN_JURISDICTIONS)[number];

/**
 * The one normalization boundary for route jurisdiction codes: `AB` and the source registry's
 * `CA-AB` are the same jurisdiction. Anything else — unknown, foreign, malformed, empty — is null.
 * Nothing is ever normalized into Alberta.
 */
export function canonicalJurisdiction(raw: string | null | undefined): CanadianJurisdiction | null {
  if (typeof raw !== "string") return null;
  const m = /^(?:CA-)?([A-Z]{2})$/.exec(raw.trim().toUpperCase());
  const code = m?.[1];
  return code && (CANADIAN_JURISDICTIONS as readonly string[]).includes(code) ? (code as CanadianJurisdiction) : null;
}

/** What one source says about one segment. */
export type SegmentJurisdictionEvidence = {
  segmentId: string;
  /** As the source states it (`AB`, `CA-AB`, …), or null when it states none. */
  province: string | null;
  confidence: JurisdictionConfidence;
  /** Whether the source is verified. An unverified source is a hint and never yields `confirmed`. */
  sourceVerified: boolean;
  /** A segment that itself crosses a boundary, when boundary geometry can say so. */
  crossing: { fromProvince: string | null; toProvince: string | null } | null;
  /** All jurisdictions traversed by a crossing segment; optional for legacy evidence producers. */
  jurisdictionCandidates?: readonly string[];
  evidenceRefs: readonly string[];
};

export type RouteJurisdictionResult = {
  /** Every jurisdiction the evidence establishes, canonical, sorted. Possibly incomplete — see `complete`. */
  jurisdictions: CanadianJurisdiction[];
  /** The weakest segment answer: `confirmed` > `probable`; `ambiguous` on any crossing or conflict; `unknown` when incomplete or empty. */
  confidence: JurisdictionConfidence;
  /** True only when every segment's jurisdiction is established and no evidence conflicts. */
  complete: boolean;
  segmentCount: number;
  unknownSegments: string[];
  conflictingSegments: { segmentId: string; candidates: CanadianJurisdiction[] }[];
  rejectedCodes: { segmentId: string; code: string }[];
  evidenceRefs: string[];
};

const RANK: Record<JurisdictionConfidence, number> = { confirmed: 3, probable: 2, ambiguous: 1, unknown: 0 };
const sorted = <T extends string>(xs: Iterable<T>): T[] => Array.from(new Set(xs)).sort();

/** Aggregate segment evidence into the route's jurisdiction set. Order of the evidence never matters. */
export function aggregateRouteJurisdictions(evidence: readonly SegmentJurisdictionEvidence[]): RouteJurisdictionResult {
  const bySegment = new Map<string, SegmentJurisdictionEvidence[]>();
  for (const e of evidence) bySegment.set(e.segmentId, [...(bySegment.get(e.segmentId) ?? []), e]);
  const segmentIds = sorted(bySegment.keys());

  const jurisdictions = new Set<CanadianJurisdiction>();
  const unknownSegments: string[] = [];
  const conflictingSegments: RouteJurisdictionResult["conflictingSegments"] = [];
  const rejectedCodes: RouteJurisdictionResult["rejectedCodes"] = [];
  const evidenceRefs = new Set<string>();
  let weakest = RANK.confirmed;
  let ambiguous = false;

  for (const segmentId of segmentIds) {
    const items = bySegment.get(segmentId)!;
    const stated = new Set<CanadianJurisdiction>();
    let crossed = false;
    let segmentRank = RANK.confirmed;
    for (const e of items) {
      e.evidenceRefs.forEach(r => evidenceRefs.add(r));
      if (e.province !== null && e.province !== undefined) {
        const c = canonicalJurisdiction(e.province);
        if (c) stated.add(c); else rejectedCodes.push({ segmentId, code: e.province });
      }
      if (e.crossing) {
        crossed = true;
        const candidates = e.jurisdictionCandidates?.length
          ? e.jurisdictionCandidates
          : [e.crossing.fromProvince, e.crossing.toProvince];
        for (const side of candidates) { const c = canonicalJurisdiction(side); if (c) jurisdictions.add(c); }
      }
      // An unverified source is a hint: it can say probable at most.
      const rank = Math.min(RANK[e.confidence], e.sourceVerified ? RANK.confirmed : RANK.probable);
      segmentRank = Math.min(segmentRank, rank);
    }

    if (crossed) { ambiguous = true; continue; }
    if (stated.size > 1) {
      ambiguous = true;
      conflictingSegments.push({ segmentId, candidates: sorted(stated) });
      continue;
    }
    const [only] = Array.from(stated);
    if (!only || segmentRank < RANK.ambiguous) { unknownSegments.push(segmentId); continue; }
    jurisdictions.add(only);
    weakest = Math.min(weakest, segmentRank);
  }

  const complete = segmentIds.length > 0 && !ambiguous && unknownSegments.length === 0 && rejectedCodes.length === 0;
  const confidence: JurisdictionConfidence =
    ambiguous ? "ambiguous"
      : !complete ? "unknown"
        : weakest >= RANK.confirmed ? "confirmed" : "probable";

  return {
    jurisdictions: sorted(jurisdictions),
    confidence,
    complete,
    segmentCount: segmentIds.length,
    unknownSegments,
    conflictingSegments,
    rejectedCodes: rejectedCodes.sort((a, b) => (a.segmentId + a.code).localeCompare(b.segmentId + b.code)),
    evidenceRefs: sorted(evidenceRefs),
  };
}
