/**
 * Sign & Attest SA3 — signable-field layouts on a template revision (design §3.8, §12).
 *
 * A layout is placed once and copied many times. `attest.open` with a `layoutRef` copies a RELEASED
 * layout's fields into the new revision's `attestFields` (each row naming the layout), so every
 * document opened from it is an independent instance: signing one touches nothing in another, and a
 * later version of the layout changes nothing in documents already opened — they hold copies.
 *
 * `templateRevisionRef` is Document Control's template revision reference, held as a string with no
 * foreign key (design §3.8: "so the checkpoint compiles before DC merges"). Document Control's template
 * revisions are not on main; until they are, the reference names the form family and version the
 * preparer says this layout is for, and the layout's own version and released-immutable guard (0246)
 * carry the "issued documents are never mutated" rule by themselves.
 *
 * The organization is the caller's; another organization's layout is "not found".
 */
import { and, desc, eq } from "drizzle-orm";
import { attestFieldLayouts, domainEventOutbox, type AttestFieldLayoutRow } from "../../../drizzle/schema";
import { ATTEST_FIELD_TYPES, type AttestFieldType } from "../../../shared/attest";
import { SINGLE_TENANT_ID } from "../actingScope";
import type { Db } from "../dbTypes";
import { canonicalAttestPayload } from "../deviceSignature";
import { buildOutboxRow } from "../eventEmitter";
import { sha256Hex } from "./attestPayload";
import { AttestRefusal, type Caller, type FieldInput } from "./attestService";

type Tx = Parameters<Parameters<Db["transaction"]>[0]>[0];

const refuse = (code: AttestRefusal["code"], message: string): never => { throw new AttestRefusal(code, message); };
const secs = (d: Date) => new Date(Math.floor(d.getTime() / 1000) * 1000);
const ref = () => `ATL-${Date.now().toString(36).toUpperCase()}-${Math.random().toString(36).slice(2, 8).toUpperCase()}`;
const scopeKeyOf = (orgRef: string | null) => orgRef ?? "default";
const FIELD_KEY = /^[A-Za-z0-9_.:-]{1,80}$/;

/** A layout field: an `attestFields` row's shape minus everything that belongs to one instance. */
export type LayoutField = {
  fieldKey: string; fieldType: AttestFieldType; page: number; xFrac: number; yFrac: number; widthFrac: number; heightFrac: number;
  signerRole: string; required: boolean; signingOrder: number | null; subjectLineRef: string | null; groupKey: string | null;
};

/** Defaults filled, keys fixed, sorted by fieldKey: two layouts with the same fields hash the same, whatever order they were placed in. */
export function canonicalLayoutFields(fields: readonly FieldInput[]): LayoutField[] {
  return fields.map(f => ({
    fieldKey: f.fieldKey, fieldType: f.fieldType, page: f.page, xFrac: f.xFrac, yFrac: f.yFrac, widthFrac: f.widthFrac, heightFrac: f.heightFrac,
    signerRole: f.signerRole, required: f.required ?? true, signingOrder: f.signingOrder ?? null, subjectLineRef: f.subjectLineRef ?? null, groupKey: f.groupKey ?? null,
  })).sort((a, b) => (a.fieldKey < b.fieldKey ? -1 : a.fieldKey > b.fieldKey ? 1 : 0));
}

export const layoutFieldsHash = (fields: readonly LayoutField[]): string => sha256Hex(canonicalAttestPayload({ v: 1, fields }));

