/**
 * G2 — what a governance refusal means, in the words of the shared catalog and no others.
 *
 * The server's error formatter adds `data.governance = { reasonCode, decision, receiptRef }` to a
 * governance refusal and to nothing else. This reads it, checks the code against the catalog the server
 * used (`shared/_core/reasonCodes.ts`), and returns that catalog entry. It never returns the error's own
 * message and never composes a sentence, so a screen that shows it cannot drift from what the server
 * decided. Anything that is not a well-formed governance refusal answers null, and the caller shows its
 * error the way it does today.
 *
 * No screen uses this yet: `fieldRoute.assistant.draft`, the one governed procedure, has no client screen
 * in this app. A screen that adds one reads its refusals through here.
 */
import { REASON_CODES, isReasonCode, type ReasonCode, type ReasonCodeEntry } from "@shared/_core/reasonCodes";

export type GovernanceReason = ReasonCodeEntry & {
  code: ReasonCode;
  decision: "deny" | "require_action" | "require_review" | "not_evaluated";
  /** The receipt that records the decision, for a person who needs to ask about it. */
  receiptRef: string;
};

const DECISIONS = ["deny", "require_action", "require_review", "not_evaluated"] as const;

export function governanceReasonOf(error: unknown): GovernanceReason | null {
  const g = (error as { data?: { governance?: unknown } } | null | undefined)?.data?.governance;
  if (!g || typeof g !== "object") return null;
  const { reasonCode, decision, receiptRef } = g as Record<string, unknown>;
  if (typeof reasonCode !== "string" || !isReasonCode(reasonCode)) return null;
  if (typeof decision !== "string" || !(DECISIONS as readonly string[]).includes(decision)) return null;
  if (typeof receiptRef !== "string" || receiptRef.length === 0) return null;
  const entry = REASON_CODES[reasonCode];
  return {
    code: reasonCode,
    decision: decision as GovernanceReason["decision"],
    receiptRef,
    humanReason: entry.humanReason,
    remediation: entry.remediation,
  };
}
