/**
 * Integration Checkpoint 2 — the client → site → tank/source profile, through the database.
 *
 * What is proven here, against the real procedures and the real 0250/0251 DDL:
 *   - a profile hangs off a customer account in the caller's books and one site, and another organization
 *     is refused everything with NOT FOUND;
 *   - client-supplied, machine-extracted and staff-recorded facts stay apart, and a machine reading is
 *     admitted only with its document, extractor and confidence;
 *   - nothing is verified on the way in (a sent verification state is refused, not ignored); verification is
 *     a second person's act, holding the verify permission, and a regulatory fact needs a document;
 *   - verifying replaces the value in force and keeps the old one; corrections supersede open claims only;
 *   - a create holds its customer's account row until its insert commits, so creates for one customer are
 *     serialized; a create for another customer, even in the same book, does not wait; an archive that commits while
 *     a create waits is seen — each proven by holding a lock open and watching the service wait on it;
 *   - the database refuses the same things when the service is bypassed, and never lets a fact be rewritten
 *     or deleted.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import mysql from "mysql2/promise";
import { appRouter } from "./routers";
import { fixtureRecordBand, fixtureUserBand } from "./fixtures/fixtureUsers";
import { sourceProfileFacts, sourceProfiles } from "../drizzle/schema";
import { FACT_CONFIDENCES, FACT_KEYS, FACT_SOURCE_KINDS, SOURCE_KINDS, VERIFICATION_STATUSES } from "../shared/sourceProfileVocabulary";

const DB_URL = process.env.DATABASE_URL;
const d = DB_URL ? describe : describe.skip;
let pool: mysql.Pool;
const claimUser = fixtureUserBand(720_000_000, 50_000);
/** Explicit financial-entity ids, in their own declared band (customerCommercial holds 2.2M). */
const claimEntity = fixtureRecordBand(2_700_000, 50_000);
const rnd = () => Math.random().toString(36).slice(2, 9).toUpperCase();
beforeAll(() => { if (DB_URL) pool = mysql.createPool({ uri: DB_URL, connectionLimit: 6 }); });
afterAll(async () => { await pool?.end(); });

const callerFor = (userId: number) => appRouter.createCaller({ req: {} as never, res: {} as never, user: { id: userId, role: "user" } as never });
async function org() { const orgRef = `ORG-${rnd()}`; await pool.execute("INSERT INTO organizations (orgRef, name, status) VALUES (?,?,'active')", [orgRef, `o ${orgRef}`]); return orgRef; }
async function member(orgRef: string, roles: string[]) {
  const userId = await claimUser(pool);
  for (const role of roles) await pool.execute("INSERT INTO userRoleAssignments (userId, role, scopeType, grantedByUserId, grantedAt) VALUES (?,?,'global',1,NOW())", [userId, role]);
  await pool.execute("INSERT INTO organizationMemberships (membershipRef, orgRef, userId, membershipType, status, effectiveFrom, createdByUserId) VALUES (?,?,?,'employee','active','2020-01-01',1)", [`MEM-${rnd()}`, orgRef, userId]);
  return userId;
}
async function entity(orgRef: string) {
  return claimEntity(pool, "financialEntities", id =>
    pool.execute("INSERT INTO financialEntities (id, entityRef, legalName, taxpayerType, jurisdiction, fiscalYearEndMonth, fiscalYearEndDay, orgRef) VALUES (?,?,?,'corporation','AB',12,31,?)", [id, `FE-${rnd()}`, `entity ${rnd()}`, orgRef]));
}
async function location() {
  const [r] = await pool.execute<mysql.ResultSetHeader>("INSERT INTO locationIdentities (name, surfaceLsd, operator, lease) VALUES (?,?,?,?)", [`North Ridge ${rnd()}`, "04-12-034-05W5", "free text operator", "lease 12"]);
  return r.insertId;
}
async function facility() {
  const [r] = await pool.execute<mysql.ResultSetHeader>("INSERT INTO facilities (facilityKey, name) VALUES (?,?)", [`fac-${rnd()}`, `Battery ${rnd()}`]);
  return r.insertId;
}
/** A document in the tenant's evidence store, captured by a member (so `evidenceInScope` reaches it through them). */
async function evidence(capturedBy: number, title = "SDS — produced water, rev 4") {
  const [r] = await pool.execute<mysql.ResultSetHeader>("INSERT INTO evidenceRecords (title, category, capturedAt, capturedBy, status) VALUES (?,?,NOW(),?,'needs_review')", [title, "sds", capturedBy]);
  return r.insertId;
}

/** One organization with its book, a customer, a contact, a site, and the people who work it. */
async function tenant() {
  const orgRef = await org();
  const financialEntityId = await entity(orgRef);
  const office = await member(orgRef, ["office"]), dispatcher = await member(orgRef, ["dispatcher"]), safety = await member(orgRef, ["safety"]);
  const management = await member(orgRef, ["management"]), driver = await member(orgRef, ["driver"]), auditor = await member(orgRef, ["auditor"]);
  const customer = await callerFor(office).customerCommercial.customers.create({ financialEntityId, name: `Northline ${rnd()}`, customerType: "producer_operator" });
  await callerFor(office).customerCommercial.contacts.create({ accountRef: customer.accountRef, displayName: "Pat Field", roles: [{ roleKey: "site_contact" }] });
  const [[contact]] = await pool.query<mysql.RowDataPacket[]>("SELECT c.id FROM customerContacts c JOIN customerAccounts a ON a.id = c.customerAccountId WHERE a.accountRef = ?", [customer.accountRef]);
  const locationIdentityId = await location();
  return { orgRef, financialEntityId, office, dispatcher, safety, management, driver, auditor, accountRef: customer.accountRef, contactId: contact!.id as number, locationIdentityId };
}
type Tenant = Awaited<ReturnType<typeof tenant>>;
const tank = (t: Tenant, label = `Tank ${rnd()}`) => callerFor(t.office).sourceProfile.create({ accountRef: t.accountRef, site: { kind: "location", locationIdentityId: t.locationIdentityId }, sourceKind: "tank", label, clientIdentifier: "T-3" });
const keyState = async (t: Tenant, profileRef: string, key: string) => (await callerFor(t.office).sourceProfile.get({ profileRef })).resolved.find(k => k.factKey === key)!;
const rowOf = async (factRef: string) => (await pool.query<mysql.RowDataPacket[]>("SELECT * FROM sourceProfileFacts WHERE factRef = ?", [factRef]))[0][0]!;

/**
 * A raw transaction held open by the test, holding a lock the service will meet: a customer's account row, or a gap
 * lock on an empty site that stops a create at its insert. While it is open, `waitingOn` sees how many statements of
 * the service's are running on other connections — waiting for the held lock, or for one another service call holds —
 * so a test proves an ordering instead of hoping a race falls one way.
 */