/** The checks that need no database. Every refusal names the field and the rule. */
export function validateLayoutFields(fields: readonly FieldInput[], pageCount: number): void {
  if (!Number.isInteger(pageCount) || pageCount < 1 || pageCount > 500) refuse("bad_request", "A layout covers 1–500 pages");
  if (!fields.length) refuse("bad_request", "A layout places at least one field");
  const seen = new Set<string>();
  for (const f of fields) {
    if (!FIELD_KEY.test(f.fieldKey)) refuse("bad_request", `Field key ${f.fieldKey} must be 1–80 letters, digits, '_', '.', ':' or '-'`);
    if (seen.has(f.fieldKey)) refuse("bad_request", `Field ${f.fieldKey} appears twice in the layout`);
    seen.add(f.fieldKey);
    if (!(ATTEST_FIELD_TYPES as readonly string[]).includes(f.fieldType)) refuse("bad_request", `Unknown field type ${f.fieldType}`);
    if (!(f.page >= 1) || f.page > pageCount) refuse("bad_request", `Field ${f.fieldKey}: page ${f.page} is not one of the layout's ${pageCount} page(s)`);
    if (f.xFrac < 0 || f.yFrac < 0 || f.widthFrac <= 0 || f.heightFrac <= 0 || f.xFrac + f.widthFrac > 1.000001 || f.yFrac + f.heightFrac > 1.000001) refuse("bad_request", `Field ${f.fieldKey}: the box must lie within page ${f.page}`);
    if (!f.signerRole.trim()) refuse("bad_request", `Field ${f.fieldKey} names the role that signs it`);
  }
}

export type LayoutView = {
  layoutRef: string; templateRevisionRef: string; layoutVersion: number; name: string; status: "draft" | "released" | "retired";
  pageCount: number; fields: LayoutField[]; fieldsHash: string; supersedesLayoutRef: string | null;
  releasedAt: Date | null; retiredAt: Date | null; retireReason: string | null; createdAt: Date;
};

function view(row: AttestFieldLayoutRow, supersedesLayoutRef: string | null = null): LayoutView {
  return {
    layoutRef: row.layoutRef, templateRevisionRef: row.templateRevisionRef, layoutVersion: row.layoutVersion, name: row.name, status: row.status,
    pageCount: row.pageCount, fields: JSON.parse(row.fieldsJson) as LayoutField[], fieldsHash: row.fieldsHash, supersedesLayoutRef,
    releasedAt: row.releasedAt, retiredAt: row.retiredAt, retireReason: row.retireReason, createdAt: row.createdAt,
  };
}

const scoped = (orgRef: string | null, layoutRef: string) => and(eq(attestFieldLayouts.layoutRef, layoutRef), eq(attestFieldLayouts.orgScopeKey, scopeKeyOf(orgRef)));

async function lockLayout(tx: Tx, caller: Caller, layoutRef: string): Promise<AttestFieldLayoutRow> {
  if (caller.userId == null) refuse("forbidden", "Layouts are managed by an authenticated staff user");
  const row = (await tx.select().from(attestFieldLayouts).where(scoped(caller.orgRef, layoutRef)).limit(1).for("update"))[0];
  if (!row) return refuse("not_found", `Layout ${layoutRef} not found`);
  return row;
}

async function outbox(tx: Tx, caller: Caller, row: AttestFieldLayoutRow, type: string, payload: Record<string, unknown>, at: Date) {
  await tx.insert(domainEventOutbox).values(buildOutboxRow({
    type, actor: { source: "human", userId: caller.userId != null ? String(caller.userId) : null },
    subject: { entityType: "attestFieldLayout", entityId: row.layoutRef }, tenantId: caller.orgRef ?? SINGLE_TENANT_ID,
    payload: { layoutRef: row.layoutRef, templateRevisionRef: row.templateRevisionRef, layoutVersion: row.layoutVersion, fieldsHash: row.fieldsHash, ...payload },
    occurredAt: at,
  }, at));
}

