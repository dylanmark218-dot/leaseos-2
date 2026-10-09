/**
 * P10.6 (0256) — the private client ↔ bidder conversation, through the real routers.
 *
 * What is proved: the conversation is an ordinary `messageChannels` row the EXISTING board
 * carries. `marketplace.conversationOpen` establishes the channel; `board.post`, `board.read`,
 * `board.history` and `board.acknowledgements` carry everything after that. The channel is owned
 * by the client's tenant and opened to exactly one bidder; a third organization gets NOT FOUND,
 * a client-portal viewer is refused, recipients are derived from the other organization's
 * membership, attachments are refused across the boundary, and the other side learns of each
 * message through the inbox it already reads. Nothing here is a second messaging engine.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import mysql from "mysql2/promise";
import { appRouter } from "./routers";

const DB_URL = process.env.DATABASE_URL;

describe("marketplace conversation — preconditions", () => {
  it("runs against a real database", () => {
    expect(DB_URL, "DATABASE_URL must be set: a skipped conversation suite proves nothing").toBeTruthy();
  });
});

const d = DB_URL ? describe : describe.skip;
let pool: mysql.Pool;
let seq = 365_000_000 + Math.floor(Math.random() * 50_000);   // its own band: 360_000_000 is sourceRegistry's
const rnd = () => Math.random().toString(36).slice(2, 9).toUpperCase();
const callerFor = (userId: number) => appRouter.createCaller({ req: {} as never, res: {} as never, user: { id: userId, role: "user" } as never });

beforeAll(() => { if (DB_URL) pool = mysql.createPool({ uri: DB_URL, connectionLimit: 4 }); });
afterAll(async () => {
  if (pool) await pool.execute("UPDATE domainEventOutbox SET processedAt = NOW() WHERE eventType LIKE 'marketplace.%' AND processedAt IS NULL");
  await pool?.end();
});

async function org(name: string) {
  const orgRef = `ORG-${rnd()}`;
  await pool.execute("INSERT INTO organizations (orgRef, name, status) VALUES (?,?,'active')", [orgRef, name]);
  return orgRef;
}
async function member(orgRef: string, roles: string[]) {
  const userId = seq++;
  await pool.execute("INSERT INTO organizationMemberships (membershipRef, orgRef, userId, membershipType, status, effectiveFrom, createdByUserId) VALUES (?,?,?,'employee','active','2020-01-01',1)", [`MEM-${rnd()}`, orgRef, userId]);
  for (const role of roles) await pool.execute("INSERT INTO userRoleAssignments (userId, role, scopeType, grantedByUserId, grantedAt) VALUES (?,?,'global',1,NOW())", [userId, role]);
  return userId;
}
async function notificationsFor(orgRef: string) {
  const [rows] = await pool.query<mysql.RowDataPacket[]>("SELECT notificationKey, recipientRole, title, body, deepLink, status FROM workflowNotifications WHERE tenantId = ? ORDER BY id", [orgRef]);
  return rows;
}
async function receiptsFor(messageRef: string) {
  const [rows] = await pool.query<mysql.RowDataPacket[]>("SELECT userId, state FROM messageReceipts WHERE messageRef = ? ORDER BY userId", [messageRef]);
  return rows;
}

const bid = (totalCents: number) => ({ pricingType: "fixed_price" as const, currency: "CAD", fixedTotalCents: totalCents, components: [], exclusions: [], qualifications: { certifications: [], permits: [], dangerousGoods: [], insuranceLiabilityCents: null, equipmentTypes: [] }, unitsOffered: 2, availableFrom: null, notes: null, attachments: [] });

/** A live tender with two bidders who have each started a bid, and a third organization that has not. */
async function tender() {
  const client = await org("Talk Energy");
  const bidderA = await org("Alpha Vac");
  const bidderB = await org("Bravo Vac");
  const stranger = await org("Stranger Gravel");
  const clientOffice = await member(client, ["office"]);
  const clientDispatch = await member(client, ["dispatcher"]);
  const aOffice = await member(bidderA, ["office"]);
  const aDispatch = await member(bidderA, ["dispatcher"]);
  const aDriver = await member(bidderA, ["driver"]);          // board.read without marketplace.read
  const clientDriver = await member(client, ["driver"]);
  const bOffice = await member(bidderB, ["office"]);
  const strangerOffice = await member(stranger, ["office"]);
  const p = await callerFor(clientOffice).marketplace.postingCreate({ title: "Winter water haul", workType: "FLUID_HAULING", visibility: "sealed" });
  await callerFor(clientOffice).marketplace.postingPublish({ postingRef: p.postingRef });
  await callerFor(clientOffice).marketplace.postingOpenBidding({ postingRef: p.postingRef });
  await callerFor(aOffice).marketplace.bidDraftSave({ postingRef: p.postingRef, content: bid(100_000) });
  await callerFor(bOffice).marketplace.bidDraftSave({ postingRef: p.postingRef, content: bid(110_000) });
  return { postingRef: p.postingRef, client, bidderA, bidderB, stranger, clientOffice, clientDispatch, clientDriver, aOffice, aDispatch, aDriver, bOffice, strangerOffice };
}

