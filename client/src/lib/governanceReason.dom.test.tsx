/**
 * G2 — the client reads a governance refusal through the shared catalog only.
 */
import { describe, expect, it } from "vitest";
import { TRPCClientError } from "@trpc/client";
import { REASON_CODES } from "@shared/_core/reasonCodes";
import { governanceReasonOf } from "./governanceReason";

const refusal = (governance: unknown, message = "server text") => Object.assign(new Error(message), { data: { code: "FORBIDDEN", governance } });

describe("governanceReasonOf", () => {
  it("returns the catalog entry for a well-formed refusal, never the error's own message", () => {
    const r = governanceReasonOf(refusal({ reasonCode: "TENANT_BOUNDARY", decision: "deny", receiptRef: "GR-1" }, "something the server said"));
    expect(r).toEqual({
      code: "TENANT_BOUNDARY", decision: "deny", receiptRef: "GR-1",
      humanReason: REASON_CODES.TENANT_BOUNDARY.humanReason,
      remediation: REASON_CODES.TENANT_BOUNDARY.remediation,
    });
    expect(JSON.stringify(r)).not.toContain("something the server said");
  });

  it("reads a real TRPCClientError's data", () => {
    const e = TRPCClientError.from({ error: { message: "x", code: -32003, data: { code: "FORBIDDEN", httpStatus: 403, governance: { reasonCode: "AGENT_CANNOT_SIGN", decision: "deny", receiptRef: "GR-2" } } } } as never);
    expect(governanceReasonOf(e)?.humanReason).toBe(REASON_CODES.AGENT_CANNOT_SIGN.humanReason);
  });

  it("answers null for every error that is not a governance refusal", () => {
    expect(governanceReasonOf(new Error("plain"))).toBeNull();
    expect(governanceReasonOf(Object.assign(new Error("x"), { data: { code: "FORBIDDEN" } }))).toBeNull();
    expect(governanceReasonOf(null)).toBeNull();
    expect(governanceReasonOf(undefined)).toBeNull();
  });

  it("refuses a code outside the catalog, an unknown decision, or a missing receipt, rather than inventing words", () => {
    expect(governanceReasonOf(refusal({ reasonCode: "MADE_UP", decision: "deny", receiptRef: "GR-1" }))).toBeNull();
    expect(governanceReasonOf(refusal({ reasonCode: "TENANT_BOUNDARY", decision: "allow", receiptRef: "GR-1" }))).toBeNull();
    expect(governanceReasonOf(refusal({ reasonCode: "TENANT_BOUNDARY", decision: "deny" }))).toBeNull();
    expect(governanceReasonOf(refusal({ reasonCode: "toString", decision: "deny", receiptRef: "GR-1" }))).toBeNull();
  });
});
