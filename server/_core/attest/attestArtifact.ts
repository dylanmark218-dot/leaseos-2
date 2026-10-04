/**
 * Sign & Attest SA3 — what goes into the finalized PDF, gathered from rows and sealed bytes.
 *
 * Everything the renderer draws is re-derived here from what is stored, and every byte is checked
 * against the hash it was signed or sealed under before it is drawn: a scanned page must hash to the
 * revision's fingerprint (the scan the signers saw), a page named by the page geometry must hash to
 * its seal, and a drawn mark's strokes must hash to the mark's `strokeHash`. A mismatch refuses
 * finalization rather than producing a PDF of something else. `attest.verify` calls the same loader,
 * so a re-render is the same computation as the first render, over the same checks.
 */
import { createHash } from "node:crypto";
import { desc, eq, inArray } from "drizzle-orm";
import { attestFields, attestMarks, attestSigners, attestSigningSessions, evidenceRecords, evidenceSeals, type AttestDocumentRevisionRow } from "../../../drizzle/schema";
import { strokeDocumentSchema } from "../../../shared/attest";
import { storageRead } from "../../storage";
import type { Db } from "../dbTypes";
import { jpegInfo, pageSizeForImage, renderSignedPdf, SIGNED_PDF_RENDERER, type SignedPdfField, type SignedPdfInput } from "./attestPdf";

type Tx = Parameters<Parameters<Db["transaction"]>[0]>[0];
type DbOrTx = Db | Tx;

const sha256 = (b: Buffer | string) => createHash("sha256").update(b).digest("hex");

/** A finalized PDF could not be produced: the reason names the field, the page or the record. */
export class SignedPdfUnavailable extends Error {}

type PageGeometry = { widthPt: number; heightPt: number; rotation?: number; sourceEvidenceRecordId?: number | null };

async function evidenceBytes(tx: DbOrTx, id: number): Promise<{ bytes: Buffer; mimeType: string | null } | null> {
  const rec = (await tx.select({ storageKey: evidenceRecords.storageKey, mimeType: evidenceRecords.mimeType }).from(evidenceRecords).where(eq(evidenceRecords.id, id)).limit(1))[0];
  if (!rec?.storageKey) return null;
  try { return { bytes: await storageRead(rec.storageKey), mimeType: rec.mimeType }; } catch { return null; }
}

const looksJpeg = (b: Buffer) => b.length > 2 && b[0] === 0xff && b[1] === 0xd8;

async function sourcePages(tx: DbOrTx, rev: AttestDocumentRevisionRow): Promise<SignedPdfInput["pages"]> {
  const geometry = rev.pageGeometryJson ? (JSON.parse(rev.pageGeometryJson) as PageGeometry[]) : null;
  const named = geometry?.filter(g => g.sourceEvidenceRecordId != null) ?? [];
  if (geometry && named.length) {
    if (named.length !== geometry.length) throw new SignedPdfUnavailable("Some pages name their scan and some do not; every page of a scanned document needs its sealed page image.");
    const pages: SignedPdfInput["pages"] = [];
    for (let i = 0; i < geometry.length; i++) {
      const g = geometry[i]!;
      if (g.rotation) throw new SignedPdfUnavailable(`Page ${i + 1} is rotated ${g.rotation}°; fields are fractions of the unrotated page and this renderer does not rotate scans.`);
      const id = g.sourceEvidenceRecordId!;
      const got = await evidenceBytes(tx, id);
      if (!got) throw new SignedPdfUnavailable(`Page ${i + 1}: the scan (evidence ${id}) cannot be read from the vault.`);
      const seal = (await tx.select({ contentHash: evidenceSeals.contentHash }).from(evidenceSeals).where(eq(evidenceSeals.evidenceRecordId, id)).orderBy(desc(evidenceSeals.version)).limit(1))[0];
      if (!seal || seal.contentHash !== sha256(got.bytes)) throw new SignedPdfUnavailable(`Page ${i + 1}: the stored scan (evidence ${id}) does not hash to its seal.`);
      pages.push({ widthPt: g.widthPt, heightPt: g.heightPt, jpeg: got.bytes });
    }
    return pages;
  }
  if (rev.subjectType === "evidence_record" && rev.subjectId != null) {
    const got = await evidenceBytes(tx, rev.subjectId);
    if (!got) throw new SignedPdfUnavailable(`The signed scan (evidence ${rev.subjectId}) cannot be read from the vault.`);
    // The page in the PDF must be the page the signers saw: the bytes that hash to the revision's fingerprint.
    if (sha256(got.bytes) !== rev.revisionHash) throw new SignedPdfUnavailable(`The stored scan (evidence ${rev.subjectId}) no longer hashes to the signed fingerprint; nothing is rendered over it.`);
    if (!looksJpeg(got.bytes)) return [];   // a PDF or PNG scan: certificate only (D-02 — no overlay onto imported documents yet)
    const info = jpegInfo(got.bytes);
    if (!info.ok) throw new SignedPdfUnavailable(`The signed scan: ${info.reason}.`);
    const size = geometry?.[0] ? { widthPt: geometry[0].widthPt, heightPt: geometry[0].heightPt } : pageSizeForImage(info.info);
    if (geometry?.[0]?.rotation) throw new SignedPdfUnavailable(`The scan is rotated ${geometry[0].rotation}°; this renderer does not rotate scans.`);
    return [{ ...size, jpeg: got.bytes }];
  }
  return [];
}

