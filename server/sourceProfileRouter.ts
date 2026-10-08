/**
 * Integration Checkpoint 2 — the source profile's tRPC door.
 *
 * Every procedure is role-authorized by name (`source_profile.read` / `.write` / `.verify`). Every handler names the
 * book boundary it stands on — `commercialScope(ctx.user.id, financeScopeFor)`, the caller's acting organization and
 * the books it owns, resolved server-side from the live membership — the customerCommercialRouter convention that
 * `financeScopeCoverage.test.ts` reads. Ownership is never taken from input: a profile's book and customer come from
 * the customer account the caller's books hold, and an owner sent with a create is refused, not ignored. A create
 * or record names no verification state either: the only way a fact becomes verified is `sourceProfile.factReview`
 * by a second person. The service owns the transactions; nothing here writes a row.
 *
 * `viewer` says what this caller may do on the screen, decided here by `authorize` in the organization the gate
 * decided in (the `seesRates` idiom): the server still refuses whatever it refuses; the flags only stop the page
 * offering a control that would be refused.
 */
import { z } from "zod";
import { roleProcedure, router } from "./_core/trpc";
import { financeScopeFor } from "./_core/entityScope";
import { authorize, type Permission } from "./_core/recordsAuthorization";
import { commercialScope } from "./customerCommercialService";
import * as svc from "./sourceProfileService";
import { FACT_CONFIDENCES, FACT_KEYS, FACT_SOURCE_KINDS, SOURCE_KINDS } from "../shared/sourceProfileVocabulary";

const rolesOf = (ctx: unknown) => ((ctx as { roles?: readonly string[] }).roles ?? []) as readonly string[];
const actorOf = (ctx: { user: { id: number } }) => ({ userId: ctx.user.id, roles: rolesOf(ctx) });
const may = (ctx: { user: { id: number } }, permission: Permission) => authorize({ userId: ctx.user.id, roles: rolesOf(ctx) as never, permission, organization: (ctx as { organization?: string | null }).organization ?? null }).allowed;
/** What the page may offer this caller. Adding a source also needs the customer list, which `commercial.customer.read` gates. */
const viewerOf = (ctx: { user: { id: number } }) => ({ canWrite: may(ctx, "source_profile.write"), canVerify: may(ctx, "source_profile.verify"), canChooseCustomer: may(ctx, "commercial.customer.read") });

const REF = z.string().min(1).max(64);
const DAY = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "a calendar date, YYYY-MM-DD");
/** The trust-bearing fields: established by `factReview` alone, never by whoever records the fact (the routers.ts REFUSED idiom). */
const REFUSED = z.undefined({ message: "Trust-bearing value refused: a fact is verified or rejected by a second person's review, never when it is recorded." }).optional();
/** Ownership is the customer account's book, never the caller's say-so. */
const OWNER_REFUSED = z.undefined({ message: "Ownership refused: a source profile belongs to the book of the customer account it is created for, never to one named in the request." }).optional();

export const sourceProfileRouter = router({
  list: roleProcedure("sourceProfile.list")
    .input(z.object({ accountRef: REF.optional(), locationIdentityId: z.number().int().positive().optional(), facilityId: z.number().int().positive().optional() }).optional())
    .query(async ({ ctx, input }) => ({ ...(await svc.profileList(await commercialScope(ctx.user.id, financeScopeFor), input ?? {})), viewer: viewerOf(ctx) })),

  get: roleProcedure("sourceProfile.get")
    .input(z.object({ profileRef: REF }))
    .query(async ({ ctx, input }) => ({ ...(await svc.profileGet(await commercialScope(ctx.user.id, financeScopeFor), input.profileRef)), viewer: viewerOf(ctx) })),

  create: roleProcedure("sourceProfile.create")
    .input(z.object({
      accountRef: REF,
      site: z.discriminatedUnion("kind", [
        z.object({ kind: z.literal("location"), locationIdentityId: z.number().int().positive() }),
        z.object({ kind: z.literal("facility"), facilityId: z.number().int().positive() }),
      ]),
      sourceKind: z.enum(SOURCE_KINDS),
      label: z.string().min(1).max(160),
      clientIdentifier: z.string().max(80).nullable().optional(),
      financialEntityId: OWNER_REFUSED,
      customerAccountId: OWNER_REFUSED,
      orgRef: OWNER_REFUSED,
    }))
    .mutation(async ({ ctx, input }) => svc.profileCreate(await commercialScope(ctx.user.id, financeScopeFor), actorOf(ctx), input)),

  factRecord: roleProcedure("sourceProfile.factRecord")
    .input(z.object({
      profileRef: REF,
      factKey: z.enum(FACT_KEYS),
      value: z.string().min(1).max(255),
      sourceKind: z.enum(FACT_SOURCE_KINDS),
      suppliedByContactId: z.number().int().positive().nullable().optional(),
      suppliedByName: z.string().max(160).nullable().optional(),
      extractorRef: z.string().max(120).nullable().optional(),
      confidence: z.enum(FACT_CONFIDENCES).nullable().optional(),
      evidenceRecordId: z.number().int().positive().nullable().optional(),
      evidenceSection: z.string().max(160).nullable().optional(),
      revisionLabel: z.string().max(80).nullable().optional(),
      revisionDate: DAY.nullable().optional(),
      effectiveFrom: DAY.nullable().optional(),
      expiresOn: DAY.nullable().optional(),
      supersedesFactRef: REF.nullable().optional(),
      verificationStatus: REFUSED,
      reviewedByUserId: REFUSED,
      reviewedAt: REFUSED,
      reviewNote: REFUSED,
    }))
    .mutation(async ({ ctx, input }) => svc.factRecord(await commercialScope(ctx.user.id, financeScopeFor), actorOf(ctx), input)),

  factReview: roleProcedure("sourceProfile.factReview")
    .input(z.object({ factRef: REF, decision: z.enum(["verified", "rejected"]), note: z.string().min(10).max(500) }))
    .mutation(async ({ ctx, input }) => svc.factReview(await commercialScope(ctx.user.id, financeScopeFor), actorOf(ctx), input)),
});