d("opening a conversation", () => {
  it("is one channel per (posting, bidder), owned by the client, opened by either side, idempotent, and announced through the inbox", async () => {
    const t = await tender();

    // The client names the bidder; the channel is a board channel in the client's tenant.
    const opened = await callerFor(t.clientOffice).marketplace.conversationOpen({ postingRef: t.postingRef, bidderOrgRef: t.bidderA });
    expect(opened).toMatchObject({ bidderOrgRef: t.bidderA, created: true });
    const [[row]] = await pool.query<mysql.RowDataPacket[]>("SELECT tenantId, type, counterpartyOrgRef, marketplaceRef, name FROM messageChannels WHERE channelRef = ?", [opened.channelRef]);
    expect(row).toMatchObject({ tenantId: t.client, type: "marketplace", counterpartyOrgRef: t.bidderA, marketplaceRef: t.postingRef });
    expect(row!.name).toBe("Tender: Winter water haul — Alpha Vac");

    // Opening it again, from either side, returns the same channel.
    expect(await callerFor(t.clientOffice).marketplace.conversationOpen({ postingRef: t.postingRef, bidderOrgRef: t.bidderA })).toMatchObject({ channelRef: opened.channelRef, created: false });
    expect(await callerFor(t.aOffice).marketplace.conversationOpen({ postingRef: t.postingRef })).toMatchObject({ channelRef: opened.channelRef, created: false });

    // The bidder was told through the inbox — one notification, role-addressed, in ITS tenant.
    const told = await notificationsFor(t.bidderA);
    expect(told.map(n => n.recipientRole).sort()).toEqual(["dispatcher", "management", "office"]);
    expect(told[0]).toMatchObject({ title: "Private conversation opened on Winter water haul", deepLink: `/marketplace/postings/${t.postingRef}` });
    expect(await notificationsFor(t.client)).toHaveLength(0);

    // The audit trail carries it.
    const events = await callerFor(t.clientOffice).marketplace.postingEvents({ postingRef: t.postingRef });
    expect(events.some(e => e.eventType === "conversation_opened")).toBe(true);

    // Bidder B opens its own; the client now sees two conversations, each bidder sees only its own.
    const openedB = await callerFor(t.bOffice).marketplace.conversationOpen({ postingRef: t.postingRef });
    expect(openedB.created).toBe(true);
    expect(openedB.channelRef).not.toBe(opened.channelRef);
    expect((await notificationsFor(t.client)).map(n => n.title)).toContain("Private conversation opened on Winter water haul");
    const clientSees = await callerFor(t.clientOffice).marketplace.conversations({ postingRef: t.postingRef });
    expect(clientSees.map(c => c.counterpartyOrgRef).sort()).toEqual([t.bidderA, t.bidderB].sort());
    expect(clientSees[0]!.isClient).toBe(true);
    const aSees = await callerFor(t.aOffice).marketplace.conversations({ postingRef: t.postingRef });
    expect(aSees).toHaveLength(1);
    expect(aSees[0]).toMatchObject({ channelRef: opened.channelRef, isClient: false });
  });

  it("refuses a bidder naming another bidder, a company with no bid, a self-conversation, and a bare board createChannel of that type", async () => {
    const t = await tender();
    // A bidder cannot learn who else is bidding by naming them.
    await expect(callerFor(t.aOffice).marketplace.conversationOpen({ postingRef: t.postingRef, bidderOrgRef: t.bidderB })).rejects.toThrow(/Bid not found/);
    // A company that has not bid has nothing to discuss privately — from either side.
    await expect(callerFor(t.strangerOffice).marketplace.conversationOpen({ postingRef: t.postingRef })).rejects.toThrow(/Posting not found|Bid not found/);
    await expect(callerFor(t.clientOffice).marketplace.conversationOpen({ postingRef: t.postingRef, bidderOrgRef: t.stranger })).rejects.toThrow(/Bid not found/);
    await expect(callerFor(t.clientOffice).marketplace.conversationOpen({ postingRef: t.postingRef })).rejects.toThrow(/names the bidder/);
    await expect(callerFor(t.clientOffice).marketplace.conversationOpen({ postingRef: t.postingRef, bidderOrgRef: t.client })).rejects.toThrow(/does not converse with itself/);
    // The board does not mint one by hand: its input contract has no such type.
    await expect(callerFor(t.clientOffice).board.createChannel({ type: "marketplace" as never, name: "Side channel" })).rejects.toThrow();
  });
});

