/**
 * Bank reconciliation and accounts receivable — the API.
 */

import { TRPCError } from "@trpc/server";
import { decide as ledgerDecide } from "./_core/commercialApprovalService";
import { z } from "zod";
import { nextTrackingNumber } from "./_core/trackingNumbers";
import { createHash } from "node:crypto";
import { and, desc, eq, gte, inArray, lte } from "drizzle-orm";
import { moneyScoped, roleProcedure, router } from "./_core/trpc";
import { ownsEntity, type FinanceScope } from "./_core/entityScope";
import { bankAccountInScope, bankStatementInScope, customerCreditInScope, invoiceInScope, requireEvidence, requireOwnedEntity, writeOffInScope } from "./financeScope";
import { getDb } from "./db";
import { bankAccounts, bankStatementLines, bankStatements, collectionEvents, customerAccounts, customerCredits, customerPayments, fuelStatementLines, fuelStatements, invoices, paymentAllocations, vendorBills, writeOffRequests } from "../drizzle/schema";
import { sql } from "drizzle-orm";
import { reconcileBank, reconciliationStatement, type BankLine, type Movement } from "./_core/bankReconciliation";
import { aging, allocatePayment, invoiceBalanceCents, writeOffDecision, type ArCredit, type ArInvoice } from "./_core/accountsReceivable";
import { assertPeriodOpen } from "./periodCloseService";
import { bindNumber, ledgerSubjectRef, mintScopedNumber, prepareSeries } from "./billingNumbers";
import { emit } from "./customerCommercialService";

const ref = (p: string) => `${p}-${Date.now().toString(36).toUpperCase()}-${Math.random().toString(36).slice(2, 6).toUpperCase()}`;
const sha = (s: string) => createHash("sha256").update(s).digest("hex");
const cents = (n: number | null | undefined) => Math.round((n ?? 0) * 100);

async function movementsFor(financialEntityId: number, from: Date, to: Date): Promise<Movement[]> {
  const db = await getDb();
  if (!db) return [];
  const pad = 10 * 86_400_000;
  const [pays, bills, stmts] = await Promise.all([
    db.select().from(customerPayments).where(and(eq(customerPayments.financialEntityId, financialEntityId), gte(customerPayments.receivedAt, new Date(from.getTime() - pad)), lte(customerPayments.receivedAt, new Date(to.getTime() + pad)))),
    db.select().from(vendorBills).where(and(eq(vendorBills.financialEntityId, financialEntityId), eq(vendorBills.status, "paid"))),
    db.select().from(fuelStatements).where(and(eq(fuelStatements.financialEntityId, financialEntityId), gte(fuelStatements.periodEnd, new Date(from.getTime() - pad)), lte(fuelStatements.periodEnd, new Date(to.getTime() + pad)))),
  ]);
  // Only THIS book's statement lines: a payment id matched in another entity's books says nothing about this one's.
  const matchedLines = await db.select({ matchedType: bankStatementLines.matchedType, matchedId: bankStatementLines.matchedId }).from(bankStatementLines)
    .innerJoin(bankStatements, eq(bankStatements.id, bankStatementLines.bankStatementId))
    .innerJoin(bankAccounts, eq(bankAccounts.id, bankStatements.bankAccountId))
    .where(and(eq(bankStatementLines.matchOutcome, "matched"), eq(bankAccounts.financialEntityId, financialEntityId)));
  const already = new Set(matchedLines.map(l => `${l.matchedType}:${l.matchedId}`));
  const out: Movement[] = [];
  for (const p of pays) if (p.status !== "reversed") out.push({ kind: "customer_payment", id: p.id, ref: p.paymentRef, amountCents: p.amountCents, at: p.receivedAt, alreadyMatched: already.has(`customer_payment:${p.id}`) });
  for (const b of bills) if (b.paymentReleasedAt && b.paymentReleasedAt >= new Date(from.getTime() - pad) && b.paymentReleasedAt <= new Date(to.getTime() + pad)) out.push({ kind: "vendor_bill", id: b.id, ref: b.billRef, amountCents: -b.totalCents, at: b.paymentReleasedAt, alreadyMatched: already.has(`vendor_bill:${b.id}`) });
  for (const s of stmts) {
    const lines = await db.select({ total: fuelStatementLines.total }).from(fuelStatementLines).where(eq(fuelStatementLines.fuelStatementId, s.id));
    const total = lines.reduce((a, l) => a + cents(l.total), 0);
    if (total > 0) out.push({ kind: "fuel_statement", id: s.id, ref: s.statementRef, amountCents: -total, at: s.periodEnd, alreadyMatched: already.has(`fuel_statement:${s.id}`) });
  }
  return out;
}

