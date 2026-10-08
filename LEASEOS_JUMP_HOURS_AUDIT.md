# LeaseOS — Jump Hours & Ticket Reconciliation
## Phase JH-0: Repository Discovery and Architecture Audit

**Status:** audit only. No application code, schema or migration was changed.
**Baseline:** branch `ccr-b1d975de-lv1sjk`, commit `968946d98c223adcf09e1180752b940106bbc00f`, `LEASEOS_RELEASE` = `v23.32`.
**Companion files:** `LEASEOS_JUMP_HOURS_TEST_PLAN.md`, `LEASEOS_JUMP_HOURS_CHECKPOINT.md`.

---

## 0. Summary

LeaseOS already has most of the building blocks this feature needs. The work is to connect them and close specific gaps, not to build a parallel engine.

| Concern | What already exists | Verdict |
|---|---|---|
| Contractual minimum + upward increment | `server/_core/rateResolution.ts` `priceQuantity` (L132) applies `billingIncrementMillis` + `roundingMode`, then `minimumQuantityMillis`, then `minimumChargeCents`, as **separate** fields on a versioned, second-person-approved rate line | **Reuse.** The prototype's `max(actual, minimum)`-then-round conflation does not exist here |
| Rule versioning / snapshot | `rateSheetVersions` + `jobCommercialSnapshots` (`customerCommercialService.ts` `jobSnapshotCapture` L845, `resolveRateForJob` L986); `billingSnapshots` frozen at invoice approval | **Reuse** for billing. Payroll overtime has no rule model yet |
| Actual work time | `fieldTicketEvents` (per-clock segments, `drizzle/schema.ts:1387`), `fieldTicketRevisions` (hashed frozen snapshots, :5278), `tripStops`, `payrollTimeEntries` | **Reuse**, but there is no DB-level immutability for ticket time |
| Overlap detection | Half-open interval predicate `server/_core/bookingConflict.ts:35` `windowsOverlap` (dispatch bookings only) | **Gap.** Nothing checks ticket-vs-ticket, event-vs-event, or ticket-vs-payroll/ELD time |
| Payroll | `payrollEngine.ts`, `payrollCompensation.ts`, `payrollSchedule.ts` (P0–P2) | **Gap.** No overtime calculation, no workweek, no statutory rule rows, export is a stub |
| HOS / ELD | `eldEvents` hash-chained ledger, DB triggers refuse UPDATE/DELETE (`0220_eld_event_ledger.sql:117`); `payrollActivityAffectsHos()` returns `false` | **Keep separate.** Add a write-path census so billing/payroll can never write HOS time |
| LISO S audit | `docs/lisos/LISO_00_ARCHITECTURE_LOCK.md`, `LISOS_REPOSITORY_RECONCILIATION.md` | **Design only. No code.** Exception Centre derives exceptions and stores nothing |
| Approval / SoD | Commercial approval ledger `_core/commercialApprovalService.ts:28` `decide()`, already reused by payroll (`payrollCompensationService.ts:299`) | **Reuse** for overlap resolution approvals |

The phrase "jump hours" already exists in the repo with a **different meaning**. See §2.1. This needs an owner decision before JH-1.

---

## 1. Baseline

See `LEASEOS_JUMP_HOURS_CHECKPOINT.md` for commands and results. In short:

- The working tree was clean at the start of the audit.
- `pnpm check` (`tsc --noEmit`) **passed**.
- The full `vitest run` was executed. Results are recorded in the checkpoint. With no `DATABASE_URL`, every `.db.test.ts` suite is skipped by design.
- `pnpm build`, `scripts/ci-gate.sh`, migrations against MariaDB, and DB-backed suites were **not** run.

---

## 2. Existing components, by concern

### 2.1 "Jump hours" as currently used in the repo

