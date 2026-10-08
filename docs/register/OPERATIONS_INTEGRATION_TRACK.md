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

One latent, order-dependent failure exists on `main`:
- **The test:** `server/integrationGateway.test.ts`, "subscribes a webhook … goes dead".
- **The cause:** it subscribes to `test.*` and asserts that the last body posted is its own event. `server/outboxLease.test.ts` leaves an undelivered `test.event` row in the shared outbox.
- **When it fails:** whenever `outboxLease` runs first against the same database. That happens when vitest's duration cache orders it first.
- **Reproduced on unmodified `main`:** `vitest run server/outboxLease.test.ts`, then `vitest run server/integrationGateway.test.ts`, on one fresh database, fails the same assertion. The suite run alone on a fresh database passes.

It is left for its own change. A fix does not belong in an integration checkpoint.

## Development scoreboard

Each column needs evidence in the tree.

| Capability | Backend | API | Permissions | Real UI | Showcase | Tests | E2E connected |
|---|---|---|---|---|---|---|---|
| HOS clocks and determination (ELD ledger) | yes | `eld.hosStatus` | `hos.read` (+ `eld.read` for another operator) | no | **yes — `/showcase/hos` (CP1)** | yes | no |
| HOS rule verification | yes | `hos.limitPromote` | `hos.rule.verify` | `/hos-verification` | no | yes | no |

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

**Next checkpoint (awaiting approval):** Integration Checkpoint 2 — client → site → tank/source profile with verification states.
