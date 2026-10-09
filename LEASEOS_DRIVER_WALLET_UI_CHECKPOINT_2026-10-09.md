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

## Not in this checkpoint

- Credential upload. It must go through Quick Capture / the outbox (`spineItem3Structure`), which is the receipt-capture work's lane.
- Shares, and the `/share#token` public page.
- Dashboard performance (still a separate checkpoint).
- Receipt capture, which is next.
