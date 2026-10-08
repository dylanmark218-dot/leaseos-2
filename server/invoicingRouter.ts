/**
 * v22.9 — The invoice path. Drafted from a signed ticket's accepted lines and
 * their pricing decisions; the billing book opened for the job and its
 * entries written; finalized by a second permission into an immutable
 * snapshot whose hash the invoice carries. A taxable invoice needs a
 * verified rate — a P9 rule, never a figure typed here.
 */
import { z } from "zod";
import { TRPCError } from "@trpc/server";
import { and, eq, inArray } from "drizzle-orm";
import { billingBookEntries, billingBooks, billingSnapshots, customerAccounts, customerBillingConfigs, customerCredits, disputeCases, fieldTicketDocuments, fieldTicketLines, fieldTicketRevisions, fieldTicketSignatures, fieldTickets, invoiceLines, invoices, jobs, paymentAllocations, pricingDecisions } from "../drizzle/schema";
import { renderPdf, sha256Hex } from "./_core/ticketPdf";
import { storagePut } from "./storage";
import { queueCustomerAlert } from "./customerAlertService";
import { fieldTicketInScope, getDb } from "./db";
import { nextTrackingNumber } from "./_core/trackingNumbers";
import { transitionBilling } from "./serviceTicketService";
import { enqueueCustomerEvent } from "./_core/customerEvents";
import { SINGLE_TENANT_ID } from "./_core/actingScope";
import { moneyScoped, roleProcedure, router } from "./_core/trpc";
import { ownsEntity, type FinanceScope } from "./_core/entityScope";
import { disputeCaseInScope, invoiceInScope } from "./financeScope";
import { assertPeriodOpen } from "./periodCloseService";
import { disputeResolution, draftFromTicket, finalizeCheck, snapshotHash, voidCheck, type TicketLineForInvoice } from "./_core/invoiceDraft";
import { determine } from "./_core/taxRuleEngine";
import { fieldTicketSignatureVerdict } from "./_core/fieldTicketSignature";
import { GST_RATE_RULE_TYPE, GST_RATE_SEEDS } from "./_core/gstSeeds";
import { loadTaxRules } from "./payrollService";
import { billableCharges } from "../drizzle/schema";
import { bindNumber, mintScopedNumber, prepareSeries } from "./billingNumbers";

/** v23.32 — a billing-charges invoice follows billing.* (submit → approve → issue); this path is the field-ticket one. */
function fieldTicketOrigin(inv: { origin: string; invoiceNumber: string }) {
  if (inv.origin !== "field_ticket") throw new TRPCError({ code: "PRECONDITION_FAILED", message: `Invoice ${inv.invoiceNumber} was drafted from billing charges — it is reviewed, approved, issued and voided through billing.*` });
}

const ref = (p: string) => `${p}-${Date.now().toString(36).toUpperCase()}-${Math.random().toString(36).slice(2, 6).toUpperCase()}`;
async function db() { const d = await getDb(); if (!d) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: "Database unavailable" }); return d; }