async function held() {
  const c = await pool.getConnection();
  await c.beginTransaction();
  let open = true;
  return { c, async end(commit: boolean) { if (!open) return; open = false; try { await (commit ? c.commit() : c.rollback()); } finally { c.release(); } } };
}
async function waitingOn(h: { c: mysql.PoolConnection }, pattern: string, atLeast = 1, ms = 10_000) {
  for (const until = Date.now() + ms; Date.now() < until; await new Promise(r => setTimeout(r, 20))) {
    const [rows] = await pool.query<mysql.RowDataPacket[]>("SELECT ID FROM information_schema.PROCESSLIST WHERE ID <> CONNECTION_ID() AND ID <> ? AND DB = DATABASE() AND INFO LIKE ?", [h.c.threadId, pattern]);
    if (rows.length >= atLeast) return true;
  }
  return false;
}
const ACCOUNT_LOCK = "%customerAccounts%for update%";
const PROFILE_INSERT = "%insert into%sourceProfiles%";
/** Stops every create at this site at its insert, inside its transaction, until the gate ends. */
const gateSite = async (site: number) => { const gate = await held(); await gate.c.query("SELECT id FROM sourceProfiles WHERE locationIdentityId = ? FOR UPDATE", [site]); return gate; };

describe("the vocabulary is the schema's", () => {
  it("holds every shared list equal to the 0250 enum it names", () => {
    expect(sourceProfiles.sourceKind.enumValues).toEqual([...SOURCE_KINDS]);
    expect(sourceProfileFacts.factKey.enumValues).toEqual([...FACT_KEYS]);
    expect(sourceProfileFacts.sourceKind.enumValues).toEqual([...FACT_SOURCE_KINDS]);
    expect(sourceProfileFacts.confidence.enumValues).toEqual([...FACT_CONFIDENCES]);
    expect(sourceProfileFacts.verificationStatus.enumValues).toEqual([...VERIFICATION_STATUSES]);
  });
});

d("a profile is a customer's source at one site, in the customer's books", () => {
  it("creates, reads and lists a profile with its customer and site, and refuses a duplicate, a missing site and an unknown customer", async () => {
    const t = await tenant();
    const p = await tank(t, "Tank 3 — produced water");
    expect(p.profileRef).toMatch(/^SRC-/);
    const got = await callerFor(t.dispatcher).sourceProfile.get({ profileRef: p.profileRef });
    expect(got).toMatchObject({ sourceKind: "tank", label: "Tank 3 — produced water", clientIdentifier: "T-3", customer: { accountRef: t.accountRef }, site: { kind: "location", id: t.locationIdentityId, surfaceLsd: "04-12-034-05W5" } });
    expect(got.contacts).toEqual([{ id: t.contactId, displayName: "Pat Field" }]);
    expect(got.suppliers).toEqual([]);
    expect(got.resolved.map(k => k.state)).toEqual(FACT_KEYS.map(() => "not_supplied"));
    const listed = await callerFor(t.auditor).sourceProfile.list({ accountRef: t.accountRef });
    expect(listed.profiles.map(r => r.profileRef)).toEqual([p.profileRef]);
    expect(listed.truncated).toBe(false);
    expect(listed.profiles[0]).toMatchObject({ customer: { accountRef: t.accountRef }, summary: { verified: 0, awaitingReview: 0, conflicts: 0, expired: 0 } });
    await expect(tank(t, "Tank 3 — produced water")).rejects.toMatchObject({ code: "CONFLICT" });
    await expect(callerFor(t.office).sourceProfile.create({ accountRef: t.accountRef, site: { kind: "location", locationIdentityId: 2_000_000_000 }, sourceKind: "tank", label: "x" })).rejects.toMatchObject({ code: "NOT_FOUND" });
    await expect(callerFor(t.office).sourceProfile.create({ accountRef: "CUST-NOPE", site: { kind: "location", locationIdentityId: t.locationIdentityId }, sourceKind: "tank", label: "x" })).rejects.toMatchObject({ code: "NOT_FOUND" });
    // A facility is a site too; the profile names exactly one.
    const f = await callerFor(t.office).sourceProfile.create({ accountRef: t.accountRef, site: { kind: "facility", facilityId: await facility() }, sourceKind: "sump", label: "Sump" });
    expect((await callerFor(t.office).sourceProfile.get({ profileRef: f.profileRef })).site).toMatchObject({ kind: "facility" });
  }, 60_000);

  it("refuses another organization everything, with NOT FOUND, and creating against its customer", async () => {
    const a = await tenant(), b = await tenant();
    const p = await tank(a);
    const fact = await callerFor(a.office).sourceProfile.factRecord({ profileRef: p.profileRef, factKey: "material_name", value: "Produced water", sourceKind: "staff_recorded" });
    await expect(callerFor(b.office).sourceProfile.get({ profileRef: p.profileRef })).rejects.toMatchObject({ code: "NOT_FOUND" });
    expect((await callerFor(b.office).sourceProfile.list()).profiles.some(r => r.profileRef === p.profileRef)).toBe(false);
    await expect(callerFor(b.office).sourceProfile.factRecord({ profileRef: p.profileRef, factKey: "material_name", value: "x y", sourceKind: "staff_recorded" })).rejects.toMatchObject({ code: "NOT_FOUND" });
    await expect(callerFor(b.safety).sourceProfile.factReview({ factRef: fact.factRef, decision: "rejected", note: "not mine to review" })).rejects.toMatchObject({ code: "NOT_FOUND" });
    await expect(callerFor(b.office).sourceProfile.create({ accountRef: a.accountRef, site: { kind: "location", locationIdentityId: a.locationIdentityId }, sourceKind: "tank", label: "intruder" })).rejects.toMatchObject({ code: "NOT_FOUND" });
    // A document or a contact from another organization is not one this profile can name.
    await expect(callerFor(a.office).sourceProfile.factRecord({ profileRef: p.profileRef, factKey: "sds_document", value: "SDS", sourceKind: "staff_recorded", evidenceRecordId: await evidence(b.office) })).rejects.toMatchObject({ code: "NOT_FOUND" });
    await expect(callerFor(a.office).sourceProfile.factRecord({ profileRef: p.profileRef, factKey: "material_name", value: "Produced water", sourceKind: "client_supplied", suppliedByContactId: b.contactId })).rejects.toMatchObject({ code: "NOT_FOUND" });
  }, 60_000);

  it("gives the permissions to the roles named: drivers read nothing, dispatch and the office record, only safety and management verify", async () => {
    const t = await tenant();
    const p = await tank(t);
    await expect(callerFor(t.driver).sourceProfile.list()).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(callerFor(t.auditor).sourceProfile.factRecord({ profileRef: p.profileRef, factKey: "material_name", value: "Produced water", sourceKind: "staff_recorded" })).rejects.toMatchObject({ code: "FORBIDDEN" });
    const f = await callerFor(t.dispatcher).sourceProfile.factRecord({ profileRef: p.profileRef, factKey: "material_name", value: "Produced water", sourceKind: "staff_recorded" });
    await expect(callerFor(t.office).sourceProfile.factReview({ factRef: f.factRef, decision: "verified", note: "office cannot verify this" })).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(callerFor(t.safety).sourceProfile.factReview({ factRef: f.factRef, decision: "verified", note: "matches the client's work order" })).resolves.toMatchObject({ verificationStatus: "verified" });
  }, 60_000);
});

