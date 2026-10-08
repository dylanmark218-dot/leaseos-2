/**
 * Finance repair checkpoint (D1–D6), through the routers, against a real database.
 *
 * Each case is the concrete failure named in `docs/finance/LEASEOS_FINANCE_PAYMENTS_BASELINE_AUDIT.md` §5, and each
 * was run against the unrepaired code first and seen to fail (see `LEASEOS_FINANCE_REPAIR_CHECKPOINT.md`).
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import mysql from "mysql2/promise";
import { appRouter } from "./routers";
import { loadCloseFacts } from "./periodCloseService";
import { periodOf } from "./_core/periodClose";

const DB_URL = process.env.DATABASE_URL;
const d = DB_URL ? describe : describe.skip;
let pool: mysql.Pool;
let seq = 1_610_000_000 + Math.floor(Math.random() * 90_000);
const rnd = () => Math.random().toString(36).slice(2, 9).toUpperCase();
beforeAll(() => { if (DB_URL) pool = mysql.createPool({ uri: DB_URL, connectionLimit: 6 }); });
afterAll(async () => { await pool?.end(); });

const callerFor = (userId: number) => appRouter.createCaller({ req: {} as never, res: {} as never, user: { id: userId, role: "user" } as never });
const portalCaller = (token: string) => appRouter.createCaller({ req: { headers: { "x-portal-token": token } } as never, res: {} as never, user: null as never });
type Row = mysql.RowDataPacket;
type Param = string | number | null;
const one = async <T = Row>(q: string, p: Param[] = []) => ((await pool.execute<Row[]>(q, p))[0][0] as T | undefined);
const insertId = async (q: string, p: Param[]) => Number((await pool.execute<mysql.ResultSetHeader>(q, p))[0].insertId);

async function org() { const orgRef = `ORG-${rnd()}`; await pool.execute("INSERT INTO organizations (orgRef, name, status) VALUES (?,?,'active')", [orgRef, `o ${orgRef}`]); return orgRef; }
async function member(orgRef: string, roles: string[]) {
  const userId = seq++;
  await pool.execute("INSERT INTO organizationMemberships (membershipRef, orgRef, userId, membershipType, status, effectiveFrom, createdByUserId) VALUES (?,?,?,'employee','active','2020-01-01',1)", [`MEM-${rnd()}`, orgRef, userId]);
  for (const role of roles) await pool.execute("INSERT INTO userRoleAssignments (userId, role, scopeType, grantedByUserId, grantedAt) VALUES (?,?,'global',1,NOW())", [userId, role]);
  return userId;
}
/** A book owned by the organization (F1: a book is its organization's). */
const entity = (orgRef: string) => insertId("INSERT INTO financialEntities (entityRef, legalName, taxpayerType, jurisdiction, orgRef) VALUES (?, 'Fixture Books Ltd.', 'corporation', 'CA-AB', ?)", [`FE-${rnd()}`, orgRef]);
const account = (entityId: number, name: string) => insertId("INSERT INTO customerAccounts (accountRef, financialEntityId, name) VALUES (?,?,?)", [`CUST-${rnd()}`, entityId, name]);
const accountRef = async (id: number) => (await one<{ accountRef: string }>("SELECT accountRef FROM customerAccounts WHERE id = ?", [id]))!.accountRef;
async function invoice(a: { entityId: number; accountId: number; number: string; scope: string; customer: string; totalCents: number; status?: string; issuedAt?: string }) {
  const book = await insertId("INSERT INTO billingBooks (bookNumber, jobId, customer, billingState, openedAt, createdAt, updatedAt) VALUES (?, 1, ?, 'invoiced', NOW(), NOW(), NOW())", [`BB-${rnd()}`, a.customer]);
  return insertId("INSERT INTO invoices (invoiceNumber, numberScope, financialEntityId, customerAccountId, issuedAt, billingBookId, jobId, customer, subtotalCents, taxCents, totalCents, currency, status, dueAt) VALUES (?,?,?,?,?,?,1,?,?,0,?,'CAD',?, DATE_ADD(?, INTERVAL 30 DAY))",
    [a.number, a.scope, a.entityId, a.accountId, a.issuedAt ?? new Date().toISOString().slice(0, 19).replace("T", " "), book, a.customer, a.totalCents, a.totalCents, a.status ?? "sent", a.issuedAt ?? new Date().toISOString().slice(0, 19).replace("T", " ")]);
}
async function portalToken(controller: number, acctRef: string) {
  const inv = await callerFor(controller).portalAdmin.identityInvite({ kind: "customer", accountRef: acctRef, email: `ap-${rnd()}@example.test`, displayName: "AP desk" });
  return (await portalCaller(inv.invitationToken).portal.invitationAccept()).token;
}

