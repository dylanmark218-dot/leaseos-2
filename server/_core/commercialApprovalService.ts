/**
 * P7.4 — recording an approval against the ledger, for any money subject.
 *
 * `decide()` is the one door: it resolves the ladder for the acting book, refuses
 * by name (mayApprove), appends the signature, recomputes progress from the
 * rows, and reports whether the requirement is now satisfied. The caller flips
 * its subject's status only on `satisfied`. Nothing here edits the subject.
 *
 * F2 (moratorium-safe slice) — it runs in a transaction, and in the CALLER's when one is passed, so the
 * signature and the subject's status change commit or roll back together. Before this, `decide` was a
 * string of independent statements: two approvers at once both read the same prior signatures (both
 * wrote sequence N+1, and a two-person requirement could stay "awaiting" with two signatures on file),
 * and a caller whose own update then failed left the ledger "satisfied" over an unchanged subject — which
 * no retry could repair, because a satisfied ledger answers "Already satisfied". Now:
 *   - the ledger row is locked (SELECT … FOR UPDATE, a record lock on its unique key) before its
 *     signatures are read, so deciders of one subject take turns;
 *   - the first contact is settled by the ledger's own UNIQUE(subjectType, subjectRef): one insert wins,
 *     the other becomes a no-op that waits for it;
 *   - signatures are read with a plain read, never a locking one: a locking read takes InnoDB gap locks,
 *     and two DIFFERENT subjects' first signatures then deadlock on a shared gap. A plain read is current
 *     because (a) a caller locks its own subject row before its first plain read, so a second decider of
 *     the same subject snapshots only after the first commits, and (b) a standalone decision runs at
 *     READ COMMITTED.
 */
import { and, eq, isNull } from "drizzle-orm";
import type { MySql2Database } from "drizzle-orm/mysql2";
import { commercialApprovalPolicies, commercialApprovalSignatures, commercialApprovals, userRoleAssignments } from "../../drizzle/schema";
import { resolveActingScope, SINGLE_TENANT_ID } from "./actingScope";
import { grantsInOrganization, type RoleGrant } from "./recordsAuthorization";
import { ledgerProgress, mayApprove, type LedgerApproval } from "./commercialApprovals";
import { approvalRequirementFor, type ApprovalPolicyRow, type ApprovalRequirement } from "./commercialPolicy";

type Db = MySql2Database<Record<string, unknown>>;
const jsonArray = <T,>(v: unknown): T[] => (typeof v === "string" ? (JSON.parse(v) as T[]) : Array.isArray(v) ? (v as T[]) : []);
const parseReq = (v: unknown): ApprovalRequirement => (typeof v === "string" ? JSON.parse(v) : v) as ApprovalRequirement;
const ref = (p: string) => `${p}-${Date.now().toString(36).toUpperCase()}-${Math.random().toString(36).slice(2, 6).toUpperCase()}`;

export type DecideResult =
  | { outcome: "satisfied"; approvalRef: string; approvals: number; required: number }
  | { outcome: "awaiting"; approvalRef: string; approvals: number; required: number; awaiting: string }
  | { outcome: "refused"; approvalRef: string }
  | { outcome: "blocked"; approvalRef: string | null; reason: string };

export type DecideArgs = { actorUserId: number; category: string; subjectType: string; subjectRef: string; amountCents: number; preparedByUserId: number | null; decision: "approved" | "refused"; note?: string };

/** A drizzle transaction handle (it can roll back); a plain database handle cannot. */
const isTransaction = (db: unknown) => typeof (db as { rollback?: unknown }).rollback === "function";

/**
 * Record a decision. Pass the caller's transaction (`tx`) so the subject's own status change commits with
 * the signature — and lock the subject's own row in it first (every caller does), which is what makes this
 * function's plain reads current. Given a plain database handle, the decision runs in a transaction of its own.
 */
export async function decide(db: Db, args: DecideArgs): Promise<DecideResult> {
  if (isTransaction(db)) return decideIn(db, args);
  // READ COMMITTED: no gap locks, and each read sees what the decider it waited for committed.
  return db.transaction(tx => decideIn(tx as unknown as Db, args), { isolationLevel: "read committed" });
}