- `billingRateCards.jumpHourRate` (`drizzle/schema.ts:873`, migration `0006_clean_namor.sql`). It is set via `fieldRoute.billing.rateCards` (`server/routers.ts:1399,1413`). This is a legacy rate-card table.
- `client/src/showcase/BillingSafetyWorkspace.tsx:85-170` is a demo calculator. There, "jump hours" is an **entered count of hours priced at a separate `jumpHourRate`**, not a minimum or rounding rule.
- No jump-hour event type, clock or computation exists anywhere.

**Decision required (D-JH-1):** define "jump hours" for LeaseOS:
- (a) a contractual minimum and upward increment applied to hourly work, which is the meaning in the JH brief;
- (b) a separately rated hour type (a short move or "jump" between sites), which is the legacy meaning; or
- (c) both, under distinct names.

The audit recommends:
- Retire `billingRateCards.jumpHourRate` in favour of `chargeDefinitions` rate lines.
- Use `RATE_LINE_KINDS` `minimum_hours` / `minimum_callout` (`shared/commercialVocabulary.ts:12`) for (a).
- Introduce a named `jump_move` kind only if (b) is a real contract term.

### 2.2 Actual work time — field tickets and evidence

| Store | Location | Notes |
|---|---|---|
| `fieldTickets` | `schema.ts:1221` | `startedAt`, `completedAt`, `operatorId`, `unitId`, `customerAccountId`, `jobId`. **No timezone, no contract FK** |
| `fieldTicketEvents` | `schema.ts:1387` | This is the actual time-segment record. It holds `eventType`, `clock` (duty / payroll / job / customer_billing / equipment / standby / travel / disposal / internal_service), `occurredAt`, `endedAt`, `durationMinutes`, `billableMinutes`, `source`, `confidence`. **No operator/unit column**; those are inherited from the ticket |
| `fieldTicketLines` | `schema.ts:1277` | `quantity` is a **double** and is converted to millis at pricing; also `periodStartAt`/`periodEndAt` and `amendsLineId` |
| `fieldTicketRevisions` | `schema.ts:5278` | Frozen `snapshotJson` + `snapshotHash`; kinds `site_signed` / `post_site_supplement` / `final` / `amendment` |
| `fieldTicketSignatures` | `schema.ts:1335` | Verdict logic is in `server/_core/fieldTicketSignature.ts:64`. An `amendment` revision makes a signature stale |
| `tripStops` | `schema.ts:654` | arrival / setup / operation / departure timestamps with `recordedSource` |
| `payrollTimeEntries` | `schema.ts:3510` | `startedAt`, `endedAt`, `minutes`, `activity` (includes `break`), `source` (includes `field_ticket`), `supersededByEntryId` |

**Write paths for ticket time:**
- `server/closeoutRouter.ts:268` `eventRecord`. It refuses site events after a signature and refuses an end before the start.
- `server/closeoutRouter.ts:298` `eventClose`. This **updates `endedAt` in place**, once only.
- Corrections are new events with `source: human_corrected`.

Original timestamps are protected by convention and by the hashed revision snapshots. They are **not** protected by append-only rows or triggers. Only the ELD tables have DB triggers.

**Device capture:** `client/src/runtime/` (`contracts.ts`, `outbox.ts`, `syncEngine.ts`).
- Device sequence numbers exist **only for ELD** (`eldOutbox.ts:305`).
- Ticket time arrives through server tRPC calls, not a device ledger.
- `syncPackages` stores `deviceClockAt` / `clockSkewMs`.

**Hours computation:** `server/_core/siteCloseout.ts`.
- `hoursOf` / `billableHoursOf` (L79-83) **sum each event's duration without checking overlap**. Two overlapping billable segments on one ticket are double-counted today.
- A terms-level minimum is applied in `composeSiteSnapshot` (L89-92). It raises billed hours and records `minimumApplied`. Worked hours are left untouched, which is correct.

### 2.3 Billing — reuse, do not duplicate

