# LISO-00 — Architecture lock: LiSoS over LeaseOS

> **LiSoS is an audit intelligence layer over LeaseOS's existing evidence, compliance, identity, and
> operational systems — not a replacement for them.**
>
> **No LiSoS component may create a competing source of truth for evidence, HOS calculations, tax rules, or
> operational records.**

**Status:** architecture lock. No production code, no migration. **Base:** `main` @ `fb3312e`.
**Evidence for every claim below:** `docs/lisos/LISOS_REPOSITORY_RECONCILIATION.md` (survey with file:line).
**Source design:** "LiSoS ELD Build + Auditor Package" (one document; three byte-identical uploads).

---

## 1. What "no competing source of truth" means in this codebase

| Domain | The one source of truth (exists) | LiSoS may | LiSoS must never |
|---|---|---|---|
| Evidence bytes and seals | `evidenceRecords` / `evidenceVersions` / `evidenceSeals` (`server/_core/evidenceSeal.ts`) | reference by id + hash; add links and findings about it | copy bytes into its own store; edit, re-seal or delete |
| Raw ingested payloads | `inboundEvents`, Integration Hub events (0229–0232), `externalDatasetImports` | reference by id + `payloadHash` | re-ingest the same source into a parallel raw table |
| ELD events | `eldEvents` ledger (0220, eld-h1, append-only) | read; correlate; cite `eventRef` + `eventHash` | write, correct or re-derive ELD events |
| HOS calculation | `evaluateHos` (`server/_core/eld/hosEngine.ts`) over the HOS rule registry and promotion ledger | call it and record the result with the exact promotion refs | implement any HOS arithmetic of its own |
| Tax calculation | `taxRuleEngine` + IFTA/GST/CCA engines; `taxRules` versions | call them; record rule key@version used | hold its own rates or tax arithmetic |
| Commercial terms | contracts, rate-sheet versions, job snapshots, billing snapshots | read and reconcile | hold its own prices or contract terms |
| Operator identity | `operatorForUserInScope` + `coreRecordOwnership` | use them; add external identifiers as links | resolve a regulated identity by name or similarity |
| Audit packages | `auditPackages` engine (`server/_core/auditPackage.ts`) | extend it (snapshots, new kinds) | build a second package/export system |

A LiSoS table may hold only what does not exist anywhere today: **links, evaluations, findings, dispositions,
snapshots, correlation results** — each pointing at the source of truth by id and hash.

## 2. Reconciliation (owner-confirmed priorities)

| LiSoS requirement | LeaseOS today | Gap | Priority | Checkpoint |
|---|---|---|---|---|
| Immutable/sealed evidence | Exists (seals, versions) | No `orgRef` on evidence; immutability is app-only | P0 | LISO-01 |
| Evidence relationships | Exists (`evidenceRelationships`, evidence→entity) | No entity↔entity edges, no confidence, no edge provenance | P0 | LISO-01 |
| Hashed audit packages | Exists | Not reproducible (re-reads live rows); tax package ignores period | P0 | LISO-03 |
| Versioned rule ledgers | Exist (HOS promotions, tax rules, requirements) | No persisted evaluation cites the exact version | P0 | LISO-02 |
| Stored audit finding | Missing | Finding → rule version + evidence | P0 | LISO-02 |
| ELD ingestion | Exists (ledger + legacy feed) | Legacy feed resolves drivers by name across orgs | P0 | LISO-01 |
| Driver/vehicle identity | Partial (`operatorForUserInScope`, `units.vin`/`unitNumber`) | No canonical external-identifier layer | P0 | LISO-01 |
| Investigation workflow | Partial (proposals, incidents, OOS findings) | No finding lifecycle | P1 | LISO-05 |
| Tax rules → evidence | Rules versioned, returns hashed | Returns drop rule key/version and source-record lists; single-person rule verification | P1 | LISO-02/03 |
| Invoice / rate-card provenance | Billing snapshots hashed | `rateCardVersion: null`; pricing reads live charges, not the job's frozen version | P1 | LISO-02 |
| Commercial compliance | Contracts, rate sheets, tickets, invoices, audit ledgers | No reconciliation; not in audit packages | P1 | LISO-04 |
| Carrier portfolio | Driver/fleet portfolios exist | No regulator-facing projection | P1 | LISO-06 |
| Cross-source correlation | One-off pairwise checks only | General correlation | P1 | LISO-04 |
| Risk / fingerprint | — | After correlation | P2 | later |
| External ELD providers | Hub connector placeholders | Adapters into eld-h1 / evidence | P2 | later |
| AI audit assistant | — | Downstream of evidence and rules only | P3 | later |