/** F1 — the ticket must be the caller's (through its job), and so must the book its customer account keys to. */
async function ticketForInvoice(d: Awaited<ReturnType<typeof db>>, fs: FinanceScope, ticketNumber: string) {
  if (!(await fieldTicketInScope(ticketNumber, fs))) throw new TRPCError({ code: "NOT_FOUND", message: "No such ticket" });
  const t = (await d.select().from(fieldTickets).where(eq(fieldTickets.ticketNumber, ticketNumber)).limit(1))[0];
  if (!t) throw new TRPCError({ code: "NOT_FOUND", message: "No such ticket" });
  const [sigs, revisions, lines, job, account] = await Promise.all([
    d.select().from(fieldTicketSignatures).where(eq(fieldTicketSignatures.fieldTicketId, t.id)),
    d.select().from(fieldTicketRevisions).where(eq(fieldTicketRevisions.fieldTicketId, t.id)),
    d.select().from(fieldTicketLines).where(eq(fieldTicketLines.fieldTicketId, t.id)),
    d.select().from(jobs).where(eq(jobs.id, t.jobId)).limit(1).then(r => r[0] ?? null),
    t.customerAccountId != null ? d.select().from(customerAccounts).where(eq(customerAccounts.id, t.customerAccountId)).limit(1).then(r => r[0] ?? null) : Promise.resolve(null),
  ]);
  if (account && !ownsEntity(fs, account.financialEntityId)) throw new TRPCError({ code: "NOT_FOUND", message: "No such ticket" });
  const refs = lines.map(l => l.pricingDecisionRef).filter((r): r is string => !!r);
  const decisions = refs.length ? await d.select().from(pricingDecisions).where(inArray(pricingDecisions.decisionRef, refs)) : [];
  const byRef = new Map(decisions.map(x => [x.decisionRef, x]));
  const forDraft: TicketLineForInvoice[] = lines.map(l => { const dec = l.pricingDecisionRef ? byRef.get(l.pricingDecisionRef) : null; return { id: l.id, description: l.description, serviceCode: l.serviceCode, disposition: l.disposition, quantity: l.quantity, quantityUnit: l.quantityUnit, decision: dec ? { decisionRef: dec.decisionRef, outcome: dec.outcome, amountCents: dec.amountCents, billableQuantityMillis: dec.billableQuantityMillis, rateMillis: dec.rateMillis, unit: dec.unit, quantityMillis: dec.quantityMillis, scopeLevel: dec.scopeLevel, reasons: JSON.parse(dec.reasonsJson) as string[] } : null }; });
  // SPINE item 2 — the site sign-off's verdict, not "some signature row says accepted".
  const rawSignature = fieldTicketSignatureVerdict({ ticket: t, signatures: sigs, revisions });
  /*
   * 0245 — an amendment (the open-ticket billing lifecycle's own office-authorized correction,
   * `ticketAmend`) deliberately makes the raw verdict stale: it is a change the signer never saw. But
   * a ticket the lifecycle has itself carried to FINALIZED already has its own audited acceptance
   * (customerTicketActions, the billing ledger) — the lifecycle's own gate, not the physical
   * signature, is what says this ticket is ready to bill. `billingState` only reaches FINALIZED
   * through `clientServices.ticketFinalize`; a ticket that never entered this lifecycle is unaffected.
   */
  const signature = t.billingState === "FINALIZED" && rawSignature.state === "stale"
    ? { ...rawSignature, state: "signed" as const, satisfied: true, reason: "Finalized under the open-ticket billing lifecycle's own acceptance" }
    : rawSignature;
  const config = account ? (await d.select().from(customerBillingConfigs).where(eq(customerBillingConfigs.customer, account.name)).limit(1))[0] ?? null : null;
  return { t, job, account, lines, forDraft, signature, partialAcceptanceAllowed: !!config?.partialAcceptanceAllowed };
}

/**
 * v23.32 — an invoice number is per organization, but a document ref is unique across all of them. A
 * pre-0247 ('default') number keeps its bare `<number>-PDF`, so documents already rendered still match;
 * any other is qualified by its scope (hashed when the scope would overrun the 80-character column).
 */
export function invoiceDocumentRef(invoiceNumber: string, numberScope: string): string {
  if (numberScope === "default") return `${invoiceNumber}-PDF`;
  const ref = `${invoiceNumber}-PDF@${numberScope}`;
  return ref.length <= 80 ? ref : `${invoiceNumber}-PDF@${sha256Hex(Buffer.from(numberScope)).slice(0, 16)}`;
}

/** The invoice document's lines, from the frozen snapshot only — nothing re-read from live records. */
export function invoiceDocumentLines(inv: { invoiceNumber: string; customer: string; issuedAt: Date | null; dueAt: Date | null; purchaseOrder: string | null; afeNumber: string | null; gstTreatment: string; currency: string }, calc: { lines: { lineNo: number; description: string; billableQuantityMillis: number; unit: string; rateMillis: number | null; amountCents: number; basis: string }[]; subtotalCents: number; taxCents: number | null; totalCents: number; ratePercent: number | null }, snapshotHash: string): string[] {
  const money = (c: number) => `${inv.currency} ${(c / 100).toFixed(2)}`;
  const out = [`INVOICE ${inv.invoiceNumber}`, `Customer: ${inv.customer}`, `Issued: ${inv.issuedAt ? inv.issuedAt.toISOString().slice(0, 10) : "—"}    Due: ${inv.dueAt ? inv.dueAt.toISOString().slice(0, 10) : "—"}`];
  if (inv.purchaseOrder) out.push(`PO: ${inv.purchaseOrder}`);
  if (inv.afeNumber) out.push(`AFE: ${inv.afeNumber}`);
  out.push("");
  for (const l of calc.lines) out.push(`${l.lineNo}. ${l.description}: ${(l.billableQuantityMillis / 1000).toFixed(3)} ${l.unit}${l.rateMillis != null ? ` × ${inv.currency} ${(l.rateMillis / 1000).toFixed(2)}/${l.unit}` : ""} = ${money(l.amountCents)}   [${l.basis}]`);
  out.push("", `Subtotal: ${money(calc.subtotalCents)}`, `GST/HST (${inv.gstTreatment}${calc.ratePercent != null ? ` ${calc.ratePercent}%` : ""}): ${money(calc.taxCents ?? 0)}`, `Total: ${money(calc.totalCents)}`, "", `Snapshot ${snapshotHash}`);
  return out;
}

