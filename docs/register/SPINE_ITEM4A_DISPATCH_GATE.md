# SPINE item 4a — the dispatch gate's jurisdiction

The SPINE plan (`docs/register/SPINE_WIRING_PLAN.md`) orders item 4 in path order: dispatch gate →
routing → departure → capture → stop timing → job close. It places two engines at the dispatch gate:

| Engine | Plan's note | State before this checkpoint |
|---|---|---|
| `complianceDocumentValidity` | "the intended single answer" for document expiry | **already reached** — resolved by SPINE item 2 (#52); every reader takes the canonical verdict |
| `jurisdiction` | "callers carry their own logic today" | declared unwired ("profile lookup; callers use their own") |

So the dispatch gate's remaining work was `jurisdiction`.

## What the caller's own logic was

`server/routeCommunicationGeography.ts` (`resolveRouteCommunicationGeography`) is the one
database-backed path from a graph build and an ordered route to a segment's geography. The dispatch
gate reads it — `server/readinessComposer.ts` — and so do route legality (`routeLegality.ts`), the
comms plan and package (`commsRouter.ts`), route dependencies and the geo router.

It decided jurisdiction inline: a verified source's dataset tag → `probable`; anything else →
`unknown`. That rule is right as far as it goes (a dataset tag is not coordinate-level evidence), but
it could never answer `confirmed`, could never see a road crossing a provincial boundary, and was
written beside `server/_core/jurisdiction.ts` — the resolver built to decide exactly this from a
verified boundary layer — which had no caller.

## What changed

- `resolveRouteCommunicationGeography` now calls `decideJurisdiction({ path, boundaries, fallbackProvince })`
  over the segment's full ordered path. The verified source tag is the fallback, and the engine never
  promotes a fallback above `probable`.
- The engine's answer maps onto the existing `ResolvedSegmentGeography` fields: `province`,
  `jurisdictionConfidence`, `jurisdictionCandidates` (both sides of a crossing), and `crossing`
  (`fromProvince`, `toProvince`, evidence refs). Nothing downstream changed shape.
- `jurisdiction_unknown` now says why: a crossing names both provinces; a road outside every verified
  boundary is not assumed into one; otherwise the source does not establish a jurisdiction.
- The resolver takes an optional `boundaries` input. **No boundary layer is stored in production
  yet**, so production passes none and every answer is unchanged: the verified source tag at
  `probable`, or `unknown`. The segment hash is built from the same fields with the same values, so no
  carried package or dispatch eligibility moves because of this change.

## What becomes possible, and what does not

With a verified boundary layer passed in, the dispatch path receives `confirmed` for a road wholly
inside one province (the only answer that lets a province-limited licence or rule authorize), and
`ambiguous` with both provinces named for a road that crosses. An unverified layer is not promoted. A
road a verified layer does not cover is `unknown`, whatever its source tag says.

Storing, loading and verifying a boundary layer is not done here. It needs a table, a source and a
second person's verification, and is its own checkpoint.

## Tests

`server/spineItem4DispatchJurisdiction.db.test.ts`:

- no layer → exactly the previous answer (`AB`, `probable`, `[AB]`, the source evidence ref, no crossing);
- a verified layer → `confirmed`;
- a crossing → `ambiguous`, both sides named, `jurisdiction_unknown` explains it;
- an unverified layer → still `probable`;
- a verified layer that does not cover the road → `unknown`;
- the segment and route hashes move when the jurisdiction answer moves, so a carried package goes stale;
- structural: the resolver imports `decideJurisdiction` and the inline rule is gone.

The existing `geographyAgreement.test.ts` (plan, readiness and package agree on one road) and
`jurisdiction.test.ts` are unchanged and green.

## Census

`main` already counts `jurisdiction` as reached. The merged tree retains its pinned count of 78 unwired engines.

## Next

The rest of item 4 in path order: routing (`routeApprovalPolicy`, `sourcePrecedence`,
`truckRoutingAdapter`), then departure, capture, stop timing and job close.