export const bankRouter = router({
  accountRegister: moneyScoped(roleProcedure("bank.accountRegister"))
    .input(z.object({ financialEntityId: z.number().int().positive(), name: z.string().min(1).max(120), institution: z.string().max(120).nullable().optional(), lastFour: z.string().regex(/^\d{4}$/).nullable().optional(), currency: z.string().length(3).default("CAD") }))
    .mutation(async ({ ctx, input }) => {
      const db = await getDb();
      if (!db) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: "Database unavailable" });
      requireOwnedEntity(ctx.money, input.financialEntityId, `Financial entity ${input.financialEntityId}`);
      const accountRef = ref("BANK");
      await db.insert(bankAccounts).values({ accountRef, financialEntityId: input.financialEntityId, name: input.name, institution: input.institution ?? null, lastFour: input.lastFour ?? null, currency: input.currency });
      return { accountRef };
    }),

  /** Import once by content; match every line; leave findings as findings. Never creates a movement from a line. */
  statementImport: moneyScoped(roleProcedure("bank.statementImport"))
    .input(z.object({
      accountRef: z.string().min(1).max(64), periodStart: z.coerce.date(), periodEnd: z.coerce.date(), openingBalanceCents: z.number().int(), closingBalanceCents: z.number().int(),
      lines: z.array(z.object({ postedAt: z.coerce.date(), description: z.string().max(300).nullable().optional(), reference: z.string().max(120).nullable().optional(), amountCents: z.number().int() })).min(1).max(5000),
      windowDays: z.number().int().positive().max(30).default(5), evidenceRecordId: z.number().int().positive().nullable().optional(),
    }))
    .mutation(async ({ ctx, input }) => {
      const db = await getDb();
      if (!db) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: "Database unavailable" });
      const acct = await bankAccountInScope(db, ctx.money, input.accountRef);
      await requireEvidence(ctx.money, input.evidenceRecordId);
      const sum = input.lines.reduce((a, l) => a + l.amountCents, 0);
      if (input.openingBalanceCents + sum !== input.closingBalanceCents) throw new TRPCError({ code: "BAD_REQUEST", message: `Lines sum to ${sum}; opening ${input.openingBalanceCents} plus lines is not closing ${input.closingBalanceCents} — the statement is incomplete` });
      const contentHash = sha(JSON.stringify({ a: acct.id, s: input.periodStart, e: input.periodEnd, o: input.openingBalanceCents, c: input.closingBalanceCents, l: input.lines.map(l => [l.postedAt, l.amountCents, l.reference ?? null]) }));
      const dup = (await db.select({ statementRef: bankStatements.statementRef }).from(bankStatements).where(eq(bankStatements.contentHash, contentHash)).limit(1))[0];
      if (dup) return { statementRef: dup.statementRef, alreadyImported: true as const };
      await assertPeriodOpen(acct.financialEntityId, input.periodEnd, "Bank statement import");
      const lines: BankLine[] = input.lines.map((l, i) => ({ lineNo: i + 1, postedAt: l.postedAt, amountCents: l.amountCents, description: l.description ?? null, reference: l.reference ?? null }));
      const movements = await movementsFor(acct.financialEntityId, input.periodStart, input.periodEnd);
      const rec = reconcileBank({ lines, movements, windowDays: input.windowDays, periodEnd: input.periodEnd });
      const statementRef = ref("BSTMT");
      const ins = await db.insert(bankStatements).values({ statementRef, bankAccountId: acct.id, periodStart: input.periodStart, periodEnd: input.periodEnd, openingBalanceCents: input.openingBalanceCents, closingBalanceCents: input.closingBalanceCents, lineCount: lines.length, matchedCount: rec.counts.matched, unmatchedCount: rec.counts.unmatched + rec.counts.ambiguous + rec.counts.timing_difference, contentHash, importedByUserId: ctx.user.id, importedAt: new Date(), evidenceRecordId: input.evidenceRecordId ?? null });
      const statementId = Number(ins[0]?.insertId ?? 0);
      for (const r of rec.results) {
        const l = lines[r.lineNo - 1]!;
        const li = await db.insert(bankStatementLines).values({ bankStatementId: statementId, lineNo: r.lineNo, postedAt: l.postedAt, description: l.description, reference: l.reference, amountCents: l.amountCents, matchedType: r.matched?.kind ?? null, matchedId: r.matched?.id ?? null, matchOutcome: r.outcome, matchReason: r.reason });
        if (r.matched?.kind === "customer_payment") await db.update(customerPayments).set({ bankStatementLineId: Number(li[0]?.insertId ?? 0) }).where(eq(customerPayments.id, r.matched.id));
      }
      const stmt = reconciliationStatement({ bankClosingCents: input.closingBalanceCents, bookOpeningCents: input.openingBalanceCents, movements, periodEnd: input.periodEnd, rec, lines });
      return { statementRef, alreadyImported: false as const, counts: rec.counts, findings: rec.results.filter(r => r.outcome !== "matched").map(r => ({ lineNo: r.lineNo, outcome: r.outcome, reason: r.reason })), outstandingWithdrawals: rec.outstandingWithdrawals.map(m => m.ref), depositsInTransit: rec.depositsInTransit.map(m => m.ref), reconciliation: stmt };
    }),

  /**
   * D5 — a person explains a statement line the matcher could not: to a customer payment or a paid vendor bill in the
   * statement's own book, or as a bank fee, transfer or other item with a reason. Before this, nothing ever wrote a line
   * after import, so one unexplained line blocked its period's close for good (`bank_lines_unexplained`). The line is
   * locked and re-read, a counterpart is locked and must be unmatched, of the same amount and in the same book, the
   * period must be open, and the decision — who, when, why, what it was before — goes on the outbox in the same
   * transaction. A line already matched is never re-pointed: that is a correction, not a resolution.
   */
  statementLineResolve: moneyScoped(roleProcedure("bank.statementLineResolve"))
    .input(z.object({
      statementRef: z.string().min(1).max(64),
      lineNo: z.number().int().positive(),
      resolution: z.discriminatedUnion("kind", [
        z.object({ kind: z.literal("customer_payment"), paymentRef: z.string().min(1).max(64) }),
        z.object({ kind: z.literal("vendor_bill"), billRef: z.string().min(1).max(64) }),
        z.object({ kind: z.enum(["bank_fee", "transfer", "other"]) }),
      ]),
      reason: z.string().trim().min(10).max(300),
    }))
    .mutation(async ({ ctx, input }) => {
      const db = await getDb();
      if (!db) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: "Database unavailable" });
      const { st, acct } = await bankStatementInScope(db, ctx.money, input.statementRef);
      const at = new Date();
      return db.transaction(async tx => {
        const line = (await tx.select().from(bankStatementLines).where(and(eq(bankStatementLines.bankStatementId, st.id), eq(bankStatementLines.lineNo, input.lineNo))).for("update").limit(1))[0];
        if (!line) throw new TRPCError({ code: "NOT_FOUND", message: "Line not found" });
        if (line.matchOutcome === "matched") throw new TRPCError({ code: "PRECONDITION_FAILED", message: `Line ${line.lineNo} is already matched (${line.matchedType ?? "unknown"}); a matched line is not re-pointed` });
        // Explaining a line changes that period's reconciliation, so the period it posted in must be open.
        await assertPeriodOpen(acct.financialEntityId, line.postedAt, "Bank line resolution");
        let matchedId: number | null = null, counterpartRef: string | null = null;
        const r = input.resolution;
        if (r.kind === "customer_payment") {
          const p = (await tx.select().from(customerPayments).where(and(eq(customerPayments.paymentRef, r.paymentRef), eq(customerPayments.financialEntityId, acct.financialEntityId))).for("update").limit(1))[0];
          if (!p) throw new TRPCError({ code: "NOT_FOUND", message: "Payment not found" });
          if (p.status === "reversed") throw new TRPCError({ code: "PRECONDITION_FAILED", message: `Payment ${p.paymentRef} is reversed` });
          if (p.bankStatementLineId != null) throw new TRPCError({ code: "PRECONDITION_FAILED", message: `Payment ${p.paymentRef} is already matched to a statement line` });
          if (p.amountCents !== line.amountCents) throw new TRPCError({ code: "PRECONDITION_FAILED", message: `Payment ${p.paymentRef} is ${p.amountCents} cents; the line is ${line.amountCents}` });
          await tx.update(customerPayments).set({ bankStatementLineId: line.id }).where(eq(customerPayments.id, p.id));
          matchedId = p.id; counterpartRef = p.paymentRef;
        } else if (r.kind === "vendor_bill") {
          const b = (await tx.select().from(vendorBills).where(and(eq(vendorBills.billRef, r.billRef), eq(vendorBills.financialEntityId, acct.financialEntityId))).for("update").limit(1))[0];
          if (!b) throw new TRPCError({ code: "NOT_FOUND", message: "Bill not found" });
          if (b.status !== "paid") throw new TRPCError({ code: "PRECONDITION_FAILED", message: `Bill ${b.billRef} is ${b.status}, not paid` });
          if (-b.totalCents !== line.amountCents) throw new TRPCError({ code: "PRECONDITION_FAILED", message: `Bill ${b.billRef} paid ${b.totalCents} cents; the line is ${line.amountCents}` });
          const taken = (await tx.select({ id: bankStatementLines.id }).from(bankStatementLines).innerJoin(bankStatements, eq(bankStatements.id, bankStatementLines.bankStatementId)).innerJoin(bankAccounts, eq(bankAccounts.id, bankStatements.bankAccountId))
            .where(and(eq(bankStatementLines.matchedType, "vendor_bill"), eq(bankStatementLines.matchedId, b.id), eq(bankStatementLines.matchOutcome, "matched"), eq(bankAccounts.financialEntityId, acct.financialEntityId))).limit(1))[0];
          if (taken) throw new TRPCError({ code: "PRECONDITION_FAILED", message: `Bill ${b.billRef} is already matched to a statement line` });
          matchedId = b.id; counterpartRef = b.billRef;
        }
        const matchReason = `Resolved by user ${ctx.user.id} on ${at.toISOString().slice(0, 10)}: ${input.reason}`.slice(0, 400);
        await tx.update(bankStatementLines).set({ matchedType: r.kind, matchedId, matchOutcome: "matched", matchReason }).where(eq(bankStatementLines.id, line.id));
        await emit(tx, {
          tenantId: ctx.money.tenantId, type: "bank.statement_line.resolved", entityType: "bank_statement_line", entityId: `${st.statementRef}#${line.lineNo}`,
          actor: { userId: ctx.user.id, roles: [] }, at,
          payload: { statementRef: st.statementRef, lineNo: line.lineNo, financialEntityId: acct.financialEntityId, amountCents: line.amountCents, postedAt: line.postedAt.toISOString(), before: { matchOutcome: line.matchOutcome, matchedType: line.matchedType, matchReason: line.matchReason }, resolvedAs: r.kind, counterpartRef, reason: input.reason },
        });
        return { statementRef: st.statementRef, lineNo: line.lineNo, outcome: "matched" as const, resolvedAs: r.kind, counterpartRef };
      });
    }),

  reconciliation: moneyScoped(roleProcedure("bank.reconciliation"))
    .input(z.object({ statementRef: z.string().min(1).max(64) }))
    .query(async ({ ctx, input }) => {
      const db = await getDb();
      if (!db) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: "Database unavailable" });
      const { st, acct } = await bankStatementInScope(db, ctx.money, input.statementRef);
      const rows = await db.select().from(bankStatementLines).where(eq(bankStatementLines.bankStatementId, st.id));
      const lines: BankLine[] = rows.map(r => ({ lineNo: r.lineNo, postedAt: r.postedAt, amountCents: r.amountCents, description: r.description, reference: r.reference }));
      const movements = await movementsFor(acct.financialEntityId, st.periodStart, st.periodEnd);
      const rec = reconcileBank({ lines, movements: movements.map(m => ({ ...m, alreadyMatched: false })), windowDays: 5, periodEnd: st.periodEnd });
      return { statementRef: st.statementRef, ...reconciliationStatement({ bankClosingCents: st.closingBalanceCents, bookOpeningCents: st.openingBalanceCents, movements, periodEnd: st.periodEnd, rec, lines }), lines: rows.map(r => ({ lineNo: r.lineNo, amountCents: r.amountCents, outcome: r.matchOutcome, reason: r.matchReason })) };
    }),
});