- **Pricer:** `server/_core/rateResolution.ts`.
  - `resolveRate` (L81) applies an 8-level precedence; a tie is a CONFLICT, nothing applicable is UNKNOWN.
  - `applyIncrement` (L110) supports `nearest` / `up` / `down`.
  - `priceQuantity` (L132). Its order is: **increment → minimum quantity (only when billable > 0) → amount → minimum charge**. It returns `minimumApplied`, `incrementApplied`, `billableQuantityMillis`, `formula` and named-clause `reasons`. The measured quantity is preserved in `inputs.measuredQuantityMillis`.
- **Money:** integer cents. Rates and quantities are integer thousandths ("millis"). See `server/_core/money.ts`.
- **Office billing path:** `server/billingService.ts`.
  - `prepareBilling` (L215) → `priceLine` (L257) → `billableCharges`.
  - `evaluateReadiness` (`_core/billingEngine.ts:81`) produces blocker codes such as `charge_unpriced`, `charge_override_pending`, `rate_sheet_unresolved`, `signature_*`.
  - `invoiceApprove` freezes a `billingSnapshots` row with a canonical hash.
- **Existing tests:**
  - `server/commercialSetup.test.ts:75-107` covers 7.133 h → 7.25 h, a raise to the 4 h minimum, up/down rounding, and the minimum charge.
  - `server/billing.db.test.ts:61,244` covers $185/h, a 4 h minimum and a 0.25 h increment: 3 h is billed as 4 h = 74,000 cents.

**Billing gaps relevant to jump hours:**

1. **Two unreconciled minimum sources.**
   - `customerContractTerms.minimumHours` (a `double`, `schema.ts:6299`) feeds only the site sign-off snapshot and the signed scope sentence.
   - `chargeDefinitions.minimumQuantityMillis` feeds the actual charge.
   - They can disagree, so a customer could sign "4.00 h" while the charge applies a different minimum.
2. **The minimum's scope is the line.** Nothing aggregates by ticket, call-out, day or job, so operator and equipment lines each get their own minimum. The contract must say which scope applies (**D-JH-2**).
3. **The default `roundingMode` is `nearest`** (`schema.ts:6338`, service L578). An upward jump increment must be set explicitly to `up`.
4. **`billableCharges` has no `minimumApplied` / `incrementApplied` / `measuredQuantityMillis` columns.** These facts survive only in `formula` / `inputsJson` / `reasonsJson`. Billing-path `invoiceLines` set `quantityMillis` = `billableQuantityMillis` (billingService L498), and `documentLines` (L620) prints only the billable quantity, so the customer cannot see that a minimum was applied.
5. **`sliceCharge` splits a minimum-raised charge proportionally** across partial invoices.
6. **`priceLine` passes no `attributes`** (billingService L265). Shift- and weekday-conditioned lines (e.g. an after-hours minimum) never apply on the billing path.
7. **There is no `minute` unit** (`rateResolution.ts:18`, `linePricing.ts:15`). The ticket's `periodStartAt`/`periodEndAt` are not used in pricing.
8. **Field-path vs office-path divergence.** `linePricing.priceLineAndRecord` prices against **live** definitions, while the office path prices against the **snapshot**. Field-time decisions can therefore differ from billing-time charges.
9. **`applyIncrement` returns `-0` for a zero quantity with `up` rounding.** `Math.ceil(0 − 1e-9)` is `-0`. This was verified with a scratch probe. It is harmless in MySQL, but it propagates `-0` into `amountCents` and JSON, and an `Object.is` test fails on it. Normalise it in JH-1 (test plan A10).
10. **Incomplete service-layer validation.** `validateLine` (customerCommercialService L560) does not re-check that minimum and increment are positive integers; only zod does.

### 2.4 Payroll — separate engine, overtime not built

**What exists:**
- **Pure engines:**
  - `server/_core/payrollEngine.ts`: `calculateEarning` (L106) is evidence-gated; `reconcileClocks` (L207) compares employee, HOS and LeaseOS clocks with a 15-minute tolerance and never overwrites; `payrollActivityAffectsHos()` (L274) returns `false`; pay-run state machine; separation of duties.
  - `server/_core/payrollCompensation.ts`: classification and effective-dated agreement versions; `rulesHash` already covers an `overtimeRule`.
  - `server/_core/payrollSchedule.ts`: IANA-zoned pay schedules and periods.
