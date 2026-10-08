/**
 * G2 — how a governance refusal crosses the wire.
 *
 * Pure. A governed procedure that is refused throws a `TRPCError` whose `cause` is a `GovernanceRefusal`.
 * The tRPC error formatter (`server/_core/trpc.ts`) reads it with `governanceErrorData` and adds exactly
 * three fields to the error's `data`: the reason code, the decision, and the receipt that records it.
 *
 * No wording travels here. The client looks the code up in `shared/_core/reasonCodes.ts`, the same
 * catalog the server's message came from, so the two cannot drift apart and nobody invents a sentence
 * on the way through.
 */
import { isReasonCode, type ReasonCode } from "@shared/_core/reasonCodes";
import type { DecisionKind } from "./decision";

export type GovernanceErrorData = { reasonCode: ReasonCode; decision: Exclude<DecisionKind, "allow">; receiptRef: string };

const REFUSAL_KINDS: readonly Exclude<DecisionKind, "allow">[] = ["deny", "require_action", "require_review", "not_evaluated"];

export class GovernanceRefusal extends Error {
  readonly data: GovernanceErrorData;
  constructor(data: GovernanceErrorData) {
    super(`${data.reasonCode} (${data.receiptRef})`);
    this.name = "GovernanceRefusal";
    this.data = data;
  }
}

/**
 * The fields the formatter adds, or null for every error that is not a governance refusal — which is
 * every error in the system except the one governed path. Validated rather than trusted: a cause that
 * merely looks like a refusal adds nothing.
 */
export function governanceErrorData(cause: unknown): GovernanceErrorData | null {
  if (!(cause instanceof GovernanceRefusal)) return null;
  const { reasonCode, decision, receiptRef } = cause.data;
  if (!isReasonCode(reasonCode) || !REFUSAL_KINDS.includes(decision) || typeof receiptRef !== "string") return null;
  return { reasonCode, decision, receiptRef };
}
