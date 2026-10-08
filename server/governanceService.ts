/**
 * G2 — run the governance kernel for one request, record the receipt, and refuse when it says no.
 *
 * The kernel (`server/_core/governance/`) is pure and decides. This is the one place that turns its
 * decision into effects, in a fixed order:
 *
 *   1. Evaluate.
 *   2. Write the receipt — for every evaluation, allow included, before the governed work runs.
 *   3. If the receipt could not be written, refuse. A receipt trail with silent gaps is worse than none:
 *      it looks complete and is not (owner decision, 2026-10-08). This is stricter than the permission
 *      ledger's rule for non-sensitive permissions, on purpose.
 *   4. If the decision is anything but allow, refuse with the catalog's own sentence and a
 *      `GovernanceRefusal` cause carrying the code and the receipt.
 *
 * G2 wires exactly one procedure through this: `fieldRoute.assistant.draft`.
 */
import { randomUUID } from "node:crypto";
import { TRPCError } from "@trpc/server";
import { governanceReceipts, type InsertGovernanceReceipt } from "../drizzle/schema";
import { getDb } from "./db";
import { evaluate } from "./_core/governance/evaluate";
import { RULESET_VERSION } from "./_core/governance/rules";
import { GovernanceRefusal } from "./_core/governance/refusal";
import { SINGLE_TENANT_ID } from "./_core/actingScope";
import type { GovernanceActor, GovernanceDecision, GovernanceRequest } from "./_core/governance/decision";

export type GovernedCall = {
  /** The tRPC procedure being governed, as the permission ledger names it. */
  procedureName: string;
  request: GovernanceRequest;
  /** The `authorizationDecisions` row the permission layer wrote for this call, when it wrote one. */
  authorizationDecisionId: number | null;
};

export type ReceiptWriter = (row: InsertGovernanceReceipt) => Promise<void>;

const actorIdOf = (a: GovernanceActor): string => {
  switch (a.type) {
    case "user": return String(a.userId);
    case "external": return a.identityRef;
    case "integration": return a.clientRef;
    case "agent": return `${a.agentKey}/${a.runRef}`.slice(0, 64);
    case "system": return a.component.slice(0, 64);
  }
};

/** The receipt row for one decision. Exported so the shape is tested without a database. */
export function receiptRowFor(call: GovernedCall, d: GovernanceDecision, receiptRef: string): InsertGovernanceReceipt {
  const { request } = call;
  return {
    receiptRef,
    authorizationDecisionId: call.authorizationDecisionId,
    orgRef: request.organization.tenantId,
    actorType: request.actor.type,
    actorId: actorIdOf(request.actor),
    delegatedByUserId: request.actor.type === "agent" ? request.actor.delegatedByUserId : null,
    procedureName: call.procedureName,
    action: request.action.slice(0, 120),
    resourceType: request.resource?.type ?? null,
    resourceRef: request.resource?.ref ?? null,
    decision: d.decision,
    policyId: d.policyId,
    policyVersion: d.policyVersion,
    ruleId: d.ruleId,
    authority: d.authority,
    reasonCode: d.reasonCode,
    rulesetVersion: RULESET_VERSION,
    ruleSetHash: d.ruleSetHash,
    traceJson: JSON.stringify(d.trace),
    evaluatedAt: d.evaluatedAt,
  };
}

/** The production writer. No database is a failure to record, and so a refusal — never a skip. */
export const writeReceipt: ReceiptWriter = async row => {
  const db = await getDb();
  if (!db) throw new Error("Database unavailable");
  await db.insert(governanceReceipts).values(row);
};

/**
 * Evaluate, record, and refuse unless allowed. Returns the decision and its receipt reference when the
 * call may proceed.
 */
export async function governAndRecord(
  call: GovernedCall,
  write: ReceiptWriter = writeReceipt,
): Promise<{ decision: GovernanceDecision; receiptRef: string }> {
  const decision = evaluate(call.request);
  const receiptRef = `GR-${randomUUID()}`;

  try {
    await write(receiptRowFor(call, decision, receiptRef));
  } catch {
    throw new TRPCError({
      code: "INTERNAL_SERVER_ERROR",
      message: `Governance receipt could not be recorded for ${call.procedureName} — refused rather than acting unrecorded`,
    });
  }

  if (decision.decision !== "allow") {
    throw new TRPCError({
      code: decision.decision === "deny" ? "FORBIDDEN" : "PRECONDITION_FAILED",
      message: decision.humanReason,
      cause: new GovernanceRefusal({ reasonCode: decision.reasonCode, decision: decision.decision, receiptRef }),
    });
  }
  return { decision, receiptRef };
}

/**
 * The governed call for `fieldRoute.assistant.draft`, the one procedure G2 wires.
 *
 * The person dictating is the actor: the model drafts, but a draft is a proposal a person reviews, and
 * the request is theirs. The organization is the one the permission gate already resolved. No resource
 * is named: the procedure's own scope guard has already refused any record outside the caller's
 * organization, and G2 wires — it does not re-decide what that guard decides. A missing permission
 * record is passed as null, which the kernel refuses (fail closed).
 */
export function assistantDraftCall(args: {
  userId: number;
  organization: string | null;
  authorization: { outcome: "allowed"; auditId: number | null } | undefined;
  now: Date;
}): GovernedCall {
  const tenantId = args.organization ?? SINGLE_TENANT_ID;
  return {
    procedureName: "assistant.draft",
    authorizationDecisionId: args.authorization?.auditId ?? null,
    request: {
      actor: { type: "user", userId: args.userId },
      organization: { tenantId, derivedFrom: tenantId === SINGLE_TENANT_ID ? "single_tenant_fallback" : "membership" },
      action: "assistant.draft",
      resource: null,
      context: {
        permission: args.authorization ? { allowed: true, outcome: args.authorization.outcome } : null,
        now: args.now,
      },
    },
  };
}
