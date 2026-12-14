# Migration collision register

A **human-reviewed** integration register, not a renumbering tool. It records which open branch claims
which migration number, where two branches claim the same one, and what is intended. Nothing here
renumbers anything automatically. A branch changes its own numbers when its author rebases it, and the
change is reviewed in that branch's PR.

**How to refresh it.** Run the scan below against `origin/main` and every remote branch, then update the
tables by hand:

```bash
git fetch origin --prune
for b in $(git branch -r | grep -v HEAD | sed 's#  origin/##'); do
  for f in $(git diff --name-only --diff-filter=A origin/main...origin/$b -- drizzle/ | grep -E 'drizzle/0[0-9]{3}_.*\.sql$'); do
    echo "$(basename $f) | $b | base $(git merge-base origin/main origin/$b | cut -c1-7)"
  done
done | sort
```

**Rule of thumb** (a convention, not automation): the first branch to merge keeps its number, and every
other claimant takes the next number free on `main` *and* on all open branches at its own rebase.
Reserved slots `0016`/`0017` are never used (CI gate 0). `0094`, `0095` and `0098` are historical gaps,
and `0157` is historically used twice. None of those is reused.

## Current state (2026-10-01, `main` = `b93dea7`, scan at LA-1a)

`main` migration head: **`0209_operating_zone_scope.sql`**. `main` holds `0189`, `0191`–`0196`, `0198`,
and `0209`. LA-1a claims `0202` and `0203` on this branch; both are below the current main head and do
not collide with a main migration:

| Number | Migration file | Branch | Status | Collision | Intended resolution |
|---|---|---|---|---|---|
| 0195 | `0195_document_control_register.sql` | `claude/document-control-design-imsd3n` | open branch | none | — |
| 0196 | `0196_document_control_numbering.sql` | `claude/document-control-design-imsd3n` | open branch | none | — |
| 0197 | `0197_knowledge_provenance.sql` | `claude/leaseos-intelligence-engine-cr2fg1` | open branch | none (touches `knowledgeSources`/`knowledgeChunks`, new `knowledgeSnapshots`; C1b-2b does not touch those) | — |
| 0198 | `0198_requirement_verification.sql` | `claude/leaseos-compliance-survey-5faxe8` (C1b-2b) | this branch | none | keeps 0198 |
| 0199 | `0199_work_order_ownership.sql` | `claude/mechanic-portal-domain-82efa9` | open branch | none | keeps 0199 (moved from `0198` when C1b-2b merged first; see the claim below) |
| 0200 | `0200_fleet_portfolio_foundation.sql` | `claude/mechanic-portal-domain-82efa9` | open branch | none | keeps 0200 |
| 0201 | `0201_fleet_portfolio_guards.sql` | `claude/mechanic-portal-domain-82efa9` | open branch | none | keeps 0201 |
| 0202 | `0202_live_assist_sessions.sql` | `claude/live-assist-architecture-qg4jgp` (LA-1a) | this branch | none | keeps 0202 |
| 0203 | `0203_live_assist_events_append_only.sql` | `claude/live-assist-architecture-qg4jgp` (LA-1a) | this branch | none | keeps 0203 |
| 0220 | `0220_eld_event_ledger.sql` | `claude/eld-compliance-intelligence-ramlrd` | open branch | none | — (seen in the CP2 scan, 2026-10-01) |
| 0221 | `0221_defect_lifecycle.sql` | `claude/mechanic-portal-domain-82efa9` (mechanic CP2) | open branch | none | keeps 0221 |
| 0222 | `0222_defect_lifecycle_guards.sql` | `claude/mechanic-portal-domain-82efa9` (mechanic CP2) | open branch | none | keeps 0222 (trigger DDL in its own file) |