d("D1 — a customer's statement shows its own disputes, found by identity, never another organization's", () => {
  it("does not show organization B's dispute on B's INV-…-000001 to organization A's customer holding the same number", async () => {
    const orgA = await org(), orgB = await org();
    const [feA, feB] = [await entity(orgA), await entity(orgB)];
    const [acA, acB] = [await account(feA, "Acme Energy"), await account(feB, "Bravo Oil")];
    const number = `INV-2026-${rnd()}`;   // the same number in both books — what per-organization numbering produces
    const invA = await invoice({ entityId: feA, accountId: acA, number, scope: orgA, customer: "Acme Energy", totalCents: 105_000 });
    const invB = await invoice({ entityId: feB, accountId: acB, number, scope: orgB, customer: "Bravo Oil", totalCents: 52_500 });
    const bCase = `DISP-B-${rnd()}`;
    await pool.execute("INSERT INTO disputeCases (caseNumber, invoiceNumber, invoiceId, financialEntityId, customer, disputedAmountCents, reasonStated, status, raisedAt) VALUES (?,?,?,?, 'Bravo Oil', 9999, 'Bravo''s own complaint', 'raised', NOW())", [bCase, number, invB, feB]);

    const controllerA = await member(orgA, ["controller"]), bookkeeperA = await member(orgA, ["bookkeeper"]);
    const token = await portalToken(controllerA, await accountRef(acA));
    const before = await portalCaller(token).portal.customerStatement();
    expect(before.invoices.map(i => i.invoiceNumber)).toEqual([number]);
    expect(before.disputes.map(x => x.caseNumber)).not.toContain(bCase);
    expect(before.disputes).toEqual([]);

    // A's own dispute, raised in the portal and accepted by A's office, is shown — and recorded by identity.
    const sub = await portalCaller(token).portal.invoiceDispute({ invoiceNumber: number, disputedAmountCents: 15_000, reason: "Standby hours were not on the field ticket" });
    const rev = await callerFor(bookkeeperA).portalAdmin.submissionReview({ submissionRef: sub.submissionRef, decision: "accepted", reason: "Dispute logged for review" });
    const row = await one<{ invoiceId: number; financialEntityId: number; openedByUserId: number }>("SELECT invoiceId, financialEntityId, openedByUserId FROM disputeCases WHERE caseNumber = ?", [rev.resultRef]);
    expect(row).toMatchObject({ invoiceId: invA, financialEntityId: feA, openedByUserId: bookkeeperA });
    const after = await portalCaller(token).portal.customerStatement();
    expect(after.disputes.map(x => x.caseNumber)).toEqual([rev.resultRef]);

    // One open dispute per invoice now holds for portal-raised cases too: a second is refused, not a duplicate-key error.
    const sub2 = await portalCaller(token).portal.invoiceDispute({ invoiceNumber: number, disputedAmountCents: 2_000, reason: "And the fuel surcharge is wrong as well" });
    await expect(callerFor(bookkeeperA).portalAdmin.submissionReview({ submissionRef: sub2.submissionRef, decision: "accepted", reason: "Second dispute" })).rejects.toThrow(/already has an open dispute/);
  }, 30_000);

  it("keeps a pre-repair portal case (no invoice id) only when this account's own accepted submission produced it", async () => {
    const orgA = await org(), orgB = await org();
    const [feA, feB] = [await entity(orgA), await entity(orgB)];
    const [acA] = [await account(feA, "Acme Energy"), await account(feB, "Bravo Oil")];
    const number = `INV-2026-${rnd()}`;
    await invoice({ entityId: feA, accountId: acA, number, scope: orgA, customer: "Acme Energy", totalCents: 80_000 });
    const controllerA = await member(orgA, ["controller"]);
    const token = await portalToken(controllerA, await accountRef(acA));
    const identityId = (await one<{ id: number }>("SELECT id FROM externalIdentities WHERE customerAccountId = ? ORDER BY id DESC LIMIT 1", [acA]))!.id;
    // Two legacy cases with no invoice id: one produced by A's accepted submission, one by nobody A can show.
    const ours = `DISP-OLD-${rnd()}`, stray = `DISP-STRAY-${rnd()}`;
    await pool.execute("INSERT INTO disputeCases (caseNumber, invoiceNumber, customer, disputedAmountCents, reasonStated, status, raisedAt) VALUES (?,?, 'Acme Energy', 100, 'legacy', 'raised', NOW()), (?,?, 'Bravo Oil', 200, 'someone else''s', 'raised', NOW())", [ours, number, stray, number]);
    await pool.execute("INSERT INTO portalSubmissions (submissionRef, externalIdentityId, kind, payloadJson, payloadHash, status, resultRef, submittedAt) VALUES (?,?, 'invoice_dispute', '{}', ?, 'accepted', ?, NOW())", [`SUB-${rnd()}`, identityId, rnd(), ours]);
    const st = await portalCaller(token).portal.customerStatement();
    expect(st.disputes.map(x => x.caseNumber)).toEqual([ours]);
  }, 30_000);
});

