# LeaseOS — Payments, Enterprise Accounts and Open-Bill Management: Baseline Audit

**Status**: read-only audit. No production code, migration, schema or test was changed to write it.
**Measured at**: branch `ccr-7a83d80e-gb3546` = `main` = `8a500c1` (2026-10-08), release `v23.32`, plus every
open remote ref for migration slots. Working tree clean.
**Stops here by design**: this is Phase 1 (audit) and Phase 2 (plan) of the finance-expansion brief. Nothing in
§7 may be built until the owner decisions in §9 are made.

---

## 0. Verdict in five lines

1. **Do not build a new billing or payments subsystem.** AR is substantially built (B23.4 / v23.32, migration
   `0247`): 38 `billing.*` procedures, integer-cent money, second-person approval, idempotent payments,
   reversal-by-negative-row allocations, credit notes, adjustments, disputes, due-date aging, an export queue.
2. **The F0 finance design (`docs/finance/LEASEOS_FINANCE_F0_DESIGN.md`) is the plan of record.** This expansion
   must slot into its F2–F7 sequence, not run beside it.
3. **The new-engine freeze is in force.** Owner decision 2 of 2026-09-23 freezes financial-event, journal,
   export and generalized engines until the one-driver / one-job gate passes; SPINE 4 is "not started"
   (`docs/register/AI_AGENT_LOOP_INVENTORY.md`). Payroll got a narrow exception (payroll survey D1); payments
   would need its own. **Security repairs are not frozen.**
4. **Six verified defects** (§5) are security / integrity repairs that may proceed now; one is a cross-tenant
   disclosure in the customer portal.
5. **No live payment rail exists.** Every method is MANUAL (recorded by staff) or UNAVAILABLE. There is no
   payment processor, no inbound payment webhook, and no "pending" payment state.

---

## 1. Baseline

| Item | Value |
|---|---|
| Commit | `8a500c11889ca4ea4cefef82731524f28782d5cf` |
| Release | `v23.32` (`LEASEOS_RELEASE`) |
| Migration head (main) | `0253_organization_knowledge_entries.sql`; 229 files; known duplicate slot `0157` only |
| Slots claimed on open branches above `0245` | `0246` (sign-attest), `0247` ×2 other lineages (governance, work-calendar), `0248` (axle rules), `0249` (macOS field device), `0254` (records file manager) |
| First slot free on main **and** every remote ref | **`0255`** at this scan — **not claimed**. Owner decision 3: finance takes a number only when a migration PR is prepared. Re-scan per `LEASEOS_MIGRATION_POLICY.md` at that time. |
| Database | MySQL / MariaDB; no foreign keys by convention (`0247:9-12`); integrity by UNIQUE, CHECK, service locks |
| Unfinished finance work already on a branch | `claude/finance-accounting-survey-2mp4h6` (`0044c0d`, unmerged): "F2-safe" — `commercialApprovalService.decide` inside the caller's transaction; `ar.creditDecide`, `ar.writeOffDecide`, `billing.creditDecide`, `vendor.billApprove`, `vendor.paymentRelease` made atomic under the subject's lock; `approvalLedgerAtomicity.db.test.ts` (5 race cases). **Land or reconcile this before touching those procedures.** |

---

## 2. Payment-method classification

LIVE = money moves through an integrated provider and LeaseOS learns the outcome automatically.
MANUAL = a person records a payment that happened elsewhere. PLANNED = in the F-series. UNAVAILABLE = nothing.

| Method | Class | Evidence / note |
|---|---|---|
| Canadian EFT | MANUAL | `customerPayments.method = 'eft'` (`schema.ts:5009`); bank-statement matching (`cashRouter.ts:26-46`) |
| Wire / international transfer | MANUAL | `'wire'` (added `0247`); currency column exists, no FX handling |
| Cheque | MANUAL | `'cheque'` |
| Cash | MANUAL | `'cash'` |
| Bulk import (remittance / lockbox file) | MANUAL | `'import'` + `source = 'import'` + `idempotencyKey` UNIQUE per book. No lockbox file parser. |
| Card (Visa / MC / Amex / debit) | MANUAL — reference only | `'card'`; a card number in `reference` is refused by regex (`billingService.ts:768`). No processor. |
| Interac e-Transfer | UNAVAILABLE | no enum value; today it would be recorded as `other` |
| Pre-authorized debit (PAD) | UNAVAILABLE | no mandate table, no enum value |
| ACH (US) | UNAVAILABLE | — |
| Apple Pay / Google Pay | UNAVAILABLE | needs a processor |
| Hosted payment links / checkout | UNAVAILABLE | needs a processor |
| Virtual corporate cards | UNAVAILABLE | — |
| Customer remittance via portal | UNAVAILABLE | `source = 'portal'` exists in the enum; no portal procedure writes a payment or remittance advice |
| Commercial fuel / fleet cards | MANUAL (cost side) | `fleetFuelCards` stores token + last four only (`0033`); `fuelTransactions` link to driver, unit, trailer, job, trip, evidence, expense, card. **No cost-centre link.** These are AP / expense, not AR receipts. |
| AP payment to vendors (EFT / cheque) | UNAVAILABLE as a record | `vendor.paymentRelease` flips `vendorBills.status = 'paid'`; no payment record, method, reference or bank account. F0 plans `vendorPayments` at **F3**. |
| Refunds | UNAVAILABLE | no table, procedure or enum value |
| Netting AR against AP | UNAVAILABLE | correctly absent; needs an authorized agreement record first |

