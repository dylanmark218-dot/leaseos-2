/**
 * G2 — the tRPC error formatter is a global touch, so both halves are pinned over real HTTP:
 *
 *   1. a governance refusal gains `data.governance` = { reasonCode, decision, receiptRef } and nothing else;
 *   2. every other error — a plain TRPCError, an input validation failure, an unexpected throw, an
 *      UNAUTHORIZED, and a TRPCError whose cause is some other Error — leaves the server exactly as it
 *      would have with tRPC's default formatter.
 *
 * The comparison is against a control tRPC instance built with the same transformer and no formatter,
 * serving the same procedures, so "unchanged" means byte-for-byte the default shape (less the stack,
 * whose line numbers differ by construction).
 */
import { describe, expect, it } from "vitest";
import { initTRPC, TRPCError } from "@trpc/server";
import { fetchRequestHandler } from "@trpc/server/adapters/fetch";
import superjson from "superjson";
import { z } from "zod";
import { publicProcedure, router } from "./_core/trpc";
import type { TrpcContext } from "./_core/context";
import { GovernanceRefusal } from "./_core/governance/refusal";

type Proc = { query: (fn: () => never) => unknown; input: (s: z.ZodTypeAny) => { query: (fn: () => never) => unknown } };

const handlers = (p: Proc) => ({
  governed: p.query(() => {
    throw new TRPCError({ code: "FORBIDDEN", message: "That record was not found.", cause: new GovernanceRefusal({ reasonCode: "TENANT_BOUNDARY", decision: "deny", receiptRef: "GR-test" }) });
  }),
  plain: p.query(() => { throw new TRPCError({ code: "FORBIDDEN", message: "Requires assistant.use" }); }),
  unauthorized: p.query(() => { throw new TRPCError({ code: "UNAUTHORIZED", message: "Please login (10001)" }); }),
  otherCause: p.query(() => { throw new TRPCError({ code: "BAD_REQUEST", message: "bad", cause: new Error("inner") }); }),
  crash: p.query(() => { throw new Error("unexpected"); }),
  validated: p.input(z.object({ n: z.number() })).query(() => { throw new Error("unreachable"); }),
});

const governedRouter = router(handlers(publicProcedure as unknown as Proc) as never);
const control = initTRPC.context<TrpcContext>().create({ transformer: superjson });
const controlRouter = control.router(handlers(control.procedure as unknown as Proc) as never);

async function call(r: unknown, path: string, input?: unknown) {
  const qs = input === undefined ? "" : `?input=${encodeURIComponent(JSON.stringify(superjson.serialize(input)))}`;
  const res = await fetchRequestHandler({
    endpoint: "/trpc",
    req: new Request(`http://localhost/trpc/${path}${qs}`),
    router: r as never,
    // The router is passed untyped (both routers are built from an untyped handler table), so the
    // context factory is cast to match; its value is the real TrpcContext shape.
    createContext: (() => ({ req: {} as never, res: {} as never, user: null }) satisfies TrpcContext) as never,
    onError: () => {},
  });
  const body = await res.json() as { error: { json: { message: string; code: number; data: Record<string, unknown> } } };
  const shape = body.error.json;
  const { stack: _stack, ...data } = shape.data;
  return { status: res.status, message: shape.message, code: shape.code, data };
}

describe("the error formatter", () => {
  it("adds exactly the three governance fields to a governance refusal", async () => {
    const got = await call(governedRouter, "governed");
    const base = await call(controlRouter, "governed");
    expect(got.data.governance).toEqual({ reasonCode: "TENANT_BOUNDARY", decision: "deny", receiptRef: "GR-test" });
    const { governance: _g, ...rest } = got.data;
    expect({ ...got, data: rest }).toEqual(base);
    expect(base.data).not.toHaveProperty("governance");
  });

  it.each([
    ["plain", undefined],
    ["unauthorized", undefined],
    ["otherCause", undefined],
    ["crash", undefined],
    ["validated", { n: "not a number" }],
  ] as const)("leaves %s exactly as tRPC's default formatter would", async (path, input) => {
    const got = await call(governedRouter, path, input);
    const base = await call(controlRouter, path, input);
    expect(got).toEqual(base);
    expect(got.data).not.toHaveProperty("governance");
  });

  it("does not treat a look-alike cause as a refusal", async () => {
    const lookAlike = router({
      fake: publicProcedure.query(() => {
        const cause = Object.assign(new Error("x"), { data: { reasonCode: "TENANT_BOUNDARY", decision: "deny", receiptRef: "GR-1" } });
        throw new TRPCError({ code: "FORBIDDEN", message: "x", cause });
      }),
    });
    expect((await call(lookAlike, "fake")).data).not.toHaveProperty("governance");
  });
});