/** A matched bill awaiting approval, recorded by `recorder`, in the organization's book. */
async function bill(orgRef: string, recorder: number, totalCents: number) {
  const entityId = await entity(orgRef);
  const vendorId = await insertId("INSERT INTO vendors (vendorRef, name, category, status) VALUES (?,?,'parts','active')", [`VEN-${rnd()}`, `Big Iron ${rnd()}`]);
  const billRef = `BILL-${rnd()}`;
  await pool.execute("INSERT INTO vendorBills (billRef, financialEntityId, vendorId, recordedByUserId, vendorInvoiceNumber, invoiceDate, receivedAt, dueAt, currency, subtotalCents, taxAmountCents, totalCents, matchOutcome, status) VALUES (?,?,?,?,?, CURDATE(), NOW(), DATE_ADD(NOW(), INTERVAL 30 DAY), 'CAD', ?, 0, ?, 'match', 'needs_approval')", [billRef, entityId, vendorId, recorder, `VI-${rnd()}`, totalCents, totalCents]);
  return { billRef, entityId };
}

d("D2 — nobody who approved a bill releases its payment", () => {
  it("refuses the FIRST of two approvers, not only the last, and pays only on two other people's signatures", async () => {
    const book = await org();
    const bookkeeper = await member(book, ["bookkeeper"]);
    const [mgr1, mgr2, mgr3, mgr4] = [await member(book, ["management"]), await member(book, ["management"]), await member(book, ["management"]), await member(book, ["management"])];
    const { billRef } = await bill(book, bookkeeper, 4_000_000);
    expect((await callerFor(mgr1).vendor.billApprove({ billRef, codingCategory: "fleet_capital" })).status).toBe("needs_approval");
    expect((await callerFor(mgr2).vendor.billApprove({ billRef, codingCategory: "fleet_capital" })).status).toBe("ready_to_pay");
    await expect(callerFor(mgr2).vendor.paymentRelease({ billRef })).rejects.toThrow(/approved the bill does not release/);
    await expect(callerFor(mgr1).vendor.paymentRelease({ billRef })).rejects.toThrow(/approved the bill does not release/);
    // The refused attempt left no signature on the payment ledger.
    expect(await one("SELECT s.id FROM commercialApprovalSignatures s JOIN commercialApprovals a ON a.id = s.commercialApprovalId WHERE a.subjectType = 'vendor_bill_payment' AND a.subjectRef = ? AND s.userId = ?", [billRef, mgr1])).toBeUndefined();
    expect((await callerFor(mgr3).vendor.paymentRelease({ billRef })).status).toBe("ready_to_pay");
    expect((await callerFor(mgr4).vendor.paymentRelease({ billRef })).status).toBe("paid");
  }, 30_000);
});

