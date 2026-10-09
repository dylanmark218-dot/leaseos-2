# Marketplace — Checkpoint 6 (P10.6): the private client ↔ bidder conversation

**Release label:** v23.31
**Migration:** `0193_marketplace_conversations.sql`
**Date:** 2026-10-08
**Builds on:** checkpoints 1–5 (0189–0192, v23.30)

## What this is

A private conversation between the client organization that posted a tender and one bidder
organization, carried by the **existing message board**. There is no second messaging engine:
the conversation is a `messageChannels` row of a new type, `marketplace`, and every message on
it goes through the board's own `post`, `read`, `history`, `acknowledge` and `acknowledgements`.
The marketplace contributes exactly two procedures — one that establishes the channel from a
tender, and one that lists the channels a viewer is party to.

The tender discussion from checkpoint 3 (questions, answers, published clarifications, notices)
is still the fairness mechanism: anything meant for every bidder goes there. This channel is for
what is between the client and one bidder — a start date, a clarification of that bid's
exclusions, a negotiation after shortlisting.

## What changed in the board, and why it is the board

The board's rule has always been that **access is decided on the channel**, once, rather than
filtered per message. A marketplace channel keeps that rule and adds one fact to the channel: a
counterparty organization.

* `messageChannels.type` gains `marketplace`; the row gains `counterpartyOrgRef` (the one other
  organization the channel is open to) and `marketplaceRef` (the posting). One channel per
  `(marketplaceRef, counterpartyOrgRef)`, enforced by a unique index.
* The channel is **owned by the client's tenant** (`tenantId = clientOrgRef`). That is the one
  case in the board where a channel is opened to an organization other than its owner, and it is
  the only one: `openChannel` admits the owner tenant, or the counterparty tenant *when the type is
  marketplace*, and answers NOT FOUND to anybody else — a channel reference reveals nothing.
* The pure rule (`_core/messageBoard.ts` `mayOpen`) refuses a marketplace channel unless the
  viewer's organization is the owner or the counterparty. The viewer's organization comes from
  membership, as the acting scope resolves it; never from input. A management role is not a way
  in. A client-portal viewer (`asClientRef`) is refused: `marketplace` is not an external channel
  type, and the people on both sides are internal viewers of their own companies.
* **Recipients are derived**, as a crew's are: a post on a marketplace channel goes to the other
  organization's current members **who may read the marketplace** (`marketplace.read`), and only
  them. Naming recipients is refused, so a sender cannot copy a third party in. The audience is
  bounded the same way a crew's is.
* **Readers need `marketplace.read` too.** Driver, mechanic, shop lead and safety hold
  `board.read` without `marketplace.read`. Without this rule a bidder's drivers would have received
  the client's price negotiation. `openChannel` refuses them on the channel path, and the
  reference paths collapse that to NOT FOUND. Each member's roles are resolved through the
  canonical role reader, so the rule cannot drift from the authorization map.
* **Attachments are refused.** The reader's authorization lives in a different tenant, and there
  is no cross-organization authorizer for internal records. Refusing is the honest answer rather
  than attaching everything or nothing silently.
* **The other side is told through the inbox it already reads.** Each message writes
  `workflowNotifications` rows into the other organization's tenant (dispatcher, office,
  management), in the same transaction as the message and its receipts, idempotent on the message
  reference. Opening the channel does the same once.
* The board's `createChannel` cannot mint one: its input contract has no `marketplace` type. The
  channel is opened from a tender, by `marketplace.conversationOpen`, which is where the rule
  about who may talk to whom lives.

## Who may open one

* **The client**, naming a bidder that has a bid on the posting (any state — a draft bid is
  enough to have something to discuss; a company with no bid is "Bid not found").
* **The bidder**, for itself, once it has a bid. A bidder cannot name another organization: that
  would let it learn who else is bidding, and the request reads as "Bid not found".
* Either side opening an existing channel gets the same `channelRef` back (`created: false`).
* The opening is on the posting's trail as `conversation_opened`, with the channel, the bidder and
  which side opened it.
* If a contract already exists between the two for this posting, the channel carries the job code
  as its `jobRef`, so the conversation sits beside the job the board already knows.

Authorization: `marketplace.conversationOpen` is `board.post`; `marketplace.conversations` is
`board.read`. The conversation is a board conversation and is gated like one.

## What is deliberately not here

* No cross-organization attachments (above).
* No per-message visibility, no "sealed" messages, no moderation beyond the board's own author
  edit/withdraw. The channel is the unit of access.
* No ratings, no closeout: P10.7.
* No message engine of its own: no new tables for messages, receipts, revisions or notifications.

## Tests

* `server/messageBoard.test.ts` (+3 pure): both organizations admitted; a third organization, a
  viewer with no organization and a client-portal viewer refused; an unpaired channel open to its
  owner alone and management not a way in.
* `server/marketplaceConversation.db.test.ts` (8, through the real routers): one channel per
  posting and bidder, owned by the client, opened by either side, idempotent, announced through
  the inbox and on the trail; the client sees one per bidder and each bidder only its own; a
  bidder naming another bidder, a company with no bid, a self-conversation and a bare
  `board.createChannel` of the type all refused; both sides read and post with receipts derived
  from the other organization's membership and a notification the universal inbox hands to the
  other side's dispatcher; history and acknowledgements across the boundary; recipients past the
  two parties and attachments refused; a third organization and a client-portal viewer told
  nothing exists, by reference as by channel. A path-by-path isolation case: an unrelated company
  and a rival bidder each get NOT FOUND on read, post, history, acknowledgements, edit, withdraw,
  open and acknowledge, an asserted empty list on a public tender, and leave no revision or
  notification behind. An invite-only tender's conversations are "Posting not found" to an
  uninvited company. A driver at either party is neither in the audience nor a reader. Loosening
  the reader rule back to `board.read` fails two of these cases.
* `client/src/pages/MarketplaceView.dom.test.tsx` (+1): the card asks for a bid first, opens
  without naming an organization, shows the thread and sends trimmed text to the channel it was
  given. The a11y fixture now renders the card with a thread open on every Marketplace surface.
* The census pins move: 670 → 672 procedures, 732 → 734 router paths, the marketplace router row
  36 → 38 in the authorization inventory. `columnParity` and `verify-parity.sh` agree with 0193.

## Next

P10.7 — completed-work closeout and ratings. P10.8 — matching and ranking, only once there is
real data to rank on.
