# LeaseOS — Jump Hours & Ticket Reconciliation
## Phase JH-0 Checkpoint

**Release label:** UNRELEASED (audit only)
**Date:** 2026-10-08
**Branch:** `ccr-b1d975de-lv1sjk`
**Baseline commit:** `968946d98c223adcf09e1180752b940106bbc00f`. This is the merge of PR #91; `LEASEOS_RELEASE` = `v23.32`.
**Working tree at start:** clean (`git status`: nothing to commit).
**Working tree at end:** only the three JH-0 documents were added. No application code, schema, migration or generated file was modified.

---

## Environment

| Item | Value |
|---|---|
| Node | **22.22.0** (`.nvmrc` pins **22.23.3**, a mismatch) |
| tz database | **2025b** (the suite expects **2026c**) |
| pnpm | 10.4.1 (matches `packageManager`) |
| Database | none: `DATABASE_URL` is unset |
| OAuth | `OAUTH_SERVER_URL` is unset (logged by many suites) |

---

## Commands executed (all read-only with respect to tracked files)

| # | Command | Result |
|---|---|---|
| 1 | `git status`, `git branch --show-current`, `git rev-parse HEAD`, `git log --oneline -10` | Clean tree, SHA above |
| 2 | `git fetch origin '+refs/heads/*:refs/remotes/origin/*'` | 164 remote branches |
| 3 | Per-branch `git ls-tree … drizzle/` slot scan (`LEASEOS_MIGRATION_POLICY.md` step 2) | Highest slot on any lineage was `0253`, so `0254` was reported free. **Superseded:** `0254` was taken at 22:09Z (see Corrections) |
| 4 | `pnpm install --frozen-lockfile` | OK. The lockfile and tree were unchanged |
| 5 | `pnpm check` (`tsc --noEmit`) | **PASS**, exit 0, 1m25s |
| 6 | `pnpm test` (full `vitest run`, serial) | **Incomplete.** It was stopped by the 10-minute background limit before the summary printed. See "Test results" |
| 7 | `pnpm exec vitest run server/_core/eldDutyDay.test.ts server/fieldroute.test.ts server/canadianTransportProviders.test.ts` | 3 files failed: **18 failed / 52 passed (70)**. Details below |
| 8 | `pnpm exec tsx <scratch probe>` calling `applyIncrement` | Confirmed `applyIncrement(0, 500, "up")` returns `-0` (audit §2.3 item 9) |
| 9 | `pnpm exec vitest run --reporter=json` (full suite, 2 h limit) | **Completed.** 6,666 passed / 65 failed / 2,416 skipped. See "Full-suite rerun" below |

**Not run:**
- `pnpm build`
- `scripts/ci-gate.sh`
- `scripts/apply-migrations.sh` against MariaDB
- `scripts/verify-parity.sh`
- `scripts/procedure-census.ts`
- any DB-backed suite with a live database

No claim is made that these pass.

---

## Test results

### Run 6: partial full-suite output before it was stopped

43 files reported failures before the stop.

**40 are `.db.test.ts` suites.** Each failed exactly one test, the deliberate precondition check `"… runs against a real database"`, and skipped the rest. This is expected with no `DATABASE_URL`. In CI, gate 6 runs these against MariaDB.

**3 non-DB files failed** (reproduced in run 7):

| File | Failed | Cause |
|---|---|---|
| `server/_core/eldDutyDay.test.ts` | 3 / 23 | **Environment.** It asserts `process.versions.tz === "2026c"` (L25); this runtime has `2025b`. The Edmonton November-2026 offset expectations differ accordingly (`expected …T08:00Z to equal …T07:00Z`) |
| `server/canadianTransportProviders.test.ts` | 1 / 32 | **Likely the same tz cause.** `expected 2026-11-08T08:00:00.000Z to deeply equal 2026-11-08T07:00:00.000Z` |
| `server/fieldroute.test.ts` | 14 / 15 | `TRPCError: No authenticated user` (`UNAUTHORIZED`). **Not diagnosed in JH-0.** It may depend on unset environment (OAuth or session); it was not confirmed whether it fails in CI |

These are recorded as **pre-existing baseline failures in this environment**. JH-0 changed no code, so none were introduced by this phase.

### Full-suite rerun (command 9)

**Completed.** Run window 2026-10-08 22:06:48Z → 22:20:20Z (about 13.5 min, serial). Vitest exit code 1.

| Measure | Count |
|---|---|
| Test files | 584 (537 without failures, of which 115 skipped entirely; **47** with failures) |
| Tests | 9,155 total: **6,666 passed**, **65 failed**, 2,416 skipped, 8 todo |

**Failures by category:**

