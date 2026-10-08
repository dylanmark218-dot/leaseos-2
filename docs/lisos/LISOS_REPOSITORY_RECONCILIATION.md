# LiSoS — the auditor package reconciled against LeaseOS

> **Superseded in part by `LISO_00_ARCHITECTURE_LOCK.md`**, which carries the owner-confirmed principles and
> roadmap (LISO-00 … LISO-06). This file remains the evidence: the survey, with file:line for every gap. Its §7
> sequence is replaced by the lock's §6.

**Input:** "LiSoS ELD Build + Auditor Package" (13 pages). Three uploads were received; all three are
byte-identical (SHA-256 `be62b716dcebe56ccb5fdf7920dae52b5c287998951af7586ad0fd4420ba739d`), so this is one
document. **Base:** `main` @ `fb3312e`. **Status:** survey and design only — no production code, no migration.

The package's own §38 says the build agent must inspect the repository before creating anything and must not
assume table names, tooling, migration system or existing HOS/ELD interfaces. This document is that inspection,
extended to the two areas the owner asked about that the package does not cover: **commercial compliance
reviews** and **tax documentation**.

---

## 1. What the package asks for, in one paragraph

An audit plane above LeaseOS that ingests operational evidence from any source (LeaseOS-native ELD, Samsara,
Motive, GPS, fuel, dispatch, tickets, inspections), preserves raw and normalized payloads with SHA-256
provenance, links evidence in a graph, correlates sources in time and space (first rule: ELD OFF DUTY vs
confirmed vehicle movement), produces findings that must cite evidence and the exact rule version, and routes
every finding through a human disposition workflow (NEW → UNDER_REVIEW → DISMISSED / INFORMATION_REQUESTED /
SUBSTANTIATED → RESOLVED), with reproducible point-in-time audit snapshots and scoped government access. It
names ten checkpoints (LISO-01 … LISO-10) and says LISO-01 is domain contracts and unit tests only.

Its non-negotiable controls (§4) are the controls LeaseOS's ELD work already follows: never edit source records,
immutable provenance, findings point to evidence, rule version recorded, AI never finalizes, humans disposition,
tenant scope at every layer, reproducibility.

## 2. Where the package does not fit this repository as written

| Package assumes | LeaseOS actually has | Adaptation |
|---|---|---|
| A monorepo: `apps/`, `packages/`, `services/` (§5) | One app: `client/`, `server/`, `server/_core/`, `shared/`, Drizzle schema, handwritten `drizzle/NNNN_*.sql` | New code goes in `shared/lisos/` (pure contracts) and `server/_core/lisos/` (services); no restructuring |
| `tenant_id CHAR(36)`, snake_case tables (§10) | `orgRef varchar(64)`, camelCase tables, `NULL`/`default` = historical single tenant, ownership through `coreRecordOwnership` | Every new table uses `orgRef` and the existing scope helpers |
| `audit_raw_records`, `audit_evidence_nodes`, `audit_evidence_edges` as new tables (§10) | Raw+normalized+hash already exist in `inboundEvents` and the Integration Hub; sealed evidence in `evidenceRecords`/`evidenceVersions`/`evidenceSeals`; entity links in `evidenceRelationships`; the ELD ledger in `eldEvents` | Reference existing evidence rather than copy it; add only what is missing (§4 below) |
| `CanonicalELDEvent { driverId, vehicleId, eventType: "driving" \| "off_duty" … }` (§11) | `shared/eld/eldEvent.ts` (eld-h1): device-minted UUID, device sequence, hash chain, `dutyStatus` separate from `eventType`; driver resolved server-side, never sent | Reuse eld-h1 for LeaseOS-native ELD; a third-party adapter normalizes into it (follow-up F-5) |
| An ELD/GPS correlation window "+/- 30 minutes" (§17) | No verified figure for any window, threshold or speed | Windows, distances and speeds are rule parameters held UNVERIFIED until a person verifies them, as HOS limits are |
| Roles SYSTEM_ADMIN, REGULATOR_ADMIN, AUDITOR … (§32) | Permission union + `GRANTS`, org-scoped role grants, an `auditor` role, `external_accountant` | Map onto existing permissions; government access is a later, separate decision |
| Git tags per checkpoint (§37) | Branch + PR flow; tags are not used | Checkpoint commits, no tags unless the owner wants them |