/**
 * The renderer's input for a revision being finalized (or re-verified): fields in their places, each
 * completed field's mark, the signers, the source pages, and the two facts fixed at finalization —
 * its time and the chain head.
 */
export async function loadSignedPdfInput(tx: DbOrTx, rev: AttestDocumentRevisionRow, finalization: { finalizedAt: Date; chainHead: string }): Promise<SignedPdfInput> {
  const [fields, signers, sessions] = await Promise.all([
    tx.select().from(attestFields).where(eq(attestFields.revisionId, rev.id)),
    tx.select().from(attestSigners).where(eq(attestSigners.revisionId, rev.id)),
    tx.select().from(attestSigningSessions).where(eq(attestSigningSessions.revisionId, rev.id)),
  ]);
  const marks = sessions.length ? await tx.select().from(attestMarks).where(inArray(attestMarks.sessionId, sessions.map(s => s.id))) : [];
  const label = (s: { displayName: string; company: string | null }) => (s.company ? `${s.displayName}, ${s.company}` : s.displayName);
  const out: SignedPdfField[] = [];
  for (const f of fields) {
    const signer = signers.find(s => s.id === f.assignedSignerId) ?? null;
    const m = f.state === "completed" && f.completedMarkId != null ? marks.find(x => x.id === f.completedMarkId) ?? null : null;
    let mark: SignedPdfField["mark"] = null;
    if (m) {
      const session = sessions.find(s => s.id === m.sessionId)!;
      let strokes = null;
      if (m.markKind === "drawn") {
        if (m.strokeEvidenceRecordId == null || !m.strokeHash) throw new SignedPdfUnavailable(`Field ${f.fieldKey}: a drawn mark without its sealed strokes cannot be drawn.`);
        const got = await evidenceBytes(tx, m.strokeEvidenceRecordId);
        if (!got) throw new SignedPdfUnavailable(`Field ${f.fieldKey}: the strokes (evidence ${m.strokeEvidenceRecordId}) cannot be read from the vault.`);
        if (sha256(got.bytes) !== m.strokeHash) throw new SignedPdfUnavailable(`Field ${f.fieldKey}: the stored strokes do not hash to the mark's stroke hash.`);
        let json: unknown;
        try { json = JSON.parse(got.bytes.toString("utf8")); } catch { throw new SignedPdfUnavailable(`Field ${f.fieldKey}: the stored strokes are not JSON.`); }
        const parsed = strokeDocumentSchema.safeParse(json);
        if (!parsed.success) throw new SignedPdfUnavailable(`Field ${f.fieldKey}: the stored strokes are not a stroke document.`);
        strokes = parsed.data;
      }
      mark = {
        markKind: m.markKind, inputKind: m.inputKind, authMethod: session.authMethod,
        witnessed: session.authMethod === "witnessed" || session.authMethod === "paper_scan",
        completedAt: m.completedAt, payloadHash: m.payloadHash, valueText: m.valueText, strokes,
      };
    }
    out.push({ fieldKey: f.fieldKey, fieldType: f.fieldType, page: f.page, xFrac: f.xFrac, yFrac: f.yFrac, widthFrac: f.widthFrac, heightFrac: f.heightFrac, required: f.required, signerLabel: signer ? label(signer) : null, mark });
  }
  return {
    revision: { revisionRef: rev.revisionRef, instanceRef: rev.instanceRef, revision: rev.revision, subjectType: rev.subjectType, subjectRef: rev.subjectRef, revisionHash: rev.revisionHash, finalizedAt: finalization.finalizedAt, chainHead: finalization.chainHead },
    pages: await sourcePages(tx, rev),
    fields: out,
    signers: [...signers].sort((a, b) => (a.signerRef < b.signerRef ? -1 : 1)).map(s => ({ signerRef: s.signerRef, label: label(s), role: s.signerRole, partyKind: s.partyKind })),
  };
}

/** Render and hash. A renderer refusal (an unembeddable page) becomes the same named refusal as a loader one. */
export function renderFinalizedPdf(input: SignedPdfInput): { bytes: Buffer; contentHash: string; renderer: typeof SIGNED_PDF_RENDERER } {
  let bytes: Buffer;
  try { bytes = renderSignedPdf(input); } catch (e) { throw new SignedPdfUnavailable(e instanceof Error ? e.message : String(e)); }
  return { bytes, contentHash: sha256(bytes), renderer: SIGNED_PDF_RENDERER };
}

/** Content-addressed: the same bytes always land at the same key, so a retried finalization overwrites nothing different. */
export const signedPdfStorageKey = (orgScopeKey: string, revisionRef: string, contentHash: string) => `attest/${orgScopeKey}/${revisionRef}/finalized-${contentHash}.pdf`;
