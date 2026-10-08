# End-to-end operations integration track

Branch `feat/end-to-end-operations-integration`, cut from `main` at `a183b1a` (#134, v23.31). The work goes one checkpoint at a time, and each checkpoint stops for approval. Nothing here is merged until the owner approves it.

This file holds two things:
- the dependency map the work order asked for (pre-work);
- the record of each integration checkpoint as it lands.

The do-not-rebuild inventory in the work order is binding: the defect lifecycle, dispatch readiness and override, the finance engines, the AI Secretary safety architecture and the knowledge pipeline. A checkpoint that seems to need a new engine stops and checks that inventory first.

## Dependency map at `a183b1a`

The map was produced by reading the tree, not from memory. The claims later checkpoints depend on were re-checked by search:
- no production insert into `loads`;
- nothing sets `loadProfiles.classificationStatus` to `verified`;
- no client call to `invoicing`, `ar`, `bank`, `period`, `closeout` or `eld`;
- no reader of `dailyLogs`;
- no `sourceProfile` anywhere.

The status words used below:
- **implemented**: an engine, a router and a real UI page that are wired together;
- **partial**: some of that, with the gap named;
- **backend-only**: an engine and a router, but no UI;
- **UI-only**: a page on invented data;
- **stub**: a placeholder.

| Subsystem | Status | Backend | UI | Gap that matters for this track |
|---|---|---|---|---|
| HOS / ELD / logbook | partial → **showcase added (CP1)** | `server/_core/hos.ts`, `server/_core/eld/*`; the `hos.*` and `eld.*` routers | `/hos-verification` (rule verification only) | No duty-status logbook UI existed before CP1. `eld.*` has no client caller. `dailyLogs` is unused. There are two HOS paths: `hos.status` over `dutyRecords`, and `eld.hosStatus` over `eldEvents`. |
| Client portal | implemented (customer side) | `portalRouter`, `trackingRouter`, `clientServicesRouter` | `/customer`, `/client`, `/t/:token` | The office-side management (`portalAdmin`, `clientServices`) has no UI. |
| Jobs | partial | `fieldRoute.jobs.*`, `server/db.ts` | `/jobs` is a stub; `/dispatch/:jobId` reads one job | `jobs.location` is free text. Nothing in the UI lets the office create or list jobs. |
| Loads | partial (read-only) | read by surfaces, closeout, portal and readiness | customer-facing only | **No production code inserts `loads`.** |
| TDG / SDS / classification | partial | `fieldRoute.compliance.loads` (that is `loadProfiles`), `complianceSecretary.dangerousGoodsAssist` | showcase only | **Nothing ever verifies a classification**, so readiness cannot pass a dangerous-goods load. |
| Dispatch | partial | `server/_core/dispatchReadiness.ts` (`evaluateDispatchReadiness`, `requestOverride`), `dispatchGateRouter` | `/dispatch/:jobId` (readiness and role assignment) | There is no dispatch board or list. Overrides and awards have no UI, by design. |
| Disposal | partial | `facilityDirectory`, `manifestCustody`, `disposalTickets` writers | `/disposal-finder`, `/disposal-directory`, `/commercial-office` | `server/_core/disposalReconciliation.ts` has no consumer. |
| Documents / evidence | partial | `recordsRouter`, `evidenceSeal`, `documentControl` | `/records` (real); `/evidence` is a stub | `documentControl` and `paperwork` have no UI. |
| Completion packages | backend-only | `closeout.completionPackageRender` | none | `closeout` has no client caller. |
| Billing | partial | `server/_core/billing.ts`, `linePricing`, `rateResolution`, `customerCommercial` | rate sheets, contracts, customers, setup | There is no ticket or charge-line billing UI. `billingAdjustment.ts` has no consumer. |
| Invoicing | backend-only (office) | `server/invoicingRouter.ts`, `invoiceDraft.ts` | the customer portal lists invoices | `trpc.invoicing.*` is never called. |
| AR / cash / period close | backend-only (apart from aging) | `server/cashRouter.ts` (`ar`, `bank`), `periodRouter` | the aging view in `/commercial-office` | No `trpc.ar`, `trpc.bank` or `trpc.period` calls. |
| Workspace authorization | implemented | `roleProcedure`, `server/_core/recordsAuthorization.ts`, `workspaceAccess` | `/login`, `/workspaces`, the portal switcher | none |
| Showcase routing | implemented | `client/src/lib/showcaseGuard.ts` (mutations refused), `server/clientTruth.test.ts` | `/showcase/*` | Dispatch, driver and finance showcases are missing. HOS was missing until CP1. |

Client → site → tank/source profile does **not exist** (Integration Checkpoint 2 territory):
- there is no `sourceProfile`, and the only tanks are `bulkFuelTanks`;
- `locationIdentities` and `siteAccessPoints` carry no customer key;
- `loadProfiles` hangs off `jobId`.

Checkpoint 2 adds it; see its record below. The map above stays as it was at `a183b1a`. Since then, `main` v23.32 (#152, `cf6181e3`) added a billing UI: `/billing`, `/billing/jobs/:jobId`, `/invoices/:invoiceNumber` and `/receivables`, Billing and Receivables menu items, and 38 `billing.*` procedures. The Billing, Invoicing and AR rows above predate it, and Checkpoint 3 should plan from current `main`, not from those rows.

There is no separate driver app. The driver experience is the `field_workforce` workspace of `/portal`.

## Pre-existing failures (recorded separately; not this track's)

The baseline gate on `a183b1a` ran on a fresh, uniquely named disposable database and passed:

| Measure | Result |
|---|---|
| Test files | 544 |
| Tests | 8431 passed, 3 skipped, 0 failed |
| Tables | 511 |
| Role-authorized procedures | 984 |
| Bare procedures | 0 |
| Gate 7a | PASS |

One latent, order-dependent failure existed on `main` at that baseline. It has since been fixed on `main` by `ac79a1e1` (#154): the test now looks for its own delivery by event id. As recorded then:
- **The test:** `server/integrationGateway.test.ts`, "subscribes a webhook … goes dead".
- **The cause:** it subscribes to `test.*` and asserts that the last body posted is its own event. `server/outboxLease.test.ts` leaves an undelivered `test.event` row in the shared outbox.
- **When it fails:** whenever `outboxLease` runs first against the same database. That happens when vitest's duration cache orders it first.
- **Reproduced on unmodified `main`:** `vitest run server/outboxLease.test.ts`, then `vitest run server/integrationGateway.test.ts`, on one fresh database, fails the same assertion. The suite run alone on a fresh database passes.

It was left for its own change, because a fix does not belong in an integration checkpoint, and #154 was that change.

## Development scoreboard

Each column needs evidence in the tree.

| Capability | Backend | API | Permissions | Real UI | Showcase | Tests | E2E connected |
|---|---|---|---|---|---|---|---|
| HOS clocks and determination (ELD ledger) | yes | `eld.hosStatus` | `hos.read` (+ `eld.read` for another operator) | no | **yes — `/showcase/hos` (CP1)** | yes | no |
| HOS rule verification | yes | `hos.limitPromote` | `hos.rule.verify` | `/hos-verification` | no | yes | no |
| Client → site → tank/source profile | yes (0250/0251) | `sourceProfile.*` | `source_profile.read` / `.write` / `.verify` | **`/source-profiles` (CP2)** | no | yes | no (CP3 connects it to jobs) |

## Integration Checkpoint 1 — HOS/ELD logbook showcase

**Route:** `/showcase/hos`, mounted inside `ShowcaseFrame`.

**What it does.** It runs the real engines in the browser over an invented ledger:
- `evaluateHos` (`server/_core/eld/hosEngine.ts`);
- `assessDeviceChain` (`shared/eld/chain.ts`);
- the server's seeded schedules, exactly as seeded: unverified.

It composes them the way `eld.hosStatus` and `loadHosLedgerWindow` do. The only code of its own is layout arithmetic for the logbook grid. A test holds that arithmetic to the engine's own duty-day clocks, minute for minute.

**What it does not do:**
- It writes nothing. The page holds no mutation, and the showcase link would refuse one.
- It makes one server read, `hos.profileList`, which the server authorizes (`hos.read`). A refusal is shown as a refusal.
- It adds no procedure, permission, table or migration.

The demonstration rows use `DEMO-HOS-…` refs and counter "hashes". The ledger's own contract refuses them (`prepareEldBatch` → `schema_invalid`), so they could not be appended to `eldEvents` even by mistake. The `DEMO-HOS-` identifiers are quarantined to `client/src/showcase/` by `server/clientTruth.test.ts`.

**The states the scenarios put on screen**, each one the engine's own:

| Scenario | Engine state |
|---|---|
| Typical day, unverified schedule | `HOS_LIMIT_UNVERIFIED`; verdict UNKNOWN; no remaining figure |
| Correction | `HOS_CORRECTION_APPLIED`; the original is superseded and left out of the log |
| Personal conveyance | `HOS_SPECIAL_CATEGORY_UNMAPPED`; reported beside the log, not counted |
| Device chain gap | `HOS_DATA_GAP`; the missing range is reported, never filled |
| Authority not established | `HOS_PROFILE_UNKNOWN`, with the missing rung named |
| No duty day designated | `HOS_TIMEZONE_UNKNOWN`; rolling windows only |
| Empty ledger | `HOS_NO_DUTY_RECORD`; nothing is drawn |

**What it deliberately does not show:** a "within" or "exceeded" verdict. That needs verified figures, and those come only through `hos.limitPromote` by a person. The showcase will not mark a seed as verified to make the screen look finished.

**Files:**
- `client/src/showcase/hos/hosDemoLedger.ts`
- `client/src/showcase/hos/hosShowcaseModel.ts`
- `client/src/showcase/hos/HosLogbookView.tsx`
- `client/src/showcase/hos/HosLogbookWorkspace.tsx`
- `client/src/App.tsx` (the route)

**Tests:**
- `server/hosShowcase.test.ts`
- `client/src/showcase/hos/HosLogbookView.dom.test.tsx`
- four new states in `client/src/a11y/a11y.dom.test.tsx`
- `server/clientTruth.test.ts`, extended: the page is framed, the identifiers are quarantined, and the panels are sourced at a pinned count
- `server/a11yCoverage.test.ts`, which names the container

Integration Checkpoint 1 merged to `main` as `74bd88d` (#160).

## Integration Checkpoint 2 — client → site → tank/source profile

**Route:** `/source-profiles` and `/source-profiles/:profileRef`. This is a real page on real data, not a showcase, and it is in the dashboard navigation as "Source profiles".

### What existed, and what was missing

This was surveyed on `main` `74bd88d` before any code was written: 512 tables, every router, and every relevant enum.

What already existed:
- **Customer:** `customerAccounts` is the canonical customer record. Its book, `financialEntityId`, is the tenant boundary.
- **Site:** `locationIdentities` (leases and wells) and `facilities`.
- **Documents:** `evidenceRecords`, which are sealed and versioned, plus the existing `fieldRoute.evidence.upload` and the `evidenceInScope` check.
- **Waste streams:** `wasteStreamVocabulary`.
- **Patterns to reuse:**
  - The person who proposes is not the person who confirms (`geo.accessDecide`, `promoteRule`).
  - An `ai_extracted` value names its source document (`chargeDefinitions`).
  - Each field carries its own source and confidence (`proposalFields`).
  - Trust-bearing inputs are refused, not dropped (`REFUSED` in `routers.ts`).

What was missing:
- Nothing tied a site, or anything at a site, to a customer. `locationIdentities` has no customer or organization key.
- No table existed for a tank, container, sump or pit (grep: zero).
- `loadProfiles` hangs off a job, keeps no record of who said what, and is never verified in production.
- Nothing distinguished what a client said from what a machine read.

### What it adds

| Item | What it is |
|---|---|
| `0250_source_profiles.sql` | `sourceProfiles`: one source for one customer account at exactly one site, a location or a facility. `sourceProfileFacts`: one row per statement. Nine CHECK constraints. |
| `0251_source_profile_guards.sql` | Four triggers, below |
| `server/_core/sourceProfile.ts` | The rules, pure |
| `server/sourceProfileService.ts` | Database reads and writes under `commercialScope` |
| `server/sourceProfileRouter.ts` | `sourceProfile.{list, get, create, factRecord, factReview}` |
| `shared/sourceProfileVocabulary.ts` | The enum lists and the words a person reads |
| `client/src/pages/SourceProfiles.tsx` and `SourceProfilesView.tsx` | The page |

**Facts.** Each fact row records what the statement says and where it came from:
- **The statement:** the key and its value, normalized for shape only. A dangerous-goods class keeps its subsidiary classes, as printed: `3 (6.1)`.
- **Who said it:** `client_supplied` names a contact on the account or a person; `machine_extracted` names its extractor and confidence; `staff_recorded` names the user who recorded it.
- **The document:** the evidence record behind it, and where in the document.
- **Dates:** the revision label and date, the effective date and the expiry date.
- **The review:** written once, by a second person.
- **Supersession:** pointers in both directions. A correction names the open claim it corrects. That claim stays open beside it, and if their values differ the key reads as a conflict until a person decides.
  - Verifying the correction supersedes it, and every open claim further back in the chain, so a correction of a correction closes the original too.
  - A rejected correction leaves the original standing.

**What the four triggers refuse:**
- deleting a profile or a fact;
- changing a profile's customer, book, site or kind;
- rewriting anything a fact says;
- a second review;
- reviewing a superseded fact;
- reversing a supersession.

### How the three kinds of statement stay apart

A key's standing is one of: `verified`, `verified_expired`, `conflict`, `client_supplied`, `staff_recorded`, `machine_suggested`, `not_supplied`. The screen shows each in words and with a mark.

**A machine reading:**
- is admitted only with its document, extractor and confidence;
- can never replace what somebody said;
- reads as "Machine suggestion — not a fact" until a person verifies it.

**Verifying a fact:**
- It is `sourceProfile.factReview`, under `source_profile.verify` (safety and management, a sensitive permission). Its note must be at least 10 characters.
- The person who recorded the fact cannot review it.
- A regulatory fact can be verified only with a document behind it: SDS, TDG status, UN number, shipping name, class, packing group.
- Verifying a new value supersedes the old one and keeps it, so every version stays.
- The profile row is locked during review, so two concurrent verifications cannot both become current.
- A revision is not verified before its effective date, judged by the UTC day (`NOT_YET_EFFECTIVE`), so the value in force stays current until then. This is the `documentValidity` rule: not yet effective is not valid. The screen says so beside the claim and offers no Verify until that day.

**Disagreement.** Two open claims that disagree, or an open claim that disagrees with the verified value, is a `conflict`. A person decides.

**What LeaseOS does not decide:**
- Placards and disposal authorizations are not facts here, and the screen says so.
- A UN number is checked for shape (UN plus four digits), never looked up.
- A class is accepted only if it is one `TDG_CLASS_KNOWLEDGE` already knows.

**Documents are captured through Quick Capture.** The page opens no file picker and uploads nothing itself; that is SPINE item 3, held by `spineItem3Structure.test.ts`. "Capture a document" calls `startQuickCapture` (in `client/src/pages/sourceProfileCapture.ts`) with a scanned-document action:
- When a field runtime is mounted, the capture goes to its gated outbox, which keeps it through being offline.
- Otherwise the person is sent to the evidence surface. That leaves the page, and what they had typed is kept for their return. It is kept for that person only: a fact is recorded in the name of whoever presses Record, so another person signed in on the same device starts with an empty form. Offline with no runtime, the button waits for a connection.

A fact names an evidence record by its number, and `evidenceInScope` checks the number against the caller's tenant. That record carries the document's identity and its capture provenance.

**What the capture seam cannot do yet: file a document that belongs to no job or unit.** A source document is such a document.
- In the web app no runtime is mounted (`mountBrowserFallbackRuntime` has no caller), and the evidence surface does not file one either.
- On a device, the outbox queues only captures that relate to a job or unit (`Outbox.queue`), so a source document would stay a local draft.

So today a fact links to an evidence record that already holds the document. Filing source documents through capture means extending the seam, so that a capture can relate to a source profile and the server seals it. That is a decision for the owner, and this checkpoint does not make it. Since `main`'s sync re-check (`a4f58c9c`, #149), `sync.receivePackage` re-checks every packaged item against `CAPTURE_POLICY` by the capture kind the server sealed, and refuses an undeclared kind or an unsealed item. An extended seam must therefore keep a declared kind with a server seal. `scanned_document`, the kind this screen uses, is declared and allowed offline.

**What the page offers follows the server.** `sourceProfile.list` and `.get` return `viewer` flags, decided by `authorize` in the acting organization (the `seesRates` idiom):
- `canWrite`: `source_profile.write`;
- `canVerify`: `source_profile.verify`;
- `canChooseCustomer`: `commercial.customer.read`.

Safety, for example, records and verifies facts but is told it cannot add a source, because adding one starts from the customer list. The flags open nothing; every procedure still refuses on its own.

**The book is proven in every handler.** Each resolver names `commercialScope(ctx.user.id, financeScopeFor)`, the customerCommercialRouter convention that `financeScopeCoverage.test.ts` reads:
- A profile takes its customer account's book. An owner sent with a create (`financialEntityId`, `customerAccountId` or `orgRef`) is refused.
- The list filters by the caller's books in the query itself, before the limit, and says when a page is cut short.
- A foreign profile, fact or customer is answered exactly as one that does not exist.

**The database holds the same lines** if the service is bypassed:
- a machine value with no document, extractor or confidence;
- an SDS with no document;
- a verified regulatory fact with no document;
- a review by the person who recorded the fact.

### Permissions

| Permission | Roles | Procedures |
|---|---|---|
| `source_profile.read` | auditor, controller, dispatcher, management, office, safety | `sourceProfile.list`, `sourceProfile.get` |
| `source_profile.write` | dispatcher, management, office, safety | `sourceProfile.create`, `sourceProfile.factRecord` |
| `source_profile.verify` (sensitive: fails closed without its audit row) | management, safety | `sourceProfile.factReview` |

Drivers hold none of these. Checkpoint 3 reaches the driver through the job and the load, not through this page.

### AI Secretary integration point

`server/_core/ai/tools/registry.ts` gains one read tool, `read.sourceProfile` → `sourceProfile.get`.

`propose.sourceProfileFact` is recorded in `PROPOSE_TOOLS_NOT_POSSIBLE_YET`: it needs a form. When it exists, a value read from a document lands through `factRecord` as `machine_extracted` with its document, and only a second person's `factReview` verifies it. The Secretary is given no tool that records or verifies a fact.

### Not in this checkpoint

- **Connection to jobs, dispatch readiness and the driver:** that is Checkpoint 3. `loadProfiles` and `evaluateDispatchReadiness` are unchanged.
- **A client-portal submission path:** client-supplied facts are recorded by the office, naming the contact. The portal's `portalSubmissions` → `portalAdmin.submissionReview` path is the place to add customer self-submission, in its own change.
- **Retiring a source:** profiles are never deleted, and no retire procedure exists yet.
- **Cross-key consistency:** for example, a verified "not regulated" beside a verified UN number. Each key is resolved on its own.
- **Withdrawing a verified fact without a replacement: decision pending.** Today a wrongly verified fact can only be replaced by verifying another value of the same key. Withdrawing it needs a withdrawn state on facts, and a trigger that allows it once. That is a change to 0250/0251, and it was left for the owner to decide rather than made here. It should land before Checkpoint 3 hands verified facts to dispatch.
- **The as-of day is the UTC day.** That is the repository's convention for date-only checks (`customerCommercialService` `dayKey`, `commercialLifecycle`). In the local evening a document therefore reads expired early, and a revision becomes verifiable early.
- **Site choices come from the existing reference lists, capped at 100.** Those are `listLocationIdentities` and `listFacilities`. A site that isn't listed can be named by its number, which the server checks. A searchable site lookup would be a new procedure, and was not added.

### Review before merge

A read-only, thirteen-agent adversarial review of the first Checkpoint 2 commit ran six lenses: authorization and tenancy, database integrity, requirements, client, rules, and repository guards. An independent skeptic tried to refute every finding, then a completeness critic looked for what they had missed.

Several lenses reported the same defect, so the findings below are counted once each: 24 in all. A second nine-agent review then examined the fixes themselves. It confirmed and led to fixes for:
- a deadlock between creates for different customers at one new site;
- the archive check repeated under the lock;
- a correction of a correction left open;
- the customer filter (now every customer owning a source, archived ones included, and kept across navigation);
- the typed draft kept across the capture hand-off;
- offline capture without a runtime;
- Verify before the effective date;
- two weak tests.

It also established the capture-seam limit described above.

| Outcome | Count | What |
|---|---|---|
| Fixed | 18 | Including the four gate guards |
| Mitigated (a limit of an existing list), recorded above | 1 | The site-list cap |
| Refuted with proof | 3 | Safety seeing customer contacts; corrections by any writer; case-only conflicts |
| Repository convention, recorded above | 1 | UTC day |
| Pending owner decision | 1 | Withdrawal, which needs a schema change |

The classification is in the PR.

### Mutation recheck

Each rule above was broken in the source, one at a time, with its tests run against the break and the file restored byte for byte (sha256 checked). Three breaks first went unnoticed: the duplicate read made a locking read again, the archive check under the lock removed, and the runtime's capture note claiming a filing. A fourth, creates for one customer no longer serialized, was caught only when the race fell one way.

- **The three about locking** now have tests that prove the ordering instead of racing for it. A raw transaction holds a lock the service will meet: the other create's, the archive's, or a gap lock that stops a create at its insert. The test then watches the service's statement wait on that lock (`information_schema.PROCESSLIST`) before letting it go. A create must hold its customer's account row until its insert commits, so a lock taken outside its transaction fails. Two creates for different customers in one book must both reach their insert while the other is still open, so neither may wait on anything the other holds: the account row, the book, the site, or a locking duplicate read.
- **The capture notes** are now checked word for word in all three states: evidence surface, runtime, and offline without a runtime. Nothing on the record form, in its text or its attributes, says the document is filed. The one exception is the runtime note's "not yet filed". The Quick Capture action itself is pinned whole.

The results are in the PR.
