# LeaseOS — Jump Hours & Ticket Reconciliation
## Phase JH-0: Acceptance Test Plan

**Status:** this is a plan. None of these tests exist yet. Paths, owners and phases follow `LEASEOS_JUMP_HOURS_AUDIT.md` §4 and §7.

### Conventions

These follow the existing repository conventions:

- **Pure suites** go in `server/_core/<module>.test.ts`. They do no I/O and must not call `Date.now()`; every instant is a literal ISO string.
- **DB suites** go in `server/<area>.db.test.ts` and use `const d = process.env.DATABASE_URL ? describe : describe.skip`.
  - Seed with raw `mysql2` inserts for two organizations.
  - Call through `appRouter.createCaller({ req:{}, res:{}, user:{ id, role:"user" } })`.
  - Never rely on a record id the suite did not create (gate 6b).
- **Units:**
  - Money is integer cents. Rates and quantities are integer thousandths (millis), so 1 h = 1000.
  - Durations are integer minutes.
- **Billing arithmetic:** every billing expectation uses the existing `priceQuantity` formula (`server/_core/rateResolution.ts:160`), `amountCents = round(billableMillis × rateMillis / 1000 / 10)`.
- **Standard fixture rate:** `$185.000/h`, i.e. `rateMillis = 185000`, `pricingMethod = per_unit`, `unit = hour`.
- **Overtime fixtures:** these are synthetic, test-only profiles marked `verified` inside the test. They are **not** statutory claims. Real profiles must be sourced and two-person verified (payroll D7).

---

## A. Jump billing — the existing pricer (JH-1, pure)

**File:** `server/_core/jumpPricing.test.ts`. It exercises `priceQuantity` and `applyIncrement` unchanged; JH-1 adds tests only.

| ID | Rule (min / increment / mode) | Measured | Expected billable | Expected cents | minimumApplied | incrementApplied |
|---|---|---|---|---|---|---|
| A1 | 3 h / none | 45 min = 750 | 3000 | **55,500** | true | false |
| A2 | 3 h / 0.5 h / up | 45 min = 750 | 3000 (750→1000→3000) | **55,500** | true | true |
| A3 | none / 0.5 h / up | 3.2 h = 3200 | 3500 | **64,750** | false | true |
| A4 | none / none | 3.2 h = 3200 | 3200 | **59,200** | false | false |
| A5 | none / 0.5 h / up | 3.0 h = 3000 (exact boundary) | 3000 | **55,500** | false | false |
| A6 | none / 0.5 h / up | 3.001 h = 3001 | 3500 | **64,750** | false | true |
| A7 | 3 h / 0.5 h / up | 2.999 h = 2999 | 3000 (increment reaches minimum) | **55,500** | false | true |
| A8 | 3 h / 0.5 h / up | 3.2 h = 3200 | 3500 | **64,750** | false | true |
| A9 | 3 h / 0.5 h / nearest | 3.2 h = 3200 | 3000 | **55,500** | false | true |
| A10 | 3 h / 0.5 h / up | **0** | 0 (must be `+0`, see note) | **0** | **false** (minimum never applied to zero work) | false |

**Note on A10.** This was verified during JH-0 with a scratch `tsx` probe. Today `applyIncrement(0, 500, "up")` returns **`-0`**, because `Math.ceil(0 − 1e-9) = -0`. A `toBe(0)` assertion (which uses `Object.is`) would fail on that.

JH-1 should normalise the result (`|| 0`) and pin it with `expect(Object.is(r.billableMillis, 0)).toBe(true)`. The case is unreachable for the office path today only because a zero-duration ticket should never reach pricing, which is exactly what D8 enforces.

**Additional assertions:**

- **A11.** For every row, `inputs.measuredQuantityMillis` equals the measured value. Rounding never changes the measured value.
- **A12.** For A1, the `reasons` include the minimum clause text, e.g. `Minimum 3 hour per §4.1: 0.75 raised to 3`.
- **A13. Invalid rule values are rejected at rate-line creation**, both by the zod `lineFields` and (new in JH-3) by service `validateLine`:
  - `billingIncrementMillis` of `0`, `-500` or `250.5` is rejected.
  - `minimumQuantityMillis` of `0`, `-1000` or `1000.5` is rejected.
  - `roundingMode: "ceiling"` is rejected.
  - Each is a `BAD_REQUEST` and no row is written.

---

## B. Durations and breaks (JH-1, pure)

**File:** `server/_core/ticketTime.test.ts`.