- **Router:** `server/payrollRouter.ts`, all `moneyScoped(roleProcedure)`.
  - `submitTime` (L155) computes minutes as end − start, with no day bucketing.
  - `earningPropose` (L355) computes the amount server-side.
  - `export` (L644) is a stub returning `exported: false`.
- **Governing design:** `docs/payroll/LEASEOS_PAYROLL_ARCHITECTURE_SURVEY.md`. **D7 (L984): no Alberta or other jurisdictional treatment may be assumed in the core engine; rules must be sourced, effective-dated and testable.**

**What is missing:**
- No overtime calculation exists anywhere.
- `overtimeRuleJson` (`compensationEarningRules`) is untyped and unconsumed (`0226_payroll_compensation_agreements.sql:169`).
- The `workforce.overtime` metric is marked `not_derivable` (`_core/analytics/metricRegistry.ts:409`).
- There is no workweek concept. Pay periods are not workweeks.
- There are no statutory threshold rows. Nothing distinguishes the general 8 h/44 h rule from the trucking 10 h/50 h rule, and nothing keys a rule off `employeePayrollProfiles.workerClassification`.
- Time entries are not linked to pay periods at submit, and P3 time approval is not built.
- `setPayRunState` (`payrollService.ts:291`) has no `WHERE state = from` guard.
- There are no finalized-run triggers (planned P8) and no statements or snapshots (planned P5).
- `periodClose.periodOf()` buckets by **UTC month**.

### 2.5 HOS / ELD — keep isolated

- **Canonical ledger:** `eldEvents` / `eldEventIngestConflicts`.
  - Per-device hash chain (`shared/eld/eldEvent.ts`, `shared/eld/chain.ts`).
  - Triggers refuse UPDATE/DELETE.
  - There is a single writer, `_core/eld/eldLedgerStore.ts:91` `appendEldEvents`.
- **Legacy `dutyRecords`** (`schema.ts:719`) is still mutable, has no `orgRef` and no triggers. It is still read by `hos.status`, the driver audit package (`auditRouter.ts:125`) and analytics.
- **Guards:**
  - `server/hosScope.ts`.
  - `server/hosBoundaryGuard.test.ts`, which covers only `hosRouter.ts` and one `routers.ts` block.
  - Permission `hos.write` is held only by driver, office and management.
  - No billing or payroll file references `dutyRecords` or `eldEvents` today.
- **Gap:** there is no repo-wide census of who may INSERT HOS time. The pattern to copy is `server/knowledgeWritePaths.test.ts`.

### 2.6 LISO S, exceptions and audit evidence

- **LISO S** is documentation only (`docs/lisos/`). There is no `shared/lisos` or `server/_core/lisos`. LISO-00 §1 says "LiSoS creates no competing source of truth". Its planned chain is Finding → RuleEvaluation → RuleRef + EvidenceRef[]. Its planned investigation states are NEW → UNDER_REVIEW → INFORMATION_REQUESTED → SUBSTANTIATED/DISMISSED → RESOLVED (LISO-05). §7 decisions are provisional.
- **Exception Centre** (`server/_core/exceptionCentre.ts:124` `deriveExceptions`, `server/exceptionScope.ts`) computes exceptions on the fly and **stores no rows, approvals or dispositions**.
- **Audit packages** (`server/auditRouter.ts`, `_core/auditPackage.ts`) hash the manifest and require a releaser different from the preparer. They re-read live rows and so cannot be reproduced later.
- **Evidence seals:** `_core/evidenceSeal.ts`. Immutability is enforced in application code only.
- **Approval ledger:** `_core/commercialApprovals.ts` `mayApprove` / `ledgerProgress` and `_core/commercialApprovalService.ts` `decide()`. These are generic over subject type and already used outside money. They require an `amountCents` and a policy `category`.

### 2.7 Platform conventions a JH change must satisfy

