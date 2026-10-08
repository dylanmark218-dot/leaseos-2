/**
 * T3 — rule proposals and their verification (owner ruling T3-D1), through the real procedures against a
 * real database.
 *
 * Every instrument, citation and allowance below is a **test fixture**, not a verified reading of any law.
 * Each run uses a jurisdiction no other run or suite uses, so its ledger rows are its own.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import mysql from "mysql2/promise";
import { appRouter } from "./routers";
import { grantUserRole } from "./db";
import type { DomainRole } from "./_core/recordsAuthorization";

const URL = process.env.DATABASE_URL;

describe("rule proposals — preconditions", () => {
  it("runs against a real database", () => {
    expect(URL, "DATABASE_URL must be set: a skipped rule-proposal suite proves nothing").toBeTruthy();
  });
});

const d = URL ? describe : describe.skip;
let pool: mysql.Pool;
let userSeq = 948_000_000 + Math.floor(Math.random() * 50_000);
const rnd = () => Math.random().toString(36).slice(2, 8).toUpperCase();
const key = (p: string) => `${p}-${Date.now().toString(36)}-${rnd()}`.toUpperCase();
beforeAll(async () => { if (URL) pool = mysql.createPool({ uri: URL, connectionLimit: 4 }); });
afterAll(async () => { await pool?.end(); });
const callerFor = (id: number) => appRouter.createCaller({ req: {} as never, res: {} as never, user: { id, role: "user" } as never });

async function org() {
  const orgRef = `ORG-${rnd()}`;
  await pool.execute("INSERT INTO organizations (orgRef, name, status) VALUES (?,?,'active')", [orgRef, `o ${orgRef}`]);
  return orgRef;
}
async function member(orgRef: string, role: DomainRole) {
  const id = userSeq++;
  await grantUserRole({ userId: id, role, scopeType: "global", grantedByUserId: 1, grantedAt: new Date() });
  await pool.execute(
    "INSERT INTO organizationMemberships (membershipRef, orgRef, userId, membershipType, status, effectiveFrom, createdByUserId) VALUES (?,?,?,'employee','active','2020-01-01',1)",
    [`MEM-${rnd()}`, orgRef, id]);
  return id;
}
/** Proposer, two independent verifiers, a dispatcher and two shop leads, all in one organization. */
async function team(orgRef: string) {
  return {
    orgRef,
    proposer: await member(orgRef, "safety"),
    verifier: await member(orgRef, "legal"),
    second: await member(orgRef, "management"),
    dispatcher: await member(orgRef, "dispatcher"),
    shop: await member(orgRef, "shop_lead"),
    shop2: await member(orgRef, "shop_lead"),
  };
}
type Team = Awaited<ReturnType<typeof team>>;
/** A jurisdiction code no other run or suite uses. */
const freshJurisdiction = () => `CA-X${Math.random().toString(36).replace(/[^a-z]/g, "").slice(0, 3).toUpperCase().padEnd(3, "Q")}`;

const proposal = (jurisdiction: string, groups: { single?: number; tandem?: number; tridem?: number } = { single: 9_100, tandem: 17_000 }) => ({
  ruleFamily: "axle_load_limit" as const, jurisdiction,
  payload: { groups, unit: "kg" as const },
  authorityType: "law" as const,
  instrumentTitle: "Fixture Vehicle Weights Regulation", issuingAuthority: "Fixture Ministry of Transportation",
  sourceSection: "s. 4(1), Schedule 1", citationUrl: "https://kings-printer.alberta.ca/fixture-vehicle-weights",
});
const propose = (t: Team, jurisdiction: string, groups?: { single?: number; tandem?: number; tridem?: number }) =>
  callerFor(t.proposer).compliance.ruleProposalCreate(proposal(jurisdiction, groups));
const verify = (userId: number, proposalRef: string, decision: "approve" | "reject" = "approve") =>
  callerFor(userId).compliance.ruleProposalVerify({ proposalRef, decision, reason: "Checked against the cited section and schedule" });
const second = (userId: number, proposalRef: string, decision: "approve" | "reject" = "approve") =>
  callerFor(userId).compliance.ruleProposalSecondApprove({ proposalRef, decision, reason: "Independently checked against the cited section" });

/* ---- route fixtures: a unit owned by the organization, a ban on one segment ---- */

