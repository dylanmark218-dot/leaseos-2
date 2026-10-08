# Workforce hire scope — checkpoint

> **Status: open.** This is the finding, recorded before any implementation, on its own branch
> (`claude/workforce-hire-scope`, from `main` @ `a16ff20`). The order after this is a RED test,
> then the smallest change, then the gate. Nothing here changes code.
>
> It is the second "still open" item of [OPERATOR_IDENTITY_SCOPE_HARDENING.md](OPERATOR_IDENTITY_SCOPE_HARDENING.md).

## The finding

`workforce.applicantDecide` (`server/workforceRouter.ts`) finds the applicant in the caller's acting
organization. When the decision is `hired`, it takes `userId` straight from the input and never asks
whether that person belongs to the hiring organization. Twelve other procedures in the same router
take a person, or a record keyed to one, and every one checks it first with
`userInScope(userId, actingScopeFor(caller))`. A miss is `NOT_FOUND "User N not found"`.
`applicantDecide` is the only one that does not.

With any user id, a hire in organization A:

1. **Creates an onboarding plan for a person A does not employ.** `onboardingPlans.userId` is
   `UNIQUE` across every organization, so the person's real employer can no longer open a plan for
   them (`CONFLICT`). That is a cross-tenant write and a denial of service against the other
   organization.
2. **Creates an operator record for them, owned by A** (when the role is a driver).
3. **Reveals whether that person already has a plan anywhere.** The `CONFLICT` "This user already
   has an onboarding plan" answers for every organization, so a user id can be probed.

`userInScope` already states the rule: an active member of the organization, or, for the historical
single tenant, a person with no active membership anywhere.

## What the fix will do

- **RED first.** A database test through `appRouter.createCaller`. HR in organization A hires a
  user who is an active member of organization B only. The test expects `NOT_FOUND`, no onboarding
  plan, and no operator record. A second case covers a plan held in B: hiring someone who is not A's
  member must not reveal that plan through `CONFLICT`.
- **Fix.** The same check the router's other procedures use, placed before the plan lookup:
  `userInScope(input.userId, scope)` or `NOT_FOUND "User N not found"`.
- Typecheck, the full gate (`scripts/ci-gate.sh`), mutation check, `LEASEOS_CURRENT_STATE.md`
  regenerated, and this document updated to what was closed.

## Out of scope

- **One plan per person, ever.** `onboardingPlans.userId` is unique across organizations. Even after
  this fix, a person who joins organization A after an onboarding plan at organization B cannot be
  onboarded at A. Fixing that needs a migration (unique per organization, not global) and an owner
  decision on what a plan belongs to. Recorded here, not done here.
- The applicant's own membership: hiring does not create an `organizationMemberships` row. The
  person must already be a member, as for every other workforce procedure.