## 3. The audit chain LiSoS must make walkable

```
Finding
  └─ RuleEvaluation  (engine + engineVersion, evaluatedAt, inputsHash)
       ├─ RuleRef    (family, ruleKey, version | promotionRef, jurisdiction, effective window, sourceHash)
       └─ EvidenceRef[]  (kind, id, hash)
             └─ evidence / eldEvent / inboundEvent / source row
                   └─ provenance: provider, source record id, SHA-256, import batch/run, importer version, receivedAt
```

Every arrow is a stored reference to an existing row, not a copy. A finding that cannot be walked to at least
one evidence reference and one exact rule reference cannot be created.

`RuleRef.family` covers every regime with one shape: `hos` (promotionRef), `tax.ifta` / `tax.gst` / `tax.pst`
/ `tax.cca` (ruleKey@version), `requirement` (complianceRequirements version + citationHash), `commercial`
(contract version / rate-sheet version + content hash), and later `tdg`, `permit`, `maintenance`,
`inspection`. One finding model, many rule families.

## 4. Identity hierarchy (LISO-01)

```
1. tenant / org boundary          orgRef + coreRecordOwnership — nothing crosses it, ever
2. issuer                         the provider/connector/integration client that issued an identifier
3. source-system identifier       e.g. provider driver id, provider vehicle id, licence number
4. authorized canonical entity    operators.id / units.id, linked by a CONFIRMED identifier link
5. vehicle identity attributes    VIN, unit number, plate — identifiers with their own issuer
6. name                           a supporting attribute only; never a key, never a match
```

* An identifier resolves only through a **confirmed** link `(orgRef, issuer, kind, value) → entity`. Exactly one
  confirmed link → resolved; none → unresolved (the event is quarantined for a person, not dropped); more than
  one → ambiguous (refused, as `operatorForUserInScope` already refuses).
* Similarity (name, partial VIN) may create a **proposed** link with its reasons; only an authorized person
  confirms it, and the confirmation is an append-only event with who, when and why.
* Name matching is forbidden by test: the operator-identity guard is extended to refuse any production filter on
  `operators.name`, the way it already polices `operators.userId`.

## 5. Reproducible audit snapshot (LISO-03)

```
AuditSnapshot
  org / carrier, subject, jurisdiction, period start, period end
  evidence set        [kind, id, hash]          — immutable references
  rule set            [RuleRef]                 — exact versions in force for the period
  evaluations         [RuleEvaluation id, inputsHash, resultHash]
  findings            [finding id, state at snapshot time]
  package manifest    existing auditPackage manifest + its hash
  snapshotHash        over all of the above
```

A snapshot answers "what the system knew, under these rules, for this subject, in this period" — not "the
current state of the data". Re-running it later must reproduce the same hashes from preserved references, and
any difference is itself reported. The tax package's missing period filter is fixed here (and may ship earlier
as a standalone correctness fix if the owner wants it sooner).

## 6. Roadmap (owner-confirmed)