async function unitOf(t: Team) {
  const [u] = await pool.execute<mysql.ResultSetHeader>("INSERT INTO units (unitNumber, vehicleType, inspectionStatus, maintenanceStatus, createdAt) VALUES (?, 'vac truck', 'current', 'clear', NOW())", [key("U").slice(0, 20)]);
  const unitId = Number(u.insertId);
  await pool.execute("INSERT INTO coreRecordOwnership (orgRef, recordType, recordId, assignedByUserId) VALUES (?, 'unit', ?, 1)", [t.orgRef, unitId]);
  // Declared: steer 6,000 kg on one axle, drive 14,000 kg on two (a tandem).
  await callerFor(t.shop).spatial.vehicleProfileSet({
    unitId, heightM: 4.0, widthM: 2.6, lengthM: 20, emptyWeightKg: 12_000, source: "shop_measured",
    axleGroups: [{ name: "steer", axles: 1, emptyKg: 5_000, loadedKg: 6_000 }, { name: "drive", axles: 2, emptyKg: 7_000, loadedKg: 14_000 }],
  });
  await callerFor(t.shop2).spatial.vehicleProfileVerify({ unitId });
  return unitId;
}
async function banOn(t: Team, segmentId: string, percent: number, jurisdiction: string) {
  const r = await callerFor(t.dispatcher).spatial.restrictionRecord({ jurisdiction, roadRef: "Fixture Rd", segmentId, segmentLabel: "Fixture Rd", check: "road_ban_level", limitValue: percent, unit: "percent", textValue: null, effectiveFrom: null, effectiveTo: null, source: "fixture road ban order" });
  await callerFor(t.proposer).spatial.restrictionVerify({ restrictionRef: r.restrictionRef, sourceDocumentEvidenceId: 1 });
}
async function banResult(t: Team, unitId: number, segmentId: string) {
  const v = await callerFor(t.dispatcher).spatial.routeEvaluateSegments({ unitId, segments: [{ segmentId, label: "Fixture Rd", lengthKm: 5 }], requiredChecks: ["road_ban_level"] });
  return v.evidence.find((e: { check: string; segmentId: string }) => e.check === "road_ban_level" && e.segmentId === segmentId)!;
}

/* ------------------------------------------------------------------ */

d("proposing a rule: what the server decides, and what it refuses", () => {
  it("stores an UNVERIFIED proposal whose rule ref the server derives from the jurisdiction and the proposer's organization", async () => {
    const t = await team(await org());
    const j = freshJurisdiction();
    const p = await propose(t, j);
    expect(p.level).toBe("UNVERIFIED");
    expect(p.ruleRef).toBe(`${j}@${t.orgRef}`);
    expect(p.approvalsRequired).toBe(2);              // law that blocks dispatch: two independent verifiers
    expect(p.contentHash).toMatch(/^[0-9a-f]{64}$/);
    const [[row]] = await pool.query<mysql.RowDataPacket[]>("SELECT orgRef, ruleRef, dispatchEffect, domain, proposedByUserId FROM ruleProposals WHERE proposalRef = ?", [p.proposalRef]) as unknown as [mysql.RowDataPacket[]];
    expect(row).toMatchObject({ orgRef: t.orgRef, ruleRef: `${j}@${t.orgRef}`, dispatchEffect: "BLOCK", domain: "route", proposedByUserId: t.proposer });
  }, 60_000);

  it("ignores a caller-supplied rule ref or organization", async () => {
    const t = await team(await org());
    const j = freshJurisdiction();
    const p = await callerFor(t.proposer).compliance.ruleProposalCreate({ ...proposal(j), ruleRef: "CA-AB", orgRef: "ORG-SOMEONE-ELSE" } as never);
    expect(p.ruleRef).toBe(`${j}@${t.orgRef}`);
  }, 60_000);

  it("refuses any family but the axle-load ledger (T3-D1 rule-out)", async () => {
    const t = await team(await org());
    await expect(callerFor(t.proposer).compliance.ruleProposalCreate({ ...proposal(freshJurisdiction()), ruleFamily: "hos_limit" } as never)).rejects.toThrow();
    await expect(callerFor(t.proposer).compliance.ruleProposalCreate({ ...proposal(freshJurisdiction()), ruleFamily: "compliance_requirement" } as never)).rejects.toThrow();
  }, 60_000);

  it("refuses an allowance set with no group, a non-positive allowance, or a jurisdiction no road ban can name", async () => {
    const t = await team(await org());
    await expect(propose(t, freshJurisdiction(), {})).rejects.toThrow(/NO_ALLOWANCES/);
    await expect(propose(t, freshJurisdiction(), { tandem: 0 })).rejects.toThrow();
    await expect(propose(t, "Municipal District 15")).rejects.toThrow(/JURISDICTION/);
  }, 60_000);

  it("refuses a citation that is not on a recognized authority's domain", async () => {
    const t = await team(await org());
    await expect(callerFor(t.proposer).compliance.ruleProposalCreate({ ...proposal(freshJurisdiction()), citationUrl: "https://example.com/weights" }))
      .rejects.toThrow(/CITATION/);
  }, 60_000);

  it("is closed to a role without compliance.rule.propose", async () => {
    const t = await team(await org());
    await expect(callerFor(t.dispatcher).compliance.ruleProposalCreate(proposal(freshJurisdiction()))).rejects.toMatchObject({ code: "FORBIDDEN" });
  }, 60_000);
});