d("D4 — a payment is not released into a closed period", () => {
  it("refuses release while the current period is closed, and allows it once reopened", async () => {
    const book = await org();
    const bookkeeper = await member(book, ["bookkeeper"]), controller = await member(book, ["controller"]), approver = await member(book, ["management"]);
    const { billRef, entityId } = await bill(book, bookkeeper, 50_000);
    expect((await callerFor(approver).vendor.billApprove({ billRef, codingCategory: "parts" })).status).toBe("ready_to_pay");
    const period = periodOf(new Date());
    await pool.execute("INSERT INTO periodCloses (financialEntityId, period, action, reason, byUserId, at) VALUES (?,?, 'close', 'month end', ?, NOW())", [entityId, period, controller]);
    await expect(callerFor(controller).vendor.paymentRelease({ billRef })).rejects.toThrow(/Payment release/);
    expect((await one<{ status: string }>("SELECT status FROM vendorBills WHERE billRef = ?", [billRef]))!.status).toBe("ready_to_pay");
    await pool.execute("INSERT INTO periodCloses (financialEntityId, period, action, reason, byUserId, at) VALUES (?,?, 'reopen', 'late payment run', ?, DATE_ADD(NOW(), INTERVAL 1 SECOND))", [entityId, period, controller]);
    expect((await callerFor(controller).vendor.paymentRelease({ billRef })).status).toBe("paid");
  }, 30_000);
});

d("D5 — an unmatched bank line is resolved by a person, audited, and stops blocking the close", () => {
  it("resolves a deposit to a payment in the same book and a fee by reason; refuses wrong amounts, other books' payments and re-pointing", async () => {
    const book = await org(), other = await org();
    const bookkeeper = await member(book, ["bookkeeper"]), driver = await member(book, ["driver"]), outsider = await member(other, ["bookkeeper"]);
    const entityId = await entity(book), otherEntity = await entity(other);
    const { accountRef: bankRef } = await callerFor(bookkeeper).bank.accountRegister({ financialEntityId: entityId, name: "Operating", lastFour: "1234" });
    const now = new Date(), start = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
    const imp = await callerFor(bookkeeper).bank.statementImport({ accountRef: bankRef, periodStart: start, periodEnd: now, openingBalanceCents: 0, closingBalanceCents: 123_456 - 1_500, lines: [{ postedAt: now, reference: "DEP 77", amountCents: 123_456 }, { postedAt: now, reference: "SVC CHG", amountCents: -1_500 }] });
    if (imp.alreadyImported) throw new Error("fixture statement already imported");
    expect(imp.findings.length).toBe(2);
    expect((await loadCloseFacts(entityId, periodOf(now))).bankLinesUnexplained).toBe(2);

    // The payment arrives in the books after the statement: the matcher never saw it.
    const payRef = `PAY-${rnd()}`, otherPay = `PAY-${rnd()}`;
    await pool.execute("INSERT INTO customerPayments (paymentRef, financialEntityId, customer, receivedAt, amountCents, method, status, recordedByUserId) VALUES (?,?, 'Acme Energy', NOW(), 123456, 'eft', 'unapplied', ?), (?,?, 'Acme Energy', NOW(), 123456, 'eft', 'unapplied', ?)", [payRef, entityId, bookkeeper, otherPay, otherEntity, outsider]);
    const resolve = (u: number, lineNo: number, resolution: never, reason = "Deposit is the Acme EFT recorded late") => callerFor(u).bank.statementLineResolve({ statementRef: imp.statementRef, lineNo, resolution, reason });

    await expect(resolve(driver, 1, { kind: "customer_payment", paymentRef: payRef } as never)).rejects.toThrow();
    await expect(resolve(outsider, 1, { kind: "customer_payment", paymentRef: otherPay } as never)).rejects.toThrow(/not found/i);
    await expect(resolve(bookkeeper, 1, { kind: "customer_payment", paymentRef: otherPay } as never)).rejects.toThrow(/Payment not found/);
    await expect(resolve(bookkeeper, 2, { kind: "customer_payment", paymentRef: payRef } as never)).rejects.toThrow(/the line is -1500/);

    const r1 = await resolve(bookkeeper, 1, { kind: "customer_payment", paymentRef: payRef } as never);
    expect(r1).toMatchObject({ outcome: "matched", resolvedAs: "customer_payment", counterpartRef: payRef });
    const pay = await one<{ id: number; bankStatementLineId: number }>("SELECT id, bankStatementLineId FROM customerPayments WHERE paymentRef = ?", [payRef]);
    const line1 = await one<{ id: number; matchOutcome: string; matchedType: string; matchedId: number; matchReason: string }>("SELECT l.id, l.matchOutcome, l.matchedType, l.matchedId, l.matchReason FROM bankStatementLines l JOIN bankStatements s ON s.id = l.bankStatementId WHERE s.statementRef = ? AND l.lineNo = 1", [imp.statementRef]);
    expect(line1).toMatchObject({ matchOutcome: "matched", matchedType: "customer_payment", matchedId: pay!.id });
    expect(line1!.matchReason).toContain(`user ${bookkeeper}`);
    expect(pay!.bankStatementLineId).toBe(line1!.id);
    await expect(resolve(bookkeeper, 1, { kind: "other" } as never, "Trying to re-point a matched line")).rejects.toThrow(/already matched/);

    await resolve(bookkeeper, 2, { kind: "bank_fee" } as never, "Monthly service charge per bank schedule");
    const audit = (await pool.execute<Row[]>("SELECT actorUserId, payloadJson FROM domainEventOutbox WHERE eventType = 'bank.statement_line.resolved' AND aggregateId LIKE ? ORDER BY id", [`${imp.statementRef}#%`]))[0];
    expect(audit.map(a => a.actorUserId)).toEqual([String(bookkeeper), String(bookkeeper)]);
    expect(JSON.parse(audit[0]!.payloadJson as string)).toMatchObject({ resolvedAs: "customer_payment", counterpartRef: payRef, before: { matchOutcome: "unmatched" } });
    expect((await loadCloseFacts(entityId, periodOf(now))).bankLinesUnexplained).toBe(0);
  }, 30_000);

  it("does not treat a payment as already matched because ANOTHER book's line names the same payment id", async () => {
    const book = await org(), other = await org();
    const bookkeeper = await member(book, ["bookkeeper"]), otherKeeper = await member(other, ["bookkeeper"]);
    const entityId = await entity(book), otherEntity = await entity(other);
    const payId = await insertId("INSERT INTO customerPayments (paymentRef, financialEntityId, customer, receivedAt, amountCents, method, status, recordedByUserId) VALUES (?,?, 'Acme Energy', NOW(), 777001, 'eft', 'unapplied', ?)", [`PAY-${rnd()}`, entityId, bookkeeper]);
    // Another book's statement line that (wrongly or not) names this payment id.
    const { accountRef: otherBank } = await callerFor(otherKeeper).bank.accountRegister({ financialEntityId: otherEntity, name: "Theirs" });
    const now = new Date(), start = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
    const theirs = await callerFor(otherKeeper).bank.statementImport({ accountRef: otherBank, periodStart: start, periodEnd: now, openingBalanceCents: 0, closingBalanceCents: 5, lines: [{ postedAt: now, amountCents: 5 }] });
    await pool.execute("UPDATE bankStatementLines l JOIN bankStatements s ON s.id = l.bankStatementId SET l.matchOutcome = 'matched', l.matchedType = 'customer_payment', l.matchedId = ? WHERE s.statementRef = ?", [payId, theirs.statementRef]);
    const { accountRef: bankRef } = await callerFor(bookkeeper).bank.accountRegister({ financialEntityId: entityId, name: "Ours" });
    const ours = await callerFor(bookkeeper).bank.statementImport({ accountRef: bankRef, periodStart: start, periodEnd: now, openingBalanceCents: 0, closingBalanceCents: 777_001, lines: [{ postedAt: now, amountCents: 777_001 }] });
    if (ours.alreadyImported) throw new Error("fixture statement already imported");
    expect(ours.counts.matched).toBe(1);
  }, 30_000);
});