d("client-supplied, machine-extracted and staff-recorded facts stay apart", () => {
  it("records each with its provenance, and resolves a key by who said it until a person verifies it", async () => {
    const t = await tenant();
    const p = await tank(t);
    const sds = await evidence(t.office);
    // The client said it: named, unverified.
    const said = await callerFor(t.office).sourceProfile.factRecord({ profileRef: p.profileRef, factKey: "un_number", value: "1267", sourceKind: "client_supplied", suppliedByContactId: t.contactId });
    expect(said).toMatchObject({ value: "UN1267", verificationStatus: "unverified" });
    expect((await keyState(t, p.profileRef, "un_number")).state).toBe("client_supplied");
    // A machine read the same SDS: admitted only with document, extractor and confidence, and only as a suggestion.
    await expect(callerFor(t.office).sourceProfile.factRecord({ profileRef: p.profileRef, factKey: "dg_class", value: "3", sourceKind: "machine_extracted", extractorRef: "ocr:sds-v1", confidence: "high" })).rejects.toMatchObject({ code: "BAD_REQUEST", message: expect.stringMatching(/^MACHINE_UNTRACEABLE/) });
    const read = await callerFor(t.office).sourceProfile.factRecord({ profileRef: p.profileRef, factKey: "dg_class", value: "Class 3", sourceKind: "machine_extracted", extractorRef: "ocr:sds-v1", confidence: "high", evidenceRecordId: sds, evidenceSection: "SDS §14" });
    expect(read.value).toBe("3");
    expect((await keyState(t, p.profileRef, "dg_class")).state).toBe("machine_suggested");
    const row = await rowOf(read.factRef);
    expect(row).toMatchObject({ sourceKind: "machine_extracted", extractorRef: "ocr:sds-v1", confidence: "high", evidenceRecordId: sds, evidenceSection: "SDS §14", verificationStatus: "unverified", reviewedByUserId: null, recordedByUserId: t.office });
    // Staff recorded the material.
    await callerFor(t.dispatcher).sourceProfile.factRecord({ profileRef: p.profileRef, factKey: "material_name", value: "  Produced   water ", sourceKind: "staff_recorded" });
    expect((await keyState(t, p.profileRef, "material_name"))).toMatchObject({ state: "staff_recorded", open: [{ value: "Produced water" }] });
    // Provenance is required and exclusive.
    await expect(callerFor(t.office).sourceProfile.factRecord({ profileRef: p.profileRef, factKey: "material_name", value: "Brine", sourceKind: "client_supplied" })).rejects.toMatchObject({ message: expect.stringMatching(/^CLIENT_UNNAMED/) });
    await expect(callerFor(t.office).sourceProfile.factRecord({ profileRef: p.profileRef, factKey: "material_name", value: "Brine", sourceKind: "staff_recorded", suppliedByName: "Pat" })).rejects.toMatchObject({ message: expect.stringMatching(/^SUPPLIER_MISMATCH/) });
    await expect(callerFor(t.office).sourceProfile.factRecord({ profileRef: p.profileRef, factKey: "material_name", value: "Brine", sourceKind: "staff_recorded", confidence: "low" })).rejects.toMatchObject({ message: expect.stringMatching(/^EXTRACTOR_MISMATCH/) });
    await expect(callerFor(t.office).sourceProfile.factRecord({ profileRef: p.profileRef, factKey: "sds_document", value: "Produced water SDS", sourceKind: "client_supplied", suppliedByName: "Pat Field" })).rejects.toMatchObject({ message: expect.stringMatching(/^SDS_WITHOUT_DOCUMENT/) });
    await expect(callerFor(t.office).sourceProfile.factRecord({ profileRef: p.profileRef, factKey: "un_number", value: "12-67", sourceKind: "staff_recorded" })).rejects.toMatchObject({ message: expect.stringMatching(/^VALUE_INVALID/) });
    await expect(callerFor(t.office).sourceProfile.factRecord({ profileRef: p.profileRef, factKey: "waste_stream_code", value: "mystery_fluid", sourceKind: "staff_recorded" })).rejects.toMatchObject({ message: expect.stringMatching(/^VALUE_INVALID/) });
  }, 60_000);

  it("refuses a verification state sent with a record, rather than ignoring it", async () => {
    const t = await tenant();
    const p = await tank(t);
    for (const extra of [{ verificationStatus: "verified" }, { reviewedByUserId: t.safety }, { reviewNote: "trust me" }]) {
      await expect(callerFor(t.office).sourceProfile.factRecord({ profileRef: p.profileRef, factKey: "un_number", value: "UN1267", sourceKind: "staff_recorded", ...extra } as never)).rejects.toMatchObject({ code: "BAD_REQUEST", message: expect.stringMatching(/Trust-bearing value refused/) });
    }
    const [[n]] = await pool.query<mysql.RowDataPacket[]>("SELECT COUNT(*) AS n FROM sourceProfileFacts f JOIN sourceProfiles p ON p.id = f.sourceProfileId WHERE p.profileRef = ?", [p.profileRef]);
    expect(Number(n!.n)).toBe(0);
  }, 60_000);
});