d("verifying a rule: three different people, then the ledger", () => {
  it("promotes on the second independent approval, and records who did what against the proposed content", async () => {
    const t = await team(await org());
    const j = freshJurisdiction();
    const p = await propose(t, j);
    expect((await verify(t.verifier, p.proposalRef)).outcome).toBe("awaiting_second_approval");
    const done = await second(t.second, p.proposalRef);
    expect(done.outcome).toBe("promoted");
    expect(done.promotionRef).toMatch(/^RULE-PROM/);
    expect(done.verifierUserIds).toEqual([t.verifier, t.second]);

    const [[ledger]] = await pool.query<mysql.RowDataPacket[]>("SELECT ruleFamily, ruleRef, proposedByUserId, verifiedByUserId, secondVerifierUserId, dispatchEffect, verificationLevel, payloadJson FROM hosRuleLimitHistory WHERE promotionRef = ?", [done.promotionRef]) as unknown as [mysql.RowDataPacket[]];
    expect(ledger).toMatchObject({ ruleFamily: "axle_load_limit", ruleRef: `${j}@${t.orgRef}`, proposedByUserId: t.proposer, verifiedByUserId: t.verifier, secondVerifierUserId: t.second, dispatchEffect: "BLOCK", verificationLevel: "CITATION_VERIFIED" });
    expect(JSON.parse(ledger!.payloadJson)).toEqual({ groups: { single: 9_100, tandem: 17_000 }, unit: "kg" });

    const prov = await callerFor(t.proposer).compliance.ruleProposalProvenance({ proposalRef: p.proposalRef });
    expect(prov.level).toBe("CITATION_VERIFIED");
    expect(prov.events.map((e: { eventType: string }) => e.eventType)).toEqual(["approved", "approved", "promoted"]);
    expect(new Set(prov.events.map((e: { contentHash: string }) => e.contentHash))).toEqual(new Set([p.contentHash]));
  }, 60_000);

  it("never lets the proposer verify their own rule", async () => {
    const t = await team(await org());
    const p = await propose(t, freshJurisdiction());
    await expect(verify(t.proposer, p.proposalRef)).rejects.toMatchObject({ code: "FORBIDDEN" });
  }, 60_000);

  it("never lets one person give both approvals", async () => {
    const t = await team(await org());
    const legal2 = t.verifier;                       // legal holds both verify and second_approve
    const p = await propose(t, freshJurisdiction());
    await verify(legal2, p.proposalRef);
    await expect(second(legal2, p.proposalRef)).rejects.toMatchObject({ code: "FORBIDDEN" });
  }, 60_000);

  it("takes the steps in order: no second approval without a first, no second first approval", async () => {
    const t = await team(await org());
    const p = await propose(t, freshJurisdiction());
    await expect(second(t.second, p.proposalRef)).rejects.toThrow(/STEP_OUT_OF_ORDER/);
    await verify(t.verifier, p.proposalRef);
    const thirdPerson = await member(t.orgRef, "legal");
    await expect(verify(thirdPerson, p.proposalRef)).rejects.toThrow(/STEP_OUT_OF_ORDER/);
  }, 60_000);

  it("keeps the second approval to holders of compliance.requirement.second_approve", async () => {
    const t = await team(await org());
    const p = await propose(t, freshJurisdiction());
    await verify(t.verifier, p.proposalRef);
    const safety2 = await member(t.orgRef, "safety");   // safety may verify, not second-approve
    await expect(second(safety2, p.proposalRef)).rejects.toMatchObject({ code: "FORBIDDEN" });
  }, 60_000);

  it("a rejection resets the pending approvals: the next approval is a first approval again", async () => {
    const t = await team(await org());
    const p = await propose(t, freshJurisdiction());
    await verify(t.verifier, p.proposalRef);
    expect((await second(t.second, p.proposalRef, "reject")).outcome).toBe("rejected");
    await expect(second(t.second, p.proposalRef)).rejects.toThrow(/STEP_OUT_OF_ORDER/);
    expect((await verify(t.second, p.proposalRef)).outcome).toBe("awaiting_second_approval");
  }, 60_000);

  it("honours the organization's verification policy: where an admitted source document is required, citation verification is closed", async () => {
    const t = await team(await org());
    const p = await propose(t, freshJurisdiction());
    await callerFor(t.second).compliance.verificationPolicySet({ domain: "route", mode: "SOURCE_DOCUMENT_REQUIRED", reason: "Route rules must be bound to an admitted source document" });
    await expect(verify(t.verifier, p.proposalRef)).rejects.toThrow(/SOURCE_DOCUMENT_REQUIRED/);
    const prov = await callerFor(t.proposer).compliance.ruleProposalProvenance({ proposalRef: p.proposalRef });
    expect(prov.events).toEqual([]);                  // nothing was recorded
  }, 60_000);

  it("refuses any approval once the proposal is promoted", async () => {
    const t = await team(await org());
    const p = await propose(t, freshJurisdiction());
    await verify(t.verifier, p.proposalRef);
    await second(t.second, p.proposalRef);
    const late = await member(t.orgRef, "legal");
    await expect(verify(late, p.proposalRef)).rejects.toThrow(/ALREADY_PROMOTED/);
  }, 60_000);
});

