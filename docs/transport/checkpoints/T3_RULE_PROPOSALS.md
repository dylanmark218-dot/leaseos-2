# T3 — Rule proposals: a person-verified path into the rule ledger

**Status:** implemented on `claude/axle-rule-entry-t3`. Not merged, no PR opened.

| | |
|---|---|
| Base | `main` @ `d70ec1b` (merge of #161). T2 is already on `main` (#111, `10eadc48`). Gated untouched first, from a fresh database: **PASS**, 555/555 files, 8619 passed / 3 skipped, 512 tables |
| Owner rulings | **T3-D1**, a narrow carve-out under D-01, recorded in `docs/compliance/unified-compliance-engine-design.md` §23. Role mapping as proposed. Rules are **org-scoped** |
| Migration | **`0248_rule_proposals.sql`**. Scan of `main` (head `0245`) and all 158 remote branches on 2026-10-08: `0245`–`0247` held, nothing above. Claim recorded in `docs/architecture/MIGRATION_COLLISION_REGISTER.md`. `0210` and `0247` were both taken |
| Runtime | Node **22.23.3** (`.nvmrc`), tz **2026c** · **MariaDB 10.11.14** |
| Gate | The commit that adds this record (see *Gate result*) |

The route-legality design this feeds is in [`../COMMERCIAL_ROUTE_LEGALITY.md`](../COMMERCIAL_ROUTE_LEGALITY.md).

## Why it exists

T2 made a percentage road ban a fraction of a verified legal axle allowance read from the rule ledger.
Nothing could put such a rule there except direct code. `promoteRule` takes the proposer and both
verifiers in one call, so used directly it can only be fed by a script that claims to speak for three
people. That is an impersonation path, and it was rejected. In production, therefore, every road ban
read UNKNOWN.

## What was built

**Storage (0248).** Two tables, both append-only, enforced by database triggers. Neither table is
specific to axle rules.

| Table | Holds | Never |
|---|---|---|
| `ruleProposals` | One immutable row per proposed revision, with a `contentHash` over everything the verifiers check. Widths match `hosRuleLimitHistory` | updated or deleted |
| `ruleProposalEvents` | One row per step: approved, rejected or promoted (withdrawn is reserved). Each repeats the proposal's `contentHash` | updated or deleted |

**Module.** `server/ruleProposals.ts` follows C1b-2b's model (`requirementVerification.ts`):

- **Propose.** The server derives:
  - the rule ref, `<CA-XX>@<proposer's org>`, through `axleRuleRef`, the same function the route reader uses;
  - the domain (`route`) and the dispatch effect (`BLOCK`);
  - the canonical payload, `{ groups: { single?, tandem?, tridem? }, unit: "kg" }`.
- **Refused at proposal:**
  - any family except `axle_load_limit`;
  - no allowances, or an allowance that isn't a positive whole number of kilograms;
  - a jurisdiction a road ban cannot name;
  - a citation not on a recognized authority's domain;
  - an authority level that cannot block dispatch.
- **Verify.** The number of verifiers comes from the ledger's own `requiresSecondVerifier`, so a
  law-backed BLOCK rule needs two.
  - Proposer ≠ verifier, and the second verifier is a third person.
  - Steps are taken in order, and a rejection resets the pending approvals.
  - Once promoted, every further approval is refused.
  - The org's `sourceVerificationPolicies` row can close the citation route, as it does for requirements.
- **Promote.** The completing approval calls `promoteRule` in the same transaction as its events.
  - The proposal row is locked, so two verifiers finishing at once cannot both promote.
  - A ledger refusal writes nothing, not even the approval.
- **AI is never a verifier.** Every step is a person's request, and the ledger refuses an id that is not
  a person.

**Procedures** (compliance router):

| Procedure | Permission | Held by |
|---|---|---|
| `compliance.ruleProposalCreate` | **new** `compliance.rule.propose` | safety, legal, controller |
| `compliance.ruleProposalVerify` | `compliance.requirement.verify` (sensitive) | safety, management, legal, controller |
| `compliance.ruleProposalSecondApprove` | `compliance.requirement.second_approve` (sensitive) | management, legal, controller |
| `compliance.ruleProposalProvenance` | `compliance.passport.read` (as `requirementProvenance`) | — |

Each procedure is stamped with the caller's acting org from server scope. Another org's proposal is
"not found".

**Reader (org-scoped, owner choice).** `routeLegality.resolveRoadBan` looks the rule up under the unit's
own org (`unitOrgRef`, read from `coreRecordOwnership`, or `default`), and the approval fingerprint's
`legalRules` dependency does the same. The `default` tenant also reads a bare `CA-XX` row; only direct
code could write one. Single-tenant fingerprints are unchanged: the hash records which promotion was used,
not the ref string.

## Tests: red before, green after

`server/ruleProposals.db.test.ts`, on MariaDB through the real procedures. Band `948_000_000`.

| Run | Result |
|---|---|
| Before the module (migration applied, no procedures) | **15 failed**, 2 passed (the precondition, and the family rule-out, which threw only because the procedure was absent) |
| After | **18 passed** |

The 18 cover:

1. Proposing:
   - the server derives the rule ref from jurisdiction and org;
   - caller-supplied `ruleRef` and `orgRef` are ignored;
   - families other than `axle_load_limit` are refused;
   - a payload with no or invalid allowances is refused;
   - an unresolvable jurisdiction is refused;
   - a citation off the recognized domains is refused;
   - a role without `compliance.rule.propose` is refused.
2. Promotion on the second independent approval: the ledger row names the proposer, the verifier and
   the second verifier, and all three events carry the proposal's content hash.
3. Separation of duties:
   - no self-verification;
   - no one person gives both approvals;
   - steps are taken in order;
   - safety cannot second-approve.
4. A rejection resets the approvals. Approval is refused after promotion. The org policy
   `SOURCE_DOCUMENT_REQUIRED` closes citation verification and records nothing.
5. Tenancy:
   - another org cannot read, verify or second-approve;
   - **a promoted rule resolves org A's 75% ban (14,000 kg tandem > 12,750 kg → FAIL), while the same ban
     for org B stays UNKNOWN and names `CA-XX@<B>`.**
6. The database rejects UPDATE and DELETE on both tables.

Census pins moved for the 4 procedures: `crossLayerIntegrity` 1067 → 1071, and the operational surface
968 → 972 in two suites. `financeScopeCoverage` classifies the four as `organization_registry`. The
procedure inventory was regenerated, and `migrationSlots` head moved to `0248`. Related suites: 113 files.
All passed except one pre-existing problem, noted below.

## Found, not caused, by T3

`server/compliancePassport.test.ts` ("stays UNKNOWN on seeds, becomes READY only when …") fails on its
**own second run** against the same database ('review' where 'unknown' is expected): it leaves state
behind. Run once on a fresh database it passes, including straight after this checkpoint's suite. The
gate always runs on a fresh database, so CI is unaffected. It deserves its own fix and is not touched here.

## Gate result

Command: `DATABASE_URL=mysql://root@127.0.0.1:3306/<fresh db> bash scripts/ci-gate.sh`, run with the
pinned Node. The full gate is run on the commit that adds this record, and its result is reported with the
push. This record is not amended afterwards, so the gated SHA is the final SHA.

## Limitations

1. **Citation level only.** Binding a rule proposal to an admitted source document (the requirement
   path's `SOURCE_DOCUMENT_VERIFIED`) is not built. An org that requires source documents for route rules
   has no way to verify one yet, and is told so.
2. **No withdrawal or revocation procedure.** A wrong pending proposal can be rejected. A promoted rule is
   corrected by a new proposal, which the ledger records as a revision, optionally with
   `correctsPromotionRef`. `withdrawn` is reserved in the event enum, with no permission granted for it.
3. **No UI.** The four procedures exist, and no screen calls them yet.
4. **Each org verifies its own rules.** Alberta's law is the same for every carrier, and each org that
   wants bans resolved promotes it separately. That was the owner's choice; a shared, platform-maintained
   rule set would need its own ruling.
5. **No rule is loaded.** Bans stay UNKNOWN until an org's people promote a rule.
