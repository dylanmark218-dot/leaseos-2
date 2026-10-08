# SEC-2 — Session lifecycle and revocation: survey and implementation plan

**Status: PLAN — awaiting owner review. No SEC-2 code has been written.**

- Base: `main` at `a16ff20` (2026-10-08), which contains SEC-1 (`daf3ec6`, see
  `docs/security/LEASEOS_SECURITY_SEC-1_CHECKPOINT.md`).
- Program row: `docs/security/LEASEOS_SECURITY_PROGRAM.md` SEC-2. It closes V1, part of V5, and the
  session half of V18.
- Design: `docs/superpowers/specs/2026-09-23-leaseos-zero-trust-security-design.md` §4. §4 was written
  before S1 landed and is amended by §3 below.

The rule this plan follows is the one SEC-1 followed: **survey the current main first; it is
authoritative; build on what exists, never beside it.**

---

## 1. What main already has (S1, landed after the security baseline was written)

S1 replaced the one-year stateless JWT. The baseline's V1 description ("one-year bearer JWT with no
server-side revocation") is **no longer accurate** and is superseded by this section.

| Capability | State on `a16ff20` | Where |
|---|---|---|
| Server-side session record | IMPLEMENTED — `sessionFamilies`, one row per login | `drizzle/0175_session_families.sql`; `drizzle/schema.ts` `sessionFamilies` |
| Short access credential | IMPLEMENTED — HS256 JWT, 15 min (`ACCESS_TOKEN_TTL_MS`), claims `openId, appId, name, exp` | `server/_core/sessionFamily.ts:34`; `server/_core/sdk.ts:186` |
| Refresh credential | IMPLEMENTED — `familyRef.verifier` in an httpOnly cookie; only the SHA-256 of the verifier is stored | `server/sessionFamilyService.ts`; `server/_core/cookies.ts:78` |
| Absolute lifetime | IMPLEMENTED — 30 days from login, never extended by rotation | `sessionFamily.ts:40`; tests SR-T5, `sessionFamily.db` |
| Rotation and reuse detection | IMPLEMENTED for sequential use; **not atomic** (§2, G1) | `sessionFamilyService.ts` `redeemRefresh` |
| Surface (`appId`) binding | IMPLEMENTED on access and refresh | `sdk.ts` `verifySession`; `routers.ts` `expectedFamilyApp` |
| Logout revokes the family | IMPLEMENTED — **without an origin check** (§2, G6) | `routers.ts` `auth.logout` |
| Revoke all (self) | IMPLEMENTED server-side; **no client caller** | `routers.ts` `auth.revokeAll` |
| Cross-site refresh / revoke-all refused | IMPLEMENTED (`isTrustedOrigin`) | `routers.ts` `auth.refresh`, `auth.revokeAll` |
| Pre-S1 year-long tokens | IMPLEMENTED retirement; the grace window closed 2026-10-01 | `shared/const.ts:29`; `sessionFamily.ts` `assessLegacyAccess` |
| Browser refresh | IMPLEMENTED — single-flight **per tab**, retry once | `client/src/lib/sessionRefresh.ts:93` |
| Assurance recorded | IMPLEMENTED as data (`authAssurance`, `mfaCompletedAt`); nothing enforces it yet | schema; SR-T10 |
| Test coverage | 15 session test files, including SR-T1..T12 and C1..F3b | `server/session*.test.ts`, `server/_core/session*.test.ts` |

## 2. Gaps on current main (the work SEC-2 actually has)

Each gap was checked against `a16ff20`. G1 was reproduced.

### G1 — Refresh rotation is not atomic (High)

`redeemRefresh` reads the row, decides, then writes the next hash, with no condition on the hash
it read. A probe run against a real MariaDB on 2026-10-08 redeemed one verifier twice concurrently
in 20 trials, and **both redemptions succeeded in all 20** (`ok/ok`).

The probe was throwaway and not committed; task 1's RED test is its permanent form. Two
consequences:

- **Security.** A thief who races the user is never detected. Each side gets a valid successor, and
  the last write decides whose survives. Reuse detection is the reason rotation exists, and it only
  works when use is sequential.