d("verification is a second person's act, against a document", () => {
  it("refuses the recorder, refuses a regulatory fact with no document, verifies one with a document, and never re-reviews", async () => {
    const t = await tenant();
    const p = await tank(t);
    const bare = await callerFor(t.safety).sourceProfile.factRecord({ profileRef: p.profileRef, factKey: "un_number", value: "UN1267", sourceKind: "client_supplied", suppliedByName: "Pat Field (phone)" });
    await expect(callerFor(t.safety).sourceProfile.factReview({ factRef: bare.factRef, decision: "verified", note: "I recorded this myself" })).rejects.toMatchObject({ code: "FORBIDDEN", message: expect.stringMatching(/^SELF_REVIEW/) });
    await expect(callerFor(t.management).sourceProfile.factReview({ factRef: bare.factRef, decision: "verified", note: "the client told us on the phone" })).rejects.toMatchObject({ code: "PRECONDITION_FAILED", message: expect.stringMatching(/^EVIDENCE_REQUIRED/) });
    // A rejection needs no document: the claim stays, recorded as rejected, with who and why.
    await callerFor(t.management).sourceProfile.factReview({ factRef: bare.factRef, decision: "rejected", note: "no SDS behind a phone call" });
    expect(await rowOf(bare.factRef)).toMatchObject({ verificationStatus: "rejected", reviewedByUserId: t.management, reviewNote: "no SDS behind a phone call" });
    await expect(callerFor(t.safety).sourceProfile.factReview({ factRef: bare.factRef, decision: "verified", note: "second look at it" })).rejects.toMatchObject({ message: expect.stringMatching(/^(ALREADY_REVIEWED|SELF_REVIEW)/) });
    await expect(callerFor(t.office).sourceProfile.factReview({ factRef: bare.factRef, decision: "verified", note: "the office holds no verify permission" })).rejects.toMatchObject({ code: "FORBIDDEN" });
    const sds = await evidence(t.office);
    const backed = await callerFor(t.office).sourceProfile.factRecord({ profileRef: p.profileRef, factKey: "un_number", value: "UN1267", sourceKind: "client_supplied", suppliedByContactId: t.contactId, evidenceRecordId: sds, evidenceSection: "§14", revisionLabel: "Rev 4", revisionDate: "2026-02-01" });
    await expect(callerFor(t.safety).sourceProfile.factReview({ factRef: backed.factRef, decision: "verified", note: "short" })).rejects.toMatchObject({ code: "BAD_REQUEST" });
    await callerFor(t.safety).sourceProfile.factReview({ factRef: backed.factRef, decision: "verified", note: "UN1267 in SDS rev 4 §14 matches" });
    expect(await keyState(t, p.profileRef, "un_number")).toMatchObject({ state: "verified", current: { factRef: backed.factRef, reviewedByUserId: t.safety, evidenceRecordId: sds, revisionLabel: "Rev 4" }, open: [] });
    await expect(callerFor(t.management).sourceProfile.factReview({ factRef: backed.factRef, decision: "rejected", note: "changed my mind about it" })).rejects.toMatchObject({ message: expect.stringMatching(/^ALREADY_REVIEWED/) });
  }, 60_000);

  it("replaces the verified value by verifying another, keeping the old one, and shows a disagreement as a conflict", async () => {
    const t = await tenant();
    const p = await tank(t);
    const rev4 = await evidence(t.office, "SDS rev 4"), rev5 = await evidence(t.office, "SDS rev 5");
    const first = await callerFor(t.office).sourceProfile.factRecord({ profileRef: p.profileRef, factKey: "sds_document", value: "Produced water SDS", sourceKind: "client_supplied", suppliedByContactId: t.contactId, evidenceRecordId: rev4, revisionLabel: "Rev 4", effectiveFrom: "2025-01-01", expiresOn: "2028-01-01" });
    await callerFor(t.safety).sourceProfile.factReview({ factRef: first.factRef, decision: "verified", note: "rev 4 read in full" });
    const second = await callerFor(t.office).sourceProfile.factRecord({ profileRef: p.profileRef, factKey: "sds_document", value: "Produced water SDS (rev 5)", sourceKind: "client_supplied", suppliedByContactId: t.contactId, evidenceRecordId: rev5, revisionLabel: "Rev 5" });
    // An open claim that disagrees with the verified value is a conflict until somebody decides.
    expect((await keyState(t, p.profileRef, "sds_document")).state).toBe("conflict");
    const decided = await callerFor(t.management).sourceProfile.factReview({ factRef: second.factRef, decision: "verified", note: "rev 5 supersedes rev 4" });
    expect(decided.replaced).toBe(first.factRef);
    const got = await callerFor(t.office).sourceProfile.get({ profileRef: p.profileRef });
    expect(got.resolved.find(k => k.factKey === "sds_document")).toMatchObject({ state: "verified", current: { factRef: second.factRef } });
    // Both versions are kept: the old one says what replaced it.
    expect(got.history.filter(h => h.factKey === "sds_document").map(h => [h.factRef, h.verificationStatus, h.supersededByFactRef])).toEqual([[second.factRef, "verified", null], [first.factRef, "verified", second.factRef]]);
  }, 60_000);

  it("corrects an open claim — superseding it only when the correction is verified — but never a verified one, and never with a machine suggestion", async () => {
    const t = await tenant();
    const p = await tank(t);
    const sds = await evidence(t.office);
    const wrong = await callerFor(t.office).sourceProfile.factRecord({ profileRef: p.profileRef, factKey: "packing_group", value: "II", sourceKind: "client_supplied", suppliedByName: "Pat Field" });
    await expect(callerFor(t.office).sourceProfile.factRecord({ profileRef: p.profileRef, factKey: "packing_group", value: "III", sourceKind: "machine_extracted", extractorRef: "ocr:sds-v1", confidence: "low", evidenceRecordId: sds, supersedesFactRef: wrong.factRef })).rejects.toMatchObject({ message: expect.stringMatching(/^MACHINE_CANNOT_SUPERSEDE/) });
    await expect(callerFor(t.office).sourceProfile.factRecord({ profileRef: p.profileRef, factKey: "dg_class", value: "3", sourceKind: "staff_recorded", supersedesFactRef: wrong.factRef })).rejects.toMatchObject({ message: expect.stringMatching(/^SUPERSEDES_OTHER/) });
    const right = await callerFor(t.office).sourceProfile.factRecord({ profileRef: p.profileRef, factKey: "packing_group", value: "PG III", sourceKind: "client_supplied", suppliedByName: "Pat Field", evidenceRecordId: sds, supersedesFactRef: wrong.factRef });
    expect(right).toMatchObject({ value: "III", corrects: wrong.factRef });
    // Recording the correction erases nothing: both stay open, and they disagree, so a person decides.
    expect(await rowOf(wrong.factRef)).toMatchObject({ verificationStatus: "unverified", supersededByFactId: null, supersededAt: null });
    expect(await keyState(t, p.profileRef, "packing_group")).toMatchObject({ state: "conflict", open: [{ factRef: wrong.factRef }, { factRef: right.factRef }] });
    const decided = await callerFor(t.safety).sourceProfile.factReview({ factRef: right.factRef, decision: "verified", note: "PG III in SDS §14" });
    expect(decided).toMatchObject({ corrected: wrong.factRef, replaced: null });
    expect(await rowOf(wrong.factRef)).toMatchObject({ verificationStatus: "unverified", supersededByFactId: (await rowOf(right.factRef)).id });
    expect(await keyState(t, p.profileRef, "packing_group")).toMatchObject({ state: "verified", current: { factRef: right.factRef }, open: [] });
    await expect(callerFor(t.management).sourceProfile.factReview({ factRef: wrong.factRef, decision: "rejected", note: "already corrected by the client" })).rejects.toMatchObject({ message: expect.stringMatching(/^SUPERSEDED/) });
    await expect(callerFor(t.office).sourceProfile.factRecord({ profileRef: p.profileRef, factKey: "packing_group", value: "I", sourceKind: "staff_recorded", supersedesFactRef: right.factRef })).rejects.toMatchObject({ message: expect.stringMatching(/^SUPERSEDES_REVIEWED/) });
  }, 60_000);

  it("reports a verified document past its expiry as expired, not as current", async () => {
    const t = await tenant();
    const p = await tank(t);
    const f = await callerFor(t.office).sourceProfile.factRecord({ profileRef: p.profileRef, factKey: "sds_document", value: "Old SDS", sourceKind: "staff_recorded", evidenceRecordId: await evidence(t.office), effectiveFrom: "2019-01-01", expiresOn: "2022-01-01" });
    await callerFor(t.safety).sourceProfile.factReview({ factRef: f.factRef, decision: "verified", note: "the document is genuine, but old" });
    expect((await keyState(t, p.profileRef, "sds_document")).state).toBe("verified_expired");
    expect((await callerFor(t.office).sourceProfile.list({ accountRef: t.accountRef })).profiles[0]!.summary).toMatchObject({ verified: 0, expired: 1 });
  }, 60_000);

  it("lets only one of two concurrent verifications of different values become current", async () => {
    const t = await tenant();
    const p = await tank(t);
    const a = await callerFor(t.office).sourceProfile.factRecord({ profileRef: p.profileRef, factKey: "un_number", value: "UN1267", sourceKind: "staff_recorded", evidenceRecordId: await evidence(t.office) });
    const b = await callerFor(t.office).sourceProfile.factRecord({ profileRef: p.profileRef, factKey: "un_number", value: "UN1268", sourceKind: "staff_recorded", evidenceRecordId: await evidence(t.office) });
    await Promise.all([
      callerFor(t.safety).sourceProfile.factReview({ factRef: a.factRef, decision: "verified", note: "verified as UN1267 here" }),
      callerFor(t.management).sourceProfile.factReview({ factRef: b.factRef, decision: "verified", note: "verified as UN1268 here" }),
    ]);
    const [rows] = await pool.query<mysql.RowDataPacket[]>("SELECT f.factRef FROM sourceProfileFacts f JOIN sourceProfiles p ON p.id = f.sourceProfileId WHERE p.profileRef = ? AND f.factKey = 'un_number' AND f.verificationStatus = 'verified' AND f.supersededAt IS NULL", [p.profileRef]);
    expect(rows).toHaveLength(1);
  }, 60_000);
});