/** A new draft: version 1 for a template revision, or the next version (superseding the latest) when one exists. */
export async function createLayout(db: Db, caller: Caller, input: { templateRevisionRef: string; name: string; pageCount: number; fields: FieldInput[] }): Promise<LayoutView> {
  if (caller.userId == null) refuse("forbidden", "Layouts are managed by an authenticated staff user");
  if (!input.templateRevisionRef.trim()) refuse("bad_request", "A layout names the template revision it is for");
  validateLayoutFields(input.fields, input.pageCount);
  const fields = canonicalLayoutFields(input.fields);
  const scopeKey = scopeKeyOf(caller.orgRef);
  return db.transaction(async tx => {
    const latest = (await tx.select().from(attestFieldLayouts)
      .where(and(eq(attestFieldLayouts.orgScopeKey, scopeKey), eq(attestFieldLayouts.templateRevisionRef, input.templateRevisionRef)))
      .orderBy(desc(attestFieldLayouts.layoutVersion)).limit(1).for("update"))[0];
    if (latest?.status === "draft") refuse("conflict", `Layout ${latest.layoutRef} is still a draft for ${input.templateRevisionRef}; edit or release it before starting another version`);
    const layoutRef = ref();
    try {
      await tx.insert(attestFieldLayouts).values({
        layoutRef, orgRef: caller.orgRef, orgScopeKey: scopeKey, templateRevisionRef: input.templateRevisionRef, layoutVersion: (latest?.layoutVersion ?? 0) + 1,
        name: input.name, status: "draft", pageCount: input.pageCount, fieldsJson: JSON.stringify(fields), fieldsHash: layoutFieldsHash(fields),
        supersedesLayoutId: latest?.id ?? null, createdByUserId: caller.userId!,
      });
    } catch (e) {
      // Two first versions at once: the (organization, template revision, version) key refused the second.
      const code = e && typeof e === "object" ? ((e as { code?: string }).code ?? (e as { cause?: { code?: string } }).cause?.code) : undefined;
      if (code === "ER_DUP_ENTRY") refuse("conflict", `Another version of the layout for ${input.templateRevisionRef} was created at the same moment; reload and try again`);
      throw e;
    }
    const row = (await tx.select().from(attestFieldLayouts).where(eq(attestFieldLayouts.layoutRef, layoutRef)).limit(1))[0]!;
    return view(row, latest?.layoutRef ?? null);
  });
}

/** A draft's fields are replaced whole. A released layout refuses here and, beneath the service, in the database (0246). */
export async function updateLayout(db: Db, caller: Caller, layoutRef: string, input: { name?: string; pageCount?: number; fields: FieldInput[] }): Promise<LayoutView> {
  return db.transaction(async tx => {
    const row = await lockLayout(tx, caller, layoutRef);
    if (row.status !== "draft") refuse("precondition", `Layout ${layoutRef} is ${row.status}; a released layout is never edited — start a new version`);
    const pageCount = input.pageCount ?? row.pageCount;
    validateLayoutFields(input.fields, pageCount);
    const fields = canonicalLayoutFields(input.fields);
    await tx.update(attestFieldLayouts).set({ name: input.name ?? row.name, pageCount, fieldsJson: JSON.stringify(fields), fieldsHash: layoutFieldsHash(fields), updatedAt: secs(new Date()) }).where(eq(attestFieldLayouts.id, row.id));
    return view((await tx.select().from(attestFieldLayouts).where(eq(attestFieldLayouts.id, row.id)).limit(1))[0]!);
  });
}

/** Draft → released. From here the fields and their hash are fixed; documents may be opened from it. */
export async function releaseLayout(db: Db, caller: Caller, layoutRef: string): Promise<LayoutView> {
  const now = secs(new Date());
  return db.transaction(async tx => {
    const row = await lockLayout(tx, caller, layoutRef);
    if (row.status !== "draft") refuse("precondition", `Layout ${layoutRef} is already ${row.status}`);
    // Recomputed from the stored fields, so the released hash is the hash of exactly what was released.
    const fields = JSON.parse(row.fieldsJson) as LayoutField[];
    const fieldsHash = layoutFieldsHash(fields);
    if (fieldsHash !== row.fieldsHash) refuse("conflict", `Layout ${layoutRef}'s stored fields no longer hash to its recorded hash; it is not released`);
    await tx.update(attestFieldLayouts).set({ status: "released", releasedByUserId: caller.userId!, releasedAt: now, updatedAt: now }).where(eq(attestFieldLayouts.id, row.id));
    const released = (await tx.select().from(attestFieldLayouts).where(eq(attestFieldLayouts.id, row.id)).limit(1))[0]!;
    await outbox(tx, caller, released, "attest.layout_released", { fieldCount: fields.length }, now);
    return view(released);
  });
}

