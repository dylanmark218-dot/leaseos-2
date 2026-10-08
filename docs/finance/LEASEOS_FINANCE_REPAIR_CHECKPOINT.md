# LeaseOS — Finance Repair Checkpoint (D1–D6)

**Status**: implemented on branch `ccr-7a83d80e-gb3546`; **not merged**. No migration added, numbered or claimed.
**Base**: `main` `8a500c1` (v23.32) + the baseline audit `b3e091d` + the F2-safe branch merged as `32dcebc`.
**Scope**: the owner authorization of 2026-10-08 below. Nothing outside it was built.

---

## 1. Owner authorization (2026-10-08, recorded verbatim in substance)

| # | Decision | Effect in this checkpoint |
|---|---|---|
| 1 | Narrow freeze exception: security and correctness repairs **D1–D6** plus the tests that verify them. No payment engine, provider, schema expansion or new payment method. | Built: D1, D2, D4, D5, D6. D3 planned and dry-run only (§4). |
| 2 | Customer POs: **block** invoice approval when the PO is expired, exhausted or invalid; override only by a separate authorized manager, audited, with reason and customer-authorization evidence where required. | **Recorded, not built** — outside the D1–D6 scope. |
| 3 | Credit limits: dispatch warns/holds over-limit or on-hold work (emergency/contract exceptions need explicit authorization); invoice approval **blocks** an invoice that would exceed the limit, subject to an audited override; one consistent exposure calculation safe under concurrency. | **Recorded, not built** — outside the D1–D6 scope. |
| 4 | First processor: **deferred** until after the gate; compare Canadian providers on actual coverage. | Nothing built. |
| 5 | PAD: **record only**; no initiation, no banking credentials. | Nothing built (adding a `pad` method value is a schema change). |
| 6 | Large amounts: **widen the schema**, do not impose a $21.47M business cap; prepare a reviewed migration but do not number or merge it without approval. | §4: plan, exact SQL, dry-run evidence. Input cap left at 10,000,000,000 ¢ as decided. |

Restrictions honoured: no processor, no live payment initiation, no new engine, no migration file under `drizzle/`, no
slot claimed. `migrationSlots.test.ts` and table parity are unchanged (521 tables, head `0253`).

---

## 2. What was merged first: the F2-safe branch

`claude/finance-accounting-survey-2mp4h6` (`0044c0d`) was reviewed against `8a500c1` and merged with a merge commit
(`32dcebc`; it applied cleanly, no history rewritten). It moves `commercialApprovalService.decide` into the caller's
transaction under a lock on the ledger row, and makes `ar.creditDecide`, `ar.writeOffDecide`, `billing.creditDecide`,
`vendor.billApprove` and `vendor.paymentRelease` commit the signature with the subject's change.

**Review finding, fixed here (part of D6):** its `ar.writeOffDecide` still computed the invoice balance *before* the
transaction, unlocked. Proven by test: with that branch alone, a write-off approval racing a full payment allocation
left **60,000 ¢ of credit plus payment on a 30,000 ¢ invoice — 3 runs out of 3** (§5).

---

## 3. Repairs