| Checkpoint | Builds | Depends on | Migration |
|---|---|---|---|
| **LISO-00** | This lock + the reconciliation survey | — | none |
| **LISO-01** Identity + evidence foundation | Pure contracts in `shared/lisos/` (EvidenceRef, Provenance, RuleRef, identity types); confirmed/proposed external-identifier links with append-only events; one resolver; the legacy `eld_duty_status` feed resolves through it and quarantines what it cannot resolve (no name fallback); guard against `operators.name` filters; `orgRef` + immutability triggers on evidence version/seal tables | LISO-00 | yes (identifier links; evidence `orgRef`; triggers) |
| **LISO-02** Evaluation → finding linkage | `RuleEvaluation` + `AuditFinding` + append-only finding events; finding requires ≥1 EvidenceRef and an exact RuleRef; adapters that capture RuleRefs from HOS, tax and commercial engines (tax returns record rule key@version and source-record lists; invoice snapshots record rate-sheet version) | LISO-01 | yes |
| **LISO-03** Reproducible snapshots | `AuditSnapshot` over the existing package engine; period honoured for every package kind; re-run verification | LISO-02 | yes |
| **LISO-04** Correlation | ELD ↔ GPS first, then dispatch, fuel, tickets, loads, inspections, maintenance, documents → evidence clusters → rule evaluations; every window/distance/speed is an UNVERIFIED rule parameter until verified; commercial reconciliation (contract ↔ rate sheet ↔ ticket ↔ invoice) as a correlation family | LISO-03 | maybe |
| **LISO-05** Investigation | NEW → UNDER_REVIEW → INFORMATION_REQUESTED → SUBSTANTIATED / DISMISSED → RESOLVED; every transition an audit event with actor, reason, evidence context | LISO-02 | yes |
| **LISO-06** Auditor UI | Carrier-first navigation into driver, vehicle, trip, evidence, findings; regulator-facing portfolio projection | LISO-05 | — |

Each checkpoint: survey first, additive migrations numbered from a fresh claim scan and recorded in the
collision register in the same commit, one authoritative gate on a clean database, no PR or merge without the
owner.

## 7. Defect fix, and provisional decisions awaiting the owner's ruling

**Defect first, as a bug fix.** The legacy `eld_duty_status` feed resolved a driver by `operators.name` with
`limit(1)`: the first row the database returned won, and an org check after the match only rejected
cross-company hits — duplicate names inside one organization still resolved silently to an arbitrary driver.
Fixed ahead of LISO-01 (it does not wait on any decision below): the name is looked up only among the client
organization's operators, and resolves only when exactly one carries it; two or more is refused as ambiguous,
attributed to nobody, and kept as a rejected inbound event. This is the interim rule. LISO-01 removes name
resolution entirely.

**Status of the table below: PROVISIONAL — recommendations, not rulings.** They were received in the
implementation session on 2026-10-08, in a message addressed to the owner as recommendations (it says, for
example, "the 'who' is yours to name"). An earlier commit on this branch (`2d6fdc4`) recorded them as "the owner's
sign-off decisions"; that was wrong — no source shows the owner ruled on them. None of them may be treated as an
owner ruling, or implemented on its authority, until the owner confirms it; each confirmed row is then dated and
sourced. (The defect fix above does not depend on any of them.)

| # | Recommendation | Provisional position | Owner ruling |
|---|---|---|---|
| 1 | Name-only integrations | **No transition mode in code.** Integration senders are notified now that name-only feeds stop resolving; the day LISO-01 lands, the lock's rule is enforced (a name may only propose; zero or many → quarantine). The transition is advance notice, not weaker code. | pending |
| 2 | Who confirms identity links | **A new dedicated permission** (working name `identity.link.confirm`), granted to safety roles by default. Not dispatch (time pressure invites rubber-stamping — the failure mode being fixed); not management (bottleneck). Sensitive (fail-closed audit). | pending |
| 3 | `orgRef` on existing evidence | **Going forward only; no blind backfill** of a security-boundary field. Follow-up, not blocking: how org-scoped queries treat existing org-less evidence (exclude vs flag). | pending |
| 4 | Order | Defect fix → LISO-01. Tax/commercial reviewability is larger and does not conflict with LISO-01. | pending |
| 5 | Tax-rule sources | Named people to be supplied by the owner. Sources: CRA (GST/HST, CCA classes), provincial finance ministries (PST), IFTA Inc. quarterly tables (fuel tax rates). Two-person verification. | pending |
| 6 | Filed returns | **Recorded**, with the filing confirmation number; a return without one is an incomplete record. | pending |
| 7 | External reviewers | **Released files first** (the hashed, two-person release model). Scoped external access is a new auth domain; revisit only if a regulator requires direct access. | pending |
| 8 | Payroll remittances / T4 | **Separate piece of work**, outside the ELD/auditor scope. | pending |

## 8. Scope note

Engineering architecture, not legal or tax advice. No rate, threshold, window or filing rule is stated or
assumed; every such figure stays unverified until a named person verifies it from a cited authority.