d("D6 — release, void and write-off are each decided once under concurrency", () => {
  it("pays a bill exactly once when two releasers race", async () => {
    const book = await org();
    const bookkeeper = await member(book, ["bookkeeper"]), approver = await member(book, ["management"]);
    const [c1, c2] = [await member(book, ["controller"]), await member(book, ["controller"])];
    const { billRef } = await bill(book, bookkeeper, 40_000);
    expect((await callerFor(approver).vendor.billApprove({ billRef, codingCategory: "parts" })).status).toBe("ready_to_pay");
    const results = await Promise.allSettled([callerFor(c1).vendor.paymentRelease({ billRef }), callerFor(c2).vendor.paymentRelease({ billRef })]);
    const paid = results.filter(r => r.status === "fulfilled" && (r.value as { status: string }).status === "paid");
    expect(paid.length).toBe(1);
    const sigs = await one<{ n: number }>("SELECT COUNT(*) AS n FROM commercialApprovalSignatures s JOIN commercialApprovals a ON a.id = s.commercialApprovalId WHERE a.subjectType = 'vendor_bill_payment' AND a.subjectRef = ?", [billRef]);
    expect(Number(sigs!.n)).toBe(1);
  }, 30_000);

  it("never leaves a void invoice with money applied when a void and an allocation race", async () => {
    for (let round = 0; round < 4; round++) {
      const book = await org();
      const [k1, k2] = [await member(book, ["controller"]), await member(book, ["controller"])];
      const entityId = await entity(book), acct = await account(entityId, "Acme Energy");
      const number = `INV-2026-${rnd()}`;
      const invId = await invoice({ entityId, accountId: acct, number, scope: book, customer: "Acme Energy", totalCents: 60_000 });
      const { paymentRef } = await callerFor(k1).ar.paymentRecord({ financialEntityId: entityId, customer: "Acme Energy", receivedAt: new Date(), amountCents: 60_000, method: "eft" });
      await Promise.allSettled([
        callerFor(k1).invoicing.void({ invoiceNumber: number, reason: "Raised against the wrong job" }),
        callerFor(k2).ar.paymentAllocate({ paymentRef, invoiceNumber: number, amountCents: 60_000 }),
      ]);
      const inv = await one<{ status: string }>("SELECT status FROM invoices WHERE id = ?", [invId]);
      const applied = Number((await one<{ s: number | null }>("SELECT COALESCE(SUM(amountCents), 0) AS s FROM paymentAllocations WHERE invoiceId = ?", [invId]))!.s);
      expect(inv!.status === "void" && applied !== 0).toBe(false);
    }
  }, 60_000);

  it("never credits an invoice below zero when a write-off approval and a full payment allocation race", async () => {
    for (let round = 0; round < 4; round++) {
      const book = await org();
      const [requester, decider, keeper] = [await member(book, ["bookkeeper"]), await member(book, ["controller"]), await member(book, ["controller"])];
      const entityId = await entity(book), acct = await account(entityId, "Acme Energy");
      const number = `INV-2026-${rnd()}`;
      const invId = await invoice({ entityId, accountId: acct, number, scope: book, customer: "Acme Energy", totalCents: 30_000 });
      const w = await callerFor(requester).ar.writeOffRequest({ invoiceNumber: number, amountCents: 30_000, reason: "Customer in receivership, uncollectable" });
      const { paymentRef } = await callerFor(keeper).ar.paymentRecord({ financialEntityId: entityId, customer: "Acme Energy", receivedAt: new Date(), amountCents: 30_000, method: "eft" });
      await Promise.allSettled([
        callerFor(decider).ar.writeOffDecide({ requestRef: w.requestRef, decision: "approved", reason: "Approved per policy" }),
        callerFor(keeper).ar.paymentAllocate({ paymentRef, invoiceNumber: number, amountCents: 30_000 }),
      ]);
      const credited = Number((await one<{ s: number | null }>("SELECT COALESCE(SUM(amountCents), 0) AS s FROM customerCredits WHERE invoiceId = ? AND status = 'approved'", [invId]))!.s);
      const applied = Number((await one<{ s: number | null }>("SELECT COALESCE(SUM(amountCents), 0) AS s FROM paymentAllocations WHERE invoiceId = ?", [invId]))!.s);
      expect(credited + applied).toBeLessThanOrEqual(30_000);
    }
  }, 60_000);
});