| ID | Input | Expected |
|---|---|---|
| B1 | 08:00 → 08:45 | `{ ok: true, elapsedMinutes: 45 }` |
| B2 | 08:00 → 08:00 (zero length) | `{ ok: false, exception: "zero_duration" }` and no minutes value |
| B3 | 09:00 → 08:00 (negative) | `{ ok: false, exception: "negative_duration" }` |
| B4 | 08:00 → (no end) | `{ ok: false, exception: "open_segment" }` |
| B5 | 08:00 → 09:00, break 30 min inside | `netWorkMinutes = 30` |
| B6 | 08:00 → 09:00, break 75 min | `{ ok: false, exception: "break_exceeds_elapsed" }` |
| B7 | 08:00 → 09:00, break 07:30–07:45 (outside segment) | `{ ok: false, exception: "break_outside_segment" }` |
| B8 | 08:00 → 09:00, breaks 08:10–08:30 and 08:20–08:40 (breaks overlap each other) | `{ ok: false, exception: "break_overlap" }`. Breaks are never double-subtracted |
| B9 | Invalid date string or `NaN` | Throws `TypeError`; never returns 0 |

**B10.** No function in `ticketTime.ts` mutates its input. Check with a deep-frozen input plus `Object.isFrozen`.

---

## C. Overlap detection (JH-1, pure)

**File:** `server/_core/ticketTimeOverlap.test.ts`.

Every case below uses resource `operator:7` unless stated, and intervals are half-open `[start, end)`.

| ID | Intervals | Expected findings (pair → window, minutes) |
|---|---|---|
| C1 | A 08:00–10:00, B 10:00–12:00 (adjacent) | **none** |
| C2 | A 08:00–11:00, B 10:00–12:00 (partial) | A–B → [10:00, 11:00), **60** |
| C3 | A 08:00–17:00, B 09:00–10:00, C 12:00–13:00 (nested; **catches the previous-ticket-only bug**) | A–B → [09:00, 10:00), **60**; A–C → [12:00, 13:00), **60**. B–C: none. **Exactly 2** findings |
| C4 | A 08:00–12:00, B 09:00–11:00, C 10:00–13:00 (multiple) | A–B → [09:00, 11:00) **120**; A–C → [10:00, 12:00) **120**; B–C → [10:00, 11:00) **60**. **Exactly 3** findings |
| C5 | A 08:00–10:00, B 08:00–10:00 (identical) | A–B → [08:00, 10:00), **120** |
| C6 | A on `operator:7`, B on `operator:8`, same times | **none**. Grouping is per resource |
| C7 | The C4 input, shuffled into all 6 orders | The finding sets and `exceptionKey`s are identical in every order |
| C8 | The C2 input run twice | Same `exceptionKey`s, so detection is idempotent |
| C9 | A 08:00–10:00, B 09:59:30–11:00 with tolerance 1 min | 1 finding, severity **informational** (0.5 min < tolerance) |
| C10 | Unit `unit:3`, operators W1 and W2 08:00–10:00, W2 declared co-driver | No unit finding. Without the declaration: unit finding [08:00, 10:00), **120** |
| C11 | 1,000 random intervals | Result equals a brute-force O(n²) all-pairs reference implementation |

**C12.** The detector returns findings only. The input array and its objects are unchanged (deep-equal to a pre-call clone).

---

## D. Strict review, resolution, idempotency (JH-2, DB)

**File:** `server/ticketTimeReconciliation.db.test.ts`.

- **D1. Strict-review blocking without mutation.**
  1. Seed two tickets for one operator with the C2 overlap.
  2. Hash every `fieldTicketEvents` row and every `fieldTicketRevisions.snapshotHash`.
  3. Run detection.
  - Expect one `ticketTimeExceptions` row with `status: open`.
  - Expect every hash unchanged.
  - Expect the ticket rows unchanged (`updatedAt` included).
- **D2. Approved resolution.** A different user holding `ticketTime.exception.resolve` approves with a reason and an evidence ref.
  - The exception becomes `resolved_approved`.
  - Exactly one `ticketTimeExceptionDecisions` row exists.
  - The correction is a **new** `human_corrected` event plus an `amendment` revision. The original events are still present and byte-identical.
  - The signature verdict for that ticket becomes `stale`.
- **D3. Rejected resolution.** The exception becomes `resolved_rejected`, the tickets remain blocked for billing (see F1), and no event is added.
- **D4. Separation of duties.** The user who triggered detection, or who prepared the billing workspace, tries to approve → refused (`FORBIDDEN`). No decision row is written.
- **D5. Decisions are append-only.**
  - A raw `UPDATE ticketTimeExceptionDecisions …` fails (DB trigger).
  - A raw `DELETE` fails.
