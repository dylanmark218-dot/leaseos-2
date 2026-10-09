# Driver trip flow — screens, gates and offline behaviour

**A proposal, no code.** Against `main` `6f3d683` (2026-10-09). It sits under
`SPINE_WIRING_PLAN.md` and `SPINE_RECONCILIATION_2026-10-03.md`, not beside them: it does not
reorder the spine, and it adds no engine — the moratorium stands. Where this plan finds a server gap,
it names it as a prerequisite for a screen, not as a new engine.

Every claim below was read from the tree; file:line references are to `main` at `6f3d683`.

## 0. Where the flow stands today

Measured with the Developer Directory's coverage report (`pnpm coverage:list`):

| Router | Procedures | Called from a real screen | Called only from `/showcase` |
|---|---|---|---|
| `closeout` (site sign-off chain) | 20 | 0 | 0 |
| `manifestCustody` | 9 | 0 | 0 |
| `attest` | 14 | 0 | 0 |
| `eld` | 5 | 0 | 0 |
| `paperwork` | 2 | 0 | 0 |
| `hos` | 10 | 1 (`limitPromote`, an office console) | 1 |
| `fieldRoute` (trips, stops, loads, manifests, scans, GPS, duty, assistant) | 85 | 7 (none on the trip path) | 44 |

The only trip UI in the product is the demonstration at `/showcase/trips`. There is no driver
screen. The device runtime (`client/src/runtime/*`) is complete as a library and mounted only for
the message board: `mountBrowserFallbackRuntime` (`client/src/portal/runtimeBootstrap.ts:26-57`) is
called by nothing. There is no native shell — no Capacitor dependency, no `android/`/`ios/`, and
`adapters/capacitor.ts` throws `NotOnDeviceError` (`:1-29`); the browser adapter reports camera and
location as unavailable (`adapters/memory.ts:158-162`).

## 1. The three rules this plan holds every screen to

### Rule 1 — sync state is always visible

The states are the six already shipped in `client/src/runtime/contracts.ts:22`, decided in
`SPINE_WIRING_PLAN.md` ("Sync states — SIX, confirmed against the code"):
`saved_locally | queued | syncing | synchronized | failed | conflict`. The requested "local, queued,
synced, failed, conflict" map onto them one to one, with `syncing` as the in-flight state. No new
state is introduced; `in_doubt`/`rejected` stay where HS_CONTRACTS §3 leaves them — unfrozen until
the owner rules (`docs/hybrid-seam/HS_CONTRACTS.md:63-80`).