`customerPayments.status` is `unapplied | partially_applied | applied | reversed`. **There is no `pending` or
`failed` state**: a recorded payment is cash received. That is correct for MANUAL methods and wrong for any
future processor, where authorization, capture and settlement are separate events.

---

## 3. Capability matrix

DONE = on `main`, mounted, tested. PARTIAL = a named piece is missing. MISSING = no code.
BLOCKED = needs an owner decision or the freeze lifted.

### 3.1 Accounts receivable

| Capability | Status | Evidence |
|---|---|---|
| Invoice lifecycle (draft → in_review → approved → sent) with SoD | DONE | `billingEngine.ts`; `invoices_billing_sod_chk` (`0247`) |
| Per-organization invoice / credit numbering | DONE | `billingNumbers.ts`; UNIQUE(`numberScope`, number) |
| Consolidated multi-job invoice | DONE | `invoiceDraft` up to 50 jobs, same book / bill-to / currency (`billingService.ts:447-465`) |
| Partial billing (slices) | DONE | `billableCharges.billedQuantityMillis/billedAmountCents` |
| Partial payment | DONE | `partially_applied` / `partially_paid`; `invoiceStatusFromBalance` (`billingEngine.ts:300`) |
| Unapplied cash | DONE | `billing.unappliedPayments`; `customerBalance.netOwingCents` |
| No cross-book / customer / currency allocation | DONE in service, **no DB backstop** | `allocationCheck` (`billingEngine.ts:327-329`); legacy path falls back to name matching when account ids are NULL (`accountsReceivable.ts:33-37`) |
| No over-allocation under concurrency | DONE | payment-then-invoice `FOR UPDATE` (`billingService.ts:816-817`); race tested (`billing.db.test.ts`) |
| Allocation / payment reversal | DONE | negative row, UNIQUE `reversesAllocationId`; NSF reversal only when nothing applied |
| Payment idempotency | DONE (`billing.*` only) | UNIQUE(`financialEntityId`, `idempotencyKey`); legacy `ar.paymentRecord` has none |
| Credit notes | DONE | ladder-approved, capped at outstanding incl. pending credits, re-checked under lock |
| Adjustments | DONE | `invoiceAdjustments`, decider ≠ requester CHECK |
| Disputes (invoice and line) | DONE | one open per line (generated UNIQUE); resolve → requested credit |
| Aging by due date | DONE (two versions) | new: `billingEngine.agingBucket`; legacy `ar.aging` keeps ≤30-day "current" and ignores adjustments (named in B23.4 §19) |
| Overpayment → customer credit / refund | MISSING | excess stays unapplied; no refund record |
| On-account credit application | MISSING | named in B23.4 §19 |
| Write-offs | PARTIAL | legacy `ar.writeOffDecide` only, not transactional (fixed on the F2-safe branch, unmerged) |
| Statement of account | PARTIAL | portal JSON only (`portalRouter.ts:706`); no period, opening balance, payment list, document or send; ignores adjustments; **see defect D1** |
| Collections / overdue | DONE | `collectionEvents`; `billing.overdueSweep` idempotent |
| Accounting export queue | DONE (queue only) | `accountingSyncRecords`; no connector (F6) |

### 3.2 Enterprise customer accounts