- **Reliability.** Two tabs whose access tokens expire together each send the shared cookie. The
  client's single-flight is per tab (`sessionRefresh.ts:93`), so both refreshes reach the server.
  The cookie jar keeps whichever `Set-Cookie` arrived last, the database keeps whichever write landed
  last, and when they differ the next refresh is "reuse". The family is then killed and the user is
  signed out.

### G2 — The access token is not bound to its family (High)

The JWT carries no family reference (`sdk.ts:186-211`), and `authenticateRequest` never consults
`sessionFamilies`. As a result:

- revocation of any kind — logout, revoke-all, reuse detection — leaves every outstanding access
  token valid for up to 15 minutes;
- nothing can say which session made a request, so audit rows cannot carry a session id (V18).

S1 accepted the 15-minute window to keep the hot path free of database work. But
`authenticateRequest` already makes two database calls per request (`getUserByOpenId`, then an
`upsertUser` write, `sdk.ts:301-361`). One indexed lookup by `familyRef` does not change that
picture.

### G3 — No idle timeout (Medium)

There is only the 30-day absolute ceiling, so a laptop left signed in stays signed in for 30 days.
`lastUsedAt` is already written on every rotation and never read.

### G4 — Revocation triggers are missing (Medium)

The `revokeReason` enum names `device_revoked`, `credential_change`, `admin` and `expired`, but **no
code writes any of them**. Only `logout`, `revoked_all` and `reuse_detected` occur.

- `device.revoke` (`deviceRouter.ts:110-127`) does not touch sessions, even when `keyCompromised` is
  true.
- `workforce.offboardingRevokeAccess` (`workforceRouter.ts:316-338`) revokes this organization's
  grants and the user's devices, and leaves sessions alone. See D4: since B23.1 that is partly
  *correct*.
- There is no way for anyone but the session's holder to end a session: no admin or security-officer
  revoke.

### G5 — No session inventory (Medium)

A user cannot see their sessions or end one other than the current one. The `userAgentHash`,
`ipHash` and `deviceRef` columns exist, but `createSessionFamily`'s only caller
(`browserSession.ts:38`) never fills them. The inventory **UI** is the owner's next-but-one tranche;
SEC-2 delivers the server procedures it will call.

### G6 — Logout has no origin check (Low)

`auth.logout` is the only credential procedure without `isTrustedOrigin`. Any site can sign a user
out, because the cookies are `SameSite=None`. That is nuisance-grade, but it is also the one
inconsistency in the credential procedures, so it is fixed here.

### G7 — Session events are not audited (Medium; part of V18)

- Login is audited (`oauth.ts:67`) and logout is audited.
- Refresh failures, **reuse detection** and revoke-all are not.
- Reuse detection is the strongest theft signal the system produces, and it currently leaves only a
  `revokeReason` on a row nobody reads.

### G8 — A login that fails to open its family still succeeds (Low today, High after G2)

`issueBrowserSession` catches a failure of `createSessionFamily` and issues the access token anyway
(`browserSession.ts:36-42`). Today that costs one re-login after 15 minutes. Once G2 binds access to
a family, a family-less token is unusable, so the failure must be loud and the login must fail.

### Out of SEC-2 (recorded, not planned here)

| Item | Belongs to |
|---|---|
| The sessionStorage Bearer mirror (`client/src/main.tsx:87-104`; `sdk.ts:312`) — still live, OD-S5 open | **D6**: decided here, implemented here only if the owner removes it |
| `SameSite=None` on the session cookies | tied to D6: it exists for the same embedded-preview path |
| No account status (disable or suspend) on `users` | SEC-5 (membership lifecycle) |
| Step-up enforcement against `authAssurance` | owner's chain: privileged elevation (program SEC-4) |
| Passkeys, staff MFA, recovery | owner's chain: next after SEC-2 (program SEC-14) |
| Portal bearer tokens (90 d) and TOTP hardening | program SEC-14 |
| The per-request `upsertUser` write | performance, not security; noted only because G2's cost argument depends on it |

## 3. Amendments to design §4 (the design predates S1)

