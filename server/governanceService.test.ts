/**
 * G2 — evaluate, record, refuse: the service's order and its fail-closed receipt, without a database.
 * The database half (the real table, the triggers, the wired procedure) is
 * `governanceDraftWiring.db.test.ts`.
 */
import { describe, expect, it } from "vitest";
import { TRPCError } from "@trpc/server";
import { REASON_CODES } from "@shared/_core/reasonCodes";
import type { InsertGovernanceReceipt } from "../drizzle/schema";
import { SINGLE_TENANT_ID } from "./_core/actingScope";
import { GovernanceRefusal } from "./_core/governance/refusal";
import { RULESET_VERSION } from "./_core/governance/rules";
import { ruleSetHash } from "./_core/governance/evaluate";
import { assistantDraftCall, governAndRecord, receiptRowFor, type GovernedCall } from "./governanceService";

const NOW = new Date("2026-10-08T12:00:00Z");
const authz = { outcome: "allowed" as const, auditId: 4242 };

const recorder = () => {
  const rows: InsertGovernanceReceipt[] = [];
  return { rows, write: async (r: InsertGovernanceReceipt) => { rows.push(r); } };
};
const caught = async (p: Promise<unknown>) => { try { await p; } catch (e) { return e; } throw new Error("expected a refusal"); };

describe("assistantDraftCall: what the draft path asks the kernel", () => {
  it("names the person, their organization, the permission row, and no resource", () => {
    const c = assistantDraftCall({ userId: 7, organization: "ORG-A", authorization: authz, now: NOW });
    expect(c).toEqual({
      procedureName: "assistant.draft",
      authorizationDecisionId: 4242,
      request: {
        actor: { type: "user", userId: 7 },
        organization: { tenantId: "ORG-A", derivedFrom: "membership" },
        action: "assistant.draft",
        resource: null,
        context: { permission: { allowed: true, outcome: "allowed" }, now: NOW },
      },
    });
  });
  it("reads the historical single tenant as the fallback it is", () => {
    for (const organization of [null, SINGLE_TENANT_ID]) {
      expect(assistantDraftCall({ userId: 7, organization, authorization: authz, now: NOW }).request.organization)
        .toEqual({ tenantId: SINGLE_TENANT_ID, derivedFrom: "single_tenant_fallback" });
    }
  });
  it("passes a missing permission record as null, which the kernel refuses", () => {
    const c = assistantDraftCall({ userId: 7, organization: "ORG-A", authorization: undefined, now: NOW });
    expect(c.request.context.permission).toBeNull();
    expect(c.authorizationDecisionId).toBeNull();
  });
});

describe("governAndRecord", () => {
  it("allows, and writes one receipt first, whose reference it returns", async () => {
    const r = recorder();
    const out = await governAndRecord(assistantDraftCall({ userId: 7, organization: "ORG-A", authorization: authz, now: NOW }), r.write);
    expect(out.decision.decision).toBe("allow");
    expect(r.rows).toHaveLength(1);
    expect(r.rows[0]!.receiptRef).toBe(out.receiptRef);
    expect(out.receiptRef).toMatch(/^GR-[0-9a-f-]{36}$/);
  });

  it("writes a receipt for a refusal too, and refuses with the catalog's sentence and a GovernanceRefusal", async () => {
    const r = recorder();
    const e = await caught(governAndRecord(assistantDraftCall({ userId: 7, organization: "ORG-A", authorization: undefined, now: NOW }), r.write));
    expect(e).toBeInstanceOf(TRPCError);
    const err = e as TRPCError;
    expect(err.code).toBe("FORBIDDEN");
    expect(err.message).toBe(REASON_CODES.PERMISSION_NOT_EVALUATED.humanReason);
    expect(err.cause).toBeInstanceOf(GovernanceRefusal);
    expect((err.cause as GovernanceRefusal).data).toEqual({ reasonCode: "PERMISSION_NOT_EVALUATED", decision: "deny", receiptRef: r.rows[0]!.receiptRef });
    expect(r.rows).toHaveLength(1);
    expect(r.rows[0]).toMatchObject({ decision: "deny", reasonCode: "PERMISSION_NOT_EVALUATED" });
  });

  it("refuses anything short of allow — a missing input is PRECONDITION_FAILED, not permission", async () => {
    const base = assistantDraftCall({ userId: 7, organization: "ORG-A", authorization: authz, now: NOW });
    const call: GovernedCall = {
      ...base,
      request: { ...base.request, context: { ...base.request.context, requiredAcceptances: [{ policyKey: "k", currentVersion: "1", acceptableVersions: [] }], acceptances: undefined } },
    };
    const r = recorder();
    const e = (await caught(governAndRecord(call, r.write))) as TRPCError;
    expect(e.code).toBe("PRECONDITION_FAILED");
    expect((e.cause as GovernanceRefusal).data.decision).toBe("not_evaluated");
    expect(r.rows[0]!.decision).toBe("not_evaluated");
  });

  it("refuses the call when the receipt cannot be written — no silent gaps — and never reports allow", async () => {
    const e = (await caught(governAndRecord(
      assistantDraftCall({ userId: 7, organization: "ORG-A", authorization: authz, now: NOW }),
      async () => { throw new Error("insert failed"); },
    ))) as TRPCError;
    expect(e).toBeInstanceOf(TRPCError);
    expect(e.code).toBe("INTERNAL_SERVER_ERROR");
    expect(e.message).toMatch(/refused rather than acting unrecorded/);
    expect(e.cause).not.toBeInstanceOf(GovernanceRefusal);
  });
});

describe("receiptRowFor: the receipt format", () => {
  it("records the decision, its rule, the rule set, and the whole trace", async () => {
    const r = recorder();
    await governAndRecord(assistantDraftCall({ userId: 7, organization: "ORG-A", authorization: authz, now: NOW }), r.write);
    const row = r.rows[0]!;
    expect(row).toMatchObject({
      authorizationDecisionId: 4242, orgRef: "ORG-A", actorType: "user", actorId: "7", delegatedByUserId: null,
      procedureName: "assistant.draft", action: "assistant.draft", resourceType: null, resourceRef: null,
      decision: "allow", policyId: "leaseos.governance", ruleId: "no_rule_objected", authority: "leaseos_mandatory_control",
      reasonCode: "NO_RULE_OBJECTED", rulesetVersion: RULESET_VERSION, ruleSetHash: ruleSetHash(), evaluatedAt: NOW,
    });
    const trace = JSON.parse(row.traceJson) as { ruleId: string; outcome: string }[];
    expect(trace.length).toBeGreaterThanOrEqual(10);
    expect(trace.every(t => t.outcome === "no_opinion")).toBe(true);
  });
  it("names an agent by its run and keeps the person it acts for", () => {
    const base = assistantDraftCall({ userId: 7, organization: "ORG-A", authorization: authz, now: NOW });
    const call: GovernedCall = { ...base, request: { ...base.request, actor: { type: "agent", agentKey: "secretary", runRef: "RUN-9", delegatedByUserId: 7 } } };
    const row = receiptRowFor(call, { decision: "allow", policyId: "p", policyVersion: "1", ruleId: "r", authority: "leaseos_mandatory_control", reasonCode: "NO_RULE_OBJECTED", humanReason: "", remediation: null, ruleSetHash: "h", trace: [], evaluatedAt: NOW }, "GR-x");
    expect(row).toMatchObject({ actorType: "agent", actorId: "secretary/RUN-9", delegatedByUserId: 7 });
  });
});
