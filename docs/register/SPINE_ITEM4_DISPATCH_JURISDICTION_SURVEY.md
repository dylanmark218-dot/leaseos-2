# SPINE item 4a: dispatch gate and `jurisdiction`. Survey only (2026-10-04)

**No production code, no migration.** This is a survey against `main` `1f24b16b`, taken after SPINE item 3 was verified on main. It answers what the dispatch gate is, what "jurisdiction" means in this repository's contracts, and whether `server/_core/jurisdiction.ts` belongs in the dispatch gate at all. Implementation waits for the owner's ruling on the questions in §9.

## 1. The engine the census names

`server/_core/jurisdiction.ts` is pure. It has no database access, no network calls, and no boundary data of its own.

**What it does.** `decideJurisdiction({path: LngLat[], boundaries: BoundaryPolygon[], fallbackProvince?})` returns a `JurisdictionDecision`:

```
{ province: string | null,
  confidence: "confirmed" | "probable" | "ambiguous" | "unknown",
  authorizationEligible: boolean,
  crossing: { detected, fromProvince, toProvince } | null,
  reason, evidence[] }
```

- It decides the province of **one road path** from verified boundary polygons.
- `confirmed` requires a verified boundary layer, with every sampled point inside one polygon.
- `fallbackProvince` is never promoted above `probable`.
- When the path crosses a boundary, the result is `province: null`, `ambiguous`, and the two endpoint provinces only. It does not return the full set of provinces crossed.
- When no boundary layer is loaded, the result is `probable` with the fallback, or `unknown`.

**Its supporting exports:** `pointInRing`, `pointInPolygon` and `provinceAt`.

**Tests.** The only test file is `server/jurisdiction.test.ts`, using synthetic AB/BC squares. One test is misnamed: lines 75–81 say "catches a crossing hidden between two vertices" but assert `confirmed`.

**No production importer.** The census reason (`engineReachability.test.ts:107`) reads "profile lookup; callers use their own". That does not describe this module; it fits HOS `selectProfile`. **The reason is stale.**

**Intended callers, according to the docs:**
- `SPINE_WIRING_PLAN.md:17`: "dispatch gate, routing";
- `unified-compliance-engine-design.md:469–470`: jurisdiction "decided from structured route/job geography (`jurisdiction.decideJurisdiction`, verified layers only); unknown ⇒ UNKNOWN(missingInputs: ["jurisdiction"])";
- implementation plan C4: "wiring `jurisdiction.decideJurisdiction` for route-derived jurisdictions."

## 2. The dispatch gate today

**The award path:**
- `dispatch.readiness` (preview) and `dispatch.evaluate` (persists to `dispatchEligibilityChecks`), then `dispatch.award` (`dispatchRouter.ts:333`);
- `award` recomputes `composeReadiness` (`readinessComposer.ts:453`), then runs `awardAssignment` (`dispatchTransaction.ts:73`: posting `FOR UPDATE`, conflict re-check), then `decideAward` (`dispatchAward.ts:253`);
- it writes `dispatchAuditEvents`, `dispatchRoles` and `resourceBookings`.

**Other paths that call the same composer:**
- `jobUnits.create`, through `createJobUnitGated` (`dispatchEnforcementService.ts:91`);
- `shifts.award`, through `awardPost` (`shiftAwardService.ts:106`);
- the portal, the driver portfolio, open-shifts previews and widgets.

**`ReadinessSubject`** (`readinessComposer.ts:66–95`) is `{operatorId, unitId, trailerId, jobId, postingId?, routeApprovalRef?, loneWorker?, workEndsAt?, enforcement?}`. **It has no jurisdiction input.**

**What the composer checks:**
- **The operator:** licence, TDG (when the load is dangerous goods), Academy and portfolio bindings, medical fitness, field device.
- **The unit and trailer:** credentials, defects and mechanic releases, holds, insurance, roadside and enforcement orders, calibration, telematics faults.
- **The rest:** destination acceptance, HOS (attestation only), route approval, the communications plan, automation-policy capability, and `ruleSetHash` / `EligibilityFacts`.

**Permits are not checked today:**
- `readinessComposer.ts:838` hardcodes `permitRequired: false`;
- there is no permit model (that is C6);
- permits reach dispatch only inside a route approval's dependency hash (`permitVersion`, `:1101–1103`).

**Where jurisdiction appears at all.** Only through route-segment geography inside the communications plan (`:979–1003`), which is about radio rules. A jurisdiction gap there surfaces as `communication_geometry_missing` ("no usable road geometry"), mislabelled as a geometry gap. And `route_data_unverified` can never fire, because `route.dataTrustworthy` is always `null` (`:962`).