## 3. What LeaseOS already has (survey, `main` @ `fb3312e`)

### 3.1 Evidence and provenance
* **Sealed evidence.** `evidenceRecords` + `evidenceVersions` + `evidenceSeals`: canonical manifest, SHA-256
  content and manifest hashes, amendment as version N+1, server re-verification
  (`server/_core/evidenceSeal.ts`). `evidenceRelationships` links evidence to operator/unit/job/trip/load/fuel/
  inspection. Gaps: no `orgRef` on evidence (scoped through job or capturer), no database immutability triggers,
  edges carry no confidence and only link evidence→entity.
* **Raw + normalized ingestion.** `inboundEvents` keeps `payloadJson`, `normalizedJson`, `payloadHash`. The
  Integration Hub (0229–0232) adds envelope schema version, DB-enforced idempotency, conflicts, quarantine,
  dead letters and sync runs with accepted/rejected counts. `externalDatasetImports` records `importerVersion`.
* **ELD ledger.** `eldEvents` (0220): append-only by trigger, per-device hash chain, conflicts kept whole,
  `assessDeviceChain` for gaps and clock regressions. Device outbox (2d) delivers to it.

### 3.2 Audit packages
`auditPackages` / `auditPackageItems` / `auditPackageAccess` (`server/auditRouter.ts`,
`server/_core/auditPackage.ts`): kinds vehicle/driver/job/customer/incident/tax/cor/insurance/vendor;
per-item hashes, a manifest hash, redaction policies, completeness rules, two-person release, an access log.
Gaps: only the manifest is stored, so re-preparing re-reads live tables (not reproducible from preserved
payloads); ELD, fuel transactions and sealed evidence are not included; access is internal users only.

### 3.3 Findings and dispositions
No general finding entity exists. Partial patterns: `investigationProposals` (one-shot disposition, no evidence
reference, updated in place), `securityIncidentEvents` (timeline can cite evidence), `oosReleaseFindings`
(write-once with `evidenceRef`), `drivingEvents.reviewStatus`, `workflowTransitions` (records `ruleKey`/
`ruleVersion`/`evidenceRef`). The Exception Centre derives exceptions and never stores them.
`eldComplianceFindings` is designed (`docs/eld/ELD_COMPLIANCE_INTELLIGENCE_DESIGN.md`) but not built.

### 3.4 Rule versions
Ledgers exist — HOS promotions (`hosRuleLimitHistory`, two-person verified), compliance requirements
(trigger-guarded, citation hash), tax rules (`ruleKey` + `version` + effective window). **But no persisted
evaluation records the exact rule version used**: `hos.status` persists nothing and cites `profileKey:limitKey`;
IFTA lines keep `rateStatus` but drop `ruleKey`/`ruleVersion`; `dispatchEligibilityChecks.ruleSetHash` does not
include HOS promotion refs.

### 3.5 Correlation
None general. One-off pairwise checks exist: IFTA odometer vs distance, telematics odometer vs trips, fuel-card
statement vs receipt, manifest text vs IDs, GPS track vs billed odometer. Nothing compares ELD with GPS, fuel
location with unit position, or tickets with dispatch; none of these checks stores an evidence-linked result.

### 3.6 Identity, location, time
* No canonical identity layer mapping one driver/vehicle to many external identifiers (VIN, unit number,
  provider IDs). `units` has single `unitNumber`/`vin`/`plate` columns; `externalIdentities` is portal login,
  not entity identity. `operatorForUserInScope` is the one resolver for a person's operator and refuses
  ambiguity.