| # | Defect | Change | Files |
|---|---|---|---|
| **D1** | `portal.customerStatement` loaded disputes by invoice **number**, unscoped; every organization mints its own `INV-<year>-000001`, so a customer saw another organization's dispute case number, amount and status. | Disputes are found by **identity**: `invoiceId` ∈ the statement's invoices; a pre-repair case with no `invoiceId` is shown only when this account's own *accepted* portal submission produced it (`resultRef`). A NULL-id case with neither is not shown (fail closed). **Root cause also fixed:** accepting a portal dispute now records `invoiceId`, `financialEntityId` and `openedByUserId` (it recorded neither id, so its own cases were invisible to `billing.customerBalance` and outside the one-open-dispute key); re-checks the invoice is the disputing customer's; refuses a second open dispute with CONFLICT instead of a duplicate-key error. | `server/portalRouter.ts` (`statementDisputes`), `server/commercialRouter.ts` |
| **D2** | Only the *final* approver of a vendor bill was excluded from releasing it; on a two-signature bill the first approver could sign the release (an existing test asserted this). | Every person who signed **approved** on the bill's `vendor_bill` ledger is refused, inside the release transaction under the bill's lock. The refused attempt leaves no signature. The existing test is corrected. | `server/purchasingRouter.ts` (`billApprovalSigners`), `server/commercialOffice.db.test.ts` |
| **D4** | `vendor.paymentRelease` did not check the accounting period. | Release is refused into a closed / soft-closed period (`assertPeriodOpen` on the release date); `paymentReleasedAt` is that same instant. | `server/purchasingRouter.ts` |
| **D5** | Nothing could resolve an unmatched bank line after import, so one such line blocked its period's close for good; and the "already matched" lookup read every entity's lines. | New `bank.statementLineResolve` (permission `bank.import`, the importer's — as `fuel.statementLineResolve` uses fuel's): resolve to a customer payment or a paid vendor bill **in the statement's own book**, same amount, unmatched; or as `bank_fee` / `transfer` / `other` with a reason (≥10 chars). Line and counterpart locked; period must be open; a matched line is never re-pointed. Audited on the outbox (`bank.statement_line.resolved`: actor, before-state, resolution, counterpart, reason) in the same transaction; `matchReason` names the user and date. `movementsFor` reads only this book's matched lines. | `server/cashRouter.ts`, `server/_core/recordsAuthorization.ts` |
| **D6** | `invoicing.void` checked "no money applied" and voided in separate statements; `ar.writeOffDecide` balance read unlocked (above); `vendor.paymentRelease` (fixed by F2-safe). | `invoicing.void` is one transaction under the invoice's row lock, re-reads allocations and credits under it, and returns the tickets to FINALIZED in the same transaction (lock order invoice → tickets, as `billing.invoiceVoid`). `ar.writeOffDecide` locks the invoice and re-checks the write-off against the balance read under the lock, before the ladder signs. | `server/invoicingRouter.ts`, `server/cashRouter.ts` |

### D4 — two paths deliberately **not** guarded