- **Tenancy.** Use `roleProcedure` (`server/_core/trpc.ts:85`) with organization-scoped grants, plus `moneyScoped` for anything touching a book.
  - Records outside the caller's scope must return NOT_FOUND.
  - Pattern tests: `server/tenantScope*.db.test.ts`.
  - Structural net: `server/financeScopeCoverage.test.ts`.
- **Authorization.**
  - Every new procedure goes into `OPERATIONAL_PROCEDURE_PERMISSIONS` (`server/_core/recordsAuthorization.ts:3025`).
  - Bump the pinned count in `server/procedureAuthorization.test.ts` (L211, currently 1027).
  - Add any new router file to `OPERATIONAL_SOURCES`.
  - Run `node scripts/procedure-inventory.mjs`.
  - Satisfy the procedure census pin (`server/_core/procedureCensus.pin.json`).
- **Migrations** (`LEASEOS_MIGRATION_POLICY.md`).
  - The filename is the registry.
  - **Slot: not fixed here. Rescan at write time.**
    - **Correction:** the JH-0 scan (about 21:56Z on 2026-10-08) reported `0254` as free. That was stale within minutes. `claude/leaseos-records-file-manager-bqgyjk` was pushed at 22:09Z (`821264a`) with `drizzle/0254_records_file_manager_indexes.sql`.
    - A rescan after that push puts the first free slot at **`0255`**.
    - JH-2 must rescan all lineages immediately before creating its file; first writer wins. The name `<NNNN>` is used below for that reason.
  - Update the `headSlot` pin in `server/migrationSlots.test.ts` (L152).
  - Keep `schema.ts` in parity: `scripts/verify-parity.sh`, and `server/columnParity.test.ts` on the DB.
- **Generated state.** Any new table, migration, procedure or permission requires re-running `bash scripts/current-state.sh` and committing `LEASEOS_CURRENT_STATE.md`. `server/currentStateMetrics.test.ts` and gate 8 enforce this.
- **Idempotency.** There is no shared helper. Follow the `billingService.ts:773` payment pattern: unique index per book, look up first, conflict on mismatch, re-read on duplicate key.
- **Tests.**
  - Pure suites live in `server/_core/*.test.ts`.
  - DB suites are `*.db.test.ts`, gated on `DATABASE_URL` (`describe.skip` otherwise).
  - Gate 6 fails a DB suite that skips while a DB is configured.
  - Gate 6b fails a suite that depends on a record id it did not create.

---

## 3. Audit of the supplied prototype against this repository

| # | Prototype issue | Status in LeaseOS today | Required action |
|---|---|---|---|
| 1 | Overlap only vs previous ticket | No ticket overlap check at all | New pure all-pairs/sweep detector (§4.3) |
| 2 | Truncation → zero-length ticket still charged a minimum | `priceQuantity` already skips the minimum when billable = 0. Nothing truncates | Never truncate. Flag `zero_duration` as an exception |
| 3 | Concurrent split unimplemented | n/a | **Do not implement** until D-JH-3 defines allocation. Overlaps block pending review |
| 4 | Payroll uses billable hours | Payroll is fed by `payrollTimeEntries`, separate from billing | Keep it so. Add a structural test that payroll never imports billing quantities |
| 5 | Weekly OT unfinished | No OT at all | New pure overtime engine with a sourced rule profile (§4.6) |
| 6 | `toISOString()` UTC bucketing | 96 non-test `toISOString().slice(0,10)` sites in `server/`; good zone helpers exist in `_core/eld/dutyDay.ts` | Use `dutyDay.ts` / `analytics/ranges.ts` helpers; ban UTC bucketing in JH modules |
| 7 | Rate from first ticket | Billing resolves per line from the job snapshot | Payroll must resolve rate per segment (agreement version + earning code) |
| 8 | Rules not versioned | Billing rules are versioned and snapshotted. Payroll OT rules are not | Versioned, verified OT rule profiles; store the `rulesHash` on each calculation |
| 9 | `max(actual,min)` then round, conflated | Already separate fields, applied increment → minimum | Keep. Make the order explicit in the contract model and test it |

