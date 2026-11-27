# Safety & Compliance closeout baseline (frozen)

**Frozen at:** `origin/main` **`8a500c1`** (`8a500c11889ca4ea4cefef82731524f28782d5cf`), the merge of PR #177.
Its first parent is `ec0e40f` (the #176 merge), and it carries `d103bac`. This document is a snapshot of that
state and is not updated as `main` moves on; a later change gets its own checkpoint.

## What closed the Safety & Compliance security follow-up

| PR | Merge | What it did |
|---|---|---|
| #145 | `1f24b16` | Documentation only: froze the #140 security state (`SAFETY_PROGRAM_SECURITY_FOLLOWUP_POST_MERGE.md`). |
| #154 | `fb3312e` | Test only: `integrationGateway.test.ts` asserts on its own webhook delivery. It had been picking up another suite's pending `test.event` from the shared outbox and failed 2 of 3 full gate runs. |
| #176 | `ec0e40f` | `fix(auth)`: the shared library's writers (`referenceUpsert`, `referenceVerify`, `syncCatalog`, `syncContent`) moved from the Safety Program's own "not in an organization" check to #61's canonical platform authority (`platformOrOrganizationProcedure`: `users.role = "admin"` from the users row; the domain permission only while zero organizations exist). The F1.3 guard pins the four procedures and the global tables `safetyProgramModules`, `policyTemplates` and `regulatoryReferences`. |
| #177 | `8a500c1` | `fix(security)`: training requirements are read per scope. `scopeKey "platform"` is the historical single tenant (0228: `COALESCE(orgRef, 'platform')`), and every organization had been listing its requirements and enforcing them in its own training matrix. |

No closeout PR changed the schema or added a migration.

## Recorded state

| Measure | Value |
|---|---|
| Release | v23.32 |
| Migration head | `0253_organization_knowledge_entries.sql` (229 migrations; slots 0016/0017 reserved and absent) |
| Tables | 521 declared, 521 created by migrations (parity) |
| Test suite (gate stage 6) | 9,151 passed, 3 skipped, 8 todo (9,162) in 584 files |
| Fixture isolation (gate stage 6b) | 67 passed in 4 files |
| Test files / `it(` cases (gate stage 8 metrics) | 584 / 8,030 |
| Test-file type errors | 0 (pinned ceiling 0) |
| Procedures | `roleProcedure` 1,044; `platformOrOrganizationProcedure` 6; `externalProcedure` 50; `integrationProcedure` 2; `trackingProcedure` 11; bare `protectedProcedure` 0 |
| Permissions | 483; sensitive (fail-closed) 204; universal (self-scoped) 24 |
| Gate | `scripts/ci-gate.sh` PASS on `d103bac`, whose tree is identical to `8a500c1` (`48aecf5`); `CI / test` green on every merged head |
| Dependency audit | `pnpm audit --audit-level high`: 0 high, 0 critical |
| Next free migration slot | **`0255`** (`0254` held by `claude/leaseos-records-file-manager-bqgyjk`; scan of all 165 remote branches) |

## Security boundary status

Every #140 boundary holds, unchanged by the closeout:
- training-matrix workers;
- policy owner and corrective-action assignee;
- customer account and evidence ids;
- overlay references;
- event-ledger visibility;
- the single-tenant workforce and COR rules;
- one audit chain under concurrency (`0241`).

The closeout adds:

| Boundary | Status | Enforced by | Regression |
|---|---|---|---|
| Shared library writes (references, catalog, content) | Platform authority only. A company administrator, an ordinary user, another tenant, an unaffiliated user and a session claiming admin are all refused; every organization still reads. | `platformOrOrganizationProcedure` + `assertGovernedTarget`; F1.3 guard | `safetyProgram.db.test.ts` (authority matrix), `platformBootstrap.db.test.ts` (zero-organization bootstrap, isolated database), `financeScopeCoverage.test.ts` |
| Training requirements | Each scope reads and is held to its own | `eq(scopeKey, own)` in `trainingRequirementList` and `trainingMatrixCompute` | `safetyProgram.db.test.ts` (single tenant / A / B) |

Mutation proofs:
- Putting `referenceUpsert` back on a plain `roleProcedure` fails 6 tests across 3 files.
- Restoring the shared `"platform"` read fails the training-requirement case.

No Safety & Compliance security item is known to be open at this baseline.