- **D6. Duplicate ticket processing.** Running detection twice, and running it concurrently from two connections, both leave exactly one exception row per `exceptionKey` (unique index; duplicate-key → re-read).
- **D7. Retry idempotency.** `resolve` called twice with the same `idempotencyKey` and payload writes one decision row and both calls return it. The same key with a different decision → `CONFLICT`.
- **D8. Zero-duration ticket.** Seed a ticket with 08:00→08:00.
  - Expect exception `zero_duration`.
  - `prepareBilling` creates **no** charge with a minimum applied: either no charge, or a 0-cent charge with `minimumApplied: false`.

---

## E. Payroll overtime (JH-4, pure)

**File:** `server/_core/payrollOvertime.test.ts`.

**Fixture profiles:**
- `TEST-GENERAL`: daily 480 min, weekly 2640 min.
- `TEST-TRUCKING`: daily 600 min, weekly 3000 min.

Both are marked verified in-test. Workweek is Sunday 00:00 local, zone `America/Winnipeg`. All segments are approved actual work. Billing quantities are never an input.

| ID | Profile | Week | Daily excess Σ | Weekly excess | **OT minutes (selected once)** | Regular minutes | `selected` |
|---|---|---|---|---|---|---|---|
| E1 | GENERAL | 5 × 10 h = 3000 | 600 | 360 | **600** | 2400 | daily |
| E2 | GENERAL | 6 × 8 h = 2880 | 0 | 240 | **240** | 2640 | weekly |
| E3 | GENERAL | 4 × 11 h = 2640 | 720 | 0 | **720** | 1920 | daily |
| E4 | GENERAL | 5 × 9 h + 1 × 8 h = 3180 | 300 | 540 | **540** | 2640 | weekly |
| E5 | TRUCKING | 5 × 12 h = 3600 | 600 | 600 | **600** (never 1200) | 3000 | daily (deterministic tie-break) |
| E6 | TRUCKING | 6 × 9 h = 3240 | 0 | 240 | **240** | 3000 | weekly |
| E7 | TRUCKING | 5 × 10 h = 3000 | 0 | 0 | **0** | 3000 | none |

**Additional cases:**

- **E8. The same week under different profiles diverges.** The E1 week under `TRUCKING` gives OT **0**; under `GENERAL` it gives **600**. The output carries `ruleProfileRef` and `rulesHash`.
- **E9. Unverified profile.** The outcome is `UNKNOWN`. No OT and no regular split is produced. The reason names the profile.
- **E10. No profile for the classification.** The outcome is `UNKNOWN`. It must never fall back to 8 h/44 h.
- **E11. Billing quantity isolation.** A 45-min job billed at the 3 h minimum (A1) contributes **45** minutes to payroll, not 180.

### E-TZ. Time zones, overnight and workweek boundaries

- **E-TZ1. Overnight, start-day attribution.** 2026-10-09 22:00 → 2026-10-10 06:00, `America/Winnipeg`.
  - Elapsed **480**.
  - `start_day` attribution: **480** on 2026-10-09.
  - `split_at_boundary`: **120** on 10-09 and **360** on 10-10.
- **E-TZ2. DST spring-forward.** 2026-03-08 00:00 → 08:00 local, `America/Winnipeg`. Elapsed **420**, not 480.
- **E-TZ3. DST fall-back.** 2026-11-01 00:00 → 08:00 local, `America/Winnipeg`. Elapsed **540**, not 480.
- **E-TZ4. UTC date ≠ local date.** The instant `2026-10-10T03:00:00Z` in `America/Winnipeg` (CDT) is local workday **2026-10-09**. A `toISOString().slice(0,10)` implementation would wrongly give 2026-10-10.
- **E-TZ5. Workweek boundary.** Saturday 2026-10-10 20:00 → Sunday 2026-10-11 04:00 local, week anchored Sunday 00:00.
  - `start_day`: all **480** in the week ending 10-10.
  - `split_at_boundary`: **240** and **240**.
**tz database dependency.** E-TZ results depend on the runtime's tz database.

The repository already pins this. `server/_core/eldDutyDay.test.ts:25` asserts `process.versions.tz === "2026c"`, matching `.nvmrc` 22.23.3. The JH-0 container ran Node 22.22.0 with tz **2025b**, and that suite failed there.

JH tests must therefore:
- use `America/Winnipeg`, whose 2026 DST dates are not in dispute;
- assert the tz version the same way;
- avoid `America/Edmonton` offset expectations after 2026-11-01, because the repository records that Edmonton stays at −06:00 under 2026c.