**Required safeguards** (from the brief) and where each is enforced:
- Actual vs billable vs payable vs HOS separation: §4.1.
- Jump units never become HOS hours: census test (§4.7).
- Validated durations and breaks: §4.2.
- Overlap across all intervals: §4.3.
- Originals preserved and no silent truncation: §4.4.
- Unresolved overlaps block invoice and payroll export: §4.5.
- Daily-vs-weekly OT without double counting: §4.6.
- Versioned rules and approval identity: §4.4–4.6.
- Tenancy, authorization, idempotency and immutability: §2.7.

---

## 4. Proposed design

### 4.1 Four clocks, four owners

```
fieldTicketEvents / tripStops / payrollTimeEntries / eldEvents      (evidence, append-only by policy)
                 │
       ticketTime (pure)  →  validated ActualSegment[]  (+ TicketTimeException[])
         │                     │                              │
 billing: rateResolution   payroll: payrollOvertime     HOS: unchanged — reads eldEvents only
 (minimum/increment)       (pay rules, OT)              (never reads billing or payroll output)
         └────────── reconciliation gate (exceptions must be resolved) ──────────┘
```

Billing and payroll both read the **same validated actual segments**, each applies its own versioned rules, and each records its own calculation. HOS reads only the ELD ledger. A one-way census test enforces that.

### 4.2 JH-1 pure module: `server/_core/ticketTime.ts`

- `elapsedMinutes(start, end)`. It rejects a missing end, end ≤ start (zero or negative is an exception, not a value), and non-finite dates.
- `netWorkMinutes(segment, breaks)`. It rejects break minutes greater than elapsed and breaks outside the segment. Breaks are explicit records, never inferred.
- `localWorkday(instant, zone, dayStartMinutes)`. It delegates to `_core/eld/dutyDay.ts` (`zonedLocalToInstant`, `dutyDayWindow`). An overnight shift's attribution rule is a parameter (`start_day` | `split_at_boundary`).
- No I/O, no `Date.now()`, integer minutes throughout.

### 4.3 JH-1 pure module: `server/_core/ticketTimeOverlap.ts`

- **Input:** `{ ref, resourceType: "operator"|"unit", resourceRef, startsAt, endsAt }[]`.
- **Algorithm:**
  1. Group by resource.
  2. Sort by `(startsAt, endsAt, ref)`.
  3. Sweep while maintaining an **active set**. When an interval starts, compare it with every interval still active (`end > start`), not just the previous one.
  4. Emit one finding per overlapping **pair**, with the overlap window `[max(starts), min(ends))`.
- **Semantics:** half-open, identical to `bookingConflict.windowsOverlap`, so adjacent intervals do not overlap.
- **Complexity:** O(n log n + k).
- **Determinism:** each finding has a key = SHA-256 of `resourceType|resourceRef|min(ref)|max(ref)|overlapStart|overlapEnd`. The same input always yields the same findings, which makes re-runs idempotent.
- **Severity:** `material` when overlap ≥ a configurable tolerance (default 1 minute, owner-set); otherwise `informational`.
- **It never mutates input.**

### 4.4 JH-2 persistence (migration `<NNNN>_ticket_time_reconciliation.sql`, slot rescanned at write time, additive)

The Exception Centre stores nothing, and LISO-02/05 are unbuilt, so a minimal durable record is required:

- **`ticketTimeExceptions`** (`orgRef`, `exceptionKey` UNIQUE per org, `kind` ∈ `overlap|zero_duration|negative_duration|break_exceeds_elapsed|open_segment`, subject refs, overlap window, `detectedBy`, `detectedAt`, `ruleVersion`, `status` ∈ `open|resolved_approved|resolved_rejected|superseded`).
- **`ticketTimeExceptionDecisions`**: append-only, with DB triggers refusing UPDATE/DELETE as in `0220`. It records decision, `decidedBy`, reason, evidence refs and the resulting adjustment ref.
- **Resolution never edits a ticket event.** An approved resolution produces either:
  - a `human_corrected` event plus an `amendment` revision, which makes the signature stale and requires re-sign or explicit acceptance; or
  - an allocation record once D-JH-3 is decided.