/** An invoice in the caller's books, or "Invoice not found" — including one assigned to no book. */
async function invoiceByNumber(fs: FinanceScope, n: string): Promise<ArInvoice & { financialEntityId: number | null }> {
  const db = await getDb();
  if (!db) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: "Database unavailable" });
  const i = await invoiceInScope(db, fs, n);
  return { id: i.id, invoiceNumber: i.invoiceNumber, customer: i.customer, totalCents: i.totalCents, dueAt: i.dueAt, issuedAt: i.issuedAt ?? i.createdAt, status: i.status, disputed: i.status === "disputed" || i.disputedAt != null, financialEntityId: i.financialEntityId, customerAccountId: i.customerAccountId };
}

/** v21.9.1 — the customer's identity within an entity: found or created server-side, never supplied as an id by the caller. */
async function resolveCustomerAccount(financialEntityId: number, name: string): Promise<number> {
  const db = await getDb();
  if (!db) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: "Database unavailable" });
  const existing = (await db.select({ id: customerAccounts.id }).from(customerAccounts).where(and(eq(customerAccounts.financialEntityId, financialEntityId), eq(customerAccounts.name, name))).limit(1))[0];
  if (existing) return existing.id;
  const ins = await db.insert(customerAccounts).values({ accountRef: ref("CUST"), financialEntityId, name });
  return Number(ins[0]?.insertId ?? 0);
}

