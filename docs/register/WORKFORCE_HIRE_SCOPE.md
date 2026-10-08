# Workforce hire scope — checkpoint

> **Status: closed on `claude/workforce-hire-scope`.** The finding below was committed first,
> before any test or code (from `main` @ `a16ff20`). Then came the RED test (`888fbf0`) and the fix.
> See [Result](#result). The analysis is kept as the record of what was found.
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

## Result

`applicantDecide` now checks `userInScope(input.userId, actingScopeFor(caller))` right after the
input check, before the plan lookup and before anything is written. A person who is not the hiring
organization's is `NOT_FOUND "User N not found"`, the same answer the router's other twelve
procedures give.

**Tests.** Three cases in `server/tenantScopeWorkforce.db.test.ts`:
- Another organization's member: on `main` the hire succeeded and wrote a plan for them; now
  `NOT_FOUND`, with no plan and no operator record written. Their own employer can still onboard
  them.
- A plan held in another organization: on `main` the answer was `CONFLICT` "This user already has
  an onboarding plan"; now `NOT_FOUND`, so nothing is revealed.
- Control: the hiring organization's own member is hired (passes before and after).

Removing the one added line is exactly `main`, where the first two cases fail. The existing hire
tests (`workforce.test.ts`, single tenant; `operatorIdentityScope.db.test.ts`, OPID-4) already hire
a person of the hiring organization and pass unchanged.