| Design §4 said | Amended to | Why |
|---|---|---|
| New `sessions` table | **Extend `sessionFamilies`** | It exists, is tested, and holds the hashes the design wanted. A second table would split the truth |
| Cookie carries an opaque session ref, or a JWT whose `jti` is the ref | JWT gains `sid` = `familyRef`; `authenticateRequest` checks the row | Keeps S1's token shape, cookie transport and refresh flow |
| Offboarding calls revoke-all | **D4** — not unconditionally | B23.1 made offboarding end employment *in one organization*. Grants there are already revoked, and `roleProcedure` re-reads grants on every request, so authority in that organization ends immediately. Revoking the identity's sessions would also cut the person off from their other employers |
| Absolute 12 h office / 7 d field; idle 30 min / 12 h | **D1 / D2** — values are the owner's | Main runs 30 d absolute today; shortening it is a product change |

## 4. Owner decisions needed before implementation

The mechanism does not depend on these answers; only constants and the trigger rules do. Each has a
recommendation.

| # | Decision | Recommendation |
|---|---|---|
| **D1** | Idle timeout value(s) | 12 h for every session in the first cut. A per-role or per-client split (office versus field) can come later as a policy function, without changing the mechanism. 30 minutes would sign out office users over lunch, which drives them to work around it |
| **D2** | Keep the 30-day absolute lifetime? | Keep 30 days now. Revisit once passkeys make re-login cheap |
| **D3** | Benign-race grace window for a just-rotated verifier (G1) | 30 seconds. Presenting the immediately previous verifier inside the window answers "superseded, retry" and **does not rotate or kill**. Outside the window it is reuse, and the family dies. This is the standard reuse-interval pattern; it bounds a racing thief to the window plus one access lifetime |
| **D4** | Offboarding and sessions | Revoke all the person's sessions **only when the offboarding leaves them with no live grant in any organization**. Otherwise leave sessions alone: grants already ended this organization's access |
| **D5** | Who may end another person's sessions | A new sensitive permission `security.sessionRevoke`, held by the security officer and the organization admin. Two branches: (a) the target holds grants only in the caller's organization → allowed; (b) the target also holds grants elsewhere → NOT_FOUND-style refusal, and platform admin only |
| **D6** | Bearer header and sessionStorage mirror (OD-S5) | Refuse `Authorization: Bearer` when `NODE_ENV=production`, behind an explicit non-production opt-in flag, as design §4 says. Needs confirmation that the hosted preview does not depend on it in production |
| **D7** | `device.revoke` and sessions | Revoke all the user's sessions **when `keyCompromised` is true** (treat it as a compromise). An ordinary retirement of a device leaves sessions alone, because browser sessions are not bound to field devices |

## 5. Implementation tasks (TDD; each RED before GREEN)