d("talking on it", () => {
  it("lets both organizations read and post, derives recipients from the other organization, refuses attachments, and tells the other side through the inbox", async () => {
    const t = await tender();
    const { channelRef } = await callerFor(t.clientOffice).marketplace.conversationOpen({ postingRef: t.postingRef, bidderOrgRef: t.bidderA });

    // The client posts. Recipients are the bidder's current members — every one, and only them.
    const m1 = await callerFor(t.clientOffice).board.post({ channelRef, body: "Can you start Monday?", deviceCreatedAt: new Date() });
    const r1 = await receiptsFor(m1.messageRef);
    expect(r1.map(r => r.userId).sort()).toEqual([t.aOffice, t.aDispatch].sort());
    expect(r1.every(r => r.state === "accepted")).toBe(true);
    const toldA = (await notificationsFor(t.bidderA)).filter(n => n.title.startsWith("Message on"));
    expect(toldA).toHaveLength(3);
    expect(toldA[0]).toMatchObject({ title: "Message on Tender: Winter water haul — Alpha Vac", body: "Can you start Monday?", deepLink: `/marketplace/postings/${t.postingRef}` });

    // The bidder reads it from ITS tenant — the one case a board channel is read outside its owner's.
    const read = await callerFor(t.aDispatch).board.read({ channelRef });
    expect(read.messages.map(m => m.body)).toEqual(["Can you start Monday?"]);
    const inbox = await callerFor(t.aDispatch).surfaces.inbox();
    expect(inbox.items.some(i => i.kind === "notification" && i.title === "Message on Tender: Winter water haul — Alpha Vac")).toBe(true);

    // The bidder replies; the client's members are the audience and the client is told.
    const m2 = await callerFor(t.aDispatch).board.post({ channelRef, body: "Yes — two units from Monday.", deviceCreatedAt: new Date() });
    expect((await receiptsFor(m2.messageRef)).map(r => r.userId).sort()).toEqual([t.clientOffice, t.clientDispatch].sort());
    expect((await notificationsFor(t.client)).filter(n => n.title.startsWith("Message on"))).toHaveLength(3);
    expect((await callerFor(t.clientDispatch).board.read({ channelRef })).messages.map(m => m.body)).toEqual(["Can you start Monday?", "Yes — two units from Monday."]);

    // The rest of the board works across the boundary: history and acknowledgements by reference.
    expect((await callerFor(t.aOffice).board.history({ messageRef: m1.messageRef })).currentBody).toBe("Can you start Monday?");
    await callerFor(t.aOffice).board.acknowledge({ messageRef: m1.messageRef });
    const acks = await callerFor(t.clientOffice).board.acknowledgements({ messageRef: m1.messageRef });
    expect(acks.acknowledged).toEqual([t.aOffice]);

    // Addressing past the two parties and attaching internal records are both refused.
    await expect(callerFor(t.clientOffice).board.post({ channelRef, body: "cc", deviceCreatedAt: new Date(), recipients: [t.strangerOffice] })).rejects.toThrow(/derived from the other organization/);
    await expect(callerFor(t.clientOffice).board.post({ channelRef, body: "see job", deviceCreatedAt: new Date(), attachments: [{ kind: "job", objectRef: "JOB-1" }] })).rejects.toThrow(/Attachments are not available on a marketplace channel/);
  });

  it("is invisible to a third organization and to a client-portal viewer, by reference as by channel", async () => {
    const t = await tender();
    const { channelRef } = await callerFor(t.clientOffice).marketplace.conversationOpen({ postingRef: t.postingRef, bidderOrgRef: t.bidderA });
    const m = await callerFor(t.clientOffice).board.post({ channelRef, body: "Pricing question for Alpha only", deviceCreatedAt: new Date() });

    // Bidder B is a party to the tender and not to this conversation: NOT FOUND, never FORBIDDEN.
    await expect(callerFor(t.bOffice).board.read({ channelRef })).rejects.toMatchObject({ code: "NOT_FOUND" });
    await expect(callerFor(t.bOffice).board.post({ channelRef, body: "hello?", deviceCreatedAt: new Date() })).rejects.toMatchObject({ code: "NOT_FOUND" });
    await expect(callerFor(t.bOffice).board.history({ messageRef: m.messageRef })).rejects.toMatchObject({ code: "NOT_FOUND" });
    await expect(callerFor(t.bOffice).board.acknowledgements({ messageRef: m.messageRef })).rejects.toMatchObject({ code: "NOT_FOUND" });
    await expect(callerFor(t.strangerOffice).board.read({ channelRef })).rejects.toMatchObject({ code: "NOT_FOUND" });

    // A client-portal viewer of the bidder's own company is still outside: a marketplace channel is not an external channel type.
    await expect(callerFor(t.aOffice).board.read({ channelRef, asClientRef: t.bidderA })).rejects.toMatchObject({ code: "FORBIDDEN" });

    // And nobody but the two sides sees it listed.
    await expect(callerFor(t.strangerOffice).marketplace.conversations({ postingRef: t.postingRef })).resolves.toEqual([]);
    expect(await callerFor(t.bOffice).marketplace.conversations({ postingRef: t.postingRef })).toEqual([]);
  });
});