d("D3 — an amount the column cannot hold is refused, never truncated", () => {
  it("refuses a $21,474,836.48 payment and stores nothing (strict mode), pending the reviewed widening migration", async () => {
    const book = await org();
    const keeper = await member(book, ["bookkeeper"]);
    const entityId = await entity(book), acct = await account(entityId, "Big Energy Producer");
    const key = `IDEM-${rnd()}-${rnd()}`;
    await expect(callerFor(keeper).billing.paymentRecord({ financialEntityId: entityId, accountRef: await accountRef(acct), receivedAt: new Date(), amountCents: 2_147_483_648, method: "wire", idempotencyKey: key })).rejects.toThrow();
    expect(await one("SELECT id FROM customerPayments WHERE idempotencyKey = ?", [key])).toBeUndefined();
    // The largest amount the current column holds is stored exactly.
    const ok = await callerFor(keeper).billing.paymentRecord({ financialEntityId: entityId, accountRef: await accountRef(acct), receivedAt: new Date(), amountCents: 2_147_483_647, method: "wire", idempotencyKey: `${key}-max` });
    expect(Number((await one<{ amountCents: number }>("SELECT amountCents FROM customerPayments WHERE paymentRef = ?", [ok.paymentRef]))!.amountCents)).toBe(2_147_483_647);
  }, 30_000);
});