* Zones are circles typed loading/unloading only; nothing classifies an event as yard, terminal or wellsite.
* ELD keeps device time and server receipt time apart. The Hub sets `occurredAt` to receipt time. No per-source
  clock-drift profile exists (device signature skew is measured, not profiled).

## 4. Tax documentation — what exists and what an accountant or CRA reviewer would still lack

**Exists:** IFTA returns (`iftaRouter.ts`), GST/HST returns (`gstRouter.ts`), CCA schedules (`assetRouter.ts`),
each snapshotted with a SHA-256 hash, re-verified on finalize, superseded rather than edited on amendment, with
preparer ≠ finalizer enforced by user id. Period close blocks writes to closed periods in most paths. Tax rules
are versioned with sources, and only `verified` rules produce numbers.

**Gaps that matter for a reviewer:**

| # | Gap | Where |
|---|---|---|
| T-1 | No tax figure can become a dollar amount: every IFTA/CCA rate seed is unverified with no value, so `taxDue` is null and finalize is refused | `server/_core/iftaSeeds.ts`, `ccaSeeds.ts` |
| T-2 | **One person can load a tax rule and mark its source verified** (`verifiedByUserId = ctx.user.id`); HOS rules require a second person | `server/payrollRouter.ts:980-988` |
| T-3 | Returns do not record which rule they used (key, version, authority); `determine` returns them and they are dropped | `server/_core/iftaEngine.ts:186-194` |
| T-4 | Return snapshots do not list the source records (distance, fuel, invoices, bills) behind each figure | `iftaRouter.ts`, `gstRouter.ts` |
| T-5 | **The `tax` audit package ignores the requested period** and contains returns only — no sources, rules, period closes, adjustments or registrations | `server/auditRouter.ts:204-208` |
| T-6 | Nothing sets a return to `filed`; there is no field for a filing confirmation | schema `iftaReturns`, `gstReturns` |
| T-7 | IFTA distance verification / jurisdiction reclassification and CCA class changes bypass the period lock; `ccaClassSet` overwrites with no history | `iftaRouter.ts:104-128`, `assetRouter.ts:83-90` |
| T-8 | GST: an unverified rate is only a review item, so a return can finalize with collected tax unchecked | `server/_core/gstReturn.ts:92` |
| T-9 | CCA rate looked up as of today, not the fiscal year | `assetRouter.ts:33` |
| T-10 | No payroll remittance, T4 or ROE computation; `payroll.export` is a stub | `payrollRouter.ts:644-653` |
| T-11 | Immutability of returns/schedules/snapshots is application-only (no triggers); no CSV/accountant export | — |

## 5. Commercial compliance — contract vs rate sheet vs field ticket vs invoice

**Exists:** contracts and rate-sheet versions with second-person approval and content hashes; job snapshots
freezing contract, terms and rate-sheet version; frozen field-ticket revisions with signature-hash checks;
invoice `billingSnapshots` with payload hash; a hash-chained customer audit ledger (0245); a commercial audit
log with before/after.

**Gaps:**

| # | Gap | Where |
|---|---|---|
| C-1 | **Ticket lines are priced against live `chargeDefinitions`, not the job's frozen contract/rate-sheet version** | `server/_core/linePricing.ts:34-36`, `closeoutRouter.ts:251` |
| C-2 | Invoice snapshots record `rateCardVersion: null` | `server/invoicingRouter.ts:236` |
| C-3 | No procedure reconciles contract terms ↔ rate-sheet version ↔ field ticket ↔ invoice | — |
| C-4 | Invoice tax rate looked up as of today for a caller-chosen jurisdiction (default `CA-AB`) | `invoicingRouter.ts:220-226` |
| C-5 | Invoice finalize does not separate drafter from finalizer; only void checks the period lock | `invoicingRouter.ts` |
| C-6 | Audit packages omit invoices, billing snapshots, pricing decisions, contracts, rate sheets and both commercial audit logs | `server/auditRouter.ts:153-171` |
| C-7 | The customer audit ledger has no customer-facing or exportable view; its append-only rule is application-only | `clientServicesRouter.ts:477-493` |