## 3. What "jurisdiction" means here: there is no single meaning

| Consumer | Meaning | Shape | Source |
|---|---|---|---|
| Requirement applicability (design §, `:485`) | **jurisdictions crossed, from the approved route** | set | route |
| HOS (`hos.ts:172–173`) | the carrier's regulatory jurisdiction of operation, "not its position" | scalar + `crossedBoundary` | caller |
| Comms / `decideJurisdiction` | province of each road segment | scalar per segment | geometry |
| Class 1 restriction (`driverTraining.ts:269–277`) | destination | scalar | caller |
| IFTA (`iftaEngine.ts:43`) | distance per jurisdiction | set with fractions | operator-stated |

**No contract defines a single dispatch jurisdiction as a scalar.** The documented dispatch need is the route-crossed **set** (C4), while the engine answers per segment. Turning segment answers into that set is an unwritten step. A trip from Alberta to British Columbia must be a set, and a crossing is `ambiguous` until it is measured.

## 4. Data sources and provenance

**Structured geography that exists:**
- `jobs.latitude` / `longitude`. `location` is free text, with no province or LSD.
- `facilities.province varchar(2)`, with `legalLocation` and coordinate precision and verification fields.
- `locationIdentities.province` plus coordinates with source and confidence. Note `spatialRouter.ts:29` defaults `province` to `"AB"`.
- `operatingZones` (a geofence with a source; no province).
- `roadSegments` / `segmentAttributes` / `roadRestrictions` / `routeEvidenceEntries.jurisdiction`.
- `externalDataSources.jurisdiction`: the jurisdiction of the **dataset**, not of each point.
- `hosRuleProfiles.jurisdiction`.

**What does not exist:**
- `trips` and `tripStops` carry no geography of their own; they hold ids to locations and facilities.
- There is no boundary-polygon table, no permits table, and no `readinessSnapshots` table.

**Provenance.** The only jurisdiction-with-source pair is `fuelTransactions.jurisdiction` + `jurisdictionSource` (an IFTA concern). `sourcePrecedence.ts` ranks road-posture claims and says nothing about jurisdiction. Unknown is represented as `JurisdictionConfidence "unknown"` and as `MissingSegmentGeography.reason "jurisdiction_unknown"`.

**Existing duplicate province derivations** (the same question as the engine):
- `routeCommunicationGeography.ts:207–221`: the dataset's jurisdiction, only when the source is verified, as `probable`, with `crossing` always `null`. This is the slot `decideJurisdiction` is designed for (`fallbackProvince`).
- `legalLand.ts:167–219` `standingFor`: hardcoded per source key (`CA-AB`/`CA-BC`/`CA-SK`), and **without** the verified-source requirement. The two disagree.

**Code formats differ.** HOS seeds and engine tests use `"AB"`; requirements, sources, IFTA and GST use `"CA-AB"`. `provinceFromJurisdiction` converts in one direction only.

**Hardcoded Alberta where the value is unknown:**
- `driverTraining.ts:276–277`: a Class 1 check with a null destination is treated as "an Alberta-only movement". **This fails open on an unknown jurisdiction.**
- `dls.ts:53`: an LSD identity always gets the prefix `AB:`, even for meridians W1–W3.
- Defaults that are not dispatch: `invoicingRouter.ts:195` `.default("CA-AB")`; `spatialRouter.ts:29` `"AB"`; `facilityDirectoryRouter.ts:491` `"AB"`.

## 5. Route crossings

- The only code that detects a crossing is `decideJurisdiction`, which is unwired, and it has no boundary data.
- `routeCommunicationGeography` sets `crossing = null`.
- HOS `crossedBoundary` is supplied by the caller.
- IFTA splits are stated by the operator.
- With no route approval, the base gate already reports `route_not_evaluated`, an unknown that a manager must resolve.

## 6. Emergency

- `dispatchReadiness.ts:15–16`: "Emergency does not bypass safety. `priority` is not an input to this function at all." This is pinned by `dispatchReadiness.test.ts:279–292`.
- The only effect of emergency is commercial: a missing PO or AFE becomes review instead of a block (`commercialLifecycle.ts:161,174–176`).
- Nothing about emergency touches jurisdiction. Wiring must not add one.

## 7. Tenant scope