- **Separation of duties:** use `mayApprove` from `_core/commercialApprovals.ts` (detector or preparer ≠ approver).
- **Shape:** keep it compatible with LISO-00 (Finding → RuleRef + EvidenceRef[]) so that LISO-02 can adopt these rows rather than duplicate them.
- **Required updates alongside:** `drizzle/schema.ts`, the `migrationSlots.test.ts` head pin, `LEASEOS_CURRENT_STATE.md` regeneration, and permissions:
  - `ticketTime.exception.read`
  - `ticketTime.exception.resolve`, held by office and management only, listed in `SENSITIVE_PERMISSIONS`.

### 4.5 JH-3 billing integration

- Add the readiness blocker `ticket_time_unresolved` to `_core/billingEngine.ts` `evaluateReadiness`. The draft is refused while any `open` exception touches a ticket in the workspace.
- Resolve D-JH-2 (minimum scope) and the two-minimums conflict:
  - Make `chargeDefinitions` the **single** source for billing minimums.
  - Keep `customerContractTerms.minimumHours` only as the signed-scope display, or require the two to match at approval (a `rateSheetGaps` question).
- Persist `measuredQuantityMillis`, `minimumApplied` and `incrementApplied` on `billableCharges` and `invoiceLines`. Render "measured 0.75 h, billed 3.00 h (minimum per §x)" on the customer document.
- Fix `sliceCharge` so a minimum-raised charge is not prorated, or forbid partial billing of minimum-raised charges.
- Pass ticket attributes (shift, weekday) into `resolveRateForJob`.
- Make `linePricing` price from the job snapshot.
- Add a `minute` unit alias, or require hours.

### 4.6 JH-4 payroll, HOS and LISO S

- **New pure `server/_core/payrollOvertime.ts`:**
  - **Inputs:** approved actual segments (never billing quantities), workweek anchor, IANA zone, agreement version, and a **verified statutory rule profile** selected by jurisdiction + classification + effective date.
  - **Output:** regular minutes and OT minutes per workweek, together with `{ dailyOtMinutes, weeklyOtMinutes, selected: "daily"|"weekly", ruleProfileRef, rulesHash }`.
  - **No double counting:** OT for the week is the **greater** of (Σ daily excess) and (weekly excess), selected once. The published Alberta rule takes the greater of daily or weekly; this must be confirmed against the cited source when the profile is verified.
- **Rule profiles** follow the `hosRuleProfiles` / `hosRuleLimits` structure (named limits, citation, verification status, two-person promotion). They return **UNKNOWN when unverified**, per D7.
  - The general profile (8 h/44 h) and the trucking profile (10 h/50 h, per the Alberta employment-standards publication cited in the brief) are separate rows.
  - Which applies depends on `workerClassification` plus owner-confirmed legal circumstances. Averaging agreements are a separate, explicitly recorded input.
- **New rows needed:** a workweek anchor (week start day + zone) per employer or schedule.
- **Payroll gate:** `payroll.runCollect` / `runApprove` and the future `export` refuse while an `open` ticket-time exception touches a contributing time entry. Fix the `setPayRunState` from-state guard in the same slice.
- **HOS:** add `server/hosWritePaths.test.ts`, modelled on `knowledgeWritePaths.test.ts`. It asserts that only `eldLedgerStore.ts`, the scoped `dutyRecords` writers and the integration feed import HOS tables for writing, and that no billing, payroll or ticket-time module does.
- **LISO S:** expose `ticketTimeExceptions` and decisions as evidence sources for LISO-02 findings. Build no second store.

### 4.7 Rule versioning