d("the book is proven before access", () => {
  const site = (t: Tenant) => ({ kind: "location" as const, locationIdentityId: t.locationIdentityId });
  /** Two refusals read the same once the reference the caller sent is taken out: nothing says which one exists. */
  const sameAnswer = (a: { code?: string; message: string }, b: { code?: string; message: string }, refA: string, refB: string) => {
    expect(a.code).toBe("NOT_FOUND"); expect(b.code).toBe("NOT_FOUND");
    expect(a.message.replace(refA, "<ref>")).toBe(b.message.replace(refB, "<ref>"));
  };

  it("creates only in the caller's own book: the profile takes its customer account's book, and an owner named in the request is refused", async () => {
    const a = await tenant(), b = await tenant();
    const own = await tank(a);
    const [[row]] = await pool.query<mysql.RowDataPacket[]>("SELECT p.financialEntityId, c.financialEntityId AS accountBook, c.accountRef FROM sourceProfiles p JOIN customerAccounts c ON c.id = p.customerAccountId WHERE p.profileRef = ?", [own.profileRef]);
    expect(row).toMatchObject({ financialEntityId: a.financialEntityId, accountBook: a.financialEntityId, accountRef: a.accountRef });
    // Another organization's customer is not found — the same answer a customer that does not exist gets.
    const foreign = await callerFor(b.office).sourceProfile.create({ accountRef: a.accountRef, site: site(b), sourceKind: "tank", label: "intruder" }).catch(e => e);
    const missing = await callerFor(b.office).sourceProfile.create({ accountRef: "CUST-DOES-NOT-EXIST", site: site(b), sourceKind: "tank", label: "intruder" }).catch(e => e);
    sameAnswer(foreign, missing, a.accountRef, "CUST-DOES-NOT-EXIST");
    // Ownership sent with a create is refused, not quietly dropped, and nothing is written.
    for (const extra of [{ financialEntityId: b.financialEntityId }, { customerAccountId: 1 }, { orgRef: b.orgRef }]) {
      await expect(callerFor(a.office).sourceProfile.create({ accountRef: a.accountRef, site: site(a), sourceKind: "tank", label: `Injected ${rnd()}`, ...extra } as never)).rejects.toMatchObject({ code: "BAD_REQUEST", message: expect.stringMatching(/Ownership refused/) });
    }
    const [[n]] = await pool.query<mysql.RowDataPacket[]>("SELECT COUNT(*) AS n FROM sourceProfiles WHERE label LIKE 'Injected %' AND financialEntityId IN (?, ?)", [a.financialEntityId, b.financialEntityId]);
    expect(Number(n!.n)).toBe(0);
    expect((await callerFor(b.office).sourceProfile.list()).profiles).toEqual([]);
  }, 60_000);

  it("files the profile in its customer's book, not merely in one of the caller's books", async () => {
    const t = await tenant();
    // A second book in the same organization, opened after the first: the caller now holds both.
    const second = await entity(t.orgRef);
    const c = await callerFor(t.office).customerCommercial.customers.create({ financialEntityId: second, name: `Second-book ${rnd()}` });
    const p = await callerFor(t.office).sourceProfile.create({ accountRef: c.accountRef, site: { kind: "location", locationIdentityId: t.locationIdentityId }, sourceKind: "tank", label: "Tank in book two" });
    const [[row]] = await pool.query<mysql.RowDataPacket[]>("SELECT financialEntityId FROM sourceProfiles WHERE profileRef = ?", [p.profileRef]);
    expect(row!.financialEntityId).toBe(second);
    expect(row!.financialEntityId).not.toBe(t.financialEntityId);
  }, 60_000);

  it("lists only the caller's books, with the scope in the query before the limit, and says when a page is cut short", async () => {
    const a = await tenant(), b = await tenant();
    const own = await tank(a);   // older than every profile b is about to have
    const [[acct]] = await pool.query<mysql.RowDataPacket[]>("SELECT id FROM customerAccounts WHERE accountRef = ?", [b.accountRef]);
    const rows = Array.from({ length: 205 }, (_, i) => [`SRC-BULK-${rnd()}-${i}`, b.financialEntityId, acct!.id, b.locationIdentityId, "tank", `Bulk ${i}`, b.office]);
    await pool.query("INSERT INTO sourceProfiles (profileRef, financialEntityId, customerAccountId, locationIdentityId, sourceKind, label, createdByUserId) VALUES ?", [rows]);
    // Were the scope applied after the limit, b's 205 newer rows would fill the page and a would see nothing.
    const mine = await callerFor(a.office).sourceProfile.list();
    expect(mine.profiles.map(r => r.profileRef)).toEqual([own.profileRef]);
    expect(mine.truncated).toBe(false);
    const theirs = await callerFor(b.office).sourceProfile.list();
    expect(theirs.profiles).toHaveLength(200);
    expect(theirs.truncated).toBe(true);
    expect(theirs.profiles.some(r => r.profileRef === own.profileRef)).toBe(false);
    expect((await callerFor(b.office).sourceProfile.list({ accountRef: b.accountRef })).profiles).toHaveLength(200);
    // Narrowing to another organization's customer is answered as narrowing to one that does not exist.
    const foreign = await callerFor(b.office).sourceProfile.list({ accountRef: a.accountRef }).catch(e => e);
    const missing = await callerFor(b.office).sourceProfile.list({ accountRef: "CUST-DOES-NOT-EXIST" }).catch(e => e);
    sameAnswer(foreign, missing, a.accountRef, "CUST-DOES-NOT-EXIST");
    // The filter's choices are the customers that own sources in the caller's books — never another organization's.
    expect(mine.customers.map(c => c.accountRef)).toEqual([a.accountRef]);
    expect(theirs.customers.map(c => c.accountRef)).toEqual([b.accountRef]);
  }, 60_000);

  it("offers an archived customer's sources in the filter, because profiles outlive the account's activity", async () => {
    const t = await tenant();
    await tank(t);
    await callerFor(t.management).customerCommercial.customers.archive({ accountRef: t.accountRef, reason: "ceased trading" });
    const listed = await callerFor(t.office).sourceProfile.list();
    expect(listed.customers).toEqual([expect.objectContaining({ accountRef: t.accountRef, archived: true })]);
    expect(listed.profiles).toHaveLength(1);
  }, 60_000);

  it("answers a foreign profile or fact exactly as one that does not exist", async () => {
    const a = await tenant(), b = await tenant();
    const p = await tank(a);
    const f = await callerFor(a.office).sourceProfile.factRecord({ profileRef: p.profileRef, factKey: "material_name", value: "Produced water", sourceKind: "staff_recorded" });
    sameAnswer(await callerFor(b.office).sourceProfile.get({ profileRef: p.profileRef }).catch(e => e), await callerFor(b.office).sourceProfile.get({ profileRef: "SRC-DOES-NOT-EXIST" }).catch(e => e), p.profileRef, "SRC-DOES-NOT-EXIST");
    sameAnswer(
      await callerFor(b.office).sourceProfile.factRecord({ profileRef: p.profileRef, factKey: "material_name", value: "Brine", sourceKind: "staff_recorded" }).catch(e => e),
      await callerFor(b.office).sourceProfile.factRecord({ profileRef: "SRC-DOES-NOT-EXIST", factKey: "material_name", value: "Brine", sourceKind: "staff_recorded" }).catch(e => e),
      p.profileRef, "SRC-DOES-NOT-EXIST");
    sameAnswer(
      await callerFor(b.safety).sourceProfile.factReview({ factRef: f.factRef, decision: "rejected", note: "not mine to review" }).catch(e => e),
      await callerFor(b.safety).sourceProfile.factReview({ factRef: "SPF-DOES-NOT-EXIST", decision: "rejected", note: "not mine to review" }).catch(e => e),
      f.factRef, "SPF-DOES-NOT-EXIST");
    expect(await rowOf(f.factRef)).toMatchObject({ verificationStatus: "unverified", reviewedByUserId: null });
  }, 60_000);

  it("tells each role what the page may offer, decided by the server in the caller's organization", async () => {
    const t = await tenant();
    const p = await tank(t);
    const viewerOf = async (u: number) => (await callerFor(u).sourceProfile.get({ profileRef: p.profileRef })).viewer;
    expect(await viewerOf(t.office)).toEqual({ canWrite: true, canVerify: false, canChooseCustomer: true });
    expect(await viewerOf(t.dispatcher)).toEqual({ canWrite: true, canVerify: false, canChooseCustomer: true });
    expect(await viewerOf(t.safety)).toEqual({ canWrite: true, canVerify: true, canChooseCustomer: false });
    expect(await viewerOf(t.management)).toEqual({ canWrite: true, canVerify: true, canChooseCustomer: true });
    expect(await viewerOf(t.auditor)).toEqual({ canWrite: false, canVerify: false, canChooseCustomer: true });
    expect((await callerFor(t.safety).sourceProfile.list()).viewer).toEqual({ canWrite: true, canVerify: true, canChooseCustomer: false });
  }, 60_000);
});