| Capability | Status | Evidence |
|---|---|---|
| Customer master account | DONE | `customerAccounts` (`0046`, profile `0217`): legal / trade name, GST no., tax status, currency, required reference kinds |
| Link to a client organization | DONE | `customerAccounts.orgRef` (`0136`) |
| Bill-to distinct from customer | DONE (per job) | `jobCommercialContexts.billToCustomerAccountId` (`0219`) |
| Multiple operating locations / sites / billing addresses / parent-child accounts | **MISSING** | one `billingAddressJson` per account; no site, ship-to or parent table |
| Contacts and AP-team roles | DONE | `customerContacts`, `customerContactRoles` (`0217`); role keys incl. `billing`, `accounts_payable` |
| Finance-specific portal permissions (who may dispute, view statement, remit) | MISSING | `signatoryAuthorities` (`0048`) covers extra work, quotes, RFIs only |
| Payment terms (net days) | DONE | account default; contract override; due date = issue + terms (`billingService.ts:640-647`). Calendar days only — no EOM, no early-pay discount. |
| Credit limit (stored) | DONE | `customerAccounts.creditLimitCents` |
| Credit exposure calculation | PARTIAL | advisory only: `commercial.billingCheck` flags `over_credit_limit` as **review** (`_core/commercial.ts:38`); no UI calls it |
| Credit limit enforced at draft / approve / issue / dispatch | **MISSING** | none of `invoiceDraft`, `invoiceApprove`, `invoiceIssue` reads it |
| Credit hold | DONE | blocks dispatch (manager override); a **warning** at billing by design (B23.4 §7) |
| Contracts, versioned rate sheets, snapshot pricing | DONE | `customerContracts`, `rateSheets`, `rateSheetVersions` (`0218`); billing prices only from the frozen snapshot |
| Customer purchase orders | DONE (record) | `customerPurchaseOrders` (`0047`): authorized amount, validity, AFE |
| PO consumption | PARTIAL | computed on read from invoice totals; `exhausted` / `expired` never set |
| PO limit enforced at invoicing | **MISSING** | `poAvailability` runs only inside the advisory check |
| PO enforced at dispatch | PARTIAL | presence of a reference only; amount and validity not checked. **Which limit governs is owner decision P6.7.** |
| Billing frequency / scheduled billing runs | MISSING | `customerAccounts.billingFrequency` stored, read by nothing |
| Milestone / progress billing, holdback | MISSING | — |

### 3.3 Accounts payable

| Capability | Status | Evidence |
|---|---|---|
| Vendors, vendor bills, bill lines | DONE | `vendors` (`0006`/`0034`), `vendorBills`, `vendorBillLines` (`0034`) |
| Internal PO / purchase authorization + spending limits | DONE | `purchaseAuthorizations`, `spendingLimits` (`0034`) |
| Match (authorization / event / evidence / bill) | PARTIAL | four-way match (`purchasingRouter.ts:287-308`); no goods-receipt table (F0 → F4) |
| Bill approval via ladder | DONE | `vendor.billApprove`; recorder may not approve |
| Approval / release separation of duties | **PARTIAL — see D2** | only the *final* approver is excluded from release |
| Payment scheduling / runs | MISSING | `dueAt` and AP aging only |
| Payment release as a record | MISSING | status flip only (F0 → F3 `vendorPayments`) |
| Remittance advice | MISSING | — |
| Supplier statement reconciliation | PARTIAL | fuel-provider and facility statements only |

### 3.4 Bank, periods, ledger

| Capability | Status | Evidence |
|---|---|---|
| Bank accounts, statement import (balanced, idempotent by hash) | DONE | `0045`; `cashRouter.ts:49-91` |
| Auto-match lines to payments / bills / fuel statements | DONE | `_core/bankReconciliation.ts` |
| Resolve an unmatched line | **MISSING — see D5** | nothing updates `bankStatementLines` after import |
| Period close blocks on unexplained lines | DONE | `bank_lines_unexplained` blocking finding |
| Period guard coverage | PARTIAL — see D4 | missing on `vendor.billRecord`, `vendor.paymentRelease`, assistant fuel commit, inbound fuel feed |
| Bank reconciliation UI | MISSING | server procedures exist; no client page calls them |
| General ledger / journals | MISSING, **BLOCKED** | F0 → F6; frozen |
| Immutability of posted finance rows | PARTIAL | CHECKs + reversal discipline in `0247`; no UPDATE/DELETE triggers on finance tables |

### 3.5 Payment processing infrastructure