- `dispatchScopeFor` / `assertReadinessSubjectInScope` (`dispatchEnforcementService.ts:59–80`): the operator by ownership, `unitInScope` and `jobInScope`. Anything out of scope reads as not found.
- `jobInScope` is applied to postings, and check rows store `orgRef`.
- Cross-organization refusal is pinned at `complianceReadinessC1a.db.test.ts:471`.
- A jurisdiction derived from the subject's records inherits that scope. A client-supplied jurisdiction has no entry point in `composeReadiness` today, and that must stay true.

## 8. Persistence: no migration is needed to start

- `dispatchEligibilityChecks` has `blockersJson`, `capabilitiesJson`, `fingerprint` and `ruleSetHash`, but no jurisdiction column.
- `EligibilityFacts` (`dispatchAward.ts:29–101`) has no jurisdiction field, so today a change of jurisdiction would not make a check stale.
- A first wiring can carry the result in the facts that produce the fingerprint, and in a blocker or capability entry, with no schema change.
- A durable jurisdiction-with-provenance record and boundary polygons would need tables. That is not a decision for this survey.

## 9. What should stop implementation until the owner rules

1. **The engine is not the dispatch-gate seam.** Its input is a road path, which the dispatch subject reaches only through `routeApprovalRef → segmentIdsJson → buildRef` in `routeCommunicationGeography`. The design doc places this wiring in C4 (route-derived jurisdictions), not in the composer. Putting it in the composer would be a **fourth** derivation beside the comms resolver, `legalLand.standingFor` and HOS's caller-supplied value.
2. **It has no data.** There is no boundary-polygon table and no seed. Wired today, it returns what `routeCommunicationGeography` already returns (`probable` or `unknown`, never authorization-eligible). Nothing changes until verified polygons exist.
3. **The meanings conflict.** HOS uses the regulatory jurisdiction, Class 1 uses the destination, the design uses the route-crossed set, and the engine uses per-segment province with a from/to crossing. A single scalar "dispatch jurisdiction" would contradict `hos.ts:172` and design `:485`.
4. **Consumers that do not exist yet.** Permits (`permitRequired: false`, no model) and Academy jurisdiction bindings (deliberately never match) would be jurisdiction consumers in the gate, but they are unbuilt (C6) or pinned off.
5. **Two source-wide derivations disagree:** `legalLand.standingFor` (unverified allowed) versus the comms resolver (verified only).
6. **Existing defects found** (outside this survey's scope, recorded):
   - the Class 1 null destination is treated as Alberta-only;
   - the `AB:` LSD prefix for every meridian;
   - the mislabelled `communication_geometry_missing`;
   - the stale census reason;
   - the misnamed engine test.

## 10. Proposed RED tests (for whichever seam is ruled)

1. A known single jurisdiction gives `confirmed` (verified layer) or `probable` (dataset), with its source.
2. A cross-jurisdiction trip gives a **set** {AB, BC}, `ambiguous` per crossing segment, and is never collapsed to one province.
3. A route crossing a third jurisdiction that is neither endpoint appears in the set.
4. Missing route geometry gives `unknown`, `missingInputs: ["jurisdiction"]`, and never Alberta.
5. Conflicting facility and job geography is reported as a conflict, not resolved by picking one.
6. Stale jurisdiction evidence makes the check stale (the fingerprint moves).
7. A client-supplied jurisdiction cannot override server facts: there is no input path, and an extra field is stripped.
8. A trip or job belonging to another organization reads as not found, and cannot be used to derive a dispatchable jurisdiction.
9. A required permit for a derived jurisdiction is unknown or blocked while no permit model exists (C6). Expired or missing permit tests wait for C6.
10. Route data unavailable gives the existing `route_not_evaluated` unknown.
11. Emergency with unknown jurisdiction is still not allowed (no priority input).
12. The result is the same whatever the input or row order (sorted set, stable fingerprint).
13. The check row's fingerprint and blockers record the server-evaluated result.
14. The Class 1 regression: a null destination is **unknown**, not "Alberta-only".

## 11. The smallest wiring that respects the contracts (for the ruling)

**(a)** Wire `decideJurisdiction` into `routeCommunicationGeography`, the existing route-geography resolver, with `fallbackProvince` set to the verified dataset province. That makes the engine the single per-segment answer and replaces the hardcoded `crossing = null`. It also needs:
- an aggregation from segments to a route jurisdiction **set** with confidence and evidence;
- exposing that set to the composer as an input to readiness (as `missingInputs` / unknown where it is unknown), carried into `EligibilityFacts`;
- removing or demoting `legalLand.standingFor`'s unverified province claim.

There is no migration while no boundary layer exists. The engine stays `probable`/`unknown` until verified polygons are loaded, so no answer becomes more permissive.

**(b)** Or rule that 4a's jurisdiction is not reachable until C4/C6 (route jurisdictions, permits) and boundary data exist, and move on to the next 4a seam.

---

# Owner's ruling (2026-10-04) and Commit A: the canonical route jurisdiction set

**Ruling.** `decideJurisdiction` is not wired into the dispatch composer as it exists. The route-geography jurisdiction set is a prerequisite seam for the dispatch gate:

```
route-geography jurisdiction normalization → canonical jurisdiction set → dispatch readiness consumes it → rest of the SPINE
```

This is a dependency correction, not a change in product authority.

## Commit A, what it delivers

**The set:** `server/_core/routeJurisdiction.ts` (pure; its only imports are types from `commRoute`).

- `canonicalJurisdiction(raw)` is the one normalization boundary.
  - `AB` and `CA-AB` are one value: the two-letter code the route engines already carry (`AB`), case- and space-insensitive.
  - Only Canada's 13 provinces and territories are recognized.
  - Anything else is `null`, meaning unknown: `CA-ZZ`, `ZZ`, `Alberta`, `US-MT`, the empty string. Nothing is ever normalized into Alberta.
- `aggregateRouteJurisdictions(evidence[])` returns a `RouteJurisdictionResult`:

  ```
  { jurisdictions, confidence, complete, segmentCount, unknownSegments, conflictingSegments, rejectedCodes, evidenceRefs }
  ```

  The fields:
  - `jurisdictions`: canonical and sorted (deterministic). Zero, one or many.
  - `confidence`: the repository's `JurisdictionConfidence` (`confirmed`/`probable`/`ambiguous`/`unknown`). It is the weakest segment's confidence, `ambiguous` on any crossing or conflict, and `unknown` whenever the set is incomplete.
  - `complete`: true only when every segment is established and nothing conflicts.

  It answers geography only. It carries no permission, permit, HOS or authorization field.

**The caller:** `server/routeCommunicationGeography.ts` (the one route-geography resolver; production callers are `readinessComposer`, `geoRouter`, `commsRouter`, `routeDependencies` and the comms package).

- Per segment, it now asks `decideJurisdiction({ path, boundaries: BOUNDARY_LAYER, fallbackProvince })`. That makes the engine the one per-segment answer.
- `routeJurisdictionsOf(geo)` aggregates the resolved segments into the set. A segment the resolver could not place counts as unknown evidence, so the set is incomplete rather than silently shrinking the route.
- `provinceFromJurisdiction` delegates to `canonicalJurisdiction`, so `CA-ZZ` is now unknown instead of `ZZ`.

**The dataset's jurisdiction is fallback evidence, not proof.** A verified dataset's `CA-AB` becomes `fallbackProvince`. The engine never promotes it above `probable`, and only for that segment. An unverified source offers no province at all. Without its own established jurisdiction, no segment makes the route AB-only.

**`legalLand.standingFor` is demoted.** Its `jurisdiction` is documented as a road source's declared coverage, a legal-land and road-source context hint. It is set per source key whether or not the source is verified, and it is never a route fact. It does not feed the set; a guard asserts this.

**HOS is a separate concept.** These are different questions, not aliases:

| Concept | Where it is decided |
|---|---|
| route jurisdictions | `routeJurisdiction` (this seam) |
| HOS regulatory jurisdiction | `hos.selectProfile`: the carrier's authority, "not its position" |
| licence jurisdiction | the driver's licence and its restriction |
| facility province | the facility's own field |

They may become related inputs later.

**Boundary polygons.** There are none: no table, and no fabricated data.

- **Level 1 (now):** structured segment and source evidence gives a known, partial (`complete: false`) or unknown set.
  - AB + BC segments → {AB, BC};
  - only endpoints and no route → endpoints only, and completeness is unknown;
  - no authoritative geography → `unknown`.
- **Level 2 (later):** verified polygons in `BOUNDARY_LAYER` let `decideJurisdiction` say `confirmed` and detect crossings within a segment. Loading them must also join the geometry hash. No precise crossing is claimed until then.

**No behaviour change.** With an empty boundary layer, each segment's province, confidence and crossing are exactly what the resolver produced before. Geometry hashes do not move, and the dispatch composer does not read the set yet.

**Corrections in this commit:**
- The census entry for `jurisdiction` is removed, because the engine is reached through the real production resolver (unwired 73 → 72). Its stale note ("profile lookup; callers use their own") described HOS `selectProfile`.
- The misnamed engine test now says what it asserts.

**Permits.** The dispatch jurisdiction set exists before any permit consumer exists. `permitRequired: false` and the absent permit model (C6) are unchanged, and no fake boolean was added. Identifying {AB, BC} does **not** mean a cross-province movement is legally cleared.

**Tests:**
- `server/routeJurisdiction.test.ts` (14; RED first, the module did not exist): normalization; one, two and three jurisdictions; duplicates; an unknown segment makes the set incomplete; conflict → ambiguous; a crossing segment; an unverified hint never confirmed; an invalid code is rejected, never Alberta; empty → unknown; permutation-deterministic; no authority fields.
- `server/routeJurisdictionGeography.db.test.ts` (4, through the real resolver):
  - AB road + BC road → {AB, BC}, `probable`, complete, with the same set in reverse while the geography hash moves;
  - an unverified SK source makes the set incomplete;
  - a segment missing from the build makes it incomplete;
  - `CA-ZZ` is unknown.
- `server/spineItem4Structure.test.ts` (AST):
  - `decideJurisdiction` and `aggregateRouteJurisdictions` have only the resolver as a production caller;
  - the result and normalizer are declared once;
  - the aggregation imports only types from `commRoute`;
  - `legalLand` feeds no route-jurisdiction module.

  Mutation: a second production caller fails it.

## Commit B (built after Commit A merged as #151; the mapping below is what was implemented)

**Where it plugs in.** `composeReadiness` already resolves route geography for a `routeApprovalRef` (`readinessComposer.ts`, the communications block). Commit B calls `routeJurisdictionsOf` on that same resolution, so there is no new read path and no client input.

**Correction to the first draft of this section.** The first draft proposed that an incomplete jurisdiction set would *replace* `communication_geometry_missing`, calling that code mislabelled. It is not mislabelled:
- It says that segments have no road geometry, so **radio authorization** there is unknown.
- `complianceFinding` classifies it under `comms.plan_unknown` (communications, WARN).

Replacing it would have silently changed communications semantics. Commit B therefore leaves it untouched and adds a new code beside it.

| Route jurisdiction result | Readiness outcome (existing vocabulary) |
|---|---|
| no `routeApprovalRef` | Unchanged: `route_not_evaluated`. Missing route data is never turned into a jurisdiction guess. |
| `complete`, `probable`/`confirmed` | Recorded in the facts; the existing checks continue. No new pass, and no permit block (there is no permit model). |
| `complete: false` (unknown segments, rejected codes) | New producer code `route_jurisdiction_unknown` (severity `unknown`, subject `route`). It is added to the existing `route.unknown` rule beside `route_not_evaluated`, `route_approval_missing` and `route_data_unverified`, so it is classified **UNKNOWN, BLOCK, APPROVED_POLICY_ONLY**: only an owner-approved policy may release it. `communication_geometry_missing` is unchanged. |
| `ambiguous` (conflict, or a crossing segment) | The same code, labelled as conflicting evidence. Never ready on its own strength; the same release path. |

**How strict this is.** It is not new strictness in kind. `route_data_unverified` already maps to the same BLOCK through `route.unknown` (`classifyBlocker` is monotonic: never softer than the rule). The new cases are:
- segments the resolver cannot place;
- invalid codes;
- conflicting evidence.

Each of these today passes silently.

**Fingerprint.** `EligibilityFacts` gains `routeJurisdictionVersion`, a SHA-256 over the canonical result's **decision fields only**:
- `jurisdictions`, `confidence` and `complete`;
- the unknown and conflicting segment ids;
- the rejected codes.

`evidenceRefs` are excluded, so re-importing a source with new run refs does not churn checks. The result is sorted, so segment order does not move the hash.

What a mismatch does (`dispatchAward.ts`): `requiresReEvaluation: true`, `invalidatedBy: "dependency_change"`. The award is refused until readiness is re-run.

The cost is real:
- **Overrides must be re-granted.** Granted overrides bind to the eligibility check id (`loadGrantedOverrides`), so a re-evaluation needs any manager or owner overrides granted again.
- **When it triggers.** Only when the set itself changes, for example a route edit or a source's verification status changing. Route geometry changes already invalidate today through `communicationPlanVersion`.
- **Once at deploy.** Adding a fingerprint field moves every outstanding check's fingerprint, so each re-evaluates once. This is the same effect C1a's prefix change had.

**Unchanged:**
- **Emergency:** `priority` stays a non-input, and unknown is never promoted.
- **Tenant scope:** geography comes only from the in-scope subject's `routeApprovalRef` via `assertReadinessSubjectInScope`.

**Tests to add:**
- AB-only, then AB+BC → the fingerprint moves;
- the same set in a different segment order → no move;
- new `evidenceRefs` only → no move;
- incomplete → `route_jurisdiction_unknown`, classified BLOCK / APPROVED_POLICY_ONLY;
- conflict → not ready;
- no route → `route_not_evaluated` unchanged;
- `communication_geometry_missing` still emitted and still WARN;
- emergency with unknown jurisdiction is still not ready;
- org A cannot pull org B's route approval into its readiness.

**No migration.** The result rides in the fingerprint facts and blockers.

**Owner decisions needed before Commit B:**
1. Incomplete or ambiguous → UNKNOWN / BLOCK / APPROVED_POLICY_ONLY, which is the existing `route.unknown` class. The alternative is review/WARN, which would be more permissive than `route_data_unverified` is today.
2. Fingerprint invalidation, with its re-grant-overrides cost and its one-time re-evaluation at deploy.

## Commit B, as built

Commit A merged as dylanmark218-dot/leaseos-2#151. The owner then said to continue. Commit B implements the mapping above unchanged, which is the direction the owner's original ruling set ("may become stricter, never more permissive"; "jurisdiction goes into the readiness fingerprint").

- **Mapping** (`server/_core/routeJurisdictionReadiness.ts`, pure): `routeJurisdictionReadiness(set)` returns `{ version, blocker }`.
  - `version` is a SHA-256 over the decision fields; `evidenceRefs` are excluded.
  - `blocker` is `route_jurisdiction_unknown` (unknown, route) unless the set is complete and probable or confirmed.
  - It has no permit, HOS or priority input.
- **Classification:** `route_jurisdiction_unknown` joins the `route.unknown` rule, giving UNKNOWN / BLOCK / APPROVED_POLICY_ONLY. `CLASSIFICATION_VERSION` goes from c1a.4 to c1a.5, which is part of `ruleSetHash`, so every outstanding check re-evaluates once. `communication_geometry_missing` is unchanged.
- **Fingerprint:** `EligibilityFacts.routeJurisdictionVersion`. It is `"none"` when no in-scope route was evaluated: no `routeApprovalRef`, or an approval not bound to the subject's unit.
- **Composer:** inside the existing route-approval branch, from the same `resolveRouteCommunicationGeography` result. It is reached only after the T2 unit binding, so another tenant's approval reads as `route_approval_missing` and contributes no geography.
  - An approval with no recorded graph build, or with no segments, has no resolvable geography. That is an incomplete set, so it is unknown and is never assumed.
- **Resolver:** `routeJurisdictionsOf(geo | null, segmentIds)`. With no geography, every named segment is unknown.
- **Structural guard:** `routeJurisdictionReadiness` and `routeJurisdictionsOf` have one production caller, `readinessComposer`. Neither the mapping nor the aggregation imports `legalLand`.
- **Tests:**
  - `routeJurisdictionReadiness.test.ts`, 13 tests: the mapping, the classification, and the version's sensitivity and insensitivity.
  - `routeJurisdictionReadiness.db.test.ts`, 7 tests through `composeReadiness`:
    - AB-only → AB+BC moves the version and the fingerprint;
    - reversing the order does not;
    - an unverified segment blocks;
    - a segment missing from the build keeps `communication_geometry_missing` and adds the jurisdiction unknown;
    - an emergency posting gives the same blockers, verdict and version as a normal one;
    - another unit's approval leaks nothing;
    - no route stays `route_not_evaluated`.
  - Mutation checks: removing the code from `route.unknown` fails the classification test; dropping the composer's blocker fails three DB tests.
- **Existing fixture changed:**
  - `dispatchEnforcement.test.ts` approved a route with no segments and no build, then expected "only warnings remain".
  - Under Commit B that route's jurisdiction is unknown, which is the intended strictness. The fixture now names one road from a verified Alberta source in a recorded build.
  - The assertion is unchanged.
- **Hand-built facts fixtures** in `complianceFinding`, `dispatchAward`, `commsDispatch` and `dispatchEnforcement` tests gain `routeJurisdictionVersion: "none"`. The last of these derives its "every fact moves the fingerprint" cases from its fixture, so the new field is covered there too.
- **Not done (still out of scope):** permits, departure, field capture, stop timing, job close.
- **No migration.**