d("what the review asked for", () => {
  it("does not verify a revision before it takes effect, so the value in force stays current", async () => {
    const t = await tenant();
    const p = await tank(t);
    const now4 = await callerFor(t.office).sourceProfile.factRecord({ profileRef: p.profileRef, factKey: "sds_document", value: "Produced water SDS", sourceKind: "staff_recorded", evidenceRecordId: await evidence(t.office), revisionLabel: "Rev 4", effectiveFrom: "2025-01-01" });
    await callerFor(t.safety).sourceProfile.factReview({ factRef: now4.factRef, decision: "verified", note: "rev 4, in force now" });
    const next = await callerFor(t.office).sourceProfile.factRecord({ profileRef: p.profileRef, factKey: "sds_document", value: "Produced water SDS (rev 5)", sourceKind: "staff_recorded", evidenceRecordId: await evidence(t.office), revisionLabel: "Rev 5", effectiveFrom: "2099-01-01" });
    await expect(callerFor(t.safety).sourceProfile.factReview({ factRef: next.factRef, decision: "verified", note: "rev 5 read in full" })).rejects.toMatchObject({ code: "PRECONDITION_FAILED", message: expect.stringMatching(/^NOT_YET_EFFECTIVE/) });
    expect(await keyState(t, p.profileRef, "sds_document")).toMatchObject({ current: { factRef: now4.factRef } });
    expect(await rowOf(now4.factRef)).toMatchObject({ supersededAt: null });
  }, 60_000);

  it("leaves the original claim standing when its correction is rejected", async () => {
    const t = await tenant();
    const p = await tank(t);
    const said = await callerFor(t.office).sourceProfile.factRecord({ profileRef: p.profileRef, factKey: "un_number", value: "UN1203", sourceKind: "client_supplied", suppliedByContactId: t.contactId });
    const wrongFix = await callerFor(t.dispatcher).sourceProfile.factRecord({ profileRef: p.profileRef, factKey: "un_number", value: "UN1230", sourceKind: "staff_recorded", supersedesFactRef: said.factRef });
    await callerFor(t.safety).sourceProfile.factReview({ factRef: wrongFix.factRef, decision: "rejected", note: "the SDS says UN1203, not UN1230" });
    expect(await keyState(t, p.profileRef, "un_number")).toMatchObject({ state: "client_supplied", open: [{ factRef: said.factRef }] });
    expect(await rowOf(said.factRef)).toMatchObject({ supersededAt: null, verificationStatus: "unverified" });
  }, 60_000);

  it("records a class with its subsidiary class, and verifies it whole", async () => {
    const t = await tenant();
    const p = await tank(t);
    const f = await callerFor(t.office).sourceProfile.factRecord({ profileRef: p.profileRef, factKey: "dg_class", value: "Class 3(6.1)", sourceKind: "client_supplied", suppliedByContactId: t.contactId, evidenceRecordId: await evidence(t.office), evidenceSection: "SDS §14" });
    expect(f.value).toBe("3 (6.1)");
    await callerFor(t.safety).sourceProfile.factReview({ factRef: f.factRef, decision: "verified", note: "3 (6.1) in SDS §14, sour crude" });
    expect(await keyState(t, p.profileRef, "dg_class")).toMatchObject({ state: "verified", current: { value: "3 (6.1)" } });
    await expect(callerFor(t.office).sourceProfile.factRecord({ profileRef: p.profileRef, factKey: "dg_class", value: "1.4Q", sourceKind: "staff_recorded" })).rejects.toMatchObject({ message: expect.stringMatching(/^VALUE_INVALID/) });
  }, 60_000);

  it("lets only one of several simultaneous creates of the same source succeed, and tells the rest it exists", async () => {
    const t = await tenant();
    const label = `Tank ${rnd()}`;
    const results = await Promise.allSettled(Array.from({ length: 4 }, () => tank(t, label)));
    expect(results.filter(r => r.status === "fulfilled")).toHaveLength(1);
    // Every other attempt is the CONFLICT a person can act on — not a deadlock or a second row.
    expect(results.filter(r => r.status === "rejected").map(r => (r as PromiseRejectedResult).reason?.code)).toEqual(["CONFLICT", "CONFLICT", "CONFLICT"]);
    const [[n]] = await pool.query<mysql.RowDataPacket[]>("SELECT COUNT(*) AS n FROM sourceProfiles WHERE label = ?", [label]);
    expect(Number(n!.n)).toBe(1);
  }, 60_000);

  it("closes the whole chain when a correction of a correction is verified, so the key reads verified", async () => {
    const t = await tenant();
    const p = await tank(t);
    const sds = await evidence(t.office);
    const x = await callerFor(t.office).sourceProfile.factRecord({ profileRef: p.profileRef, factKey: "packing_group", value: "II", sourceKind: "client_supplied", suppliedByName: "Pat Field (phone)" });
    const c = await callerFor(t.office).sourceProfile.factRecord({ profileRef: p.profileRef, factKey: "packing_group", value: "III", sourceKind: "staff_recorded", supersedesFactRef: x.factRef });
    const d2 = await callerFor(t.dispatcher).sourceProfile.factRecord({ profileRef: p.profileRef, factKey: "packing_group", value: "I", sourceKind: "staff_recorded", evidenceRecordId: sds, supersedesFactRef: c.factRef });
    expect((await keyState(t, p.profileRef, "packing_group")).state).toBe("conflict");
    await callerFor(t.safety).sourceProfile.factReview({ factRef: d2.factRef, decision: "verified", note: "PG I in SDS §14" });
    expect(await keyState(t, p.profileRef, "packing_group")).toMatchObject({ state: "verified", current: { factRef: d2.factRef }, open: [] });
    const dId = (await rowOf(d2.factRef)).id;
    expect(await rowOf(x.factRef)).toMatchObject({ verificationStatus: "unverified", supersededByFactId: dId });
    expect(await rowOf(c.factRef)).toMatchObject({ verificationStatus: "unverified", supersededByFactId: dId });
  }, 60_000);

  it("lets creates for different customers at the same new site run at once without deadlocking", async () => {
    const a = await tenant(), b = await tenant();
    for (let i = 0; i < 4; i++) {
      const fresh = await location();   // a site no profile names yet: every insert lands in one index gap
      const results = await Promise.allSettled([
        callerFor(a.office).sourceProfile.create({ accountRef: a.accountRef, site: { kind: "location", locationIdentityId: fresh }, sourceKind: "tank", label: `A ${i}` }),
        callerFor(b.office).sourceProfile.create({ accountRef: b.accountRef, site: { kind: "location", locationIdentityId: fresh }, sourceKind: "tank", label: `B ${i}` }),
      ]);
      expect(results.map(r => (r.status === "rejected" ? String((r.reason as Error).message) : "ok"))).toEqual(["ok", "ok"]);
    }
  }, 60_000);

  it("holds the customer's account row until its insert commits, so a second create for that customer waits and then sees the first", async () => {
    const t = await tenant();
    const site = await location();
    const label = `Tank ${rnd()}`;
    const create = () => callerFor(t.office).sourceProfile.create({ accountRef: t.accountRef, site: { kind: "location", locationIdentityId: site }, sourceKind: "tank", label }).then(() => "created", (e: { code?: string }) => e.code);
    // A gap lock on the empty site stops the first create at its insert, inside its transaction.
    const gate = await gateSite(site);
    let first: Promise<string | undefined> | undefined, second: Promise<string | undefined> | undefined;
    try {
      first = create();
      expect(await waitingOn(gate, PROFILE_INSERT)).toBe(true);
      // The second waits on the account row the first still holds — not on the site, which it never reaches.
      second = create();
      expect(await waitingOn(gate, ACCOUNT_LOCK)).toBe(true);
      await gate.end(false);
      expect([await first, await second]).toEqual(["created", "CONFLICT"]);
    } finally { await gate.end(false); await first; await second; }
    const [[n]] = await pool.query<mysql.RowDataPacket[]>("SELECT COUNT(*) AS n FROM sourceProfiles WHERE label = ?", [label]);
    expect(Number(n!.n)).toBe(1);
  }, 60_000);

  it("never makes a create wait on another customer's create at the same site, in the same book", async () => {
    const t = await tenant();
    const site = await location();
    const other = await callerFor(t.office).customerCommercial.customers.create({ financialEntityId: t.financialEntityId, name: `Southline ${rnd()}`, customerType: "producer_operator" });
    const create = (accountRef: string) => callerFor(t.office).sourceProfile.create({ accountRef, site: { kind: "location", locationIdentityId: site }, sourceKind: "tank", label: "Tank 1" }).then(() => "created", (e: Error) => e.message);
    const gate = await gateSite(site);
    let theirs: Promise<string> | undefined, ours: Promise<string> | undefined;
    try {
      theirs = create(other.accountRef);
      expect(await waitingOn(gate, PROFILE_INSERT)).toBe(true);
      // Both reach their insert while the other is still open there: neither waits on anything the other holds —
      // its account row, the book, the site, or a lock taken by the duplicate read.
      ours = create(t.accountRef);
      expect(await waitingOn(gate, PROFILE_INSERT, 2)).toBe(true);
      await gate.end(false);
      expect([await theirs, await ours]).toEqual(["created", "created"]);
    } finally { await gate.end(false); await theirs; await ours; }
  }, 60_000);

  it("refuses a create when the customer is archived while the create waits for the account", async () => {
    const t = await tenant();
    const label = `Tank ${rnd()}`;
    const archive = await held();
    try {
      await archive.c.query("SELECT id FROM customerAccounts WHERE accountRef = ? FOR UPDATE", [t.accountRef]);
      await archive.c.execute("UPDATE customerAccounts SET archivedAt = NOW() WHERE accountRef = ?", [t.accountRef]);
      // The create has read the customer as active and now waits on its row; the archive commits first.
      const create = tank(t, label).then(() => "created", (e: { code?: string }) => e.code);
      expect(await waitingOn(archive, ACCOUNT_LOCK)).toBe(true);
      await archive.end(true);
      expect(await create).toBe("PRECONDITION_FAILED");
    } finally { await archive.end(false); }
    const [[n]] = await pool.query<mysql.RowDataPacket[]>("SELECT COUNT(*) AS n FROM sourceProfiles WHERE label = ?", [label]);
    expect(Number(n!.n)).toBe(0);
  }, 60_000);

  it("keeps naming a supplier after the contact is made inactive, and stops offering them", async () => {
    const t = await tenant();
    const p = await tank(t);
    await callerFor(t.office).sourceProfile.factRecord({ profileRef: p.profileRef, factKey: "material_name", value: "Produced water", sourceKind: "client_supplied", suppliedByContactId: t.contactId });
    await pool.execute("UPDATE customerContacts SET status = 'inactive' WHERE id = ?", [t.contactId]);
    const got = await callerFor(t.office).sourceProfile.get({ profileRef: p.profileRef });
    expect(got.contacts).toEqual([]);
    expect(got.suppliers).toEqual([{ id: t.contactId, displayName: "Pat Field", status: "inactive" }]);
  }, 60_000);
});