d("tenant isolation, path by path", () => {
  it("gives a third organization NOT FOUND on every read, list, write and reference path, and never a hint", async () => {
    const t = await tender();
    const { channelRef } = await callerFor(t.clientOffice).marketplace.conversationOpen({ postingRef: t.postingRef, bidderOrgRef: t.bidderA });
    const m = await callerFor(t.aOffice).board.post({ channelRef, body: "Our rate assumes night work", deviceCreatedAt: new Date() });
    const outsiders = [t.strangerOffice, t.bOffice];   // an unrelated company, and a rival bidder on the same tender
    for (const who of outsiders) {
      const c = callerFor(who);
      await expect(c.board.read({ channelRef })).rejects.toMatchObject({ code: "NOT_FOUND" });
      await expect(c.board.post({ channelRef, body: "let me in", deviceCreatedAt: new Date() })).rejects.toMatchObject({ code: "NOT_FOUND" });
      await expect(c.board.history({ messageRef: m.messageRef })).rejects.toMatchObject({ code: "NOT_FOUND" });
      await expect(c.board.acknowledgements({ messageRef: m.messageRef })).rejects.toMatchObject({ code: "NOT_FOUND" });
      await expect(c.board.edit({ messageRef: m.messageRef, body: "rewritten" })).rejects.toMatchObject({ code: "NOT_FOUND" });
      await expect(c.board.withdraw({ messageRef: m.messageRef })).rejects.toMatchObject({ code: "NOT_FOUND" });
      // Receipt paths: there is no receipt for an outsider, so there is nothing to move.
      await expect(c.board.open({ messageRef: m.messageRef })).rejects.toMatchObject({ code: "NOT_FOUND" });
      await expect(c.board.acknowledge({ messageRef: m.messageRef })).rejects.toMatchObject({ code: "NOT_FOUND" });
      // Listing on a public tender the outsider can see: the list is empty, asserted, not assumed.
      expect(await c.marketplace.conversations({ postingRef: t.postingRef })).toEqual([]);
    }
    // Nothing the outsiders tried left a trace on the record.
    expect((await callerFor(t.clientOffice).board.read({ channelRef })).messages.map(x => x.body)).toEqual(["Our rate assumes night work"]);
    expect((await callerFor(t.clientOffice).board.history({ messageRef: m.messageRef })).revisionCount).toBe(1);
    const [[n]] = await pool.query<mysql.RowDataPacket[]>("SELECT COUNT(*) AS n FROM workflowNotifications WHERE tenantId IN (?, ?) AND notificationKey LIKE 'MKT:conv:%'", [t.stranger, t.bidderB]);
    expect(Number(n!.n)).toBe(0);
  });

  it("hides an invite-only tender's conversations from an uninvited organization entirely", async () => {
    const client = await org("Quiet Energy");
    const invited = await org("Invited Vac");
    const outsider = await org("Uninvited Vac");
    const clientOffice = await member(client, ["office"]);
    const invitedOffice = await member(invited, ["office"]);
    const outsiderOffice = await member(outsider, ["office"]);
    const p = await callerFor(clientOffice).marketplace.postingCreate({ title: "Invite-only haul", workType: "FLUID_HAULING", distribution: "invite_only" });
    await callerFor(clientOffice).marketplace.postingInvite({ postingRef: p.postingRef, invitedOrgRef: invited });
    await callerFor(clientOffice).marketplace.postingPublish({ postingRef: p.postingRef });
    await callerFor(clientOffice).marketplace.postingOpenBidding({ postingRef: p.postingRef });
    await callerFor(invitedOffice).marketplace.bidDraftSave({ postingRef: p.postingRef, content: bid(90_000) });
    await callerFor(invitedOffice).marketplace.conversationOpen({ postingRef: p.postingRef });
    // The tender itself is invisible, so its conversations cannot be listed or opened — and say so in the same words.
    await expect(callerFor(outsiderOffice).marketplace.conversations({ postingRef: p.postingRef })).rejects.toThrow(/Posting not found/);
    await expect(callerFor(outsiderOffice).marketplace.conversationOpen({ postingRef: p.postingRef })).rejects.toThrow(/Posting not found/);
    await expect(callerFor(outsiderOffice).marketplace.conversationOpen({ postingRef: p.postingRef, bidderOrgRef: invited })).rejects.toThrow(/Posting not found/);
  });

  it("keeps the conversation to people who may read the marketplace inside each party, as audience and as readers", async () => {
    const t = await tender();
    const { channelRef } = await callerFor(t.clientOffice).marketplace.conversationOpen({ postingRef: t.postingRef, bidderOrgRef: t.bidderA });
    const toBidder = await callerFor(t.clientOffice).board.post({ channelRef, body: "Best and final by Friday", deviceCreatedAt: new Date() });
    const toClient = await callerFor(t.aOffice).board.post({ channelRef, body: "Understood", deviceCreatedAt: new Date() });
    // A driver at either company holds board.read and not marketplace.read: not in the audience…
    expect((await receiptsFor(toBidder.messageRef)).map(r => r.userId)).not.toContain(t.aDriver);
    expect((await receiptsFor(toClient.messageRef)).map(r => r.userId)).not.toContain(t.clientDriver);
    // …and not a reader by channel or by reference either.
    await expect(callerFor(t.aDriver).board.read({ channelRef })).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(callerFor(t.clientDriver).board.post({ channelRef, body: "hi", deviceCreatedAt: new Date() })).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(callerFor(t.aDriver).board.history({ messageRef: toBidder.messageRef })).rejects.toMatchObject({ code: "NOT_FOUND" });
  });
});