- **43 `.db.test.ts` files: 43 failures, every one the "runs against a real database" precondition.** This is expected with no `DATABASE_URL`. No other DB-suite assertion failed; the rest were skipped.
- **4 non-DB files: 22 failures.**

| File | Failed / total | Cause |
|---|---|---|
| `server/fieldroute.test.ts` | 14 / 15 | `UNAUTHORIZED: No authenticated user`. Not diagnosed |
| `server/transportDateContract.test.ts` | 4 / 17 | tz database: asserts "tz 2026c or later (British Columbia's permanent UTC−7)"; the runtime has 2025b |
| `server/_core/eldDutyDay.test.ts` | 3 / 23 | tz database: 2026c expected, 2025b present |
| `server/canadianTransportProviders.test.ts` | 1 / 32 | tz database (November-2026 offset) |

Total: 43 + 14 + 4 + 3 + 1 = **65**, which matches the reported failed count.

**Conclusion:**
- 21 of the 22 non-DB failures (`transportDateContract`, `eldDutyDay`, `canadianTransportProviders`) trace to running Node 22.22.0 / tz 2025b instead of the pinned `.nvmrc` 22.23.3 / tz 2026c. They should be re-checked on the pinned runtime.
- `fieldroute.test.ts` remains an open, undiagnosed baseline failure in this environment.
- JH-0 introduced none of these, because no code was changed.

---

## Corrections (after owner review)

- **Migration slot.**
  - The scan in command 3 reported `0254` as free. It was stale. `claude/leaseos-records-file-manager-bqgyjk` was pushed at 2026-10-08T22:09:04Z (`821264a`) and holds `drizzle/0254_records_file_manager_indexes.sql`.
  - A rescan after that push shows `0254` occupied on 1 lineage, so the first free slot is **`0255`**.
  - JH-2 must rescan every lineage immediately before writing its migration; first writer wins. The documents now say `<NNNN>` rather than fixing a number.
- **Toolchain.**
  - Fix the Node runtime before the JH-5 real-DB gate run. The 21 tz failures come from Node 22.22.0 / tz 2025b; the repository pins 22.23.3 / tz 2026c.
  - Track the 14 `fieldroute.test.ts` `UNAUTHORIZED` failures separately as pre-existing noise.

## Deliverables

- `LEASEOS_JUMP_HOURS_AUDIT.md`: components, gaps, design, risks, rollback and owner decisions.
- `LEASEOS_JUMP_HOURS_TEST_PLAN.md`: acceptance tests with exact expected values.
- `LEASEOS_JUMP_HOURS_CHECKPOINT.md`: this file.

A check of every test that reads root markdown found that none of them needs a registration for new root `.md` files. The only root-`.md` scan is `server/spineWiringPlan.test.ts:132`, which looks only for `SPINE_WIRING_PLAN.md` path references, and these documents contain none.

---

## Proposed implementation paths (from the audit §4)

| Phase | Paths |
|---|---|
| JH-1 | `server/_core/ticketTime.ts`, `server/_core/ticketTimeOverlap.ts`, `server/_core/ticketTime.test.ts`, `server/_core/ticketTimeOverlap.test.ts`, `server/_core/jumpPricing.test.ts`; `-0` normalisation in `server/_core/rateResolution.ts` `applyIncrement` |
| JH-2 | `drizzle/<NNNN>_ticket_time_reconciliation.sql` (slot rescanned at write time), `drizzle/schema.ts`, `server/ticketTimeRouter.ts` + service, `server/_core/recordsAuthorization.ts`, `server/procedureAuthorization.test.ts`, `server/migrationSlots.test.ts`, `PROCEDURE_AUTHORIZATION_INVENTORY.md`, regenerated `LEASEOS_CURRENT_STATE.md`, `server/ticketTimeReconciliation.db.test.ts`, `server/tenantScopeTicketTime.db.test.ts` |
| JH-3 | `server/_core/billingEngine.ts` (blocker), `server/billingService.ts`, `server/customerCommercialService.ts` (`validateLine`), `server/_core/linePricing.ts`, `server/ticketTimeGates.db.test.ts` |
| JH-4 | `server/_core/payrollOvertime.ts` + tests, rule-profile tables (a later slot), `server/payrollRouter.ts` / `payrollService.ts` gates, `server/hosWritePaths.test.ts` |
| JH-5 | Full `scripts/ci-gate.sh` on MariaDB 10.11, `pnpm build`, checkpoint ZIP + SHA-256 |

---

## Next phase

**JH-1, the pure calculation engine.** It is blocked on owner decisions **D-JH-1 to D-JH-4** (audit §6). D-JH-5 is needed only by JH-4.

Before running JH-1 tests, switch to the `.nvmrc` Node (22.23.3, tz 2026c).