Every trip screen shows, for every record it wrote: the record's own state, and the device total
(`Outbox.status()`: counts per state plus `oldestUnsyncedCaptureMinutes`, `outbox.ts:100-109`).
Reuse, not new: the labels in `boardModel.presentSend` (`boardModel.ts:39-48`, e.g. "Queued on this
device — not sent", "Needs attention — kept on this device") and `<SyncIndicator>`
(`viewModels.ts:163-173`). Nothing is ever dropped: `markFailed`/`markConflict` retain the record
(`outbox.ts:90-91`); only `synchronized` files are evictable (`:116-128`).

**What the screens cannot honestly show yet:** `conflict` arising from package sync. The device sends
`recordUpdates: []` (`syncEngine.ts:325`) and the server's conflict store is an in-memory map only
tests seed (`deviceRouter.ts:333-353, 466-472`). Until that changes (prerequisite G9), a screen must
not imply that the server has reconciled an offline edit; a record shows `synchronized` only when
the server acknowledged *that* write.

### Rule 2 — no GPS, AI or OCR value is presented as confirmed

One presentation, already built: the widget `Provenance` (`widgetPayload.ts:40-65`) through
`presentTile` (`tilePresentation.ts:36-52, 88-114`) — inexact → "about …" with a *Confirm* action;
unverified → badge "unverified", "awaiting confirmation"; only `verified` renders as confirmed.
`server/clientTruth.test.ts` already refuses "verified" wording outside the showcase.

| Source | What the server stores | What the screen shows | Who confirms |
|---|---|---|---|
| GPS arrival | a `zoneEvents` row, `status: pending`, `confidence` capped by source (manual = low, dead reckoning = medium; `geofence.ts:75-92`) | "Arrived? (GPS, *confidence*)" — a proposal with Confirm / Reject | the driver, via `gps.confirmZoneEvent` |
| AI (assistant) draft | fields `proposed` with `precision` and `confidence` (`aiProposal.ts:23-91`) | each field with its source and "about" when approximate; the read-back the server generated | the driver acknowledges the read-back; `checkCommit` refuses otherwise (`aiProposal.ts:618-646`) |
| OCR / scan | `ocr` under `proposed` with engine and confidence (`scanSession.ts:19-27, 277-291`); `documentExtraction` routes money, dates and quantities to a person always (`:69-75`) | extracted value beside the image, never in the field until confirmed | the driver, field by field (`paperwork.reviewScan` takes `confirmedFieldKeys`) |
| Driver typed | `recordedSource: driver_typed` on the stop row | as typed | — it is the driver's own statement |

**Two server facts break Rule 2 today** and are prerequisites (G4, G5): confirming a GPS arrival
does not write the stop's `arrivedAt` (`routers.ts:1180-1199` updates `zoneEvents` only), and per-
boundary confirmation — *which* of a stop's five timestamps a person stands behind — exists as a
resolver with no caller (`boundaryConfirmation.ts`, `boundaryEvidence.ts`; SPINE item 1, "present but
unwired"). Without it, a stop's timestamps cannot be shown as confirmed-or-not per boundary, only per
row.

### Rule 3 — every step names the server check that blocks it

A screen may disable a button to save a round trip; it never relies on it. For each step, §3 lists
the refusal the *server* raises. Where §3 says **not enforced**, the screen for that step does not
ship until the gap in §4 is closed — a disabled button standing in for a missing gate is the failure
this rule exists to prevent.

## 2. Screen order

Path order, as the spine fixes it (dispatch gate → routing → departure → capture → stop timing → job
close). Offline class is `offlineCapability.ts`'s own vocabulary (`:40-44`).

| # | Screen | Offline class | Depends on prerequisites |
|---|---|---|---|
| S1 | **My trips** — assignments for today, readiness, what I'm missing | `local_safe` (read of the cached day) | G1 |
| S2 | **Pre-trip** — unit check and defects | `local_capture` | G2, G3 |
| S3 | **Depart** — pre-departure checklist, duty status, depart | `local_prepare` (queue) for duty events; departure itself `server_authoritative` | G1, G2, G6 |
| S4 | **At site** — GPS arrival proposal, stop timestamps | `local_capture` | G4, G5 |
| S5 | **Load & manifest** — load record, manifest bind, scans | `local_capture`; seal (`departed_origin`) `server_authoritative` | G7 |
| S6 | **Haul & dispose** — facility arrival, acceptance, unload, disposal ticket | `local_capture` | G4, G5, G7 |
| S7 | **Site sign-off** — closeout ticket, events, delays, signature | sign `server_authoritative` | G8, decision D2 |
| S8 | **Close** — trip complete, what is still open | `server_authoritative` | G1 |
| S0 | **Sync status** — every unsynced record, failed and conflict items, retry | `local_safe` | G9 for conflicts |

S0 is not a step; it is reachable from every screen and is the one place a driver resolves a
`failed` or `conflict` record.

## 3. Per step — procedures, and what the server refuses

"Called today" = a real screen calls it (coverage report). Unless noted, a record outside the
caller's organization is `NOT_FOUND`, worded like a missing record.

### S1 My trips
- **Procedures:** `fleet.myAssignedUnits` (q), `dispatch.readiness` / `dispatch.whatAmIMissing` (q,
  `dispatchRouter.ts:216, 385`), `surfaces.myDay` (q), `hos.status` (q). Called today: `dispatch.readiness`
  (office screen only), `surfaces.myDay` (portal).
- **Server refuses:** `myAssignedUnits` — no operator `NOT_FOUND`, more than one `PRECONDITION_FAILED`
  (`fleetAssetRouter.ts:154-155`).
- **Not enforced:** there is no driver "accept" procedure (none found); readiness is a projection
  that refuses nothing.

### S2 Pre-trip
- **Procedures:** `fieldRoute.identity.inspections.create` (m, `routers.ts:1767`),
  `maintenance.defectReport` (m, `maintenanceRouter.ts:146`).
- **Server refuses:** unit outside scope.
- **Not enforced:** a `fail`/`needs_maintenance` inspection opens no defect and blocks nothing (read
  only for display, `fleetAssetService.ts:295`); `authenticatedOperatorId` is taken from the input
  (`routers.ts:1778`). → G2, G3.

### S3 Depart
- **Procedures:** `fieldRoute.trips.update` (m, `routers.ts:723`), `fieldRoute.dutyRecords.create` (m,
  `:1212`), `eld.eventsAppend` (m, `eldRouter.ts:51`), `hos.tripFeasibility` (q), `manifestCustody.custodyRecord`
  with `departed_origin`.
- **Server refuses:** `dutyRecords.create` naming another operator without dispatcher/hr/management
  → `FORBIDDEN` (`:1244`), no operator → `PRECONDITION_FAILED` (`:1246`); `eld.eventsAppend` — device
  of another organization `FORBIDDEN` (`:82`), nonce replay `CONFLICT` (`:98`).
- **Not enforced:** `trips.update` writes any status it is given (`routers.ts:727-749` → `db.ts:280`,
  `db.update(trips).set(input)`); `trips.create` can start at `complete`. HOS exhaustion, unit holds,
  a missing mechanic release and a failed pre-trip do not block departure — they are checked only at
  dispatch award, and on the legacy `jobUnits` path only in `enforced` mode (default `off`,
  `dispatchEnforcement.ts:28`). `evaluatePreDeparture` (`dispatchLifecycle.ts:302`) is called only by
  its test. → G1, G6.

### S4 At site
- **Procedures:** `fieldRoute.gps.submitBreadcrumb` (m), `gps.pendingZoneEvents` (q),
  `gps.confirmZoneEvent` (m), `fieldRoute.tripStops.create/update` (m), `fieldRoute.assistant.*`.
- **Server refuses:** breadcrumb with no active trip → `PRECONDITION_FAILED` (`routers.ts:1158`), a
  different trip → `FORBIDDEN` (`:1159`). Assistant commit returns `{committed:false, refusals}` from
  `checkCommit` — missing required, approximate or low-confidence `proposed` fields, read-back not
  generated or not acknowledged (`aiProposal.ts:618-646`). **It returns refusals rather than throwing;
  the screen must read the result.**
- **Not enforced:** `confirmZoneEvent` has no `pending` guard (re-confirmable), does not check that
  `tripStopId` belongs to the event's trip, and does not stamp the stop (`routers.ts:1180-1199`).
  `phoneLocationGate.mayActivatePhoneLocation` is not wired into `submitBreadcrumb`. The assistant has
  an `unload_stop` form only (`aiProposal.ts:113`) — no load-stop form. → G4, G5.

### S5 Load & manifest
- **Procedures:** `fieldRoute.compliance.loads.create` (status forced to `needs_verification`; TDG
  never self-certified, `routers.ts:1866`), `fieldRoute.manifests.create` (status forced `draft`),
  `fieldRoute.scans.create`, `manifestCustody.bind / custodyRecord / evidenceAttach / chain`,
  `paperwork.guidance / reviewScan`.
- **Server refuses:** bind on a sealed manifest `PRECONDITION_FAILED` (`manifestCustodyRouter.ts:122`);
  custody out of order, after close, time reversed, facility missing → `PRECONDITION_FAILED`
  (`manifestCustody.ts:42-58`); a contradiction at seal `MANIFEST_CONTRADICTS_RECORD` (`:203-212`); a
  physical ticket already attached elsewhere `CONFLICT DUPLICATE_TICKET` (`:235`); amend by the same
  person `FORBIDDEN`.
- **Custody order:** loaded → departed_origin (seals) → arrived_facility → accepted / rejected_by_facility
  → unloaded → closed (`manifestCustody.ts:11, 21-29`).
- **Not enforced:** custody events do not require a bound manifest; the bound `tripId` is not scope-
  checked; facilities are not owner-checked (`:100-106`). `manifestCustody.close` returns a verdict
  object rather than throwing. → G7.

### S6 Haul & dispose
- **Procedures:** custody `arrived_facility`, `accepted_by_facility` / `rejected_by_facility`,
  `unloaded`; `closeout.delayRecord`; the assistant `unload_stop` commit.
- **Server refuses:** as S5 for custody order; the assistant disposal-ticket intent refuses an already
  billed load, a cross-load mismatch and a duplicate facility ticket (`assistantCommitService.ts:636-697`).

### S7 Site sign-off
- **Procedures:** `closeout.ticketOpen / lineAdd / eventRecord / eventClose / sitePrepare / siteSign /
  state / whyTheseHours` (`closeoutRouter.ts:207-428`).
- **Server refuses:** a line or event after signing, an end before its start, signing when not
  prepared, already signed, paper scan without evidence, unclosed site events, the ticket changed
  between review and signature, authority revoked/expired/exceeded, device auth without or with bad
  attestation (`closeoutRouter.ts:89-120`; `siteCloseout.ts:112-131`); a disposal line naming another
  job's or an unverified ticket (`disposalVerification.ts:49-50`).
- **Not enforced / decided elsewhere:** a signer with **no** authority row is *permitted* and marked
  `withinAuthority: "unknown"`, deliberately ("reviewed later", `siteCloseout.ts:121`) — decision D2.
  Billing transitions during prepare/sign run with `refuse:false`, so an illegal one is skipped
  silently (`serviceTicketService.ts:41-43`). `ticketOpen` does not scope-check `tripId` (`:225`).
  `fieldRoute.compliance.sign` is a second, legacy signing endpoint still live (`routers.ts:1941`). → G8.

### S8 Close
- **Procedures:** `fieldRoute.trips.update` (`status: complete`), `closeout.state` (q, a derived,
  unstored state: OPEN … BILLING_READY, `siteCloseout.ts:208-230`).
- **Not enforced:** nothing closes a trip but the unguarded `trips.update`; postings never reach
  `dispatched / in_progress / completed` — server writes stop at `staffed` (`dispatchLifecycle.ts:21-41`).
  → G1.

## 4. Prerequisites — server gaps, in the order the screens need them

None is a new engine; each is a guard, a wiring of an existing engine, or a deletion.

| # | Gap | Needed by | Shape of the fix |
|---|---|---|---|
| G1 | Trips have no state machine; posting never passes `staffed` | S1, S3, S8 | a transition table enforced in `trips.update`/`create` (refuse, don't skip) |
| G2 | Departure is not gated | S3 | wire `evaluatePreDeparture` (exists, `dispatchLifecycle.ts:302`) into the `→ in_transit` transition |
| G3 | A failed pre-trip opens nothing; operator id comes from the client | S2 | take the operator from the session; a failing inspection raises a defect / hold through `maintenance` |
| G4 | GPS confirmation does not stamp the stop; no `pending` guard; stop not checked against the trip | S4, S6 | guard + scope check in `confirmZoneEvent`; decide whether a confirmed GPS arrival becomes boundary evidence (D1) |
| G5 | Per-boundary confirmation unwired | S4, S6 | SPINE item 1's consumer: a stop-timing read that calls `boundaryEvidenceForStop` |
| G6 | `phoneLocationGate` unwired | S3, S4 | call it from `submitBreadcrumb` (SPINE 4d) |
| G7 | Custody without a bound manifest; `tripId`/facility unscoped | S5, S6 | refuse custody before `bind`; scope-check the bound references |
| G8 | Silent billing skips; legacy `compliance.sign`; unscoped `tripId` on ticket | S7 | `refuse:true` on the sign path; retire or redirect `compliance.sign` |
| G9 | Package sync never applies `recordUpdates`; conflict store is test-only | S0 (conflicts) | real version store + apply path — or the screens state that offline edits are captures, not edits |
| G10 | No runtime mounted outside the board; no native shell | every screen | mount the runtime for the field portal; the Capacitor shell is HS1's, and GPS on the web adapter is unavailable by design |

## 5. Decisions for the owner

- **D1 — Is a confirmed GPS arrival evidence for `arrivedAt`?** Today the resolver reads only
  assistant commit receipts. Either a GPS confirmation writes a receipt the resolver reads, or the
  stop shows the GPS proposal beside the typed time and never merges them.
- **D2 — May a signer with no recorded authority sign?** The code says yes, marked `unknown`, for
  later review. The alternative is to refuse, which needs every customer's signatories loaded first.
- **D3 — First screen to build.** Recommended: S0 (sync status) with S1 (my trips), because every
  later screen needs both and neither needs G4–G9.
- **D4 — Web first or native first.** The web adapter cannot capture GPS or camera; a web-first S4–S6
  would be typed-only, labelled as such.

### Decided — confirmed by the owner on 2026-10-09

Proposed in review on 2026-10-09 and confirmed by the owner, all four as recommended:

- **D1 — yes.** The driver's confirmation is the person step in propose → confirm → commit. Store the
  arrival with its source (GPS-detected, driver-confirmed), the GPS accuracy and the confirmation
  time; a correction keeps the original value; a stop's arrival is confirmed once.
- **D2 — yes, provisionally.** Customer representatives often have no account. The signature is
  marked "authority unverified", and its lines do not become billing candidates automatically: they
  wait for office review, or for customer configuration that explicitly accepts them.
- **D3 — S0 with S1**, as recommended above.
- **D4 — web first, device-verified.** Build the screens web-first, since the logic and the server
  gates are shared. No screen that needs GPS or the camera is done until it runs on a device inside
  the Capacitor shell, and that shell is started before S4–S6, not after.

### Further decisions, 2026-10-09

- **Departure override — not yet.** `at_risk` stays a hard refusal at departure. A manager override
  comes later as its own change, and only with a reason, the manager's identity and an audit record.
- **A driver's own trips come from the server.** S1 reads `fieldRoute.trips.mine`, which resolves the
  caller's own operator record and returns only that operator's open trips, instead of the
  organization-wide `fieldRoute.trips.list` filtered on the phone. `trips.list` itself is unchanged
  and still answers anyone holding `trip.read`, drivers included; narrowing it is a separate change.

### Trip-read authorization — D5 to D8, decided 2026-10-09

The G1.1 audit found that `trip.read` meant three different things: reading a trip a procedure has
already narrowed to the caller, reading every trip in the organization, and (through `trip.write`)
changing any trip in it. Drivers held all three.

- **D5 — organization-wide trip reads are their own permission.** `trip.read_all`, granted to every
  role that held `trip.read` except driver (dispatcher, mechanic, shop lead, safety, office,
  management, legal, auditor). `fieldRoute.trips.list` moves to it; `fieldRoute.trips.mine` stays on
  `trip.read`. Rejected: gating the list on `dispatch.read`, which would have taken it from mechanics,
  shop leads, safety and legal for no stated reason. `trip.read_all` grants a list and nothing else —
  each procedure keeps its own permission and scoping.
- **D6 — the Active Trip widget reads by permission.** Offered on `trip.read` (gated on `trips.mine`),
  so drivers keep it; its reader lists the organization's trips only for a role holding
  `trip.read_all`, and a driver's tile reads `trips.mine`. Before, a driver's tile could open any
  organization trip by its number. The called procedure remains the boundary, not the registry.
- **D7 — a driver writes only their own trip.** `trips.create`, `trips.update`, `tripStops.create`,
  `tripStops.update` and the assistant's stop commit were scoped to the organization only: a driver
  could change or cancel another driver's trip. Owner's decisions, 2026-10-09: a new
  `trip.write_any` (dispatcher, office, management) writes any trip in the organization and alone may
  create or cancel one; `trip.write` without it (a driver) writes only trips assigned to their own
  operator record — moving them forward, editing their stops — and another operator's trip answers
  "not found". No operator record, or two, writes nothing. Mechanic, shop lead, safety, legal and
  auditor still hold no `trip.write`. The manager override stays deferred.
- **D8 — every trip's stops is an organization-wide read.** `tripStops.list` without a trip now needs
  `trip.read_all` in the acting organization; with a trip it stays on `trip.read`, the trip still
  checked against the organization. The AI tool `read.tripStops` calls the procedure as the driver,
  so the procedure is its boundary; the tool caller is not wired into production yet.

Still open from the same audit, not changed here: universal search and the timeline list trips under
`trip.read` (`surfacesService.ts:346, :423`), and two non-self-scoped analytics metrics require only
`trip.read` (`metricRegistry.ts:74, :87`). Per-trip reads (a named trip's stops) are organization-
scoped, not owner-scoped; that belongs with D7's matrix.

### Showcase exposure — finding, 2026-10-09

`/showcase/*` routes are mounted in production builds (`App.tsx:107-114`, no `import.meta.env.DEV`
guard). They read **real** procedures as the signed-in user — `/showcase/trips` lists the
organization's trips through `fieldRoute.trips.list` — under a banner that says "Demonstration data".
Writes are refused by a client-side tRPC link (`showcaseGuard`), which is a convenience, not a
boundary: the server authorizes every call either way, so nothing here exceeds the caller's own
permissions. The defects are the misleading banner and production exposure. Proposed separately:
either guard the routes to development builds (as `/dev` is, with the built-output exclusion check),
or keep them and replace the banner with one that says the data is live. Not changed here.

### Build order this implies

The server prerequisites come before any driver screen that depends on them. A *Depart* button over
today's server (G1, G2) would only look safe. The first checkpoint is therefore **G1 (trip state
machine) + G2 (departure gate) + S0/S1**, with S0/S1 limited to what needs neither.

## 6. What this plan does not do

It writes no code, migration or engine; it does not change `SPINE_WIRING_PLAN.md` (guarded byte for
byte by `server/spineWiringPlan.test.ts`); it does not decide HS_CONTRACTS §3; and it does not touch the
showcase pages, whose production status is a separate owner decision.