async function decideIn(db: Db, args: DecideArgs): Promise<DecideResult> {
  const scope = await resolveActingScope(db as never, args.actorUserId);
  const bookOrgRef = scope.tenantId === SINGLE_TENANT_ID ? null : scope.tenantId;
  // B23.1 — the roles that authorize an approval in THIS company, and only the
  // ones still in force. This read previously filtered neither: it returned
  // every row for the user, revoked grants included, across every organization
  // they had ever held a role in. A commercial approval is a financial act, so
  // it is the last place either should have been true.
  const roles = grantsInOrganization(
    (await db
      .select({ role: userRoleAssignments.role, scopeType: userRoleAssignments.scopeType, orgRef: userRoleAssignments.orgRef, scopeRef: userRoleAssignments.scopeRef })
      .from(userRoleAssignments)
      .where(and(eq(userRoleAssignments.userId, args.actorUserId), isNull(userRoleAssignments.revokedAt)))
    ).map(r => ({ role: r.role as string, scopeType: r.scopeType as RoleGrant["scopeType"], orgRef: r.orgRef ?? null, scopeRef: r.scopeRef ?? null })),
    scope.tenantId,
  ).map(g => g.role);

  // The ledger row for this subject, created on first contact with the requirement snapshotted.
  //
  // F1 — the approval's identity is book + subject type + subject. The ledger's unique key is
  // (subjectType, subjectRef), so a row for the same subject identifier in ANOTHER book is found here —
  // and is never reused: signatures gathered in one company's book cannot satisfy another's. Such a
  // collision is refused rather than resolved (a new row would violate the key, and silently picking
  // either book is the bug). Subject refs are system-issued, so this is a guard, not a normal path.
  const bySubject = and(eq(commercialApprovals.subjectType, args.subjectType), eq(commercialApprovals.subjectRef, args.subjectRef));
  if (!(await db.select({ id: commercialApprovals.id }).from(commercialApprovals).where(bySubject).limit(1))[0]) {
    // First contact. Two deciders can both arrive here; the ledger's UNIQUE(subjectType, subjectRef) lets
    // exactly one insert win, and the other's becomes a no-op that waits for it — never a second row,
    // never a duplicate-key error.
    const policies = (await db.select().from(commercialApprovalPolicies)) as ApprovalPolicyRow[];
    const scoped = policies.filter(p => p.bookOrgRef === null || p.bookOrgRef === bookOrgRef).map(p => ({ ...p, maxAmountCents: p.maxAmountCents === null ? null : Number(p.maxAmountCents) }));
    const requirement = approvalRequirementFor(scoped, { bookOrgRef, category: args.category, amountCents: args.amountCents });
    await db.insert(commercialApprovals)
      .values({ approvalRef: ref("APPR"), bookOrgRef, category: args.category, subjectType: args.subjectType, subjectRef: args.subjectRef, amountCents: args.amountCents, preparedByUserId: args.preparedByUserId, requirement, status: requirement.state === "UNKNOWN" ? "review" : "awaiting" })
      .onDuplicateKeyUpdate({ set: { subjectRef: args.subjectRef } });
  }
  // Locked from here to the end of the caller's transaction: one decider at a time per subject.
  const row = (await db.select().from(commercialApprovals).where(bySubject).for("update").limit(1))[0]!;
  if ((row.bookOrgRef ?? null) !== bookOrgRef) {
    return { outcome: "blocked", approvalRef: null, reason: `The approval ledger for ${args.subjectType} ${args.subjectRef} belongs to another book — an approval recorded there does not count here` };
  }
  if (row.status === "satisfied" || row.status === "refused") return { outcome: "blocked", approvalRef: row.approvalRef, reason: `Already ${row.status}` };
  const requirement = parseReq(row.requirement);
  const sigs = await db.select().from(commercialApprovalSignatures).where(eq(commercialApprovalSignatures.commercialApprovalId, row.id)).orderBy(commercialApprovalSignatures.sequence);
  const prior: LedgerApproval[] = sigs.filter(s => s.decision === "approved").map(s => ({ userId: s.userId, roles: jsonArray<string>(s.rolesAtApproval), at: s.at }));

  if (args.decision === "refused") {
    // A refusal needs the same standing as an approval (and never from the preparer).
    const may = mayApprove(requirement, [], { userId: args.actorUserId, roles }, args.preparedByUserId);
    if (!may.allowed && !may.reason.startsWith("REVIEW")) return { outcome: "blocked", approvalRef: row.approvalRef, reason: may.reason };
    await db.insert(commercialApprovalSignatures).values({ commercialApprovalId: row.id, sequence: sigs.length + 1, userId: args.actorUserId, rolesAtApproval: roles, decision: "refused", note: args.note ?? null });
    await db.update(commercialApprovals).set({ status: "refused" }).where(eq(commercialApprovals.id, row.id));
    return { outcome: "refused", approvalRef: row.approvalRef };
  }
  const may = mayApprove(requirement, prior, { userId: args.actorUserId, roles }, args.preparedByUserId);
  if (!may.allowed) return { outcome: "blocked", approvalRef: row.approvalRef, reason: may.reason };
  await db.insert(commercialApprovalSignatures).values({ commercialApprovalId: row.id, sequence: sigs.length + 1, userId: args.actorUserId, rolesAtApproval: roles, decision: "approved", note: args.note ?? null });
  const progress = ledgerProgress(requirement, [...prior, { userId: args.actorUserId, roles, at: new Date() }]);
  if (progress.state === "SATISFIED") {
    await db.update(commercialApprovals).set({ status: "satisfied", satisfiedAt: new Date() }).where(eq(commercialApprovals.id, row.id));
    return { outcome: "satisfied", approvalRef: row.approvalRef, approvals: progress.approvals, required: progress.required };
  }
  if (progress.state === "AWAITING") return { outcome: "awaiting", approvalRef: row.approvalRef, approvals: progress.approvals, required: progress.required, awaiting: progress.awaiting };
  return { outcome: "blocked", approvalRef: row.approvalRef, reason: `REVIEW — ${progress.reason}` };
}