Conventions, as in SEC-1:
- Each new database test file gets its own id band in `server/testIdBands.test.ts`.
- Procedure-count pins are re-derived from source, never edited by hand.
- `LEASEOS_CURRENT_STATE.md` is regenerated, not edited.
- One migration, taking the next free slot in `docs/architecture/MIGRATION_COLLISION_REGISTER.md`
  at implementation time (main's highest today is `0247`).

**Migration (one).** Columns on `sessionFamilies`:
- `previousVerifierHash varchar(64) NULL` and `rotatedAt timestamp NULL` (task 1);
- `idleTimeoutMs int NULL` (task 3; NULL means the default policy);
- `clientLabel varchar(80) NULL` — a coarse "Browser on OS" label, never the raw user agent (task 5).

Values added to `revokeReason`: `idle`, `offboarding`, `compromise`.

### Task 1 — Atomic rotation with a bounded benign-race window (G1, D3)

RED, in a new file `sessionRotationAtomicity.db.test.ts`:
1. The same verifier redeemed concurrently N times yields **exactly one** `ok`; the rest are
   `superseded`. This is the permanent form of the 2026-10-08 probe and fails on current main.
2. The previous verifier, presented inside the window, yields `superseded`; the family is alive and
   its counter unchanged.
3. The previous verifier presented after the window yields `reuse_detected`, and the family is
   revoked.
4. A verifier two rotations old is `reuse_detected` even inside the window.
5. A `superseded` answer never returns a verifier.
6. `revoked` and `expired` keep precedence over every verifier check (S1's oracle rule).

GREEN:
- The rotation becomes a conditional `UPDATE … WHERE familyRef = ? AND refreshVerifierHash = ? AND
  revokedAt IS NULL`, and success is decided by affected rows.
- When no row was affected, the row is re-read and classified as superseded or reuse.
- `auth.refresh` maps `superseded` to UNAUTHORIZED **without clearing the refresh cookie**, so the
  winning response's cookie survives.
- The client's retry-once already covers this.

### Task 2 — Bind the access token to its family (G2, G8)

RED:
- After `revokeFamily`, the **same** access token is refused on the next request, and not 15
  minutes later.
- After `revokeAllForOpenId`, every access token of the account is refused.
- A token whose `sid` names another account's family is refused.
- A token whose `sid` names a family past its absolute expiry is refused.
- A token without `sid` is refused once the `SID_REQUIRED_FROM` cutover plus one access lifetime has
  passed. Before that it is accepted, the same pattern as `LEGACY_CUTOVER_AT`.
- Cron sessions (`cron_` prefix) are unaffected and still go through the platform `taskUid` check.
- A failure to open a family fails the login, and no access cookie is issued.

GREEN:
- `signSession` adds `sid`.
- `verifySession` returns it.
- `authenticateRequest` performs one indexed lookup and refuses a missing, revoked or expired family,
  a family belonging to another `openId`, or one on another `appId`.
- `issueBrowserSession` stops swallowing the family failure.

### Task 3 — Idle timeout, enforced at refresh (G3, D1)

Idle is enforced where activity is already recorded: the refresh. While a user is active the client
refreshes about every 15 minutes, so "no refresh for `idle`" means "no activity for `idle`", with a
granularity of one access lifetime. No write is added per request.

RED:
- A refresh after `idle` without one is refused, and the family is revoked with reason `idle`.
- A refresh inside `idle` succeeds and resets the clock.
- Absolute expiry still wins over idle.

### Task 4 — Revocation triggers (G4, D4, D5, D7)

RED:
- `device.revoke` with `keyCompromised: true` revokes all the user's families (`compromise`).
- `device.revoke` without it leaves families alive.
- Offboarding that leaves no live grant anywhere revokes all families (`offboarding`).
- Offboarding that leaves a grant at another organization revokes none.
- `security.sessionRevokeUser` by an admin of the target's only organization revokes the families
  (`admin`).
- The same call against a person who also works elsewhere is NOT_FOUND.
- The same call from another organization is NOT_FOUND, never FORBIDDEN.
- Each revocation writes an audit row.

The new permission is added to `SENSITIVE_PERMISSIONS`, so it fails closed. Count pins are
re-derived.

### Task 5 — Own-session inventory, server side (G5)

RED:
- `auth.sessionsList` returns only the caller's live families: `familyRef`, `createdAt`,
  `lastUsedAt`, `clientLabel`, and `current: true` on the one making the request. It never returns a
  hash.
- `auth.sessionRevoke({familyRef})` ends one of the caller's own families.
- On someone else's family it answers exactly as for a nonexistent one.
- Both procedures refuse a cross-origin call.

`createSessionFamily` records `clientLabel` and `userAgentHash` at login. The UI that consumes these
belongs to the owner's later tranche.

### Task 6 — Logout origin check (G6)

RED: a cross-origin `auth.logout` is refused and the family stays alive. Same-origin logout is
unchanged (SR-T7 stays green).

### Task 7 — Session events in the audit trail (G7; part of V18)

RED:
- Reuse detection, idle expiry, revoke-all, own-session revoke and admin revoke each write one
  `authorizationDecisions` row naming the family.
- A refresh failure writes one row, with no verifier material in `detail`.

Adding a `sessionRef` column to every decision row is a hot-table change that program SEC-11 owns;
SEC-2 records session events only.

### Task 8 — Bearer path (D6) — only if the owner decides to remove it

RED:
- With `NODE_ENV=production` and the opt-in flag unset, a valid token sent only as
  `Authorization: Bearer` is unauthenticated.
- With the flag set, or outside production, it still works.
- The cookie path is unaffected.

## 6. Acceptance for SEC-2

- Tasks 1–7 GREEN. Task 8 GREEN, or the owner's decision recorded.
- All S1 session tests and all SEC-1 test files still GREEN.
- The full canonical gate (`scripts/ci-gate.sh`) passes on a fresh database with the pinned Node, and
  GitHub CI is green on the exact head.
- A SEC-2 checkpoint document is written in the same form as the SEC-1 one.
- Explicitly **not** delivered by SEC-2: session-inventory UI, step-up, passkeys and MFA, account
  disable, portal-token changes, device attestation.