| Capability | Status | Evidence |
|---|---|---|
| Payment-provider abstraction | MISSING | no Stripe / Moneris / Helcim / PayPal / Square code |
| Inbound webhook signature verification | PARTIAL | `verifySignature` (`_core/integrationGateway.ts:19`, timing-safe, 300 s window) is exercised only by tests; inbound auth is an API-key hash |
| Inbound event idempotency | DONE (generic) | `inboundEvents` UNIQUE(`clientId`, `idempotencyKey`) (`0054`) |
| Secret storage for provider credentials | DONE (generic) | `providerCredentials` (`0192`), encrypted secrets (`0191`) |
| Request idempotency for money mutations | PARTIAL | `billing.paymentRecord` only; F0 → F2 `financeRequestKeys` |
| Raw card data | correctly ABSENT | regex refusal; fuel cards token + last four |

### 3.6 Customer billing portal

| Capability | Status | Evidence |
|---|---|---|
| Portal auth and account scoping | DONE | `externalProcedure` (`_core/trpc.ts:418-502`), hashed bearer token, MFA for sensitive permissions, `externalAccessLog` |
| Invoice list / view / accept (server) | DONE | `portal.invoices`, `invoiceView`, `invoiceAccept` |
| Supporting evidence download | DONE | `clientDocuments`, released via `customerDocumentReleases` (`0245`) |
| Statement (server) | PARTIAL | `customerStatement`; **defect D1** |
| Dispute submission (server) | DONE | `portal.invoiceDispute` → `portalSubmissions` → staff review → `disputeCases` |
| Statement / view / accept / dispute in the UI | MISSING | neither `ClientPortal.tsx` nor `CustomerPortal.tsx` calls them |
| Remittance submission | MISSING | — |
| Online payment | UNAVAILABLE | no processor |

---

## 4. Financial invariants — where each stands

| Invariant (from the brief) | State |
|---|---|
| Tenant / financial-entity / customer isolation | Enforced in the service layer by `moneyScoped` + `financeScopeFor` (F1). **No DB backstop** tying a payment and an invoice to the same entity or customer. **Breached by D1.** |
| Integer minor units + explicit currency | Held: `billingBoundary.test.ts` pins 14 columns as integer. **But see D3 — `int` is too narrow for the stated input range.** |
| Transactional allocation with locked rows | Held on `billing.*`; legacy `ar.writeOffDecide`, `invoicing.void` and `vendor.paymentRelease` are not (D2, D6). |
| No over-allocation | Held by lock + recompute; cannot be a DB CHECK (cross-row sum). |
| No silent alteration of posted records | Held by convention + CHECKs; no triggers. |
| Reversals, not rewrites | Held for AR; absent for AP (no payment record to reverse). |
| Verified, idempotent provider webhooks | Not applicable yet — no provider. The verifier exists unused. |
| Bill approval ≠ payment release | **Partially held — D2.** |
| Audit on every sensitive mutation | Held on `billing.*` (`commercialAuditEvents`); **legacy `ar.*` writes none.** |
| No card data / secrets client-side | Held. |
| No auto-approval of disputed / over-limit work | Disputed: held. **Over-limit: not enforced at all** (§3.2). |
| Pending ≠ settled | Vacuously held (no pending state); must be designed in before any processor. |

---

## 5. Verified defects (security / integrity repairs — not frozen)

Each was read in the source, not taken from a summary.