The audit listed the assistant fuel commit and the inbound fuel feed. Both write fuel evidence in `draft` /
`needs_review`, and the close gate already has a finding for exactly this — `late_arrivals_after_close` ("Reopen and
post, or carry to the next period with a note", `server/_core/periodClose.ts:86`). Refusing them would drop a driver's
receipt instead of surfacing it. `vendor.billRecord` was left unguarded for the same reason: recording a late bill is
evidence capture; `vendor.billApprove` already refuses a closed period. **The audit's D4 row was too broad**; the
money-moving act (release) is the gap, and is closed. Owner may decide otherwise.

---

## 4. D3 — the widening migration, planned and dry-run, not created

**Current behaviour, pinned by test:** MariaDB runs `STRICT_TRANS_TABLES` (10.11 default, verified), so a payment of
2,147,483,648 ¢ is **refused and nothing is stored**; 2,147,483,647 ¢ is stored exactly. Nothing truncates. The
refusal reaches the client as a database error, not a typed message (see §7).

**Plan** (one migration; slot taken at PR time per `LEASEOS_MIGRATION_POLICY.md`; `0255` was free at the audit scan):
`int` → `bigint` for the 26 money columns of AR, AP and bank. Nullability and defaults are preserved; no triggers touch
them (checked); `commercialApprovals.amountCents` is already `bigint`.

```sql
ALTER TABLE `bankStatementLines` MODIFY `amountCents` bigint NOT NULL;
ALTER TABLE `bankStatements` MODIFY `openingBalanceCents` bigint NOT NULL;
ALTER TABLE `bankStatements` MODIFY `closingBalanceCents` bigint NOT NULL;
ALTER TABLE `billingSnapshots` MODIFY `subtotalCents` bigint NOT NULL;
ALTER TABLE `billingSnapshots` MODIFY `totalCents` bigint NOT NULL;
ALTER TABLE `collectionEvents` MODIFY `promisedAmountCents` bigint NULL;
ALTER TABLE `customerAccounts` MODIFY `creditLimitCents` bigint NULL;
ALTER TABLE `customerCredits` MODIFY `amountCents` bigint NOT NULL;
ALTER TABLE `customerPayments` MODIFY `amountCents` bigint NOT NULL;
ALTER TABLE `customerPurchaseOrders` MODIFY `authorizedCents` bigint NOT NULL;
ALTER TABLE `disputeCases` MODIFY `disputedAmountCents` bigint NULL;
ALTER TABLE `disputeCases` MODIFY `resolutionAmountCents` bigint NULL;
ALTER TABLE `invoiceAdjustments` MODIFY `amountCents` bigint NOT NULL;
ALTER TABLE `invoiceLines` MODIFY `amountCents` bigint NOT NULL;
ALTER TABLE `invoiceLines` MODIFY `taxCents` bigint NULL;
ALTER TABLE `invoices` MODIFY `subtotalCents` bigint NOT NULL DEFAULT 0;
ALTER TABLE `invoices` MODIFY `taxCents` bigint NOT NULL DEFAULT 0;
ALTER TABLE `invoices` MODIFY `totalCents` bigint NOT NULL DEFAULT 0;
ALTER TABLE `paymentAllocations` MODIFY `amountCents` bigint NOT NULL;
ALTER TABLE `vendorBillLines` MODIFY `unitPriceCents` bigint NULL;
ALTER TABLE `vendorBillLines` MODIFY `amountCents` bigint NOT NULL;
ALTER TABLE `vendorBillLines` MODIFY `rateVarianceCents` bigint NULL;
ALTER TABLE `vendorBills` MODIFY `subtotalCents` bigint NULL;
ALTER TABLE `vendorBills` MODIFY `taxAmountCents` bigint NULL;
ALTER TABLE `vendorBills` MODIFY `totalCents` bigint NOT NULL;
ALTER TABLE `writeOffRequests` MODIFY `amountCents` bigint NOT NULL;
```

SHA-256 of exactly these 26 statements: `247a5b9c1eb559b3785a7159b2b2f583b88de367259b9418292ff2584d98b176`.

**Dry run** (scratch database `leaseos_widen`: all 229 migrations, then the statements above): applied cleanly; then
`financeRepair.db`, `billing.db`, `cash`, `invoicing` — **40 passed, 1 failed**, the one failure being the D3 refusal
test, which on the widened schema *records* the 21,474,836.48 $ payment — the intended change.

**The migration PR must also:** change the 26 `drizzle/schema.ts` declarations to `bigint({ mode: "number" })`
(`columnParity.test.ts`); invert the D3 test to assert the large amount is stored exactly; extend
`billingBoundary.test.ts`'s integer-money pin to these columns; keep every value below 2⁵³ (the zod caps already are);
and name its effect on a deployed database (`MODIFY` rebuilds each table — schedule it).

---

## 5. Tests

`server/financeRepair.db.test.ts` — 10 cases, test-ID band `1_610_000_000` (free; `testIdBands.test.ts` passes).

| Case | Proves | Against the unrepaired code (`32dcebc`) |
|---|---|---|
| D1 cross-organization statement | B's dispute on B's same-numbered invoice is not shown to A's customer; A's own portal dispute is recorded by id and shown; a second open dispute is refused | **failed**: `expected [ 'DISP-B-…' ] to not include 'DISP-B-…'` |
| D1 legacy cases | a NULL-id case is shown only when this account's accepted submission produced it | **failed**: stray case shown |
| D2 first approver | first and last approvers both refused; no signature left; two others pay | **failed**: release by the first approver resolved |
| D4 closed period | release refused while closed, bill stays `ready_to_pay`; allowed after reopen | **failed**: release resolved |
| D5 resolve | driver refused; other book's payment not found; wrong amount refused; payment match sets both sides; fee by reason; re-pointing refused; two audit events with the actor; `bankLinesUnexplained` 2 → 0 | **failed**: no such procedure |
| D5 cross-entity | another book's line naming a payment id does not stop this book matching it | **failed**: `expected +0 to be 1` |
| D6 release race | two releasers → paid exactly once, one signature | passed (F2-safe already fixed it; kept as its guard) |
| D6 void vs allocation (4 rounds) | never a void invoice with money applied | **failed**: void with money applied |
| D6 write-off vs allocation (4 rounds) | credit + payment never exceed the invoice | **failed 3/3** with only `cashRouter.ts` reverted: `expected 60000 to be ≤ 30000` |
| D3 range | 2,147,483,648 ¢ refused, nothing stored; 2,147,483,647 ¢ stored exactly | passed (strict mode; pins that behaviour until widened) |

Repaired code: **10 / 10 passed, five consecutive runs** (50 / 50).

Adjusted existing tests: `commercialOffice.db.test.ts` (the first approver is now refused; mgr3 + mgr4 release),
`financeScopeCoverage.test.ts` (money procedures 182 → 183, F1 routers 72 → 73: `bank.statementLineResolve`).

Targeted suites before the gate (18 files: billing, cash, invoicing, commercial office / portal, portal hardening,
purchasing AP, tenant-scope finance / money, approval-ledger atomicity, period close, service-ticket billing, customer
events, records authorization, finance-scope coverage, billing boundary, test-ID bands, finance repair): **357 passed**
after the pin update.

---

## 6. Full gate

`scripts/ci-gate.sh` on a fresh MariaDB 10.11.14 database, Node **22.23.3** (`.nvmrc`), pnpm 10.4.1, tree at
`9388a72`. **PASS (exit 0).**

| Gate section | Result |
|---|---|
| 0a / 0. Runtime truth, reserved slots 0016/0017 | pass |
| 2. Migrations applied | **229** (`0253_organization_knowledge_entries.sql` last — none added) |
| 3. Table parity | `parity OK`, **521** tables |
| 3b. 0207 (formerly 0170) backfill | `0170 VERIFIED` |
| 4. Typecheck | `tsc` exit 0; test-file type errors **0** (ceiling 0) |
| 5. Procedure census | 0 bare `protectedProcedure`; 13 ungated sites pinned |
| 6. Test suite | **586 files, 9,166 passed, 3 skipped, 8 todo** (9,177) |
| 6b. Fixture isolation | 4 files, 67 passed — `FIXTURE ISOLATION VERIFIED` |
| 7 / 7a. Production build, production-only boot | pass — `prod-runtime-smoke: PASS`, build identity `9388a72` |
| | **1,045** role-authorized procedures |
| 7b / 7c / 7d. External, machine, tracking gates | 50 externally-gated, 2 integration-gated; pass |
| 8. Current-state document | `current` |

Earlier runs on the way, each stopped and fixed, nothing skipped:
1. Stopped at **0a**: container Node 22.22.0 ≠ `.nvmrc` 22.23.3 — the pinned build was installed, not bypassed.
2. Stopped at **4**: 2 type errors in the new test file (`unknown[]` query parameters) — fixed.
3. Reached **6**: 9,162 passed, 4 failed — the four count pins the new procedure moves by one (router paths
   1126 → 1127; operational permissions 1027 → 1028 in two suites; `PROCEDURE_AUTHORIZATION_INVENTORY.md`
   `cashRouter` 11 → 12, regenerated by `scripts/procedure-inventory.mjs`). Fixed in `9388a72`; then the run above.

---

## 7. Remaining, named

- **Decisions 2 and 3** (PO and credit-limit enforcement at approval, with audited override) are recorded and unbuilt.
  They need the override record designed — likely the approval ladder with a new category — and that is its own
  checkpoint. Do not enforce them by reusing the advisory `commercial.billingCheck` as a gate.
- **D3 migration**: §4; needs the owner's approval to number and merge.
- **Database errors reach the client as raw messages.** There is no tRPC `errorFormatter`; a failed query (e.g. the D3
  overflow) is returned as `INTERNAL_SERVER_ERROR` with the driver's message, which can include the SQL text. Not
  introduced here and not in scope; worth its own small security fix.
- **Bank reconciliation has no UI** — `bank.statementLineResolve` is server-only, like the rest of `bank.*`.
- **Legacy dispute rows**: a dispute case with no `invoiceId` that was NOT produced by this account's accepted portal
  submission (e.g. one entered by another, older path) is no longer shown on the customer's statement (fail closed).
  Before this checkpoint it was shown by invoice number to every organization holding that number. If such rows exist
  in a deployed database, backfill `invoiceId` / `financialEntityId` from evidence — not by number alone.
- **`timing_difference` lines** still count as unexplained at close; a person can now resolve them (`transfer` /
  `other`), which is the intended path.

---

## 8. Checksums (SHA-256, at `9388a72`)

| File | SHA-256 |
|---|---|
| `server/financeRepair.db.test.ts` | `6833bab6f091c2ff9c5619acfc5a6ab946896fb767524ff7da4254e1f3291fca` |
| `server/cashRouter.ts` | `d4d9049604213993efdfd5eeee3c4a3367e9393b23b92c133328a6ab97aa3f46` |
| `server/portalRouter.ts` | `9cddcde84ba67f78b8549465fa37bfeb7b1c435a44000f37b4e0315adf65c8e8` |
| `server/commercialRouter.ts` | `c1ffffab7a040a6c39a5ba51f675a69794e85281a51ddadee25b47dddf011d30` |
| `server/purchasingRouter.ts` | `6bbbaec2463966d964637cc7bf77e9762cb2297918fa05591e8b9a9dc74a6445` |
| `server/invoicingRouter.ts` | `8a604eece84e6a003c3c64a06d1db96e26511ffeee105e54b4fec759439d7a7d` |
| D3 widening statements (§4) | `247a5b9c1eb559b3785a7159b2b2f583b88de367259b9418292ff2584d98b176` |
| `docs/finance/LEASEOS_FINANCE_PAYMENTS_BASELINE_AUDIT.md` | `67825a52ec8044e68463d4c18ad895fc78852a733a8c6da1a63beaabdd90fd9b` |

This report's own checksum is in the commit message that adds it.