d("main's board paths (0205) on a marketplace channel", () => {
  it("refuses moderation by either party, so neither company reads past the role rule or strikes the other's words", async () => {
    const t = await tender();
    const clientManager = await member(t.client, ["management"]);   // holds board.moderate and marketplace.read
    const bidderManager = await member(t.bidderA, ["management"]);
    const { channelRef } = await callerFor(t.clientOffice).marketplace.conversationOpen({ postingRef: t.postingRef, bidderOrgRef: t.bidderA });
    const said = await callerFor(t.clientOffice).board.post({ channelRef, body: "We will pay standby at 50%", deviceCreatedAt: new Date() });
    await expect(callerFor(clientManager).board.moderateRead({ channelRef, reason: "routine moderation review" })).rejects.toThrow(/neither moderates the other/);
    await expect(callerFor(bidderManager).board.moderateRead({ channelRef, reason: "routine moderation review" })).rejects.toThrow(/neither moderates the other/);
    // By reference the refusal is the usual NOT FOUND, and the client's statement still stands.
    await expect(callerFor(bidderManager).board.moderateWithdraw({ messageRef: said.messageRef, reason: "we dispute this offer" })).rejects.toMatchObject({ code: "NOT_FOUND" });
    expect((await callerFor(t.aOffice).board.read({ channelRef })).messages.map(m => m.body)).toEqual(["We will pay standby at 50%"]);
    // The author still withdraws their own.
    await callerFor(t.clientOffice).board.withdraw({ messageRef: said.messageRef });
    expect((await callerFor(t.aOffice).board.read({ channelRef })).messages).toEqual([]);
  });

  it("lists the conversation in each party's board inbox for those who may read it, and nowhere else", async () => {
    const t = await tender();
    const { channelRef } = await callerFor(t.clientOffice).marketplace.conversationOpen({ postingRef: t.postingRef, bidderOrgRef: t.bidderA });
    const has = async (userId: number) => (await callerFor(userId).board.mine()).channels.some(c => c.channelRef === channelRef);
    expect(await has(t.clientOffice)).toBe(true);
    expect(await has(t.aDispatch)).toBe(true);        // the bidder, though the channel's tenant is the client's
    expect(await has(t.aDriver)).toBe(false);         // board.read without marketplace.read
    expect(await has(t.clientDriver)).toBe(false);
    expect(await has(t.bOffice)).toBe(false);         // a rival bidder on the same tender
    expect(await has(t.strangerOffice)).toBe(false);
  });
});