## 6. A defect the package's own rules forbid, already in production

> **Fixed (interim rule) — see `LISO_00_ARCHITECTURE_LOCK.md` §7** (the fix; the decisions there are provisional). Name lookup is now confined to the client's
> organization and resolves only on exactly one match; two or more is refused as ambiguous. LISO-01 removes name
> resolution entirely.

The legacy inbound ELD feed matches the driver **by name**, globally, first row:
`eq(operators.name, String(p.operatorRef))).limit(1)` (`server/integrationRouter.ts:286`), and writes a
`dutyRecords` row. Package §14 ("fuzzy matching … must not silently establish a regulated identity
relationship") and LeaseOS's own operator-identity rule both forbid this. The operator-identity guard does not
catch it because it only polices `operators.userId`. This was recorded in the ELD design survey; it is still on
`main`. It should be fixed before any LiSoS correlation reads `dutyRecords` from that feed.

## 7. Recommended sequence

The package's order (LISO-01 contracts → evidence store → correlation → …) is sound, but three of the gaps
above produce wrong or unreviewable answers today and are cheaper than the audit plane. Recommended:

| Step | Scope | Migration |
|---|---|---|
| **R-1 Identity fix** | Inbound `eld_duty_status` stops matching by name: resolve through an explicit external identifier or refuse into the conflict queue; extend the operator-identity guard to forbid `operators.name` filters | none expected |
| **T-A Tax reviewability** | Two-person tax-rule verification (T-2); rule key/version/authority on every return line (T-3); source-record list in each snapshot (T-4); the tax package honours its period and includes sources, rules, period closes and registrations (T-5); `filed` + confirmation reference (T-6); period lock on the bypassing paths (T-7) | likely one (filing fields) |
| **C-A Commercial reconciliation** | Price from the job snapshot's contract/rate-sheet version (C-1, C-2); a read-only reconciliation procedure contract ↔ rate sheet ↔ ticket ↔ invoice producing evidence-linked discrepancies (C-3); invoices and commercial records in the job/customer package (C-6) | none expected |
| **LISO-01** | Pure contracts in `shared/lisos/`: canonical audit event referencing existing evidence, provenance, evidence edges with confidence, `AuditFinding` with controlled state machine, `RuleEvaluation` citing the exact rule version, conflict classes AGREEMENT/CONFLICT/AMBIGUITY/INSUFFICIENT; unit tests for immutability, evidence-required findings, rule-version capture, tenant isolation, state transitions | none |
| **LISO-02** | Findings store (append-only finding + disposition events, evidence references, rule version) and point-in-time audit snapshots that preserve payloads; evidence `orgRef` and immutability triggers | yes |
| **LISO-03** | First correlation, ELD ↔ GPS, with every window/distance/speed held as an UNVERIFIED rule parameter until verified, exceptions (personal conveyance, yard move) downgrading rather than ignored | maybe |
| LISO-04 … 10 | As in the package: reuse the existing HOS/compliance engines (never a second calculator), investigation workflow, audit UI, risk signals, provider adapters, security/reproducibility, pilot | per step |

## 8. Decisions the owner has to make

1. **Order.** Fix R-1, T-A, C-A first (recommended), or start LISO-01 contracts immediately?
2. **Tax rules.** Who are the two people allowed to load and verify IFTA/GST/CCA rates, and from which
   authority sources? Until that happens no tax return can produce a number — by design.
3. **Filing.** Should LeaseOS record a return as filed (with the CRA/jurisdiction confirmation number), or does
   filing stay entirely outside the system?
4. **External reviewers.** Should an outside accountant, auditor or regulator get scoped read access to audit
   packages, or are packages always released as files?
5. **Payroll remittances / T4.** In scope for tax documentation now, or a separate payroll checkpoint?

## 9. Scope note

This is an engineering survey, not tax or legal advice. No rate, threshold, window or filing rule is stated or
assumed here; every such figure stays unverified until a named person verifies it from a cited authority.