- **Billing:** already versioned (rate sheet version + job snapshot). Store the `chargeDefinitionRef`/`version` on each charge; this is already in `inputsJson`, and should be promoted to columns in JH-3.
- **Payroll OT:** store `ruleProfileRef` + `rulesHash` + the inputs hash on every OT calculation. A recalculation of a period that is finalized or paid is refused and handled by adjustment, matching the existing `PAY_RUN_TRANSITIONS`.
- **Overlap tolerance:** versioned as an org setting; `ruleVersion` is stored on each exception.

---

## 5. Risks, dependencies, rollback

| Risk | Mitigation |
|---|---|
| Terminology clash on "jump hours" (§2.1) | D-JH-1 before JH-1 |
| Double minimum (terms vs rate line) | JH-3 makes one canonical; approval-time consistency check |
| `fieldTicketEvents` mutable in place (`eventClose`) | Exceptions reference the frozen `fieldTicketRevisions.snapshotHash`; consider an end-once trigger in JH-2 |
| Overlap noise (co-drivers, two units, one operator travelling) | Per-resource rules; `jobCrewAssignments.coDriverWorkerRef` exempts declared co-driving from unit overlap; tolerance setting |
| Statutory OT thresholds wrong for a worker | Rule profiles unverified → UNKNOWN → payroll blocked, never a guessed default (D7) |
| UTC bucketing | JH modules use `dutyDay.ts`; tests at DST and midnight boundaries |
| Gate churn (procedure counts, current-state doc, migration pin) | Each JH slice updates the generated files in the same commit |
| tz database drift between runtimes (2025b in this container vs 2026c pinned; Edmonton rules differ) | Run on `.nvmrc` Node; JH tests assert `process.versions.tz` like `eldDutyDay.test.ts:25`; prefer zones with stable rules in fixtures |
| Payroll P3 (time approval) not built | JH-4 depends on P3 or a scoped equivalent; sequence accordingly |

**Dependencies:** owner decisions D-JH-1..5 (§6); payroll P3; a MariaDB 10.11 instance for DB suites (CI provides one).

**Rollback:**
- JH-1 is pure modules plus tests, so rollback is a revert.
- JH-2 is additive tables only. Disable by removing the readiness blocker; the down-migration drops the two new tables (no existing column is altered).
- JH-3/JH-4 blockers are added behind an org-level setting (`ticketTimeGate: off|warn|block`), so they can be relaxed to `warn` without a deploy.

---

## 6. Owner decisions required before JH-1

- **D-JH-1.** What "jump hours" means: minimum/increment rule, separately rated hour type, or both (§2.1).
- **D-JH-2.** Minimum scope: per line, per ticket, per call-out, per unit per day, or per job.
- **D-JH-3.** Overlap resolution policy:
  - strict block only (recommended for JH-1/2); or
  - which allocation rules are allowed (first-dispatched wins, split evenly, manual).
- **D-JH-4.** The material-overlap tolerance in minutes, and whether unit overlaps with a declared co-driver are exempt.
- **D-JH-5.** Payroll workweek anchor and zone per employer; which classifications map to which statutory profile; and who verifies those profiles (two-person, per D7).

---

## 7. Recommended implementation sequence

1. **JH-1:** `ticketTime.ts` + `ticketTimeOverlap.ts` + pure tests. Also add pure jump-pricing tests against the existing `priceQuantity`. No DB, no procedures, no migration.
2. **JH-2:** migration `<NNNN>` (rescan; `0255` at last check), schema, exception and decision tables, permissions, procedures, tenancy and authorization DB tests, generated docs.
3. **JH-3:** billing readiness blocker, single-minimum reconciliation, measured/billed columns and customer document, `sliceCharge` fix.
4. **JH-4:**
   - `payrollOvertime.ts` with verified rule profiles and a workweek anchor;
   - payroll gates;
   - `hosWritePaths.test.ts`;
   - LISO evidence hooks.
5. **JH-5:** full `scripts/ci-gate.sh` on MariaDB, then build, then a checkpoint ZIP with SHA-256 checksums.