**2026-09-25 (later), on merging main into `claude/leaseos-auth-workspace-system-t008ad` (#64):** its
`0170_organization_scoped_role_grants.sql` and `0175_organization_invitations.sql` collided with main's
`0170_dispatch_role_types` (#9) and `0175_session_families` (#30). Per the rule of thumb they were renumbered
to **`0207`** and **`0208`**, the first slots free on main and on every open branch (the scan then showed
`0199`–`0206` claimed: `0199`–`0201` mechanic-portal, `0202`–`0204` driver-portfolio, `0205`–`0206`
communications-marketplace). `scripts/verify-migration-0170.sh` became `verify-migration-0207.sh`. Still
open, not touched here: `0202`/`0203` are claimed twice — driver-portfolio (#16) and
`claude/live-assist-architecture-qg4jgp` (no PR). Next free number at that time: `0209` (since taken by main for P0-A2.1; see the 2026-10-01 section below — next free is `0210`).

**PR #16 renumbering (2026-10-01, at its merge of `main` = `c6d180f`):** LA-1a merged `0202`/`0203` first, so
under the rule of thumb the driver portfolio yields its three numbers. It moves `0202_driver_portfolio → 0210`,
`0203_driver_portfolio_events_append_only → 0211` and `0204_driver_portfolio_api → 0212`, the first run of three
free on `main` and on every remote branch at the time of the scan (`0205`–`0208` are held by the
communications-marketplace and auth-workspace branches). The three move together because 0211's triggers and
0212's ALTERs act on 0210's tables.

**Next free number for new work:** see the latest section below (`0220` at the SA1 merge). The 2026-09-24 table below
is kept for history; several of its claims have since merged or been renumbered by their authors.

## Earlier state (2026-09-24, `main` = `1680e94`, scan at C1b-1)

`main` migration head: **`0179_trip_stop_provenance.sql`** (#17). `main` holds `0169`, `0170`/`0171`
(PR #9), `0174` (C1a) and `0179`; `0172`, `0173` and `0175`–`0178` are open on `main` and claimed only by
branches. Every number from `0175` to `0188` is claimed by at least one open branch.

| Number | Migration file | Branch | Status | Collision | Intended resolution |
|---|---|---|---|---|---|
| 0170 | `0170_organization_scoped_role_grants.sql` | `claude/leaseos-auth-workspace-system-t008ad` | open branch | **with main** (`0170_dispatch_role_types`, #9) | its author renumbers at rebase |
| 0170 | `0170_work_calendar_tasks_reminders.sql` | `claude/work-calendar-task-engine-0mtjyk` | open branch | **with main** | its author renumbers at rebase |
| 0172 | `0172_training_wallet_renewal_handoff.sql` | `claude/training-academy-workforce-q3mdse` | open branch | none | keeps 0172 |
| 0173 | `0173_wallet_history_guards.sql` | `claude/training-academy-workforce-q3mdse` | open branch | none | keeps 0173 |
| 0175 | `0175_client_services_portal.sql` | `claude/client-portal-job-tracking-zqmejc` | open branch | with driver-portfolio ×2, auth-workspace | first to merge keeps it |
| 0175 | `0175_driver_portfolio.sql` | `claude/driver-portfolio-api-ya8928`, `claude/driver-portfolio-credential-wallet-ya8928` | open branches | as above | first to merge keeps it |
| 0175 | `0175_organization_invitations.sql` | `claude/leaseos-auth-workspace-system-t008ad` | open branch | as above | first to merge keeps it |
| 0176 | `0176_driver_portfolio_events_append_only.sql` | both driver-portfolio branches | open branches | same file on both | follows its branch |
| 0177 | `0177_driver_portfolio_api.sql` | `claude/driver-portfolio-api-ya8928` | open branch | none | — |
| 0178 | `0178_document_control_definitions.sql` | `claude/document-control-architecture-jlffzk` | open branch | none | — |
| 0179 | `0179_document_control_register.sql` | `claude/document-control-architecture-jlffzk` | open branch | **with main** (`0179_trip_stop_provenance`) | its author renumbers at rebase |
| 0179 | `0179_eld_event_ledger.sql` | `claude/eld-compliance-intelligence-ramlrd` | open branch | **with main** | its author renumbers at rebase |
| 0180 | `0180_document_control_numbering.sql` | `claude/document-control-architecture-jlffzk` | open branch | none | — |
| 0181 | `0181_document_control_templates.sql` | `claude/document-control-architecture-jlffzk` | open branch | none | — |
| 0182 | `0182_board_membership.sql`, `0182_customer_account_profile.sql`, `0182_document_control_intake.sql`, `0182_integration_hub_connectors.sql`, `0182_safety_program_builder.sql` | communications-marketplace, customer-contract-rates, document-control, integration-hub, safety-program-builder | open branches | five-way | first to merge keeps it |
| 0183 | `0183_customer_contracts_rate_sheets.sql`, `0183_document_control_disposal.sql`, `0183_integration_hub_delivery_and_sync.sql`, `0183_open_work_offers_availability.sql` | customer-contract-rates, document-control, integration-hub, communications-marketplace | open branches | four-way | first to merge keeps it |
| 0184 | `0184_integration_hub_dead_letters_conflicts.sql`, `0184_job_commercial_context.sql` | integration-hub, customer-contract-rates | open branches | two-way | first to merge keeps it |
| 0185 | `0185_webhook_delivery_claim.sql` | `claude/sec-004-webhook-delivery-integrity` | merged | collided with AIL-1A's later claim | SEC-004 keeps 0185; AIL-1A renumbered at merge (`0210`, now `0252`) |
| 0186 | `0186_external_source_categories.sql` | `claude/canadian-govt-apis-leaseos-q33l42` | open branch | none | — |
| 0187 | `0187_training_compliance_operations.sql` | `claude/training-academy-workforce-q3mdse` | open branch | none (was 0174, collided with main) | — |
| 0188 | `0188_source_review_history_guards.sql` | `claude/training-academy-workforce-q3mdse` | open branch | none | — |
| 0189 | `0189_rule_ledger_generalization.sql` | `claude/leaseos-compliance-survey-5faxe8` (C1b-1, PR #15) | open PR | with the two rows below (claimed after 2026-09-24 12:00) | first to merge keeps it |
| 0189 | `0189_document_control_register.sql` | `claude/document-control-design-imsd3n` | open branch | with C1b-1, mechanic-portal | first to merge keeps it |
| 0189 | `0189_work_order_ownership.sql` | `claude/mechanic-portal-domain-82efa9` | open branch | with C1b-1, document-control-design | first to merge keeps it |
| 0190 | `0190_document_control_numbering.sql` | `claude/document-control-design-imsd3n` | open branch | none | — |

Next free number at that time: `0191` (superseded above).

### Change log

* **2026-09-25**: `main` (`242b619`) now carries `0175_session_families.sql` (#30), so the `0175` rows above
  now collide with `main` and their authors renumber at rebase. Since the C1b-1 scan, `0189` has also been
  claimed by `claude/document-control-design-imsd3n` and `claude/mechanic-portal-domain-82efa9`. No file was
  renamed.
* **2026-09-24 (C1b-1)**: rescanned after #6, #9, #11, #10, #13, #17, #18, #21, #23–#25 merged. C1b-1 takes
  `0189`, the first number no branch holds, rather than `0175` (named free on 2026-09-23 and claimed by
  four branches since). No other branch renumbered.

## Claim: 0235 (payroll P4 — employee expenses and payroll reimbursements, 2026-10-03)

`main` = `9ec123a` at allocation (then `9895188`, a test-only fix, merged in before the commit). Scan over `origin/main`
and all 135 remote refs immediately before the file was written and again before the commit: 0228 (safety, main),
0229–0232 (integration hub), 0233 (three open branches), 0234 (payroll P3, carried by this branch); nothing at or above
`0235`.

| Number | Migration file | Branch | Status | Collision | Intended resolution |
|---|---|---|---|---|---|
| **0235** | **`0235_payroll_expense_reimbursements.sql`** | **`claude/payroll-p4-expenses-reimbursements`** | **claiming** | **none** | **keeps 0235** |

**Next free number for new work: `0236`** (re-check with the scan before committing).

## Move: payroll P3 0228 → 0234 (on merging main into payroll P4, 2026-10-03)

P3 (`claude/payroll-p3-time-candidates`, head `507ec9a`) claimed `0228` and was gated there, but it had not merged when
main took `0228` for the Safety & Compliance Program Builder (#99, `9ec123a`). The scan over `origin/main` and all 135
remote refs at the P4 synchronization:

| Number | Migration file | Branch | Status | Collision | Intended resolution |
|---|---|---|---|---|---|
| 0228 | `0228_safety_program_builder.sql` | `main` | merged | with payroll P3's draft | keeps 0228 |
| 0229–0232 | `0229_integration_hub_connectors.sql` … `0232_integration_hub_conflicts_and_links.sql` | `claude/integration-hub-subsystem-6nzrkw` | open | none | keeps them |
| 0233 | `0233_external_source_registry.sql`, `0233_billing_invoicing_ar.sql`, `0233_safety_program_event_chain_unique.sql` | `claude/external-source-registry`, `claude/leaseos-billing-invoicing-ar`, `claude/safety-compliance-program-builder-2qnty0` | open | with each other | first to merge keeps it |
| **0234** | **`0234_payroll_time_candidates_exceptions.sql`** (was `0228_…`) | **`claude/payroll-p4-expenses-reimbursements`** (carries P3) | **claiming** | **none** | **keeps 0234** |

No environment had applied it as `0228`; the DDL is unchanged. The P3 branch itself still names `0228` and must not
be merged on its own: P4 carries P3 with the corrected number. Next free: `0235` (P4 claims it below).

## Claim: 0228 (payroll P3 — payroll time, operational candidates, earning approval and exceptions, 2026-10-03)

`main` = `b36f43a` (P2 merged as #131), migration head **`0227_payroll_pay_schedules.sql`**. Scan over `origin/main`
and all 131 remote refs immediately before the file was written, and again before the commit:

| Number | Migration file | Branch | Status | Collision | Intended resolution |
|---|---|---|---|---|---|
| 0220 | `0220_eld_event_ledger.sql` | `claude/eld-compliance-intelligence-ramlrd` | open | with integration hub | first to merge keeps it |
| 0220–0223 | `0220_integration_hub_connectors.sql` … `0223_integration_hub_conflicts_and_links.sql` | `claude/integration-hub-subsystem-6nzrkw` | open | 0220 with ELD | first to merge keeps it |
| 0224 | `0224_eld_duty_day_designations.sql` | `claude/eld-compliance-intelligence-ramlrd` | open | with ci-stabilization | first to merge keeps it |
| 0224, 0225 | `0224_offline_capture_identity_scope.sql`, `0225_queued_package_identity_scope.sql` | `fix/main-ci-stabilization` | open | 0224 with ELD | first to merge keeps it |
| **0228** | **`0228_payroll_time_candidates_exceptions.sql`** | **`claude/payroll-p3-time-candidates`** | **claiming** | **none** | **keeps 0228** |

No ref holds anything at or above `0228`. **Next free number for new work: `0229`** (re-check with the scan before
committing).

## Claim: 0250–0251 (Integration Checkpoint 2 — client → site → tank/source profile, 2026-10-08)

Drafted as `0247`–`0248` against `main` `74bd88d` (head `0245`), when those were the first contiguous slots free on
`main` and on every remote ref. Never merged to `main` and never applied to a shared environment. By the time it merged
`main` (`92890fd`), `main` held `0247` (billing, below). Scan over `origin/main` and all 318 remote refs immediately
before the merge commit:

| Number | Migration file | Holder | Status | Resolution |
|---|---|---|---|---|
| 0244, 0245, 0247 | (on `main`) | `main` | merged | main keeps them |
| 0246 | `0246_organization_knowledge_entries.sql` | `claude/relaxed-carson-qfcopf` (and `pr/91`) | open | keeps it |
| 0246 | `0246_sign_attest_layout_guards.sql` | `claude/leaseos-sign-attest-design-5993ar` | open | with relaxed-carson |
| 0247 | `0247_governance_receipts.sql` | `claude/leaseos-trust-governance-fx7v2x` | open | with main; renumbers at its merge |
| 0247 | `0247_work_calendar_tasks_reminders.sql` | `claude/work-calendar-task-engine-0mtjyk` | open | with main; renumbers at its merge |
| 0248 | `0248_rule_proposals.sql` | `claude/axle-rule-entry-t3` | open | keeps it |
| 0249 | `0249_field_device_macos_platform.sql` | `claude/leaseos-platform-architecture-uyd8gs` | open | keeps it |
| **0250** | **`0250_source_profiles.sql`** | **`feat/end-to-end-operations-integration`** | **claiming** | **keeps 0250** (moved from 0247; contents unchanged apart from the header) |
| **0251** | **`0251_source_profile_guards.sql`** | **`feat/end-to-end-operations-integration`** | **claiming** | **keeps 0251** (moved from 0248; trigger DDL in its own file, unchanged apart from the header) |

No ref held anything at or above `0250` at that scan. Both files create only the two new tables and their triggers;
neither touches a table any other migration in this range touches, so the move changes no DDL order.
**Next free number for new work: `0252`** (re-check with the scan before committing).

## Claim: 0247 (v23.32 — Billing, Invoicing, Accounts Receivable, 2026-10-08)

Drafted as `0228`, committed as `0233`, moved to `0245` when it merged `main` `251f758` (2026-10-04); never merged to
`main` and never applied to a shared environment. By its next merge of `main` (`8964e96`), `main` itself held `0245`
(Client Services Portal, #103 — see its claim below). Scan over `origin/main` and all 158 remote refs immediately
before the merge commit:

| Number | Migration file | Holder | Status | Resolution |
|---|---|---|---|---|
| 0228–0233, 0236–0241, 0245 | (on `main`) | `main` | merged | main keeps them |
| 0242, 0243 | `0242_fleet_asset_identity.sql`, `0243_fleet_component_guards.sql` | `claude/fleet-equipment-portfolio-design-3d13d5` | open | keeps them |
| 0244 | `0244_disposal_ticket_verification.sql` | `claude/document-control-g-disposal` | open | keeps it |
| 0245 | `0245_assistant_proposal_tenancy.sql` | `claude/relaxed-carson-qfcopf` | open | with main; renumbers at its merge |
| 0245 | `0245_sign_attest_layouts.sql` | `claude/leaseos-sign-attest-design-5993ar` | open | with main; renumbers at its merge |
| 0246 | `0246_organization_knowledge_entries.sql` | `claude/relaxed-carson-qfcopf` | open | keeps it |
| 0246 | `0246_sign_attest_layout_guards.sql` | `claude/leaseos-sign-attest-design-5993ar` | open | with relaxed-carson |
| **0247** | **`0247_billing_invoicing_ar.sql`** | **`claude/leaseos-billing-invoicing-ar`** | **claiming** | **keeps 0247** (moved from 0245; contents unchanged apart from the header) |

No ref held anything at or above `0247` at that scan.

**Rescan at the merge of `main` `292eff0` (2026-10-08, 161 refs).** `0244` (Document Control G, #162) is now on
`main`, below the head, and applies by name. `claude/axle-rule-entry-t3` holds `0248_rule_proposals.sql` (open).
No other ref holds `0247`; billing keeps it. **Next free number for new work: `0249`** (re-check with the scan before
committing).

## Claim: 0233 (approved external source registry, 2026-10-03)

Scanned at the registry commit against `main` = `48a64e1` (head `0227`), and again before rebasing onto
`main` = `9ec123a` (#99 merged; head **`0228_safety_program_builder.sql`**) over all 133 remote refs:

| Number | Migration file | Branch | Status | Collision | Intended resolution |
|---|---|---|---|---|---|
| 0220 | `0220_eld_event_ledger.sql` | `claude/eld-compliance-intelligence-ramlrd` | open | none (below main's head) | — |
| 0224 | `0224_eld_duty_day_designations.sql` | `claude/eld-compliance-intelligence-ramlrd` | open | with ci-stabilization | first to merge keeps it |
| 0224, 0225 | `0224_offline_capture_identity_scope.sql`, `0225_queued_package_identity_scope.sql` | `fix/main-ci-stabilization` | open | 0224 with ELD | first to merge keeps it |
| 0228 | `0228_safety_program_builder.sql` | `main` (#99) | merged | — | keeps 0228 |
| 0228 | `0228_payroll_time_candidates_exceptions.sql` | `claude/payroll-p3-time-candidates` | open | **with main** (#99) | its author renumbers at rebase |
| 0229–0232 | `0229_integration_hub_connectors.sql` … `0232_integration_hub_conflicts_and_links.sql` | `claude/integration-hub-subsystem-6nzrkw` | open | none (renumbered from 0220–0223 by its author) | keeps 0229–0232 |
| **0233** | **`0233_external_source_registry.sql`** | **`claude/external-source-registry`** | **claiming** | **none** | **keeps 0233** |

The registry was drafted as `0228`, free on `main` and on every branch at the morning scan; the pre-commit rescan
found `0228` claimed by payroll P3 and `0229`–`0232` by the integration hub, so it moved to `0233` before any
environment applied it. Main has since taken `0228` itself (#99); `0233` was still free on main and every branch
at the rescan. No ref then held anything at or above `0234`. Main has since taken `0236` (#135, which counted
`0233` among the claimed slots); `0233` stays, below main's head, and the ledger applies it by name. Next free
number for new work: see the latest section below (`0237` at the #135 merge; re-check with the scan before
committing).

## Claim: 0227 (payroll P2 — pay schedules and the pay-period machine, 2026-10-03)

`main` = `a61ff29`, migration head **`0226_payroll_compensation_agreements.sql`** (P1, merged as #130). Scan over
`origin/main` and all 130 remote refs immediately before the P2 commit:

| Number | Migration file | Branch | Status | Collision | Intended resolution |
|---|---|---|---|---|---|
| 0220 | `0220_eld_event_ledger.sql` | `claude/eld-compliance-intelligence-ramlrd` | open | with integration hub | first to merge keeps it |
| 0220–0223 | `0220_integration_hub_connectors.sql` … `0223_integration_hub_conflicts_and_links.sql` | `claude/integration-hub-subsystem-6nzrkw` | open | 0220 with ELD | first to merge keeps it |
| 0224 | `0224_eld_duty_day_designations.sql` | `claude/eld-compliance-intelligence-ramlrd` | open | with ci-stabilization | first to merge keeps it |
| 0224, 0225 | `0224_offline_capture_identity_scope.sql`, `0225_queued_package_identity_scope.sql` | `fix/main-ci-stabilization` | open | 0224 with ELD | first to merge keeps it |
| **0227** | **`0227_payroll_pay_schedules.sql`** | **`claude/payroll-p2-pay-schedules`** | **claiming** | **none** | **keeps 0227** |

No ref holds anything at or above `0227`. **Next free number for new work: `0228`** (re-check with the scan before
committing).

## Claim: 0226 (payroll P1 — compensation agreements and earning codes, 2026-10-02)

`main` = `3e44aa9`, migration head **`0222_defect_lifecycle_guards.sql`**. Scan over `origin/main` and every remote
branch immediately before the P1 commit:

| Number | Migration file | Branch | Status | Collision | Intended resolution |
|---|---|---|---|---|---|
| 0220 | `0220_eld_event_ledger.sql` | `claude/eld-compliance-intelligence-ramlrd` | open | with integration hub | first to merge keeps it |
| 0220–0223 | `0220_integration_hub_connectors.sql` … `0223_integration_hub_conflicts_and_links.sql` | `claude/integration-hub-subsystem-6nzrkw` | open | 0220 with ELD | first to merge keeps it |
| 0224 | `0224_eld_duty_day_designations.sql` | `claude/eld-compliance-intelligence-ramlrd` | open | with ci-stabilization | first to merge keeps it |
| 0224, 0225 | `0224_offline_capture_identity_scope.sql`, `0225_queued_package_identity_scope.sql` | `fix/main-ci-stabilization` | open | 0224 with ELD | first to merge keeps it |
| **0226** | **`0226_payroll_compensation_agreements.sql`** | **`claude/payroll-p1-compensation-agreements`** | **claiming** | **none** | **keeps 0226** |

P1 was drafted as `0224` (free at the first scan of the day) and moved to `0226` before any environment applied it,
when the pre-commit rescan found `0224` and `0225` claimed. **Next free number for new work: `0227`** (re-check with
the scan before committing).

## Claim: 0221, 0222 (mechanic portal CP2 — defect to return to service, 2026-10-01)

| Number | Migration file | Branch | PR | Base | Status | Collision | Intended resolution |
|---|---|---|---|---|---|---|---|
| 0221 | `0221_defect_lifecycle.sql` | `claude/mechanic-portal-domain-82efa9` | none | `038dffc` (contains `main` `b35bac4`) | gated on the branch | none | keeps 0221 |
| 0222 | `0222_defect_lifecycle_guards.sql` | `claude/mechanic-portal-domain-82efa9` | none | `038dffc` | gated on the branch | none | keeps 0222 (trigger DDL in its own file) |

Drafted as `0220`/`0221`. The scan of `origin/main` and all 120 remote refs immediately before writing found
`main` ending at `0219` and `claude/eld-compliance-intelligence-ramlrd` holding `0220_eld_event_ledger.sql`,
so this checkpoint takes the first two numbers above every claim. No environment had applied either.
Next free number: `0223`.

## Claim: 0199, 0200, 0201 (mechanic portal CP1 and the Fleet & Equipment Portfolio foundation, 2026-09-25)

| Number | Migration file | Branch | PR | Base (merge-base with main) | Status | Collision | Intended resolution |
|---|---|---|---|---|---|---|---|
| 0199 | `0199_work_order_ownership.sql` | `claude/mechanic-portal-domain-82efa9` | none | `3d05d32` | gated on the branch | none | keeps 0199. Drafted as `0175`, then `0189`, then `0198`; each was taken first (`0189` by C1b-1, `0198` by C1b-2b, both merged to `main`), and it moved before any environment applied it |
| 0200 | `0200_fleet_portfolio_foundation.sql` | `claude/mechanic-portal-domain-82efa9` | none | `3d05d32` | gated on the branch | none | keeps 0200. The portfolio design's own `0182` was taken long ago |
| 0201 | `0201_fleet_portfolio_guards.sql` | `claude/mechanic-portal-domain-82efa9` | none | `3d05d32` | gated on the branch | none | keeps 0201 (trigger DDL in its own file) |

First chosen as `0198`–`0200` by scanning `origin/main` and all 93 remote refs, when the highest number any
other ref held was `0197` (`claude/leaseos-intelligence-engine-cr2fg1`). The scan repeated immediately
before finalizing (94 refs, `main` = `3d05d32`) found C1b-2b's `0198_requirement_verification.sql` merged to
`main` (#54), so all three moved up one; no other ref holds anything above `0198`. `0190` is unclaimed everywhere but
was not taken: it would sort before `main`'s `0191`–`0194`, so a fresh database and a deployed one would
apply it in different orders.

## Earlier state (2026-09-23, `main` = `42c454f`, after PR #4, PR #5 and C1a #12)

`main` migration head: **`0174_dispatch_override_provenance.sql`**. `main` holds `0169` (PR #4) and
`0174` (C1a); `0170`–`0173` are open on `main` and claimed only by branches.

| Number | Migration file | Branch | PR | Base (merge-base with main) | Status | Collision | Intended resolution |
|---|---|---|---|---|---|---|---|
| 0169 | `0169_defect_resolution.sql` | *(main)* | #4 | — | **on main** | vs `0169_driver_portfolio` | main owns 0169 |
| 0169 | `0169_driver_portfolio.sql` | `claude/driver-portfolio-credential-wallet-ya8928` | none | `3911f59` | open branch, no PR | **collides with main** | its author renumbers at rebase onto main |
| 0170 | `0170_driver_portfolio_events_append_only.sql` | `claude/driver-portfolio-credential-wallet-ya8928` | none | `3911f59` | open branch, no PR | with #9, #11, auth-workspace | renumber at rebase |
| 0170 | `0170_dispatch_role_types.sql` | `feature/dispatch-role-assignment-backend` | #9 | `42c454f` | PR open against `main`, main merged in | with auth-workspace, driver-portfolio | #9 is nearest to merge and **proposes to keep 0170/0171**; owner to confirm |
| 0170 | `0170_dispatch_role_types.sql` | `feature/dispatch-assignment-ui` | #11 | `e6b65f2` | PR open, stacked on #9 | inherited from #9 (same file) | follows #9 |
| 0169 | `0169_defect_resolution.sql` | *(main)* | #4 (merged) | — | **on main** | vs `0169_driver_portfolio` | main owns 0169 |
| ~~0169~~ → **0175** | `0175_driver_portfolio.sql` | `claude/driver-portfolio-credential-wallet-ya8928` | driver-portfolio PR | merged main `42c454f` | PR open | none | **renumbered 0169 → 0175** at its merge of main |
| ~~0170~~ → **0176** | `0176_driver_portfolio_events_append_only.sql` | `claude/driver-portfolio-credential-wallet-ya8928` | driver-portfolio PR | merged main `42c454f` | PR open | none | **renumbered 0170 → 0176** at its merge of main |
| 0177 | `0177_driver_portfolio_api.sql` | `claude/driver-portfolio-api-ya8928` (stacked on the driver-portfolio PR #16) | none yet | driver-portfolio `613e837` | open branch | none | first number free on main and every open branch at 2026-09-23 |
| 0170 | `0170_dispatch_role_types.sql` | `feature/dispatch-role-assignment-backend` | #9 | `e6b65f2` | PR open, stacked; CI green | with auth-workspace, driver-portfolio | #9 is nearest to merge, so it **proposes to keep 0170/0171**. Owner to confirm |
| 0170 | `0170_dispatch_role_types.sql` | `feature/dispatch-assignment-ui` | #11 | `e6b65f2` | PR open, stacked on #9 | same file as #9 (inherited), not a separate claim | follows #9 |
| 0170 | `0170_organization_scoped_role_grants.sql` | `claude/leaseos-auth-workspace-system-t008ad` | none | `f21cd1b` | open branch, no PR | with #9, driver-portfolio | renumber at rebase |
| 0171 | `0171_dispatch_role_assignment_events.sql` | `feature/dispatch-role-assignment-backend` | #9 | `42c454f` | PR open | inherited copy on #11 only | follows #9 |
| 0171 | `0171_dispatch_role_assignment_events.sql` | `feature/dispatch-assignment-ui` | #11 | `e6b65f2` | PR open, stacked on #9 | inherited from #9 | follows #9 |
| 0172 | `0172_training_wallet_renewal_handoff.sql` | `claude/training-academy-workforce-q3mdse` | none | `0060690` | open branch, no PR | none (C1a moved off it) | keeps 0172 |
| 0173 | `0173_wallet_history_guards.sql` | `claude/training-academy-workforce-q3mdse` | none | `0060690` | open branch, no PR | none | keeps 0173 |
| 0174 | `0174_dispatch_override_provenance.sql` | *(main)* | #12 | — | **on main** | none | — |

Next free number at that time: `0175` (superseded above).

## Claim: 0185 (SEC-004, 2026-09-24)

| Number | Migration file | Branch | PR | Base (merge-base with main) | Status | Collision | Intended resolution |
|---|---|---|---|---|---|---|---|
| 0185 | `0185_webhook_delivery_claim.sql` | `claude/sec-004-webhook-delivery-integrity` | SEC-004 PR | `6f52b57` | gated | none | keeps 0185 |

Chosen by scanning `origin/main` and all 57 remote refs immediately before writing: the highest number
any of them held was `0184` (`integration-hub-subsystem`, `customer-contract-rates`), so `0185` was the
first number free everywhere. `claude/integration-hub-subsystem-6nzrkw`'s `0183` also adds
`webhookDeliveries.claimedAt`/`claimedBy`. When that branch rebases onto this one, its `0183` drops those
two columns rather than this migration being renumbered (see
`audit/hardening-2026-09-24/SEC-004-WEBHOOK-DELIVERY-INTEGRITY.md`).
## State at Document Control Checkpoint A (2026-09-23, `main` = `0cd4817`)

Scan run with the command above against every remote branch. Claims found: `0170` (eld-compliance,
auth-workspace, work-calendar), `0172`–`0175` (training-academy-workforce), `0175`–`0177`
(driver-portfolio ×2). `0178` was the first number free on `main` and on every open branch.

| Number | Migration file | Branch | PR | Status | Collision | Intended resolution |
|---|---|---|---|---|---|---|
| 0178 | `0178_document_control_definitions.sql` | `claude/document-control-architecture-jlffzk` | none yet | open branch | none at claim time | keeps 0178 unless a branch merges ahead with it; re-check at PR time |
| 0179+ | Document Control checkpoints B–F (register extension, numbering ledger, templates, mappings, intake) | same branch | none yet | planned | — | consecutive from 0178; re-check at PR time |

## Change log

* **2026-09-23 (later)**: Document Control claims `0178` after a fresh scan; driver-portfolio had moved to
  `0175`–`0177` and training-academy to `0172`–`0175` since the C1a scan.

* **2026-09-23**: C1a merged (#12, `42c454f`), so `0174` is on main. PR #9 was brought onto main (merge-base `42c454f`).
* **2026-09-23**: created at C1a integration. C1a moved `0172 → 0174` because
  `claude/training-academy-workforce-q3mdse` had claimed `0172`/`0173` since the Checkpoint 0 survey.
  No other branch was renumbered.
* **2026-09-24**: `0185` claimed by SEC-004 (`claude/sec-004-webhook-delivery-integrity`); first number free on
  `main` and every remote branch. No branch renumbered.
* **2026-09-23**: the driver-portfolio branch merged `main` (`42c454f`) and moved `0169 → 0175` and
  `0170 → 0176`, the first two numbers held by neither `main` nor any open branch (0170–0173 are
  claimed by #9/#11 and the training-academy branch; 0174 is on main). `claude/leaseos-auth-workspace-system-t008ad`
  still claims 0170 and should take the next free number at its own rebase.

## State at the 0169 reconciliation (2026-09-23, `main` = `6f52b574`, after PR #10 and PR #13)

`main` migration head: **`0174_dispatch_override_provenance.sql`**. Numbers 0175–0178 are claimed
by open branches (`0175` by `claude/driver-portfolio-*` and `claude/training-academy-workforce-q3mdse`,
`0176`/`0177` by `claude/driver-portfolio-*`, `0178` by `claude/document-control-architecture-jlffzk`).

| Number | Migration file | Branch | PR | Status | Collision | Intended resolution |
|---|---|---|---|---|---|---|
| 0169 | `0169_trip_stop_provenance.sql` | **sibling repository `leaseos`, `main`** (`9e1a75f`) | — | applied history there | with this repository's `0169_defect_resolution.sql` | **neither renamed**; this repository converges by forward migration 0179 — see `docs/register/MIGRATION_0169_RECONCILIATION.md` |
| 0174 | `0174_training_compliance_operations.sql` | `claude/training-academy-workforce-q3mdse` | none | open branch | **collides with main's `0174_dispatch_override_provenance.sql`** | renumber at that branch's rebase (its author) |
| 0179 | `0179_trip_stop_provenance.sql` | `claude/migration-0169-reconciliation` | this PR | first number free on `main` and on every open branch | none | keeps 0179 |

## State at the ELD ledger rebase (2026-09-24, `main` = `1680e94`)

`main` migration head: **`0179_trip_stop_provenance.sql`** (PR #17). The scan in this file's header,
run against every remote branch, shows claims up to **0186**: `0175`–`0177` (driver portfolio,
training academy, auth workspace, client portal), `0178`–`0183` (document control, contiguous),
`0182`–`0184` (communications marketplace, customer contracts, integration hub, safety program),
`0185` (assistant proposal tenancy, webhook delivery claim), `0186` (external source categories).

| Number | Migration file | Branch | PR | Status | Collision | Intended resolution |
|---|---|---|---|---|---|---|
| 0187 | `0187_eld_event_ledger.sql` | `claude/eld-compliance-intelligence-ramlrd` | none | **superseded — moved to `0220`** (see "Claim: 0220" below); `claude/training-academy-workforce-q3mdse` also took 0187 | — | was: keeps 0187. Written as `0170`, moved to `0179` when main's dispatch role model took `0170`, moved again to `0187` when PR #17 merged `0179` to main. Content unchanged except the header line each time |
| 0179 | `0179_document_control_register.sql` | `claude/document-control-architecture-jlffzk` | none | open branch | **collides with main's `0179_trip_stop_provenance.sql`** | renumber at that branch's rebase (its author) |

## Change log

* **2026-09-23 (0169 reconciliation)**: added the cross-repository 0169 row, the academy branch's
  `0174` collision (new since C1a), and 0179. No file renamed.

## State at the training-compliance rebase (2026-09-24, `main` = `60f3899`)

`main` migration head: **`0179_trip_stop_provenance.sql`**. The register scan found numbers up to `0186` claimed by open branches.

| Number | Migration file | Branch | PR | Status | Collision | Intended resolution |
|---|---|---|---|---|---|---|
| 0172 | `0172_training_wallet_renewal_handoff.sql` | `claude/training-academy-workforce-q3mdse` | none | open branch | none (C1a moved to 0174) | keeps 0172 |
| 0173 | `0173_wallet_history_guards.sql` | `claude/training-academy-workforce-q3mdse` | none | open branch | none | keeps 0173 |
| ~~0174~~ → 0187 | `0187_training_compliance_operations.sql` | `claude/training-academy-workforce-q3mdse` | none | open branch | was with main's `0174_dispatch_override_provenance.sql` | **renumbered 0174 → 0187** at this branch's merge of main: the first number free on main and on every open branch |
| ~~0175~~ → 0188 | `0188_source_review_history_guards.sql` | `claude/training-academy-workforce-q3mdse` | none | open branch | was with the `0175` files on driver-portfolio, client-portal and auth-workspace | **renumbered 0175 → 0188** alongside it |

## Change log

* **2026-09-24 (training-compliance rebase)**: `claude/training-academy-workforce-q3mdse` renamed its own unmerged `0174`/`0175` to `0187`/`0188`. Neither had been applied outside development and CI databases. No other branch was touched.
* **2026-09-24 (ELD ledger rebase)**: the ELD branch renamed its own ledger migration `0179 → 0187`
  after PR #17 put `0179_trip_stop_provenance.sql` on main. Recorded the document-control branch's
  `0179` as a new collision with main. No other branch's file renamed.

## State at the S2 integration (2026-09-25, `main` = `e291f28`, after PR #45, #47 and #48)

`main` migration head: **`0193_mfa_secret_ref.sql`**. `main` carries **no `018x` migration at all** —
the 0181–0190 range is held entirely by open branches.

| Number | Migration file | Branch | PR | Status | Collision | Intended resolution |
|---|---|---|---|---|---|---|
| 0185 | `0185_webhook_delivery_claim.sql` | `claude/sec-004-webhook-delivery-integrity` | #20 | merged | **AIL-1A also claimed `0185`** (`0185_assistant_proposal_tenancy.sql`) | **SEC-004 keeps `0185`**: it claimed the number at 2026-09-24 07:52 when it was free on `main` and every branch; AIL-1A's migration moved at merge (`0210`, now `0252`) |
| 0191 | `0191_encrypted_secrets.sql` | `feature/secret-management-foundation` | #45 | **merged** | none | recorded late — see change log |
| 0192 | `0192_provider_credentials.sql` | `feature/secret-management-foundation` | #45 | **merged** | none | recorded late — see change log |
| 0193 | `0193_mfa_secret_ref.sql` | `feature/mfa-secret-migration` | #47 | **merged** | none | recorded late — see change log |

Next number free on `main` and on every open branch: **`0194`** — to be re-scanned at the moment of
claiming, not taken from this line.

## Change log

* **2026-09-25 (S2 integration)**: recorded `0191`, `0192` and `0193`, which were **merged without
  being entered here** — a bookkeeping defect in S2-A/B/C and S2-D, not a numbering one: all three
  numbers were verified free across every branch before use, and none collided. The register is the
  repository's record of that verification, and three merges' worth of it was missing. Also recorded
  the `0185` double-claim, resolved in SEC-004's favour on claim order. AIL-1A moved its migration (`0210`, now `0252`).
## State at Document Control adoption (2026-09-24, `main` = `1680e94`)

The owner adopted `claude/document-control-architecture-jlffzk` as the Document Control implementation
(`docs/document-control/DC_RECONCILIATION_BRIEF_2026-09-24.md`) and ruled that its checkpoints A–C land
first. They land from `claude/document-control-design-imsd3n`. Scan run with the command above against
every remote branch: claims now reach `0188` (`0187` eld-compliance and training-academy, `0188`
training-academy). `main` holds `0179_trip_stop_provenance.sql`, so the branch's `0179` could not keep
its number.

| Number | Migration file | Branch | PR | Status | Collision | Intended resolution |
|---|---|---|---|---|---|---|
| 0178 | `0178_document_control_definitions.sql` | `claude/document-control-design-imsd3n` (from `…-jlffzk`) | #29 | only claimant | none | keeps 0178 |
| 0195 | `0195_document_control_register.sql` | same | #29 | first number free after every claim at the 2026-09-25 rebase | none | **built as 0179**, adopted as 0189, **renamed 0195** (see change log); content unchanged, header says so |
| 0196 | `0196_document_control_numbering.sql` | same | #29 | next free | none | **built as 0180**, adopted as 0190, **renamed 0196** to stay after 0195; content unchanged |
| 0181–0183 | Document Control D–H (templates, intake, disposal) | `claude/document-control-architecture-jlffzk` | none | held under the D-00 carve-out | 0182/0183 also claimed by four and three other branches | renumber past every claim when that work is ruled in |

* **2026-09-24 (Document Control adoption)**: `0179 → 0189` and `0180 → 0190` for Document Control;
  `0178` kept. No other branch's file renamed.
* **2026-09-25 (Document Control rebase onto `main` `14b5df2`)**: `0189` turned out to be claimed three
  times — C1b-1 (`claude/leaseos-compliance-survey-5faxe8`, PR #15) first, then this PR and
  `claude/mechanic-portal-domain-82efa9`. Following the rule of thumb and the SEC-004 claim-order
  precedent, this PR moved off it at its own rebase: `0189 → 0195` and `0190 → 0196` (`0191`–`0193` are
  on `main`; `0194` is held by PR #50). `0178` unchanged. No other branch's file renamed.

## State at the S2-E Phase 1 claim (2026-09-25, `main` = `14b5df2`, after PR #20 and #49)

`main` migration head: **`0193_mfa_secret_ref.sql`**, 175 migrations. Re-scanned across `main`,
every remote branch and every open-PR head at the moment of claiming: the highest number held
anywhere is `0193`, so `0194` is the first free everywhere.

| Number | Migration file | Branch | PR | Status | Collision | Intended resolution |
|---|---|---|---|---|---|---|
| 0194 | `0194_webhook_secret_ref.sql` | `feature/webhook-secret-migration-phase1` | S2-E Phase 1 | claiming | none | keeps 0194 |

## Change log

* **2026-10-03 (PR)**: the safety program follow-up moves `0233 → 0236 → 0237 → 0241` before merging: `0233` became a
  three-way collision (external-source-registry, billing-invoicing-ar), payroll P4 holds `0234`–`0235`, and
  `0236` was claimed by marketplace-main-reconcile and security/driver-portfolio-hardening during the PR's gate. `0237` was then claimed by `claude/fleet-equipment-portfolio-design-3d13d5` (`0237`–`0238`)
  and the marketplace branches (`0237`–`0240`, PR #109) while #140 was open, so it moves to `0241`.

* **2026-10-03 (later)**: #99 merged with `0228`. Its follow-up takes `0233` for the event-chain uniqueness index:
  `0229`–`0232` are the integration hub branch's.

* **2026-10-03**: the Safety & Compliance Program Builder (#99) moves `0182 → 0228` on merging main: document
  control had claimed `0182`, and `0228` was the first slot above every slot in use in any lineage.

* **2026-09-25 (S2-E Phase 1)**: claimed `0194` and recorded it **in the commit that creates the
  migration**, rather than afterwards. That ordering is the correction for the `0191`–`0193`
  omission recorded above: those numbers were each verified free before use, but the verification
  went unrecorded, and this register is the only place that verification survives.
* **2026-09-24**: the driver-portfolio branch (PR #16) merged `main` (`60f3899`) again and keeps
  `0175`/`0176`. The training-academy branch's claim on `0175` is later and has no PR; under the rule of
  thumb it takes the next free number at its own rebase.
* **2026-09-23**: `claude/driver-portfolio-api-ya8928` claims **0177** (Driver Portfolio API), stacked on PR #16.
* **2026-09-25**: `main` merged `0175_session_families.sql` (S1-A) first, so under the rule of thumb the
  driver portfolio yields all three of its numbers. PR #16 (which now carries #28's API work) moves
  `0175_driver_portfolio → 0202`, `0176_driver_portfolio_events_append_only → 0203` and
  `0177_driver_portfolio_api → 0204`: the first run of three that neither `main` nor any open branch
  holds (every number 0175–0201 but 0190 is claimed). The three move together because 0203's triggers
  and 0204's ALTERs act on 0202's tables. The driver-portfolio rows above are superseded by this entry.

## State at the Intelligence Engine Checkpoint 1 claim (2026-09-25, `main` = `a9a7246`, after PR #50)

`main` migration head: **`0194_webhook_secret_ref.sql`**. Re-scanned across `main` and all 88 remote
branches at the moment of claiming, with the scan above: the highest number held anywhere is `0196`
(`0195_document_control_register.sql` and `0196_document_control_numbering.sql`, PR #29), so `0197` is
the first free everywhere.

| Number | Migration file | Branch | PR | Status | Collision | Intended resolution |
|---|---|---|---|---|---|---|
| 0197 | `0197_knowledge_provenance.sql` | `claude/leaseos-intelligence-engine-cr2fg1` | none yet | claiming | none | keeps 0197 |

## Change log

* **2026-09-25 (Intelligence Engine Checkpoint 1)**: claimed `0197` and recorded it in the commit that
  creates the migration, per the S2-E correction above. `0195`/`0196` are PR #29's and are left alone.

## State at the P0-A2.1 claim (2026-10-01, `main` = `64f784d`, after PR #73)

`main` migration head: **`0198_requirement_verification.sql`**, 181 migrations (0197 unused). Re-scanned
across `main` and every remote branch (a superset of every open-PR head) at the moment of claiming:
numbers held somewhere beyond `main` are `0199`–`0208` (`claude/driver-portfolio-credential-wallet-ya8928`
0202–0204, `claude/leaseos-auth-workspace-system-t008ad` 0207–0208, and others), so `0209` is the first
number free everywhere.

| Number | Migration file | Branch | PR | Status | Collision | Intended resolution |
|---|---|---|---|---|---|---|
| 0209 | `0209_operating_zone_scope.sql` | `security/operating-zone-tenant-model` | P0-A2.1 | claiming | none | keeps 0209 |

**Next free number for new work: `0210`** at that time (superseded above: `0213`).

## Change log (continued)

* **2026-10-01 (P0-A2.1)**: claimed `0209` (`operatingZones.orgRef`, nullable; NULL = the historical single
  tenant, as 0132 and 0148), recorded in the commit that creates the migration.
* **2026-10-01 (PR #16)**: the driver portfolio renumbers `0202`–`0204` → `0210`–`0212` after LA-1a merged
  `0202`/`0203`; next free `0213`.

## State at the S2-FLEET-A claim (2026-10-01, `main` = `2a76920`, after PR #60)

`main` migration head: **`0209_operating_zone_scope.sql`**, 186 migrations. Re-scanned across `main` and
every remote branch at the moment of claiming (`git ls-tree` of each `origin/*` ref over `drizzle/`):
the only numbers held anywhere beyond `main` are `0210`–`0212`, all on
`claude/driver-portfolio-credential-wallet-ya8928` (`0210_driver_portfolio.sql`,
`0211_driver_portfolio_events_append_only.sql`, `0212_driver_portfolio_api.sql`), which renumbered off
`0202`–`0204` after the P0-A2.1 scan. The "next free: `0210`" line above was written before that move
and would have collided, so `0213` is the first number free everywhere.

| Number | Migration file | Branch | PR | Status | Collision | Intended resolution |
|---|---|---|---|---|---|---|
| 0210–0212 | `0210_driver_portfolio.sql`, `0211_driver_portfolio_events_append_only.sql`, `0212_driver_portfolio_api.sql` | `claude/driver-portfolio-credential-wallet-ya8928` | #16 | **merged** (`48a64e1`, 2026-10-03) | none | kept 0210–0212 |
| 0213 | `0213_runtime_instances.sql` | `security/s2-fleet-runtime-identity` | S2-FLEET-A | claiming | none | keeps 0213 |

**Next free number for new work was `0214`** at that scan — superseded: `0214`–`0219` landed on `main` while
S2-FLEET-A was gated (Sign & Attest, Customer/Contract/Rate); `0213` stays below the head and applies by
name. See the SA1 section below for the current next-free number.

* **2026-10-01 (S2-FLEET-A)**: claimed `0213` (`runtimeInstances`: tenant-neutral runtime registry — per-process
  build identity, capabilities, heartbeat and stop timestamps), recorded in the commit that creates the
  migration. No branch renumbered.
## Claim: 0217–0219 (Customer, Contract and Rate Management, 2026-10-01)

| Number | Migration file | Branch | PR | Base (merge-base with main) | Status | Collision | Intended resolution |
|---|---|---|---|---|---|---|---|
| 0217 | `0217_customer_account_profile.sql` | `claude/leaseos-customer-contract-rates-jkrw1i` | none yet | `c3f088b` | gated | none | keeps 0217 |
| 0218 | `0218_customer_contracts_rate_sheets.sql` | `claude/leaseos-customer-contract-rates-jkrw1i` | none yet | `c3f088b` | gated | none | keeps 0218 |
| 0219 | `0219_job_commercial_context.sql` | `claude/leaseos-customer-contract-rates-jkrw1i` | none yet | `c3f088b` | gated | none | keeps 0219 |

Written as `0182`–`0184` on 2026-09-24, when they were the first numbers free everywhere. By the merge of
`main` (`c3f088b`) three other open branches held `0182`–`0184` (`document-control-architecture`,
`integration-hub-subsystem`, `safety-compliance-program-builder`) and the highest claim on any remote ref
was `0216`: `claude/relaxed-carson-qfcopf` took `0214` and `claude/leaseos-sign-attest-design-5993ar`
took `0215`–`0216` while this merge was being gated, the second of them minutes before this branch
pushed `0215`–`0217`. As the later, unmerged claimant this branch moved again, to the first
three numbers free on `main` and on every open branch. No other branch was renumbered.


## State at the Sign & Attest SA1 merge (2026-10-01, `main` = `ce27fec`, after PR #98, #59 and #102)

`main` migration head: **`0219_job_commercial_context.sql`** (v23.31 took `0217`–`0219`, renumbered around
Sign & Attest's claim; `0205`/`0206` landed with #59). This branch (PR #104) holds **`0214`–`0216`**
(`0214_sign_attest_foundation`, `0215_sign_attest_events`, `0216_sign_attest_guards`): below main's head,
colliding with nothing on main, applied by name. The earlier provisional claim of `0182`–`0184` in the
design document is withdrawn (those numbers were taken by other branches).

**Next free number for new work after this merge: `0220`** (re-check with the scan before committing).

## Claim: 0228 (Safety & Compliance Program Builder, 2026-10-03)

| Number | Migration file | Branch | PR | Base (merge-base with main) | Status | Collision | Intended resolution |
|---|---|---|---|---|---|---|---|
| 0228 | `0228_safety_program_builder.sql` | `claude/safety-compliance-program-builder-2qnty0` | #99 | `48a64e1` (main merged in) | gated | none | keeps 0228 |

Drafted as `0182` on 2026-09-24, the first number no branch held then. At the merge of main on 2026-10-03,
`claude/document-control-architecture-jlffzk` held `0182_document_control_intake.sql` and main's head was `0227`.
A scan of main and all 131 remote branches found every slot from `0180` to `0227` in use somewhere except
`0184` and `0204`, and none above `0227`; under the rule of thumb the checkpoint takes the first slot above
every slot in use, so it moved to `0228`. The migration creates only new tables and depends on nothing after
`0174`, so the move changes no DDL order. `server/migrationSlots.test.ts` records it and pins the head at `0228`.

## Claim: 0241 (Safety program event chain, 2026-10-03)

| Number | Migration file | Branch | PR | Base (merge-base with main) | Status | Collision | Intended resolution |
|---|---|---|---|---|---|---|---|
| 0241 | `0241_safety_program_event_chain_unique.sql` | `claude/safety-compliance-program-builder-2qnty0` | #140, follow-up to #99 | `93b9cfc` (main merged in) | gated | none | keeps 0241 |

A follow-up to #99, which merged with `0228`. It adds a UNIQUE index to `safetyProgramEvents.previousHash` so the
hash chain cannot fork under concurrent writes. It is a new file rather than an edit to `0228` because the
migration ledger refuses a changed, already-applied file. Drafted as `0233` (above `0229`–`0232`,
`claude/integration-hub-subsystem-6nzrkw`), then `0236` when `0233` became a three-way collision
(`claude/external-source-registry`, which then merged it to `main` as #133, and
`claude/leaseos-billing-invoicing-ar`; recorded in main's SPINE reconciliation) and `0234`–`0235` were held by `claude/payroll-p4-expenses-reimbursements`. While the PR's gate
ran, `0236` was claimed by `claude/marketplace-main-reconcile` and `security/driver-portfolio-hardening` (which then
merged it to `main` as #135), it took `0237`, the number main's register named as next free after #135. While
#140 was open, `0237` was claimed by `claude/fleet-equipment-portfolio-design-3d13d5` (`0237`–`0238`) and by
`claude/leaseos-marketplace-bidding-h3stdw` / `claude/marketplace-main-reconcile` (`0237`–`0240`, PR #109), so at the
final scan of main and all 142 remote branches it takes `0241`, the first slot above every slot in use. It was
not merged or applied anywhere under any earlier number. This branch claims none of `0233`, `0236` or `0237`.
**Next free number after this: `0242`** (re-check
with the scan before committing).

## Change log (continued)

* **2026-10-01 (SA1 merge)**: Sign & Attest `0214`–`0216` recorded against `main` `ce27fec`; next free `0220`.

## Claim: 0220 (ELD event ledger, 2026-10-01, `main` = `b35bac4`)

| Number | Migration file | Branch | PR | Base (merge-base with main) | Status | Collision | Intended resolution |
|---|---|---|---|---|---|---|---|
| 0220 | `0220_eld_event_ledger.sql` | `claude/eld-compliance-intelligence-ramlrd` | none | `b35bac4` (main merged in) | gated | none | keeps 0220 |

Fourth number for the same file, content unchanged except the header line each time: written as `0170`
(2026-09-23), moved to `0179` when the dispatch role model took `0170`, to `0187` when PR #17 put
`0179_trip_stop_provenance.sql` on `main`, and now to `0220` because `claude/training-academy-workforce-q3mdse`
holds `0187` and the highest number held on `main` or any remote branch at the moment of claiming is
`0219` (`claude/leaseos-customer-contract-rates-jkrw1i`). Recorded in the commit that renames the
migration, per the 2026-09-25 correction above. No other branch was renumbered.

**Collision found 2026-10-02 at the merge of `main` `240b2dd`:** `claude/integration-hub-subsystem-6nzrkw`
created `0220_integration_hub_connectors.sql` (and `0221`–`0223`) in `12e9c1b`, 2026-10-01T23:24Z,
twenty-three minutes after this branch claimed `0220` in `853c82e` (23:01Z) and recorded it here. Neither
branch is on `main`. Under the rule of thumb at the top of this file, the first to merge keeps `0220` and
the other renumbers at its own rebase; this branch does not renumber pre-emptively, and does not rename
the other branch's files.

**At the merge of `main` `db7dc7c` (2026-10-02):** `main`'s head is `0222` (mechanic portal CP2's `0221`/`0222`,
recorded above, claimed after this branch's `0220` and around it). `0220` is still held only by this branch and
`claude/integration-hub-subsystem-6nzrkw`, whose `0221`/`0222` now also collide with `main`'s. The ledger applies
by name, so `0220` runs on a database that already has `0221`–`0222`.

## Claim: 0224 (ELD duty-day designations, 2026-10-02, `main` = `db7dc7c`)

| Number | Migration file | Branch | PR | Base (merge-base with main) | Status | Collision | Intended resolution |
|---|---|---|---|---|---|---|---|
| 0224 | `0224_eld_duty_day_designations.sql` | `claude/eld-compliance-intelligence-ramlrd` | none | `db7dc7c` (main merged in) | gated | none | keeps 0224 |

Scanned `origin/main` and all 123 remote refs immediately before committing: `main` ends at `0222`, and the
highest number held anywhere is `0223` (`claude/integration-hub-subsystem-6nzrkw`), so `0224` is the first
number free everywhere. Recorded in the commit that creates the migration.

**Collision found 2026-10-03 at the merge of `main` `a61ff29`:** `fix/main-ci-stabilization` holds
`0224_offline_capture_identity_scope.sql` (and `0225_queued_package_identity_scope.sql`), renamed to those numbers
in `41cab8a`, dated 2026-10-02T02:53Z — forty-one minutes before this branch's `0224` commit (`c731c69`,
03:34Z). This branch's pre-commit scan did not see it. `main`'s own table (above) already lists the pair as
"0224 with ELD — first to merge keeps it". Neither file is on `main`; `main` has since taken `0226` (payroll P1).
Under the rule of thumb, whichever merges first keeps `0224` and the other renumbers at its own rebase. This
branch does not renumber pre-emptively and does not rename the other branch's file. Checkpoint 2d adds no
migration.

**At the merge of `main` `9895188` (2026-10-03):** `main` took `0227_payroll_pay_schedules.sql` and
`0228_safety_program_builder.sql`; neither collides with this branch, whose only migrations above `main`'s are
still `0220` and `0224`. The `0224` pair with `fix/main-ci-stabilization` stands as recorded above.

**At the merge of `main` `d41407f` (2026-10-04):** the `0220` collision is resolved — integration-hub renumbered
itself to `0229`–`0232` (PR #116, recorded below) and `0220` is held only by this branch. `0224` is held only by this
branch and `fix/main-ci-stabilization`, neither on `main`. `main`'s head is `0241`; both ELD migrations apply by name
below it. Next free number: see the latest entry below.

* **2026-10-03 (Marketplace renumber, PR #109)**: the marketplace branch (`claude/leaseos-marketplace-bidding-h3stdw`)
  claimed `0189` (2026-10-01; highest held anywhere was `0188`), then `0190`, `0191` and `0192` for checkpoints 2–4.
  `main` has since taken `0189` (rule ledger), `0191` (encrypted secrets) and `0192` (provider credentials). As the
  later, unmerged claimant the branch moved all four, unchanged, to `0233`–`0236`, the first numbers free on `main`
  and every remote ref (the Integration Hub holds `0229`–`0232`). Next free after it: `0237`.
* **2026-10-01 (Intelligence Engine, merge of `main` = `b35bac4`)**: re-scanned `main` and every remote
  branch. `0197` is still held only by `claude/leaseos-intelligence-engine-cr2fg1` (the P0-A2.1 entry's
  "0197 unused" is about `main`, where it is indeed absent). It now sits below `main`'s head (`0219`), the
  same position as LA-1a's `0202`/`0203`: `migrationLedger` applies any unapplied file by name, and no
  migration on `main` touches the columns or the table 0197 adds, so it keeps `0197` rather than moving.
* **2026-10-03 (Integration Hub renumber, PR #116)**: `0220`–`0223` → `0229`–`0232`, contents unchanged.
  Scan of `main` (`48a64e1`) and every remote ref: `main` holds `0221`/`0222` (defect lifecycle) and
  `0226`/`0227` (payroll P1/P2); `claude/eld-compliance-intelligence-ramlrd` holds `0220` and `0224`; an
  offline-capture branch holds `0224`/`0225`; a payroll branch holds `0228`. As the later, unmerged claimant
  the Hub moved to the first four numbers free everywhere. Next free after it: `0233`.

## State at the Driver Portfolio security hardening (2026-10-03, `main` = `60de8c2`)

`main` migration head: **`0228_safety_program_builder.sql`**. The security-hardening branch
(`security/driver-portfolio-hardening`, PR #135) takes **`0236_compliance_document_recorder.sql`** — one
nullable column, `complianceDocuments.recordedByUserId`, no back-fill (NULL = recorder unknown). Drafted as
`0229`; the scan across all 144 remote branches found `0229` claimed by
`claude/integration-hub-subsystem-6nzrkw` and `0230`–`0235` by other open branches, so it moved to `0236`
before it was ever applied on main. The ledger runner applies it by name.

**Next free number after this: `0237`** (re-check with the scan before committing).

* **2026-10-03 (Driver Portfolio hardening)**: drafted `0229`, renumbered to `0236` on merging `main` `60de8c2` (0229–0235 claimed by open branches); next free `0237`.

## Claim: 0242–0243 (Fleet & Equipment Portfolio asset core, 2026-10-03)

The asset core (`claude/fleet-equipment-portfolio-design-3d13d5`) was drafted as `0220`, moved to `0221`/`0222`
when `claude/eld-compliance-intelligence-ramlrd` took `0220`, and to `0237`/`0238` on merging `main` `2864723`,
which had taken `0221`/`0222` (mechanic portal CP2). It moves once more on merging `main` `d93eb13`: the
marketplace branches (`claude/leaseos-marketplace-bidding-h3stdw`, `claude/marketplace-main-reconcile`) took
`0237`–`0240` and `claude/safety-compliance-program-builder-2qnty0` holds `0241`, none of them merged yet. Rather
than race them, this branch takes `0242` and `0243`, the first two numbers free on `main` and on every remote
branch at the scan. No environment applied the asset-core migrations under an earlier number. The foundation's
`0199`–`0201` are main's; this branch carries them unchanged from main.

| Number | Migration file | Branch | PR | Base (merge-base with main) | Status | Collision | Intended resolution |
|---|---|---|---|---|---|---|---|
| 0242 | `0242_fleet_asset_identity.sql` | `claude/fleet-equipment-portfolio-design-3d13d5` | none yet | `d93eb13` | gated | none | keeps 0242 |
| 0243 | `0243_fleet_component_guards.sql` | `claude/fleet-equipment-portfolio-design-3d13d5` | none yet | `d93eb13` | gated | none | keeps 0243 |

**Next free number after this: `0244`** (re-check with the scan before committing).

* **2026-10-03 (Fleet asset core)**: `0221`/`0222` → `0237`/`0238` on merging `main` `2864723`; then → `0242`/`0243`
  on merging `main` `d93eb13` (0237–0241 held by open branches); next free `0244`.
* **2026-10-03 (Marketplace renumber, second move, PR #109)**: `main` took `0236` for the compliance-document
  recorder (#135) while the marketplace branch held `0233`–`0236` unmerged, and `0233`–`0235` are now also claimed
  by other open branches (billing/AR, external source registry and the safety event chain at `0233`; payroll at
  `0234` and `0235`). As the later, unmerged claimant the marketplace branch moved all four again, unchanged, to
  `0237`–`0240`, the first contiguous numbers free on `main` and every remote ref. Next free after it: `0241`.

## State at the safety program security follow-up merge (2026-10-03, `main` = `5283a8e`, PR #140)

`main` migration head: **`0241_safety_program_event_chain_unique.sql`** (212 migrations). It is applied by name,
so slots below it that are still empty stay usable for the branches that hold them: `0234`–`0235` (payroll P4),
`0237`–`0240` (the marketplace branches, PR #109). At the post-merge scan of `main` and all 144 remote branches,
`claude/fleet-equipment-portfolio-design-3d13d5` holds `0242`–`0243` and nothing holds a higher slot.

**Next free number for new work: `0244`** (re-check with the scan before committing).

* **2026-10-03 (PR #140 merged)**: `0241` merged to `main` as `5283a8e`; next free `0244`.

## Claim: 0245 (Client Services Portal merge, 2026-10-04)

| Number | Migration file | Branch | PR | Base (merge-base with main) | Status | Collision | Intended resolution |
|---|---|---|---|---|---|---|---|
| 0245 | `0245_client_services_portal.sql` | `claude/client-portal-job-tracking-zqmejc` | #103 | `6f52b57` | merging `main` | with `main`'s own `0175_session_families.sql` | **renumbered 0175 → 0245** at this branch's merge of `main` |

Drafted as `0175` on 2026-09-24, the first number free on `main` and on every open branch at that time (see
the Checkpoint 0 survey above). By the time this branch merged `main` (`251f758`, after PR #140 and #109),
`main` itself had taken `0175` for `sessionFamilies` (S1-A), so the drafted number collided with `main`
directly rather than with another open branch. A fresh scan of `main` and all 150 other remote branches at
merge time found the highest number held anywhere to be `0244` (`claude/document-control-g-disposal`); under
the rule of thumb, as the later, unmerged claimant on the contested number, this branch moves to `0245`, the
first slot free everywhere. The migration creates only new tables and adds columns to tables no other
migration in this range touches, so the renumbering changes no DDL order. Every in-code comment tagging this
checkpoint's work (`0175 — ...`) was updated to `0245` in the same commit; nothing on `main` referencing its
own `0175` (`sessionFamilies`, B23.2) was touched.

**Next free number for new work: `0246`** (re-check with the scan before committing).

## Change log (continued)

* **2026-10-04 (Client Services Portal merge)**: `0175_client_services_portal.sql` renumbered `0245` on
  merging `main` (`251f758`); `main`'s own `0175_session_families.sql` kept its number. Next free `0246`.

## Claim: 0244 (Document Control G, manual slice, 2026-10-04; merged with main 2026-10-08)

| Number | Migration file | Branch | PR | Base (merge-base with main) | Status | Collision | Intended resolution |
|---|---|---|---|---|---|---|---|
| 0244 | `0244_disposal_ticket_verification.sql` | `claude/document-control-g-disposal` | [#162](https://github.com/dylanmark218-dot/leaseos-2/pull/162), merged `73410b0` | `origin/main` at the 2026-10-08 merge | gated green (full `ci-gate.sh`: migrations, parity 512/512, typecheck, census, 8633/8637 tests — the one unrelated failure is a pre-existing, date-triggered insurance-renewal fixture in `server/surfaces.test.ts`, reproduced identically on untouched `origin/main`; production build) | none | keeps 0244 |

Three nullable columns on `disposalTickets` (`verifiedByUserId`, `verifiedAt`, `verificationNote`): who verified a
disposal record against the facility's paper, and when. Claimed 2026-10-04 when `main`'s head was `0241` and the fleet
branches held `0242`–`0243`. The Client Services Portal then took `0245` *because* this branch held `0244` (recorded
above), so `0244` now sits below `main`'s head and applies by name, as `0213` does. The adopted branch's equivalent
(`0183_document_control_disposal.sql` on `claude/document-control-architecture-jlffzk`) was never merged or applied.
At the 2026-10-08 scan of `main` and all 163 remote branches the highest slot held anywhere is `0246`
(`claude/relaxed-carson-qfcopf`, `claude/leaseos-sign-attest-design-5993ar`).

**Next free number for new work: `0247`** (re-check with the scan before committing).

* **2026-10-08 (Integration Checkpoint 2, merge of `main` `92890fd`)**: the source-profile migrations, drafted as
  `0247`–`0248`, moved unchanged apart from their headers to `0250`–`0251` (see "Claim: 0250–0251" above): `main`
  took `0247` (billing), and open branches hold `0248` (`claude/axle-rule-entry-t3`) and `0249`
  (`claude/leaseos-platform-architecture-uyd8gs`). The `0247` pointer just above is superseded.
  **Next free number for new work: `0252`** (re-check with the scan before committing).

## AIL-1A and AIL-1B renumbered to `0252`–`0253` (2026-10-08, `main` = `1e68233`, `claude/relaxed-carson-qfcopf`, #91)

| Number | Migration file | Was | Branch | PR | Status | Collision | Resolution |
|---|---|---|---|---|---|---|---|
| 0252 | `0252_assistant_proposal_tenancy.sql` | `0185` → `0210` → `0245` (→ `0247`, `0249`, never pushed) | `claude/relaxed-carson-qfcopf` | #91 | gated | `0245` is `main`'s Client Services Portal (#103); `0247` is `main`'s billing (#152); `0249` is `claude/leaseos-platform-architecture-uyd8gs` | moved |
| 0253 | `0253_organization_knowledge_entries.sql` | `0214` → `0246` (→ `0248`, `0250`, never pushed) | `claude/relaxed-carson-qfcopf` | #91 | gated | `0246` is `claude/leaseos-sign-attest-design-5993ar`; `0248` is `claude/axle-rule-entry-t3` (T3); `0250` is `main`'s source profiles | moved |

At the 2026-10-04 merge (`main` = `251f758`) these two took `0245` and `0246`, the first numbers free everywhere at
that scan (`main` held `0210` and `0214`). Neither reached `main`. By 2026-10-08 `main` had taken `0245` for the Client
Services Portal, and the sign & attest branch held `0245`–`0246`, so this branch, the unmerged claimant, moved again.
It moved three times that day; only the last was pushed.

1. **`0247`/`0248`, on merging `main` `d70ec1b`.** A scan at about 08:40 UTC found nothing at or above `0247`, and
   the branch reported the pair as free. At 08:47 UTC `claude/leaseos-billing-invoicing-ar` moved its billing
   migration `0245` → `0247` (`a62aed8`, #152). The owner caught the collision before anything was pushed.
2. **`0249`/`0250`, on merging `main` `73410b0`.** A rescan at 08:59 UTC (320 refs) found nothing at or above `0248`.
   `0248` was T3's planned number, so the branch took `0249` and `0250`. By 09:28 UTC (324 refs) T3 had pushed
   `0248_rule_proposals`, and `0249`/`0250` were still free. The full gate passed on that tree (`0acb690`).
3. **`0252`/`0253`, on merging `main` `1e68233`.** The pre-push rescan at 16:16 UTC (337 refs) found `0249` held by
   `claude/leaseos-platform-architecture-uyd8gs` (`0249_field_device_macos_platform`). It also found `0250`–`0251` on
   `main` (Integration Checkpoint 2's source profiles, which had moved there for the same reasons) and `0247` on
   `main` (billing). Nothing was at or above `0252`, so this branch took `0252` and `0253`.

They stay in order (AIL-1B's table follows AIL-1A's column). Both files' SQL is unchanged; only their headers record
the moves. Every in-code comment naming this branch's slots was updated in the same commit, and nothing naming another
checkpoint's slot was touched.

**Rule this branch follows:** a number is not claimed until it is on the remote. The scan runs again immediately
before the push, not only when the number is chosen. Step 3 above is that rule catching a collision that a gated,
ready-to-push tree would otherwise have carried. If the pre-push scan finds `0252` or `0253` taken, the branch
renumbers and re-gates before pushing.

**Next free number for new work: `0254`.** Re-check with the scan immediately before pushing.

## Claim: 0257 (Work Calendar, Task & Reminder Engine, 2026-10-08, `main` = `8a500c1`, `claude/work-calendar-task-engine-0mtjyk`)

Drafted as `0170` when that was the first number free everywhere; moved to `0247` on merging `main` `8964e96`
(head `0245`, with `0246` held by two open branches). Never applied to a shared environment. By the merge with
`main` `8a500c1`, `main` held `0247` itself (billing, v23.32) and its head was `0253`. Scan over `origin/main`
and all 169 remote refs before the merge commit, and over 167 and then 168 refs again before pushing (each pre-push
re-scan found a slot newly claimed while the merge was being gated):

| Number | Migration file | Holder | Status | Resolution |
|---|---|---|---|---|
| 0247, 0250–0253 | (on `main`) | `main` | merged | main keeps them |
| 0254 | `0254_records_file_manager_indexes.sql` | `claude/leaseos-records-file-manager-bqgyjk` | open | keeps it |
| 0255 | `0255_analytics_report_runs.sql` | `claude/leaseos-analytics-reporting-ko9ylj` | open | keeps it (claimed while this merge was being gated; the pre-push re-scan caught it) |
| 0256 | `0256_marketplace_conversations.sql` | `claude/leaseos-marketplace-bidding-h3stdw` | open | keeps it (claimed while this merge was being gated; the second pre-push re-scan caught it) |
| **0257** | **`0257_work_calendar_tasks_reminders.sql`** | **`claude/work-calendar-task-engine-0mtjyk`** | **claiming** | **keeps 0257** (moved from 0247, briefly 0255 and 0256 before pushing; contents unchanged apart from the header) |

No ref held anything at or above `0257` at that 2026-10-08 re-scan. The file creates only this subsystem's ten tables.

**Re-scan on merging `main` `9d81c0fc` (2026-12-14).** `0257` still does not collide with `main` (`main`'s migration head is `0253_organization_knowledge_entries.sql`), so this branch keeps `0257` and does not renumber it. The same scan of `origin/main` and every remote branch found `0258_sign_attest_layouts.sql` and `0259_sign_attest_layout_guards.sql` on `claude/leaseos-sign-attest-design-5993ar`. `0254`–`0256` are unchanged from the table above.

**Next free number for new work: `0260`.** Re-check with the scan immediately before pushing.

## State at the Safety & Compliance closeout (2026-10-08, `main` = `8a500c1`, after PRs #176 and #177)

`main` migration head: **`0253_organization_knowledge_entries.sql`** (229 migrations). Neither closeout PR added a
migration. At the post-merge scan of `main` and all 165 remote branches, `claude/leaseos-records-file-manager-bqgyjk`
holds `0254` and no branch holds a higher slot.

**Next free number for new work at that historical snapshot: `0255`** (re-check with the scan immediately before pushing).