| # | Severity | Defect | Evidence | Concrete failure |
|---|---|---|---|---|
| **D1** | **High (cross-tenant disclosure)** | `portal.customerStatement` loads disputes by invoice **number** with no scope | `portalRouter.ts:718` — `inArray(disputeCases.invoiceNumber, …)`; returned at `:727` (case number, invoice number, disputed amount, status, date) | Since `0247` every organization mints `INV-<year>-000001`. Customer of org A who holds `INV-2026-000001` sees org B's dispute on its own `INV-2026-000001`. Fix: filter by `disputeCases.invoiceId IN ids` (column exists since `0247`), plus a refusal test with two organizations sharing a number. |
| **D2** | High (SoD) | An earlier co-approver of a bill may release its payment | `purchasingRouter.ts:342` excludes only `bill.approvedByUserId` (the final signer); `commercialOffice.db.test.ts:278-287` asserts mgr1 approves then signs the release | Two managers approve a $40k bill; one of them is the first release signature. Fix: exclude every signer of the `vendor_bill` ledger entry from the `payment` decision; invert the test. |
| **D3** | Medium (integrity) | Payment input allows 10,000,000,000 ¢ but the column is 32-bit `int` | `billingRouter.ts:96` `.max(10_000_000_000)`; `0045:78` `amountCents int` (max 2,147,483,647) | A payment above $21,474,836.47 — plausible for an energy producer's monthly remittance — fails at insert (strict mode) or truncates (non-strict). `invoices.totalCents` is also `int` while `billableCharges` is `bigint`. Fix: either cap input at `2_147_483_647` now (no migration), or widen `invoices`, `invoiceLines`, `customerPayments`, `paymentAllocations`, `customerCredits` to `bigint` (migration; `billingBoundary.test.ts` already accepts `bigint`). |
| **D4** | Medium | Period guard missing on AP writes | `vendor.paymentRelease` (`purchasingRouter.ts:334-349`), `vendor.billRecord`, `assistantCommitService.ts:581`, `integrationRouter.ts:283` | A bill can be paid, or a fuel cost recorded, into a closed period. |
| **D5** | Medium (operational) | Unmatched bank lines can never be resolved | no writer of `bankStatementLines` after import; `periodClose.ts` blocks on `bank_lines_unexplained` | One unexplained line blocks the period close permanently. Also: the "already matched" lookup at `cashRouter.ts:35` reads lines across entities. |
| **D6** | Medium (race) | `vendor.paymentRelease`, `ar.writeOffDecide`, `invoicing.void` are not one transaction under a lock | `purchasingRouter.ts:339-347` (unconditioned `UPDATE`); `cashRouter.ts:259-286`; `invoicingRouter.ts:121-146` | Two concurrent releases both pass the status check. **The unmerged F2-safe branch fixes the first two** — merge it rather than re-fixing. `invoicing.void` remains. |

D1 and D2 should be the first commits of any finance work. D3's input cap is a one-line fix with no migration.

---

## 6. What the brief asks for that the codebase already decided

| Brief item | Existing decision | Consequence |
|---|---|---|
| "Integrate a first payment provider" (milestone 04) | Freeze on new engines (owner decision 2); payroll D8 sets the pattern: providers own sensitive financial identifiers, LeaseOS keeps opaque references | Needs an explicit owner exception like payroll D1. Design must keep LeaseOS the system of record and store provider ids only. |
| AP payment records, refunds of payments | F0 F3 (`vendorPayments`, `customerPaymentReversals`) | Do not invent parallel tables; extend F3 with `customerRefunds` if wanted. |
| Request idempotency, financial events | F0 F2 | Provider webhooks should land through `financeRequestKeys` / `inboundEvents`, not a new store. |
| PO limits at dispatch and invoicing | P6.7 owner decision: spending limit **and** ladder must both pass (purchasing side). Customer-PO governance not yet decided. | Ask before enforcing. |
| Cost-centre on fuel | F0 F5 `financeDimensions` | Do not add a `costCenter` column to `fuelTransactions`. |
| Accounting connector | F0 F6; payroll D5 "generic CSV first" | Same rule applies to AR. |
| Second approval engine, second customer table | Explicitly refused by F0 §6.2 | Extend `customerAccounts` and the commercial approval ladder only. |

---

## 7. Proposed implementation sequence

Ordered by dependency. Each step names whether it needs a migration and whether the freeze blocks it.

| Step | Content | Migration | Gate |
|---|---|---|---|
| **S0** | Merge / reconcile the F2-safe branch (`0044c0d`): ledger decide in-transaction; atomic release and write-off | no | review only |
| **S1** | Security repairs D1, D2, D3 (input cap), D4, D6 (`invoicing.void`), each with a refusal test proven to fail first | no | **not frozen** |
| **S2** | D5 bank-line resolution procedure (reuse the fuel `statementLineResolve` shape) + bank reconciliation UI over existing procedures | no | not frozen as a repair; UI is new surface — confirm |
| **S3** | Portal finance UI over existing procedures: statement, invoice view / accept / dispute | no | confirm (surface, not engine) |
| **S4** | Enterprise accounts: credit-limit and PO enforcement as **blocking-with-override** at `invoiceApprove` (not draft), behind the ladder; move legacy balance readers onto `billingEngine.receivable` | no | needs **P6.7-style decision for customer POs** |
| **S5** | Money width: widen AR money columns to `bigint` | yes | freeze ruling; claim slot at PR time |
| **S6** | Payment methods: add `interac`, `pad` (MANUAL); `customerPayments.status` gains `pending` / `failed` with CHECKs that only `applied`-family rows allocate | yes | freeze ruling |
| **S7** | Enterprise accounts: customer sites / billing locations / parent account; finance permissions on portal identities; remittance submission (`portalSubmissions.kind = 'remittance'` → staff confirm → `paymentRecord` with `source='portal'`) | yes | freeze ruling |
| **S8** | F2 primitives (`financeRequestKeys`, `financialEvents`) as F0 specifies | yes | **frozen** (G15) |
| **S9** | F3 AP payments, payment reversals, refunds; AP payment runs and remittance advice | yes | F2 |
| **S10** | Processor integration: `PaymentProvider` interface (create intent / hosted link, refund, fetch), provider events through `inboundEvents` + `verifySignature`, `paymentProviderEvents` append-only, settlement → `customerPayments` only on confirmed settlement, reconciliation against bank lines. Hosted fields only; no card data server-side. | yes | F2 + **owner provider / licensing decision** |
| **S11** | Billing cycles, consolidated statements as documents, progress / milestone billing | yes | F2; product decision |