- **E-TZ6. Invalid IANA zone** (`"Mountain"`). Throws. Never defaults to UTC.

### E-RATE. Multiple rates and workers

- **E-RATE1.** Worker W1:
  - 08:00–12:00 as `EMPLOYEE_DRIVER` at $30.00/h;
  - 12:30–16:30 as `LABORER` at $25.00/h.
  - Expect earnings **12,000 + 10,000 = 22,000 cents**. The rate is resolved per segment, not taken from the first ticket.
- **E-RATE2.** W1 and W2 in the same week with different agreements. Their OT is computed independently; W2's hours never enter W1's weekly total.
- **E-RATE3. Rate change mid-week.** An agreement version is effective Wednesday. Segments before Wednesday use v1 and after use v2; each segment records its version ref.

---

## F. Gates, rule changes, tenancy, authorization (JH-2 to JH-4, DB)

**Files:** `server/ticketTimeGates.db.test.ts`, `server/tenantScopeTicketTime.db.test.ts`.

- **F1. Invoice blocked.**
  - With an `open` exception on a ticket in the workspace, `billing.invoiceDraft` is refused.
  - `evaluateReadiness` lists blocker `ticket_time_unresolved` naming the exception ref.
  - After D2 approval plus re-prepare, the draft succeeds.
  - After D3 rejection, it remains refused.
- **F2. Payroll blocked.**
  - With an `open` exception touching a contributing time entry, `payroll.runCollect` refuses to collect that entry's earnings. `runApprove` and the export also refuse.
  - Entries without exceptions in the same period are unaffected.
- **F3. Rule change does not rewrite history.**
  1. Snapshot a job under rate sheet v1 ($185/h, 3 h minimum).
  2. Approve v2 ($215/h, 4 h minimum).
  - Re-preparing the job's unbilled charges still prices at **v1**: A1 → **55,500**.
  - A finalized invoice's `billingSnapshots.canonicalHash` and line amounts are unchanged.
  - A **new** job snapshotted after v2 prices 45 min at 4000 × 215000 / 10⁴ = **86,000**.
- **F4. Payroll rule change.** A rule profile v2 approved after a period is `approved`/locked:
  - recalculation of that period is refused;
  - correction goes through an adjustment;
  - the stored `rulesHash` on the original calculation is unchanged.
- **F5. Tenant isolation.**
  - Org B's user, holding the same permissions, does not see org A's exceptions in `list`.
  - `get`, `resolve` and `detect` on org A refs return **NOT_FOUND**, identical to a missing row.
- **F6. Authorization.**
  - A `driver` calling `ticketTime.exception.resolve` → `FORBIDDEN`.
  - `payroll_admin` and `bookkeeper` → `FORBIDDEN` unless granted.
  - Every denial writes an `authorizationDecisions` row. The permission is in `SENSITIVE_PERMISSIONS`, so it fails closed if the audit write fails.
- **F7. HOS isolation** (`server/hosWritePaths.test.ts`, pure static).
  - No file under the billing, payroll, invoicing, closeout, ticket-time or LISO paths imports `dutyRecords`, `eldEvents` or `eldEventIngestConflicts` for insert/update.
  - The allow-list is exactly the existing writers (`_core/eld/eldLedgerStore.ts`, the scoped `dutyRecords` writers in `routers.ts`, `integrationRouter.ts`).
- **F8. HOS values unaffected.** After A1 billing (45 min → 3 h billed), `eld.hosStatus` for that operator reflects only ELD events. The on-duty total is unchanged by the billing run.

---

## G. Gate obligations per phase (non-functional)

| Phase | Must stay green |
|---|---|
| JH-1 | `pnpm check`; the new pure suites; `pnpm test` unchanged otherwise; test-file ratchet at 0 |
| JH-2 | All of JH-1, plus: `server/migrationSlots.test.ts` (head pin → the slot JH-2 actually takes), `scripts/verify-parity.sh`, `server/columnParity.test.ts` (DB), `server/procedureAuthorization.test.ts` (count bumped with comment), `scripts/procedure-census.ts --enforce`, `server/currentStateMetrics.test.ts` after `bash scripts/current-state.sh`, `scripts/verify-fixture-isolation.sh` |
| JH-3/4 | All of the above, plus `server/billing.db.test.ts`, `server/financeScopeCoverage.test.ts`, the payroll suites (`payrollP0`, `payrollCompensation`, `payrollSchedule`, `payrollApiAuthorization`) |
| JH-5 | Full `scripts/ci-gate.sh` on MariaDB 10.11, then `pnpm build`, then the runtime smoke test |
