# Driver Portfolio / Credential Wallet UI (2026-10-09)

This is the UI checkpoint after the model (#16), the API (#28 → #16) and the security hardening (#135). It is built only against the `driverPortfolio.*` tRPC contract; no client code reads a portfolio table. The types come from the router (`client/src/wallet/walletTypes.ts`), so a renamed field fails the typecheck. There are no server changes, no migration, and `LEASEOS_RELEASE` is unchanged.

## Driver — `/wallet`, `/wallet/credentials/:code`

The flow is: wallet → readiness state → credentials → expiry/action warnings → credential detail → offline cached state → stale transition.

- **Status.** The server's headline is run through the shared `walletStatusAt` (`shared/driverWallet.ts`), the same function the server uses. The clock re-evaluates every minute and exactly at `validUntil`, so a cached BASELINE MET or ACTION REQUIRED turns **STALE** on screen without a reload. NOT READY never improves with time.
- **Not a dispatch authorization.** The page says so in a heading and lists `notCovered`. No wording claims the driver may take a job.
- **Warnings come first.** In order:
  1. required cards that are not satisfied;
  2. expiries, by tier;
  3. requirements for some work (customer, site, job type, equipment).

  Each warning says what to do and links to the credential.
- **Credential detail.** It shows the card plus every copy on record, each with why it is not the one in force.
- **Offline** (`client/src/wallet/walletCache.ts`):
  - The last `myWallet` answer is kept per signed-in user, in any `getMeta`/`setMeta` store; the default is `localStorage`.
  - **Certificate numbers are cut to their last four characters** before the answer is saved.
  - A copy written for another user, or one that doesn't parse, is treated as no copy.
  - A saved copy is labelled with when it was saved and why the live read isn't shown.
  - Offline with no saved copy is an alert, never an empty wallet.

## Safety / HR / management — `/credentials`, `/credentials/operators/:id`

- **Verification queue:** verify or reject, with the expiry read off the certificate and a note. Separation of duties is the server's; its refusal is shown in its own words.
- **Expiry dashboard:** filters for window, verification and readiness impact, plus a credential code. Pages with the cursor.
- **Requirements:** bind a requirement, change its enforcement (the server retires the old binding and creates a successor), or retire it with a reason. Nothing is edited in place.
- **Employee portfolio:**
  - the company baseline;
  - every credential with its history;
  - equipment from this organization;
  - expiry warnings;
  - the paged audit trail.

  Private (medical) records are counted as withheld, never shown.
- **Access:** there is no client-side permission check. A FORBIDDEN read shows "not permitted", never an empty list.

## Dispatch — the job detail's qualification panel

`client/src/dispatch/OperatorQualification.tsx` sits next to the existing readiness panel. It takes the subject from `dispatch.listRoles` (the first filled slot, the same rule the readiness panel uses) and asks `driverPortfolio.operatorReadiness`. That is `composeReadiness()`'s verdict, summarized: ticks, crosses and operator findings. The panel is restricted: no certificate numbers, documents or history. It is never served from cache; a failed check is shown as a failure. There is no second `canDispatch`.

## Fixed from the independent review

| # | Finding | Fix |
|---|---|---|
| H1 | An offline launch hit the sign-in gate (the `auth.me` read waits for a network), so the saved wallet was reachable only if the tab had stayed open | `/wallet` renders inside the signed-in layout only when online. Offline it opens on its own, using the copy of whoever last read a wallet on this device (`wallet.lastIdentity`). |
| H2 | react-query keeps old data after a failed re-read. After an organization switch, or a refetch that failed, the old answer showed as "Read from LeaseOS" | Live means read during this visit and not failed (`dataUpdatedAt ≥ mount`, `!isError`). Anything else is the labelled saved copy, or nothing. |
| M1 | A server refusal (no operator here, membership ended) still showed the saved copy as "could not be reached" | FORBIDDEN, UNAUTHORIZED and NOT_FOUND are checked first, show no wallet, and clear the saved copy. |
| M2 | The saved copy was keyed by user only, so one driver in two organizations could see the other organization's baseline offline | The key and the saved record carry both user and organization (from `session.context`), and both are compared on read. |
| M3 | On a saved or stale copy, cards kept the server's "Current" and day counts as the clock moved | `cardAt` / `walletAt` re-judge expiry and tier against now on a saved copy: past `expiresAt` reads as expired. A stale copy says "Current when saved", never "Current". Tiers are pinned to the server's `EXPIRY_WARNING_DAYS`. |
| M4 | Enter in the expiry field submitted the form as Verify | Both decisions are explicit buttons; submitting the form does nothing. |
| M5 | A portfolio re-read (reconnect or remount) wrote extra `portfolio_viewed` rows and shifted the audit page boundary | The portfolio is read once per visit (no refetch on focus or reconnect). Older audit pages reset whenever the first page is re-read. |
| L1, L2, L6 | Status judged on a clock up to 60 s old; a slow load could overwrite a fresh save; the panel's verdict looked like a driver-only verdict | Status is judged at render; a save made this visit wins over an in-flight load; the panel says "Job verdict" and that it covers unit, trailer and route. |

Reported, not changed (outside a UI-only PR):
- **L5 (server, already on main).** `requirementUpdate`'s `bindingInput.partial()` keeps `.default("mandatory")`, so an update that omits `enforcement` resets it to mandatory. This UI always sends it.
- **L4.** A corrected expiry is sent as UTC midnight of the chosen day. Clearing the date can't remove an expiry; the upload's date stays.
- **L3.** Switching users without a page reload is not reachable today, because sign-in is a full redirect.
- **L7.** The tablist has no arrow-key movement.

## Not in this checkpoint

- Credential upload. It must go through Quick Capture / the outbox (`spineItem3Structure`), which is the receipt-capture work's lane.
- Shares, and the `/share#token` public page.
- Dashboard performance (still a separate checkpoint).
- Receipt capture, which is next.