d("the database refuses the same things when the service is bypassed", () => {
  async function seeded() {
    const t = await tenant();
    const p = await tank(t);
    const [[prof]] = await pool.query<mysql.RowDataPacket[]>("SELECT id FROM sourceProfiles WHERE profileRef = ?", [p.profileRef]);
    const f = await callerFor(t.office).sourceProfile.factRecord({ profileRef: p.profileRef, factKey: "un_number", value: "UN1267", sourceKind: "staff_recorded", evidenceRecordId: await evidence(t.office) });
    return { t, profileId: prof!.id as number, fact: await rowOf(f.factRef) };
  }
  const insert = (profileId: number, cols: Record<string, unknown>) => {
    const all = { factRef: `SPF-RAW-${rnd()}`, sourceProfileId: profileId, factKey: "un_number", value: "UN1267", sourceKind: "staff_recorded", recordedByUserId: 1, ...cols };
    return pool.execute(`INSERT INTO sourceProfileFacts (${Object.keys(all).join(",")}) VALUES (${Object.keys(all).map(() => "?").join(",")})`, Object.values(all) as never[]);
  };

  it("refuses an untraceable machine value, an SDS with no document, a verified regulatory fact with no document, and a self-review", async () => {
    const { profileId } = await seeded();
    await expect(insert(profileId, { sourceKind: "machine_extracted", extractorRef: "ocr", confidence: "high" })).rejects.toThrow(/machine_traceable_chk/);
    await expect(insert(profileId, { factKey: "sds_document", value: "SDS" })).rejects.toThrow(/sds_document_chk/);
    await expect(insert(profileId, { verificationStatus: "verified", reviewedByUserId: 2, reviewedAt: new Date(), reviewNote: "by hand" })).rejects.toThrow(/regulatory_verified_chk/);
    await expect(insert(profileId, { evidenceRecordId: 1, verificationStatus: "verified", reviewedByUserId: 1, reviewedAt: new Date(), reviewNote: "by hand" })).rejects.toThrow(/second_person_chk/);
    await expect(insert(profileId, { factKey: "material_name", value: "x", verificationStatus: "verified" })).rejects.toThrow(/reviewed_chk/);
    await expect(insert(profileId, { sourceKind: "client_supplied" })).rejects.toThrow(/client_named_chk/);
    await expect(pool.execute("INSERT INTO sourceProfiles (profileRef, financialEntityId, customerAccountId, sourceKind, label, createdByUserId) VALUES (?,1,1,'tank','no site',1)", [`SRC-RAW-${rnd()}`])).rejects.toThrow(/one_site_chk/);
  }, 60_000);

  it("never lets a fact be rewritten, re-reviewed, un-superseded or deleted, nor a profile change customer or be deleted", async () => {
    const { t, profileId, fact } = await seeded();
    await expect(pool.execute("UPDATE sourceProfileFacts SET value = 'UN1268' WHERE id = ?", [fact.id])).rejects.toThrow(/never rewritten/);
    await expect(pool.execute("UPDATE sourceProfileFacts SET evidenceRecordId = NULL WHERE id = ?", [fact.id])).rejects.toThrow(/never rewritten/);
    await expect(pool.execute("DELETE FROM sourceProfileFacts WHERE id = ?", [fact.id])).rejects.toThrow(/never deleted/);
    await pool.execute("UPDATE sourceProfileFacts SET verificationStatus = 'verified', reviewedByUserId = ?, reviewedAt = NOW(), reviewNote = 'by hand, once' WHERE id = ?", [t.safety, fact.id]);
    await expect(pool.execute("UPDATE sourceProfileFacts SET verificationStatus = 'rejected', reviewNote = 'again' WHERE id = ?", [fact.id])).rejects.toThrow(/reviewed once/);
    await expect(pool.execute("UPDATE sourceProfileFacts SET reviewedByUserId = ? WHERE id = ?", [t.management, fact.id])).rejects.toThrow(/reviewed once/);
    await pool.execute("UPDATE sourceProfileFacts SET supersededByFactId = 1, supersededAt = NOW() WHERE id = ?", [fact.id]);
    await expect(pool.execute("UPDATE sourceProfileFacts SET supersededByFactId = NULL, supersededAt = NULL WHERE id = ?", [fact.id])).rejects.toThrow(/stays superseded/);
    await expect(pool.execute("UPDATE sourceProfiles SET customerAccountId = customerAccountId + 1 WHERE id = ?", [profileId])).rejects.toThrow(/keeps the customer/);
    await expect(pool.execute("UPDATE sourceProfiles SET locationIdentityId = NULL, facilityId = 1 WHERE id = ?", [profileId])).rejects.toThrow(/keeps the customer/);
    await expect(pool.execute("DELETE FROM sourceProfiles WHERE id = ?", [profileId])).rejects.toThrow(/never deleted/);
    await expect(pool.execute("UPDATE sourceProfiles SET label = 'Tank 3 (relabelled)' WHERE id = ?", [profileId])).resolves.toBeTruthy();
  }, 60_000);
});