Do **not** enable live processing before S10's reconciliation tests and a provider sandbox pass.

---

## 8. Migration plan

- **S0–S4 need no migration.** That is deliberate: the highest-value work fits the freeze.
- S5–S7, S10, S11 each need one migration. **No number is claimed by this audit.** At PR time: run the scan in
  `LEASEOS_MIGRATION_POLICY.md`, take the first slot free on main and every remote ref (`0255` at this scan),
  record a "Claim:" entry in `docs/architecture/MIGRATION_COLLISION_REGISTER.md`, and let
  `server/migrationSlots.test.ts` confirm.
- Every money column added is `int`/`bigint` cents + explicit `currency`; `billingBoundary.test.ts` extends to it.
- No new table duplicates `customerAccounts`, `invoices`, `customerPayments`, `vendors`, the approval ladder,
  `commercialAuditEvents` or `domainEventOutbox`.

---

## 9. Decisions needed from the owner

1. **Freeze exception**: may S5–S7 and S10 proceed under a narrow "payments" exception like payroll D1, or wait for
   the one-driver / one-job gate?
2. **Customer-PO governance**: at invoice approval, is an exhausted or expired customer PO a block, a block with
   manager override, or a warning?
3. **Credit limit**: same question for exceeding `creditLimitCents` — and does it apply at dispatch, at approval,
   or both? (Credit *hold* is already a dispatch block and a billing warning by design.)
4. **First processor**: which provider (Canadian card + Interac online + PAD coverage differs materially between
   providers), whose merchant account, and acceptance of its PCI scope (hosted fields → SAQ A).
5. **PAD**: will LeaseOS initiate debits (requires Payments Canada Rule H1 mandates, held by the provider) or only
   record them?
6. **Money width**: cap input at the `int` limit now and widen later, or widen in S5 first?

---

## 10. Tests executed for this audit

No database was available in this container (no `mysqld` / `mariadbd`), so DB-gated suites were not run.

```
pnpm exec vitest run server/billingEngine.test.ts server/billingBoundary.test.ts \
  server/migrationSlots.test.ts server/financeScopeCoverage.test.ts server/purchasingAp.test.ts
Test Files  5 passed (5)
     Tests  92 passed | 3 skipped (95)
```

The 3 skipped are the DB-gated `purchasingAp.test.ts > the flat tire, end to end` cases. Not run here, and
required before S1 merges: `billing.db.test.ts`, `cash.test.ts`, `commercialOffice.db.test.ts`,
`tenantScopeFinance.db.test.ts`, `portalHardening.test.ts`, and the full `scripts/ci-gate.sh`.

---

## 11. Sources read

`LEASEOS_B23_4_BILLING_INVOICING_AR.md`, `docs/finance/LEASEOS_FINANCE_F0_DESIGN.md`,
`docs/REMAINING_BUILD_REGISTER.md` (P4.3, P7.2–P7.9), `LEASEOS_MIGRATION_POLICY.md`,
`docs/register/AI_AGENT_LOOP_INVENTORY.md`, `docs/payroll/LEASEOS_PAYROLL_ARCHITECTURE_SURVEY.md` (D1–D8),
`drizzle/schema.ts`, `drizzle/0045`, `0047`, `0247`, `server/billingRouter.ts`, `server/billingService.ts`,
`server/_core/billingEngine.ts`, `server/cashRouter.ts`, `server/purchasingRouter.ts`, `server/portalRouter.ts`,
`server/invoicingRouter.ts`, `server/commercialRouter.ts`, `server/customerCommercialService.ts`,
`server/_core/integrationGateway.ts`, `server/commercialOffice.db.test.ts`, and the client portal containers.