export const invoicingRouter = router({
  /** Render the invoice's document from its frozen snapshot — deterministic, idempotent, stored beside the ticket's documents. */
  render: moneyScoped(roleProcedure("invoicing.render")).input(z.object({ invoiceNumber: z.string().min(1).max(64) })).mutation(async ({ ctx, input }) => {
    const d = await db();
    const inv = await invoiceInScope(d, ctx.money, input.invoiceNumber, "No such invoice");
    fieldTicketOrigin(inv);
    if (inv.status === "draft" || inv.status === "void") throw new TRPCError({ code: "PRECONDITION_FAILED", message: `Invoice is ${inv.status} — a document is rendered from a finalized invoice's snapshot` });
    const existing = (await d.select().from(fieldTicketDocuments).where(and(eq(fieldTicketDocuments.invoiceId, inv.id), eq(fieldTicketDocuments.kind, "invoice"))).limit(1))[0];
    if (existing) return { documentRef: existing.documentRef, contentHash: existing.contentHash, byteLength: existing.byteLength, alreadyRendered: true as const };
    const snap = (await d.select().from(billingSnapshots).where(eq(billingSnapshots.invoiceId, inv.id)).limit(1))[0];
    if (!snap) throw new TRPCError({ code: "PRECONDITION_FAILED", message: "Invoice has no snapshot" });
    const calc = JSON.parse(snap.calculatedLinesJson) as Parameters<typeof invoiceDocumentLines>[1];
    const bytes = renderPdf(`Invoice ${inv.invoiceNumber}`, invoiceDocumentLines(inv, calc, snap.payloadHash));
    const contentHash = sha256Hex(bytes);
    const stored = await storagePut(`invoices/${inv.numberScope === "default" ? "" : `${inv.numberScope}/`}${inv.invoiceNumber}/${contentHash.slice(0, 12)}.pdf`, bytes, "application/pdf");
    const ticketLineIds = (await d.select({ fieldTicketLineId: invoiceLines.fieldTicketLineId }).from(invoiceLines).where(eq(invoiceLines.invoiceId, inv.id))).map(l => l.fieldTicketLineId).filter((x): x is number => x != null);
    const ticketId = ticketLineIds.length ? (await d.select({ fieldTicketId: fieldTicketLines.fieldTicketId }).from(fieldTicketLines).where(eq(fieldTicketLines.id, ticketLineIds[0]!)).limit(1))[0]?.fieldTicketId ?? null : null;
    if (ticketId == null) throw new TRPCError({ code: "PRECONDITION_FAILED", message: "Invoice lines reference no ticket" });
    const documentRef = invoiceDocumentRef(inv.invoiceNumber, inv.numberScope);
    await d.insert(fieldTicketDocuments).values({ documentRef, fieldTicketId: ticketId, revisionId: null, invoiceId: inv.id, kind: "invoice", storageKey: stored.key, contentHash, sourceSnapshotHash: snap.payloadHash, byteLength: bytes.length, generatedByUserId: ctx.user.id, generatedAt: new Date() });
    return { documentRef, contentHash, byteLength: bytes.length, alreadyRendered: false as const };
  }),

  /** Void: recorded on the invoice, never by deleting it. Refused where money is applied — that is a credit. The book's entries are released. */
  void: moneyScoped(roleProcedure("invoicing.void")).input(z.object({ invoiceNumber: z.string().min(1).max(64), reason: z.string().min(5).max(400) })).mutation(async ({ ctx, input }) => {
    const d = await db();
    const found = await invoiceInScope(d, ctx.money, input.invoiceNumber, "No such invoice");
    fieldTicketOrigin(found);
    // F1 — a void changes the period the invoice was issued in. Like every other dated finance write, it is
    // refused when that period is not open (soft-closed or closed): the correction is a credit dated in an
    // open period, or a controller reopening the period with a reason — never a silent rewrite.
    await assertPeriodOpen(found.financialEntityId!, found.issuedAt ?? found.createdAt, `Void of invoice ${found.invoiceNumber}`);
    // D6 — one transaction under the invoice's row lock. The "no money applied" check and the void used to be separate
    // statements, so an allocation or credit approval landing between them left a void invoice with money on it.
    // Allocation (payment → invoice) and credit approval both lock this row, so they now wait for the void or see it.
    return d.transaction(async tx => {
      const inv = (await tx.select().from(invoices).where(eq(invoices.id, found.id)).for("update").limit(1))[0]!;
      const allocated = (await tx.select({ amountCents: paymentAllocations.amountCents }).from(paymentAllocations).where(eq(paymentAllocations.invoiceId, inv.id))).reduce((a, r) => a + r.amountCents, 0);
      const credited = (await tx.select({ amountCents: customerCredits.amountCents, status: customerCredits.status }).from(customerCredits).where(eq(customerCredits.invoiceId, inv.id))).filter(c => c.status === "approved").reduce((a, r) => a + r.amountCents, 0);
      const check = voidCheck({ status: inv.status, allocatedCents: allocated, approvedCreditCents: credited });
      if (!check.permitted) return { voided: false as const, refusals: check.refusals };
      const voidedAt = new Date();
      await tx.update(invoices).set({ status: "void", voidedAt, voidedByUserId: ctx.user.id, voidReason: input.reason }).where(eq(invoices.id, inv.id));
      // v23.32 — the lines are released (the row stays): a released ticket line may be drafted again (0247's live-line UNIQUE).
      await tx.update(invoiceLines).set({ releasedAt: voidedAt }).where(eq(invoiceLines.invoiceId, inv.id));
      const lineIds = (await tx.select({ fieldTicketLineId: invoiceLines.fieldTicketLineId }).from(invoiceLines).where(eq(invoiceLines.invoiceId, inv.id))).map(l => l.fieldTicketLineId).filter((x): x is number => x != null);
      if (lineIds.length) await tx.update(billingBookEntries).set({ billingStatus: "ready", holdReason: `Released: invoice ${inv.invoiceNumber} voided — ${input.reason}`.slice(0, 300) }).where(and(eq(billingBookEntries.billingBookId, inv.billingBookId!), inArray(billingBookEntries.fieldTicketLineId, lineIds)));
      await tx.update(billingBooks).set({ billingState: "billing_review" }).where(eq(billingBooks.id, inv.billingBookId!));
      // 0245 — the tickets this invoice was drawn from return to FINALIZED, audited, in the void's own transaction
      // (invoice, then tickets — the order billing.invoiceVoid locks in); the invoice itself stays void on record.
      if (lineIds.length) {
        const ticketIds = Array.from(new Set((await tx.select({ fieldTicketId: fieldTicketLines.fieldTicketId }).from(fieldTicketLines).where(inArray(fieldTicketLines.id, lineIds))).map(r => r.fieldTicketId)));
        for (const ticketId of ticketIds) await transitionBilling(tx, { ticketId, action: "invoice_voided", actor: { userId: ctx.user.id }, eventType: "ticket_voided", payload: { invoiceNumber: inv.invoiceNumber, reason: input.reason, invoiceVoided: true }, refuse: false });
      }
      return { voided: true as const, invoiceNumber: inv.invoiceNumber, releasedLines: lineIds.length };
    });
  }),

  /** Resolve a dispute: upheld, credited or partial. A credit is requested here and approved by a second person in AR; the invoice returns to its delivery state. */
  disputeResolve: moneyScoped(roleProcedure("invoicing.disputeResolve")).input(z.object({ caseNumber: z.string().min(1).max(64), outcome: z.enum(["upheld", "credited", "partial"]), creditAmountCents: z.number().int().positive().optional(), narrative: z.string().min(10).max(2000) })).mutation(async ({ ctx, input }) => {
    const d = await db();
    const c = await disputeCaseInScope(d, ctx.money, input.caseNumber);
    const inv = await invoiceInScope(d, ctx.money, c.invoiceNumber!, "The case names no invoice on file");
    const res = disputeResolution({ caseStatus: c.status, outcome: input.outcome, disputedAmountCents: c.disputedAmountCents ?? 0, creditAmountCents: input.creditAmountCents ?? null });
    if (!res.permitted) return { resolved: false as const, refusals: res.refusals };
    let creditRef: string | null = null;
    if (res.creditCents > 0) {
      if (inv.financialEntityId == null) throw new TRPCError({ code: "PRECONDITION_FAILED", message: "The invoice carries no financial entity — assign it before a credit is requested against it" });
      const entityId = inv.financialEntityId;
      await prepareSeries(d, ctx.money.tenantId, "CR");
      creditRef = await d.transaction(async tx => {
        const n = await mintScopedNumber(tx, ctx.money, "CR", { recordType: "customer_credit", actorUserId: ctx.user.id });
        const ins = await tx.insert(customerCredits).values({ creditRef: n.number, numberScope: n.numberScope, numberAllocationRef: n.allocationRef, source: "dispute", disputeCaseId: c.id, financialEntityId: entityId, customer: inv.customer, customerAccountId: inv.customerAccountId, invoiceId: inv.id, amountCents: res.creditCents, currency: inv.currency, reason: `Dispute ${c.caseNumber}: ${input.narrative}`.slice(0, 400), requestedByUserId: ctx.user.id, status: "requested" });
        await bindNumber(tx, n.allocationRef, Number(ins[0]?.insertId ?? 0));
        return n.number;
      });
    }
    await d.update(disputeCases).set({ status: res.caseStatus!, resolutionNarrative: input.narrative, resolvedAt: new Date(), assignedUserId: ctx.user.id }).where(eq(disputeCases.id, c.id));
    const delivery = inv.viewedAt ? "viewed" : "sent";
    if (inv.status === "disputed") await d.update(invoices).set({ status: delivery }).where(eq(invoices.id, inv.id));
    await queueCustomerAlert({ customerAccountId: inv.customerAccountId, kind: "dispute_update", ticketNumber: inv.invoiceNumber, subjectRef: c.caseNumber, detail: `Dispute ${c.caseNumber} ${res.caseStatus!.replace("resolved_", "")}${res.creditCents ? ` — credit of ${inv.currency} ${(res.creditCents / 100).toFixed(2)} requested, pending approval` : ""}` });
    return { resolved: true as const, caseNumber: c.caseNumber, caseStatus: res.caseStatus!, creditRef, creditCents: res.creditCents, invoiceStatus: inv.status === "disputed" ? delivery : inv.status, next: creditRef ? "A second person approves the credit (ar.creditDecide)." : null };
  }),

  /** Send: a finalized, rendered invoice goes to the customer's portal with its due date from the account's terms; the customer is alerted. */
  send: moneyScoped(roleProcedure("invoicing.send")).input(z.object({ invoiceNumber: z.string().min(1).max(64) })).mutation(async ({ ctx, input }) => {
    const d = await db();
    const inv = await invoiceInScope(d, ctx.money, input.invoiceNumber, "No such invoice");
    fieldTicketOrigin(inv);
    if (inv.status !== "approved") throw new TRPCError({ code: "PRECONDITION_FAILED", message: `Invoice is ${inv.status} — only a finalized, unsent invoice is sent` });
    const doc = (await d.select().from(fieldTicketDocuments).where(and(eq(fieldTicketDocuments.invoiceId, inv.id), eq(fieldTicketDocuments.kind, "invoice"))).limit(1))[0];
    if (!doc) throw new TRPCError({ code: "PRECONDITION_FAILED", message: "Render the invoice document before sending" });
    const account = inv.customerAccountId != null ? (await d.select().from(customerAccounts).where(eq(customerAccounts.id, inv.customerAccountId)).limit(1))[0] ?? null : null;
    const termsDays = account?.paymentTermsDays ?? 30;
    const sentAt = new Date();
    const dueAt = new Date((inv.issuedAt ?? sentAt).getTime() + termsDays * 86_400_000);
    await d.update(invoices).set({ status: "sent", sentAt, dueAt }).where(eq(invoices.id, inv.id));
    const ticket = (await d.select({ ticketNumber: fieldTickets.ticketNumber }).from(fieldTickets).where(eq(fieldTickets.id, doc.fieldTicketId)).limit(1))[0];
    const alert = await queueCustomerAlert({ customerAccountId: inv.customerAccountId, kind: "billing_update", ticketNumber: ticket?.ticketNumber ?? inv.invoiceNumber, subjectRef: inv.invoiceNumber, detail: `Invoice ${inv.invoiceNumber} issued: ${inv.currency} ${(inv.totalCents / 100).toFixed(2)}, due ${dueAt.toISOString().slice(0, 10)}` });
    // 0245 — the customer-facing event, on the outbox, beside the in-app alert; delivery channels subscribe to it.
    // v23.32 — the event id is keyed on the invoice number; a per-organization number is qualified by its scope so another organization's INV-2026-000001 is not taken for this one's retry.
    await queueCustomerAlert({ customerAccountId: inv.customerAccountId, kind: "invoice_issued", ticketNumber: ticket?.ticketNumber ?? inv.invoiceNumber, subjectRef: `${inv.invoiceNumber}:issued`, detail: `${inv.invoiceNumber}, ${inv.currency} ${(inv.totalCents / 100).toFixed(2)}, due ${dueAt.toISOString().slice(0, 10)}` });
    await d.transaction(async tx => { await enqueueCustomerEvent(tx, { eventType: "customer.invoice.issued", tenantId: (inv.jobId != null ? (await tx.select({ orgRef: jobs.orgRef }).from(jobs).where(eq(jobs.id, inv.jobId)).limit(1))[0]?.orgRef : null) ?? SINGLE_TENANT_ID, subjectRef: inv.invoiceNumber, occurrence: inv.numberScope === "default" ? null : inv.numberScope, jobId: inv.jobId, customerAccountId: inv.customerAccountId, actorUserId: ctx.user.id, payload: { totalCents: inv.totalCents, currency: inv.currency, dueAt, documentRef: doc.documentRef } }); });
    return { invoiceNumber: inv.invoiceNumber, status: "sent" as const, sentAt, dueAt, termsDays, documentRef: doc.documentRef, alertsQueued: alert.queued };
  }),

  /** Draft an invoice from a signed ticket: accepted, priced lines enter; the rest are excluded with a reason or block the draft. */
  draftFromTicket: moneyScoped(roleProcedure("invoicing.draftFromTicket"))
    .input(z.object({ ticketNumber: z.string().min(1).max(64), purchaseOrder: z.string().max(80).optional(), afeNumber: z.string().max(80).optional() }))
    .mutation(async ({ ctx, input }) => {
      const d = await db();
      const x = await ticketForInvoice(d, ctx.money, input.ticketNumber);
      if (!x.account) throw new TRPCError({ code: "PRECONDITION_FAILED", message: "Ticket has no customer account — an invoice is addressed to an account" });
      // v22.11 — lines already on a live (non-void) invoice are excluded; what remains is a supplemental draft, or nothing new
      const onLines = x.lines.length ? await d.select({ fieldTicketLineId: invoiceLines.fieldTicketLineId, invoiceId: invoiceLines.invoiceId }).from(invoiceLines).where(inArray(invoiceLines.fieldTicketLineId, x.lines.map(l => l.id))) : [];
      const liveInvoices = onLines.length ? await d.select({ id: invoices.id, invoiceNumber: invoices.invoiceNumber, status: invoices.status }).from(invoices).where(inArray(invoices.id, Array.from(new Set(onLines.map(o => o.invoiceId))))) : [];
      const liveByInvoice = new Map(liveInvoices.filter(i => i.status !== "void").map(i => [i.id, i.invoiceNumber]));
      const alreadyInvoiced = new Map<number, string>();
      for (const o of onLines) { const n = liveByInvoice.get(o.invoiceId); if (n && o.fieldTicketLineId != null) alreadyInvoiced.set(o.fieldTicketLineId, n); }
      // v23.32 — a line that carries a live billing charge is billed through billing.*, never twice through both paths.
      const charged = x.lines.length ? await d.select({ sourceId: billableCharges.sourceId, chargeRef: billableCharges.chargeRef }).from(billableCharges).where(and(eq(billableCharges.sourceKind, "field_ticket_line"), inArray(billableCharges.sourceId, x.lines.map(l => l.id)), inArray(billableCharges.status, ["proposed", "ready", "held"]))) : [];
      for (const c of charged) if (c.sourceId != null && !alreadyInvoiced.has(c.sourceId)) alreadyInvoiced.set(c.sourceId, `billing charge ${c.chargeRef}`);
      const draft = draftFromTicket({ signature: x.signature, lines: x.forDraft, partialAcceptanceAllowed: x.partialAcceptanceAllowed, alreadyInvoiced });
      if (draft.blockers.length) return { drafted: false as const, blockers: draft.blockers, excluded: draft.excluded, subtotalCents: draft.subtotalCents };
      // the job's billing book, opened if absent
      let book = (await d.select().from(billingBooks).where(eq(billingBooks.jobId, x.t.jobId)).limit(1))[0];
      if (!book) {
        const ins = await d.insert(billingBooks).values({ bookNumber: (await nextTrackingNumber(d, { sequenceType: "BB" })).trackingNumber, jobId: x.t.jobId, customer: x.account.name, afeNumber: input.afeNumber ?? null, purchaseOrder: input.purchaseOrder ?? null, billingState: "billing_review", openedAt: new Date() });
        book = (await d.select().from(billingBooks).where(eq(billingBooks.id, Number(ins[0]?.insertId ?? 0))).limit(1))[0]!;
      }
      // v23.32 — the organization's INV series on the Document Control ledger, minted in the same transaction as the
      // invoice and its lines, with the ticket locked: a rolled-back draft rolls its number back, and a ticket line on
      // two live invoices is refused by 0247's live-line UNIQUE even if two drafts race.
      await prepareSeries(d, ctx.money.tenantId, "INV");
      const { invoiceNumber } = await d.transaction(async tx => {
        await tx.select({ id: fieldTickets.id }).from(fieldTickets).where(eq(fieldTickets.id, x.t.id)).for("update");
        const n = await mintScopedNumber(tx, ctx.money, "INV", { recordType: "invoice", actorUserId: ctx.user.id });
        const ins = await tx.insert(invoices).values({ invoiceNumber: n.number, numberScope: n.numberScope, numberAllocationRef: n.allocationRef, financialEntityId: x.account!.financialEntityId, billingBookId: book!.id, jobId: x.t.jobId, customer: x.account!.name, customerAccountId: x.account!.id, afeNumber: input.afeNumber ?? null, purchaseOrder: input.purchaseOrder ?? null, subtotalCents: draft.subtotalCents, taxCents: 0, gstTreatment: "unknown", gstTreatmentSource: null, totalCents: draft.subtotalCents, currency: "CAD", status: "draft", draftedByUserId: ctx.user.id });
        const invoiceId = Number(ins[0]?.insertId ?? 0);
        await bindNumber(tx, n.allocationRef, invoiceId);
        await tx.insert(invoiceLines).values(draft.lines.map(l => ({ invoiceId, lineNo: l.lineNo, fieldTicketLineId: l.fieldTicketLineId, pricingDecisionRef: l.pricingDecisionRef, serviceCode: l.serviceCode, description: l.description, quantityMillis: l.quantityMillis, billableQuantityMillis: l.billableQuantityMillis, unit: l.unit, rateMillis: l.rateMillis, amountCents: l.amountCents, basis: l.basis })));
        return { invoiceNumber: n.number };
      });
      const existingEntries = await d.select({ id: billingBookEntries.id, fieldTicketLineId: billingBookEntries.fieldTicketLineId }).from(billingBookEntries).where(eq(billingBookEntries.billingBookId, book.id));
      const entryByLine = new Map(existingEntries.map(e => [e.fieldTicketLineId, e.id]));
      for (const l of draft.lines) {
        const id = entryByLine.get(l.fieldTicketLineId);
        if (id) await d.update(billingBookEntries).set({ billingUnit: l.unit, billingStatus: "ready", holdReason: null }).where(eq(billingBookEntries.id, id));
        else await d.insert(billingBookEntries).values({ billingBookId: book.id, fieldTicketLineId: l.fieldTicketLineId, billingUnit: l.unit, billingStatus: "ready" });
      }
      for (const e of draft.excluded) {
        if (e.reason.startsWith("Already on invoice")) continue;
        const id = entryByLine.get(e.fieldTicketLineId);
        if (id) await d.update(billingBookEntries).set({ billingStatus: "held", holdReason: e.reason.slice(0, 300) }).where(eq(billingBookEntries.id, id));
        else await d.insert(billingBookEntries).values({ billingBookId: book.id, fieldTicketLineId: e.fieldTicketLineId, billingUnit: "n/a", billingStatus: "held", holdReason: e.reason.slice(0, 300) });
      }
      // 0245 — the open ticket is invoiced; the ledger records which invoice was drawn from it.
      await d.transaction(async tx => transitionBilling(tx, { ticketId: x.t.id, action: "invoice", actor: { userId: ctx.user.id }, eventType: "invoice_generated", payload: { invoiceNumber, subtotalCents: draft.subtotalCents, lines: draft.lines.length }, refuse: false }));
      return { drafted: true as const, invoiceNumber, bookNumber: book.bookNumber, subtotalCents: draft.subtotalCents, lines: draft.lines.length, excluded: draft.excluded, gstTreatment: "unknown" as const, next: "Set the GST/HST treatment (gst.treatmentSet), then finalize." };
    }),

  get: moneyScoped(roleProcedure("invoicing.get")).input(z.object({ invoiceNumber: z.string().min(1).max(64) })).query(async ({ ctx, input }) => {
    const d = await db();
    const inv = await invoiceInScope(d, ctx.money, input.invoiceNumber, "No such invoice");
    const lines = await d.select().from(invoiceLines).where(eq(invoiceLines.invoiceId, inv.id));
    const snap = (await d.select({ payloadHash: billingSnapshots.payloadHash, capturedAt: billingSnapshots.capturedAt }).from(billingSnapshots).where(eq(billingSnapshots.invoiceId, inv.id)).limit(1))[0] ?? null;
    return { ...inv, lines: lines.sort((a, b) => a.lineNo - b.lineNo), snapshot: snap };
  }),

  /** Finalize: a second permission freezes the snapshot. A taxable invoice needs a verified rate; an unknown treatment is refused. */
  finalize: moneyScoped(roleProcedure("invoicing.finalize"))
    .input(z.object({ invoiceNumber: z.string().min(1).max(64), jurisdiction: z.string().min(2).max(20).default("CA-AB") }))
    .mutation(async ({ ctx, input }) => {
      const d = await db();
      const inv = await invoiceInScope(d, ctx.money, input.invoiceNumber, "No such invoice");
      fieldTicketOrigin(inv);
      const lines = await d.select().from(invoiceLines).where(eq(invoiceLines.invoiceId, inv.id));
      const rules = await loadTaxRules(input.jurisdiction);
      const keys = new Set(rules.map(r => r.ruleKey));
      const det = determine([...rules, ...GST_RATE_SEEDS.filter(s => !keys.has(s.ruleKey))], { jurisdiction: input.jurisdiction, ruleType: GST_RATE_RULE_TYPE, asOf: new Date() }) as { outcome: string; reason?: string | null; parameters?: { ratePercent?: number | null } };
      const rate = { outcome: (det.outcome === "determined" ? "determined" : /unverified/i.test(det.reason ?? "") ? "unverified" : "missing") as "determined" | "unverified" | "missing", ratePercent: typeof det.parameters?.ratePercent === "number" ? det.parameters.ratePercent : null, reason: det.reason ?? null };
      const check = finalizeCheck({ status: inv.status, gstTreatment: inv.gstTreatment, jurisdiction: input.jurisdiction, rate, subtotalCents: inv.subtotalCents, lineCount: lines.length });
      if (!check.permitted) return { finalized: false as const, refusals: check.refusals };
      const decisions = await d.select().from(pricingDecisions).where(inArray(pricingDecisions.decisionRef, lines.map(l => l.pricingDecisionRef!).filter(Boolean)));
      const ticketLines = await d.select().from(fieldTicketLines).where(inArray(fieldTicketLines.id, lines.map(l => l.fieldTicketLineId!).filter((x): x is number => x != null)));
      const totalCents = inv.subtotalCents + check.taxCents!;
      const sourceFacts = { invoiceNumber: inv.invoiceNumber, ticketLines: ticketLines.map(l => ({ id: l.id, description: l.description, quantity: l.quantity, quantityUnit: l.quantityUnit, measurementMethod: l.measurementMethod, disposition: l.disposition })), decisions: decisions.map(x => ({ decisionRef: x.decisionRef, serviceCode: x.serviceCode, quantityMillis: x.quantityMillis, billableQuantityMillis: x.billableQuantityMillis, rateMillis: x.rateMillis, amountCents: x.amountCents, scopeLevel: x.scopeLevel, formula: x.formula, reasons: JSON.parse(x.reasonsJson) })) };
      const calculated = { lines: lines.map(l => ({ lineNo: l.lineNo, description: l.description, billableQuantityMillis: l.billableQuantityMillis, unit: l.unit, rateMillis: l.rateMillis, amountCents: l.amountCents, basis: l.basis })), gstTreatment: inv.gstTreatment, ratePercent: rate.ratePercent, taxCents: check.taxCents, subtotalCents: inv.subtotalCents, totalCents };
      const payloadHash = snapshotHash({ sourceFacts, calculated });
      await d.insert(billingSnapshots).values({ invoiceId: inv.id, billingBookId: inv.billingBookId, capturedAt: new Date(), capturedByUserId: ctx.user.id, rateCardVersion: null, sourceFactsJson: JSON.stringify(sourceFacts), calculatedLinesJson: JSON.stringify(calculated), excludedLinesJson: "[]", subtotalCents: inv.subtotalCents, totalCents, payloadHash });
      await d.update(invoices).set({ status: "approved", issuedAt: new Date(), taxCents: check.taxCents!, totalCents }).where(eq(invoices.id, inv.id));
      await d.update(billingBookEntries).set({ billingStatus: "billed" }).where(and(eq(billingBookEntries.billingBookId, inv.billingBookId), inArray(billingBookEntries.fieldTicketLineId, lines.map(l => l.fieldTicketLineId!).filter((x): x is number => x != null))));
      await d.update(billingBooks).set({ billingState: "invoiced" }).where(eq(billingBooks.id, inv.billingBookId));
      return { finalized: true as const, invoiceNumber: inv.invoiceNumber, subtotalCents: inv.subtotalCents, taxCents: check.taxCents!, totalCents, ratePercent: rate.ratePercent, payloadHash };
    }),
});