export const arRouter = router({
  paymentRecord: moneyScoped(roleProcedure("ar.paymentRecord"))
    .input(z.object({ financialEntityId: z.number().int().positive(), customer: z.string().min(1).max(220), receivedAt: z.coerce.date(), amountCents: z.number().int().positive(), method: z.enum(["eft", "cheque", "card", "cash", "other"]), reference: z.string().max(120).nullable().optional(), evidenceRecordId: z.number().int().positive().nullable().optional() }))
    .mutation(async ({ ctx, input }) => {
      const db = await getDb();
      if (!db) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: "Database unavailable" });
      requireOwnedEntity(ctx.money, input.financialEntityId, `Financial entity ${input.financialEntityId}`);
      await requireEvidence(ctx.money, input.evidenceRecordId);
      await assertPeriodOpen(input.financialEntityId, input.receivedAt, "Customer payment");
      const customerAccountId = await resolveCustomerAccount(input.financialEntityId, input.customer);
      const paymentRef = ref("PAY");
      await db.insert(customerPayments).values({ paymentRef, financialEntityId: input.financialEntityId, customer: input.customer, customerAccountId, receivedAt: input.receivedAt, amountCents: input.amountCents, method: input.method, reference: input.reference ?? null, recordedByUserId: ctx.user.id, evidenceRecordId: input.evidenceRecordId ?? null });
      return { paymentRef, status: "unapplied" as const };
    }),

  /**
   * Cash application. Never crosses entities or customers, never exceeds the
   * payment or the invoice — and v21.9.1: decided inside one transaction with
   * the payment and invoice rows locked, balances recomputed under the lock.
   * Two simultaneous allocations of the same remaining balance: one succeeds.
   */
  paymentAllocate: moneyScoped(roleProcedure("ar.paymentAllocate"))
    .input(z.object({ paymentRef: z.string().min(1).max(64), invoiceNumber: z.string().min(1).max(64), amountCents: z.number().int().positive() }))
    .mutation(async ({ ctx, input }) => {
      const db = await getDb();
      if (!db) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: "Database unavailable" });
      return db.transaction(async tx => {
        const p = (await tx.select().from(customerPayments).where(eq(customerPayments.paymentRef, input.paymentRef)).for("update").limit(1))[0];
        if (!p || !ownsEntity(ctx.money, p.financialEntityId)) throw new TRPCError({ code: "NOT_FOUND", message: "Payment not found" });
        if (p.status === "reversed") throw new TRPCError({ code: "PRECONDITION_FAILED", message: "Payment was reversed" });
        // v23.32 — numbers are per organization (0247): the invoice is looked up among the caller's books only.
        const i = ctx.money.entityIds.length ? (await tx.select().from(invoices).where(and(eq(invoices.invoiceNumber, input.invoiceNumber), inArray(invoices.financialEntityId, ctx.money.entityIds))).for("update").limit(1))[0] : undefined;
        if (!i || !ownsEntity(ctx.money, i.financialEntityId)) throw new TRPCError({ code: "NOT_FOUND", message: "Invoice not found" });
        // An invoice that predates customer accounts takes the payment's account on first application — same entity, same name — and keeps it.
        let invoiceAccountId = i.customerAccountId;
        if (invoiceAccountId == null && i.financialEntityId === p.financialEntityId && i.customer === p.customer) invoiceAccountId = p.customerAccountId;
        const inv: ArInvoice = { id: i.id, invoiceNumber: i.invoiceNumber, customer: i.customer, totalCents: i.totalCents, dueAt: i.dueAt, issuedAt: i.issuedAt ?? i.createdAt, status: i.status, disputed: i.status === "disputed" || i.disputedAt != null, financialEntityId: i.financialEntityId, customerAccountId: invoiceAccountId };
        const [allocs, invAllocs, creds] = await Promise.all([
          tx.select().from(paymentAllocations).where(eq(paymentAllocations.customerPaymentId, p.id)),
          tx.select().from(paymentAllocations).where(eq(paymentAllocations.invoiceId, inv.id)),
          tx.select().from(customerCredits).where(eq(customerCredits.invoiceId, inv.id)),
        ]);
        const d = allocatePayment({ payment: { id: p.id, customer: p.customer, amountCents: p.amountCents, financialEntityId: p.financialEntityId, customerAccountId: p.customerAccountId }, alreadyAllocatedCents: allocs.reduce((a, x) => a + x.amountCents, 0), invoice: inv, invoiceAllocations: invAllocs.map(a => ({ invoiceId: a.invoiceId, amountCents: a.amountCents })), credits: creds.map(c => ({ invoiceId: c.invoiceId, customer: c.customer, amountCents: c.amountCents, status: c.status })), amountCents: input.amountCents });
        if (!d.permitted) throw new TRPCError({ code: "PRECONDITION_FAILED", message: d.refusals.join("; ") });
        await tx.insert(paymentAllocations).values({ customerPaymentId: p.id, invoiceId: inv.id, amountCents: input.amountCents, allocatedByUserId: ctx.user.id, allocatedAt: new Date() });
        await tx.update(invoices).set({ status: d.invoiceStatusAfter, ...(i.customerAccountId == null && invoiceAccountId != null ? { customerAccountId: invoiceAccountId } : {}) }).where(eq(invoices.id, inv.id));
        await tx.update(customerPayments).set({ status: d.paymentUnallocatedAfterCents === 0 ? "applied" : "partially_applied" }).where(eq(customerPayments.id, p.id));
        return { paymentRef: p.paymentRef, invoiceNumber: inv.invoiceNumber, invoiceBalanceAfterCents: d.invoiceBalanceAfterCents, paymentUnallocatedAfterCents: d.paymentUnallocatedAfterCents, invoiceStatus: d.invoiceStatusAfter };
      });
    }),

  creditRequest: moneyScoped(roleProcedure("ar.creditRequest"))
    .input(z.object({ financialEntityId: z.number().int().positive().optional(), customer: z.string().min(1).max(220).optional(), invoiceNumber: z.string().max(64).nullable().optional(), amountCents: z.number().int().positive(), reason: z.string().min(10).max(400), evidenceRecordId: z.number().int().positive().nullable().optional() }))
    .mutation(async ({ ctx, input }) => {
      const db = await getDb();
      if (!db) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: "Database unavailable" });
      // v21.9.1 — a credit against an invoice takes its entity and customer FROM the invoice; the caller does not say whose it is.
      const inv = input.invoiceNumber ? await invoiceByNumber(ctx.money, input.invoiceNumber) : null;
      await requireEvidence(ctx.money, input.evidenceRecordId);
      let financialEntityId: number, customer: string, customerAccountId: number | null;
      if (inv) {
        if (inv.financialEntityId == null) throw new TRPCError({ code: "PRECONDITION_FAILED", message: `Invoice ${inv.invoiceNumber} carries no financial entity — assign it before crediting` });
        financialEntityId = inv.financialEntityId; customer = inv.customer; customerAccountId = inv.customerAccountId ?? (await resolveCustomerAccount(financialEntityId, customer));
      } else {
        if (!input.financialEntityId || !input.customer) throw new TRPCError({ code: "BAD_REQUEST", message: "A credit not tied to an invoice needs the entity and the customer" });
        financialEntityId = requireOwnedEntity(ctx.money, input.financialEntityId, `Financial entity ${input.financialEntityId}`); customer = input.customer; customerAccountId = await resolveCustomerAccount(financialEntityId, customer);
      }
      // v23.32 — the organization's CR series on the Document Control ledger, in the same transaction as the credit.
      await prepareSeries(db, ctx.money.tenantId, "CR");
      const creditRef = await db.transaction(async tx => {
        const n = await mintScopedNumber(tx, ctx.money, "CR", { recordType: "customer_credit", actorUserId: ctx.user.id });
        const ins = await tx.insert(customerCredits).values({ creditRef: n.number, numberScope: n.numberScope, numberAllocationRef: n.allocationRef, financialEntityId, customer, customerAccountId, invoiceId: inv?.id ?? null, amountCents: input.amountCents, reason: input.reason, requestedByUserId: ctx.user.id, evidenceRecordId: input.evidenceRecordId ?? null });
        await bindNumber(tx, n.allocationRef, Number(ins[0]?.insertId ?? 0));
        return n.number;
      });
      return { creditRef, status: "requested" as const, financialEntityId, customer };
    }),

  creditDecide: moneyScoped(roleProcedure("ar.creditDecide"))
    .input(z.object({ creditRef: z.string().min(1).max(64), decision: z.enum(["approved", "refused"]) }))
    .mutation(async ({ ctx, input }) => {
      const db = await getDb();
      if (!db) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: "Database unavailable" });
      const c = await customerCreditInScope(db, ctx.money, input.creditRef);
      if (c.status !== "requested") throw new TRPCError({ code: "PRECONDITION_FAILED", message: `Credit is ${c.status}` });
      if (c.requestedByUserId === ctx.user.id) throw new TRPCError({ code: "FORBIDDEN", message: "The requester may not decide their own credit" });
      // v23.32 — decided under the invoice's lock and re-checked against what is outstanding NOW: two approvals racing to over-credit — one is refused.
      // F2 (moratorium-safe) — and the approval ladder (P7.4, 0133) signs in the SAME transaction: the signature and the
      // credit's decision commit together, or neither does. A satisfied ledger over an undecided credit could not be retried.
      const ledger = await db.transaction(async tx => {
        const inv = c.invoiceId != null ? (await tx.select().from(invoices).where(eq(invoices.id, c.invoiceId)).for("update").limit(1))[0] : undefined;
        const cur = (await tx.select().from(customerCredits).where(eq(customerCredits.id, c.id)).for("update").limit(1))[0]!;
        if (cur.status !== "requested") throw new TRPCError({ code: "CONFLICT", message: `Credit was decided meanwhile (${cur.status})` });
        const decided = await ledgerDecide(tx as never, { actorUserId: ctx.user.id, category: "credit", subjectType: "customer_credit", subjectRef: ledgerSubjectRef(c.creditRef, c.numberScope), amountCents: c.amountCents, preparedByUserId: c.requestedByUserId, decision: input.decision });
        // Blocked or awaiting: what the ledger recorded (a first-contact row, a first signature) commits; the credit stays requested.
        if (decided.outcome === "blocked" || decided.outcome === "awaiting") return decided;
        if (inv && input.decision === "approved") {
          const [allocs, creds] = await Promise.all([tx.select().from(paymentAllocations).where(eq(paymentAllocations.invoiceId, inv.id)), tx.select().from(customerCredits).where(eq(customerCredits.invoiceId, inv.id))]);
          const balance = invoiceBalanceCents({ id: inv.id, invoiceNumber: inv.invoiceNumber, customer: inv.customer, totalCents: inv.totalCents, dueAt: inv.dueAt, issuedAt: inv.issuedAt ?? inv.createdAt, status: inv.status, disputed: false }, allocs.map(a => ({ invoiceId: a.invoiceId, amountCents: a.amountCents })), creds.map(x => ({ invoiceId: x.invoiceId, customer: x.customer, amountCents: x.amountCents, status: x.status })) as ArCredit[]);
          if (cur.amountCents > balance) throw new TRPCError({ code: "PRECONDITION_FAILED", message: `The credit of ${cur.amountCents} cents exceeds the ${balance} cents outstanding on ${inv.invoiceNumber}` });
        }
        await tx.update(customerCredits).set({ status: input.decision, approvedByUserId: ctx.user.id, approvedAt: new Date() }).where(eq(customerCredits.id, c.id));
        return decided;
      });
      if (ledger.outcome === "blocked") throw new TRPCError({ code: ledger.reason.startsWith("REVIEW") ? "PRECONDITION_FAILED" : "FORBIDDEN", message: ledger.reason });
      if (ledger.outcome === "awaiting") return { creditRef: c.creditRef, status: "requested" as const, ledger };
      return { creditRef: c.creditRef, status: input.decision, ledger };
    }),

  collectionEvent: moneyScoped(roleProcedure("ar.collectionEvent"))
    .input(z.object({ invoiceNumber: z.string().min(1).max(64), eventType: z.enum(["reminder_sent", "statement_sent", "call", "promise_to_pay", "dispute_noted", "escalated"]), note: z.string().max(600).optional(), promisedAmountCents: z.number().int().positive().optional(), promisedAt: z.coerce.date().optional() }))
    .mutation(async ({ ctx, input }) => {
      const db = await getDb();
      if (!db) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: "Database unavailable" });
      const inv = await invoiceByNumber(ctx.money, input.invoiceNumber);
      if (input.eventType === "promise_to_pay" && (input.promisedAmountCents == null || !input.promisedAt)) throw new TRPCError({ code: "BAD_REQUEST", message: "A promise to pay needs an amount and a date" });
      await db.insert(collectionEvents).values({ invoiceId: inv.id, eventType: input.eventType, note: input.note ?? null, promisedAmountCents: input.promisedAmountCents ?? null, promisedAt: input.promisedAt ?? null, byUserId: ctx.user.id, at: new Date() });
      return { invoiceNumber: inv.invoiceNumber, eventType: input.eventType };
    }),

  writeOffRequest: moneyScoped(roleProcedure("ar.writeOffRequest"))
    .input(z.object({ invoiceNumber: z.string().min(1).max(64), amountCents: z.number().int().positive(), reason: z.string().min(10).max(400) }))
    .mutation(async ({ ctx, input }) => {
      const db = await getDb();
      if (!db) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: "Database unavailable" });
      const inv = await invoiceByNumber(ctx.money, input.invoiceNumber);
      const requestRef = (await nextTrackingNumber(db, { sequenceType: "WO" })).trackingNumber;
      await db.insert(writeOffRequests).values({ requestRef, invoiceId: inv.id, amountCents: input.amountCents, reason: input.reason, requestedByUserId: ctx.user.id, requestedAt: new Date() });
      await db.insert(collectionEvents).values({ invoiceId: inv.id, eventType: "write_off_requested", note: input.reason, byUserId: ctx.user.id, at: new Date() });
      return { requestRef, status: "requested" as const };
    }),

  /** Approval becomes a credit on the invoice, by the controller, never by the requester. */
  writeOffDecide: moneyScoped(roleProcedure("ar.writeOffDecide"))
    .input(z.object({ requestRef: z.string().min(1).max(64), decision: z.enum(["approved", "refused"]), reason: z.string().min(5).max(400) }))
    .mutation(async ({ ctx, input }) => {
      const db = await getDb();
      if (!db) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: "Database unavailable" });
      const w = await writeOffInScope(db, ctx.money, input.requestRef);
      if (w.status !== "requested") throw new TRPCError({ code: "PRECONDITION_FAILED", message: `Request is ${w.status}` });
      const invRow = (await db.select().from(invoices).where(eq(invoices.id, w.invoiceId)).limit(1))[0]!;
      // v21.9.1 — a legacy invoice with no entity is refused, not credited to an invented entity 0.
      if (invRow.financialEntityId == null) throw new TRPCError({ code: "PRECONDITION_FAILED", message: `Invoice ${invRow.invoiceNumber} carries no financial entity — assign it before deciding a write-off` });
      const [allocs, creds] = await Promise.all([db.select().from(paymentAllocations).where(eq(paymentAllocations.invoiceId, w.invoiceId)), db.select().from(customerCredits).where(eq(customerCredits.invoiceId, w.invoiceId))]);
      const balance = invoiceBalanceCents({ id: invRow.id, invoiceNumber: invRow.invoiceNumber, customer: invRow.customer, totalCents: invRow.totalCents, dueAt: invRow.dueAt, issuedAt: invRow.issuedAt ?? invRow.createdAt, status: invRow.status, disputed: false }, allocs.map(a => ({ invoiceId: a.invoiceId, amountCents: a.amountCents })), creds.map(c => ({ invoiceId: c.invoiceId, customer: c.customer, amountCents: c.amountCents, status: c.status })) as ArCredit[]);
      const d = writeOffDecision({ requestedByUserId: w.requestedByUserId, deciderUserId: ctx.user.id, amountCents: w.amountCents, invoiceBalanceCents: balance });
      if (!d.permitted) throw new TRPCError({ code: input.decision === "approved" && d.refusals[0]?.includes("own") ? "FORBIDDEN" : "PRECONDITION_FAILED", message: d.refusals.join("; ") });
      if (input.decision === "approved") await prepareSeries(db, ctx.money.tenantId, "CR");
      // P7.4 — the approval ladder (0133): tier by amount, second person above the top tier.
      // F2 (moratorium-safe) — the ladder's signature, the request's decision, its credit and the invoice's
      // status commit as one transaction, under the request's lock; before, each was its own statement, and a
      // failure after the signature left a satisfied ledger over an undecided request that no retry could reach.
      const out = await db.transaction(async tx => {
        const cur = (await tx.select().from(writeOffRequests).where(eq(writeOffRequests.id, w.id)).for("update").limit(1))[0]!;
        if (cur.status !== "requested") throw new TRPCError({ code: "CONFLICT", message: `Request was decided meanwhile (${cur.status})` });
        // D6 — the balance is re-read under the invoice's lock: the one above was read unlocked, and a payment
        // allocated or a credit approved since then would otherwise let the write-off take the invoice below zero.
        // Allocation and credit approval lock this same row, so they wait for this decision or are seen by it.
        const lockedInv = (await tx.select().from(invoices).where(eq(invoices.id, w.invoiceId)).for("update").limit(1))[0]!;
        const [allocsNow, credsNow] = await Promise.all([tx.select().from(paymentAllocations).where(eq(paymentAllocations.invoiceId, w.invoiceId)), tx.select().from(customerCredits).where(eq(customerCredits.invoiceId, w.invoiceId))]);
        const balanceNow = invoiceBalanceCents({ id: lockedInv.id, invoiceNumber: lockedInv.invoiceNumber, customer: lockedInv.customer, totalCents: lockedInv.totalCents, dueAt: lockedInv.dueAt, issuedAt: lockedInv.issuedAt ?? lockedInv.createdAt, status: lockedInv.status, disputed: false }, allocsNow.map(a => ({ invoiceId: a.invoiceId, amountCents: a.amountCents })), credsNow.map(c => ({ invoiceId: c.invoiceId, customer: c.customer, amountCents: c.amountCents, status: c.status })) as ArCredit[]);
        if (input.decision === "approved") {
          const now = writeOffDecision({ requestedByUserId: w.requestedByUserId, deciderUserId: ctx.user.id, amountCents: w.amountCents, invoiceBalanceCents: balanceNow });
          if (!now.permitted) throw new TRPCError({ code: "PRECONDITION_FAILED", message: `The invoice changed meanwhile: ${now.refusals.join("; ")}` });
        }
        const ledger = await ledgerDecide(tx as never, { actorUserId: ctx.user.id, category: "write_off", subjectType: "write_off_request", subjectRef: w.requestRef, amountCents: w.amountCents, preparedByUserId: w.requestedByUserId, decision: input.decision, note: input.reason });
        if (ledger.outcome === "blocked") return { ledger, creditRef: null };
        if (ledger.outcome === "awaiting") {
          await tx.insert(collectionEvents).values({ invoiceId: w.invoiceId, eventType: "write_off_requested", note: `first approval recorded by user ${ctx.user.id}; ${ledger.awaiting}`, byUserId: ctx.user.id, at: new Date() });
          return { ledger, creditRef: null };
        }
        await tx.update(writeOffRequests).set({ status: input.decision, decidedByUserId: ctx.user.id, decidedAt: new Date(), decisionReason: input.reason }).where(eq(writeOffRequests.id, w.id));
        await tx.insert(collectionEvents).values({ invoiceId: w.invoiceId, eventType: "write_off_decided", note: `${input.decision}: ${input.reason}`, byUserId: ctx.user.id, at: new Date() });
        if (input.decision !== "approved") return { ledger, creditRef: null };
        const n = await mintScopedNumber(tx, ctx.money, "CR", { recordType: "customer_credit", actorUserId: ctx.user.id });
        const ins = await tx.insert(customerCredits).values({ creditRef: n.number, numberScope: n.numberScope, numberAllocationRef: n.allocationRef, source: "write_off", financialEntityId: invRow.financialEntityId!, customer: invRow.customer, customerAccountId: invRow.customerAccountId, invoiceId: invRow.id, amountCents: w.amountCents, reason: `Write-off ${w.requestRef}: ${w.reason}`, requestedByUserId: w.requestedByUserId, approvedByUserId: ctx.user.id, approvedAt: new Date(), status: "approved" });
        await bindNumber(tx, n.allocationRef, Number(ins[0]?.insertId ?? 0));
        if (balanceNow - w.amountCents === 0) await tx.update(invoices).set({ status: "paid" }).where(eq(invoices.id, invRow.id));
        return { ledger, creditRef: n.number, balanceAfterCents: balanceNow - w.amountCents };
      });
      const { ledger } = out;
      if (ledger.outcome === "blocked") throw new TRPCError({ code: ledger.reason.startsWith("REVIEW") ? "PRECONDITION_FAILED" : "FORBIDDEN", message: ledger.reason });
      if (ledger.outcome === "awaiting") return { requestRef: w.requestRef, status: "requested" as const, ledger };
      if (input.decision === "approved") return { requestRef: w.requestRef, status: "approved" as const, creditRef: out.creditRef!, invoiceBalanceAfterCents: "balanceAfterCents" in out ? out.balanceAfterCents : balance - w.amountCents };
      return { requestRef: w.requestRef, status: "refused" as const };
    }),

  aging: moneyScoped(roleProcedure("ar.aging"))
    .input(z.object({ financialEntityId: z.number().int().positive(), asOf: z.coerce.date().optional() }))
    .query(async ({ ctx, input }) => {
      const db = await getDb();
      if (!db) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: "Database unavailable" });
      requireOwnedEntity(ctx.money, input.financialEntityId, `Financial entity ${input.financialEntityId}`);
      const inv = await db.select().from(invoices).where(eq(invoices.financialEntityId, input.financialEntityId));
      const ids = inv.map(i => i.id);
      const [allocs, creds, pays] = await Promise.all([
        ids.length ? db.select().from(paymentAllocations).where(inArray(paymentAllocations.invoiceId, ids)) : [],
        db.select().from(customerCredits).where(eq(customerCredits.financialEntityId, input.financialEntityId)),
        db.select().from(customerPayments).where(eq(customerPayments.financialEntityId, input.financialEntityId)),
      ]);
      const payAllocs = pays.length ? await db.select().from(paymentAllocations).where(inArray(paymentAllocations.customerPaymentId, pays.map(p => p.id))) : [];
      const allocatedByPayment = new Map<number, number>();
      for (const a of payAllocs) allocatedByPayment.set(a.customerPaymentId, (allocatedByPayment.get(a.customerPaymentId) ?? 0) + a.amountCents);
      return aging({
        invoices: inv.map(i => ({ id: i.id, invoiceNumber: i.invoiceNumber, customer: i.customer, totalCents: i.totalCents, dueAt: i.dueAt, issuedAt: i.issuedAt ?? i.createdAt, status: i.status, disputed: i.status === "disputed" || i.disputedAt != null })),
        allocations: allocs.map(a => ({ invoiceId: a.invoiceId, amountCents: a.amountCents })),
        credits: creds.map(c => ({ invoiceId: c.invoiceId, customer: c.customer, amountCents: c.amountCents, status: c.status })),
        payments: pays.filter(p => p.status !== "reversed").map(p => ({ id: p.id, customer: p.customer, amountCents: p.amountCents })),
        paymentAllocatedCents: allocatedByPayment, asOf: input.asOf ?? new Date(),
      });
    }),
});