d("tenancy: a proposal and the rule it becomes belong to one organization", () => {
  it("another organization cannot read, verify or second-approve the proposal", async () => {
    const A = await team(await org());
    const B = await team(await org());
    const p = await propose(A, freshJurisdiction());
    await expect(callerFor(B.proposer).compliance.ruleProposalProvenance({ proposalRef: p.proposalRef })).rejects.toMatchObject({ code: "NOT_FOUND" });
    await expect(verify(B.verifier, p.proposalRef)).rejects.toMatchObject({ code: "NOT_FOUND" });
    await verify(A.verifier, p.proposalRef);
    await expect(second(B.second, p.proposalRef)).rejects.toMatchObject({ code: "NOT_FOUND" });
  }, 60_000);

  it("a verified rule resolves road bans for its own organization's units and for no one else's", async () => {
    const A = await team(await org());
    const B = await team(await org());
    const j = freshJurisdiction();
    const unitA = await unitOf(A), unitB = await unitOf(B);
    const segA = key("SEG").slice(0, 60), segB = key("SEG").slice(0, 60);
    await banOn(A, segA, 75, j);
    await banOn(B, segB, 75, j);
    // before: no verified rule anywhere — UNKNOWN for both
    expect((await banResult(A, unitA, segA)).result).toBe("unknown");

    const p = await propose(A, j);
    await verify(A.verifier, p.proposalRef);
    await second(A.second, p.proposalRef);

    // A: 75% of A's verified 17,000 kg tandem = 12,750 kg; the 14,000 kg tandem fails, and the rule is cited
    const a = await banResult(A, unitA, segA);
    expect(a.result).toBe("fail");
    expect(a.reason).toContain("12750");
    // B: the same jurisdiction, the same ban — and still no rule B's people verified
    const b = await banResult(B, unitB, segB);
    expect(b.result).toBe("unknown");
    expect(b.reason).toContain(`${j}@${B.orgRef}`);
  }, 120_000);
});

d("append-only: the database refuses edits and deletions", () => {
  it("rejects UPDATE and DELETE on proposals and on their events", async () => {
    const t = await team(await org());
    const p = await propose(t, freshJurisdiction());
    await verify(t.verifier, p.proposalRef);
    await expect(pool.execute("UPDATE ruleProposals SET payloadJson = '{}' WHERE proposalRef = ?", [p.proposalRef])).rejects.toThrow(/immutable/);
    await expect(pool.execute("DELETE FROM ruleProposals WHERE proposalRef = ?", [p.proposalRef])).rejects.toThrow(/never deleted/);
    await expect(pool.execute("UPDATE ruleProposalEvents e JOIN ruleProposals p ON p.id = e.proposalId SET e.actorUserId = 1 WHERE p.proposalRef = ?", [p.proposalRef])).rejects.toThrow(/append-only/);
    await expect(pool.execute("DELETE e FROM ruleProposalEvents e JOIN ruleProposals p ON p.id = e.proposalId WHERE p.proposalRef = ?", [p.proposalRef])).rejects.toThrow(/never deleted/);
  }, 60_000);
});