/** Released → retired. No new document is opened from it; documents already opened keep their fields. */
export async function retireLayout(db: Db, caller: Caller, layoutRef: string, reason: string): Promise<LayoutView> {
  if (reason.trim().length < 10) refuse("bad_request", "Retiring a layout needs a reason of at least ten characters");
  const now = secs(new Date());
  return db.transaction(async tx => {
    const row = await lockLayout(tx, caller, layoutRef);
    if (row.status !== "released") refuse("precondition", row.status === "draft" ? `Layout ${layoutRef} is a draft; a draft is edited, not retired` : `Layout ${layoutRef} is already retired`);
    await tx.update(attestFieldLayouts).set({ status: "retired", retiredByUserId: caller.userId!, retiredAt: now, retireReason: reason, updatedAt: now }).where(eq(attestFieldLayouts.id, row.id));
    const retired = (await tx.select().from(attestFieldLayouts).where(eq(attestFieldLayouts.id, row.id)).limit(1))[0]!;
    await outbox(tx, caller, retired, "attest.layout_retired", { reason }, now);
    return view(retired);
  });
}

export async function getLayout(db: Db, orgRef: string | null, layoutRef: string): Promise<LayoutView> {
  const row = (await db.select().from(attestFieldLayouts).where(scoped(orgRef, layoutRef)).limit(1))[0];
  if (!row) return refuse("not_found", `Layout ${layoutRef} not found`);
  const prior = row.supersedesLayoutId != null ? (await db.select({ layoutRef: attestFieldLayouts.layoutRef }).from(attestFieldLayouts).where(eq(attestFieldLayouts.id, row.supersedesLayoutId)).limit(1))[0] : null;
  return view(row, prior?.layoutRef ?? null);
}

export async function listLayouts(db: Db, orgRef: string | null, f: { templateRevisionRef?: string; status?: "draft" | "released" | "retired" } = {}): Promise<LayoutView[]> {
  const conds = [eq(attestFieldLayouts.orgScopeKey, scopeKeyOf(orgRef))];
  if (f.templateRevisionRef) conds.push(eq(attestFieldLayouts.templateRevisionRef, f.templateRevisionRef));
  if (f.status) conds.push(eq(attestFieldLayouts.status, f.status));
  const rows = await db.select().from(attestFieldLayouts).where(and(...conds)).orderBy(attestFieldLayouts.templateRevisionRef, desc(attestFieldLayouts.layoutVersion)).limit(500);
  return rows.map(r => view(r));
}

/** For `attest.open`: a released layout in the caller's organization, as the field inputs it copies, locked against a concurrent retire. */
export async function releasedLayoutForOpen(tx: Tx, orgRef: string | null, layoutRef: string): Promise<{ layoutRef: string; layoutVersion: number; fieldsHash: string; pageCount: number; fields: (FieldInput & { layoutRef: string })[] }> {
  // FOR UPDATE, not FOR SHARE: MariaDB 10.11 has no FOR SHARE, and the lock only has to outlast a concurrent retire.
  const row = (await tx.select().from(attestFieldLayouts).where(scoped(orgRef, layoutRef)).limit(1).for("update"))[0];
  if (!row) return refuse("not_found", `Layout ${layoutRef} not found`);
  if (row.status !== "released") refuse("precondition", `Layout ${layoutRef} is ${row.status}; documents are opened only from a released layout`);
  const fields = JSON.parse(row.fieldsJson) as LayoutField[];
  if (layoutFieldsHash(fields) !== row.fieldsHash) refuse("conflict", `Layout ${layoutRef}'s fields no longer hash to its released hash; nothing is opened from it`);
  return { layoutRef: row.layoutRef, layoutVersion: row.layoutVersion, fieldsHash: row.fieldsHash, pageCount: row.pageCount, fields: fields.map(f => ({ ...f, layoutRef: row.layoutRef })) };
}
