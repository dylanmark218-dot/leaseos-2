/**
 * Sign & Attest SA3 — the finalized signed PDF. Pure and deterministic.
 *
 * Owner decision D-02 (docs/sign-attest/SIGN_ATTEST_DESIGN.md §7.4, applied as recommended): extend the
 * hand-written PDF 1.4 of `ticketPdf.ts` rather than add a library. Two additions, both dependency-free:
 *
 *   1. marks as vector path operators (`toPdfPathOps`, the stroke engine's own), so a signature is
 *      sharp at any zoom and no raster codec stands between the sealed strokes and the page;
 *   2. scanned pages as JPEG image XObjects with `/DCTDecode` — the sealed bytes embedded unchanged,
 *      never decoded or re-encoded, so the page in the PDF is provably the page that was signed.
 *
 * What it cannot do, by the same decision: draw onto an imported PDF or embed a PNG. A subject whose
 * pages LeaseOS cannot render here (a register document, a field-ticket revision) gets the signature
 * certificate alone, which binds to that subject's fingerprint; it never pretends to show pages it
 * does not have.
 *
 * Determinism is the contract, not an aspiration: no creation date, no document ID, no random object
 * order, fixed number formatting. Every input comes from stored rows and sealed bytes, so `attest.verify`
 * re-renders a finalized revision and compares the hash — a stored PDF that no longer matches its inputs
 * is reported, never repaired.
 */
import type { StrokeDocument } from "../../../shared/attest";
import { num, toPdfPathOps } from "../../../shared/attestStrokes";

export const SIGNED_PDF_RENDERER = { rendererKey: "attest-signed-pdf", rendererVersion: "1" } as const;
export const SIGNED_PDF_MIME = "application/pdf";
const A4 = { w: 595, h: 842 } as const;

/* ------------------------------------------------------------------ */
/* JPEG frame header — enough to embed the bytes, never to decode them   */
/* ------------------------------------------------------------------ */

export type JpegInfo = { width: number; height: number; components: 1 | 3 };

/** Reads the frame header. Refuses, with a reason a person can act on, what a DCTDecode page cannot carry. */
export function jpegInfo(b: Buffer): { ok: true; info: JpegInfo } | { ok: false; reason: string } {
  if (b.length < 4 || b[0] !== 0xff || b[1] !== 0xd8) return { ok: false, reason: "the page is not a JPEG (no start-of-image marker)" };
  let i = 2;
  while (i + 4 <= b.length) {
    if (b[i] !== 0xff) return { ok: false, reason: "the JPEG marker stream is corrupt" };
    const m = b[i + 1]!;
    if (m === 0xff) { i += 1; continue; }                                          // fill byte
    if (m === 0x01 || (m >= 0xd0 && m <= 0xd8)) { i += 2; continue; }              // markers without a length
    if (m === 0xd9 || m === 0xda) return { ok: false, reason: "the JPEG has no frame header before its scan data" };
    const len = b.readUInt16BE(i + 2);
    if (len < 2 || i + 2 + len > b.length) return { ok: false, reason: "the JPEG is truncated" };
    const isFrame = m >= 0xc0 && m <= 0xcf && m !== 0xc4 && m !== 0xc8 && m !== 0xcc;
    if (isFrame) {
      if (m !== 0xc0 && m !== 0xc1 && m !== 0xc2) return { ok: false, reason: `the JPEG uses frame type SOF${m - 0xc0}, which this renderer does not embed; rescan as a baseline or progressive JPEG` };
      if (len < 8) return { ok: false, reason: "the JPEG frame header is truncated" };
      const height = b.readUInt16BE(i + 5), width = b.readUInt16BE(i + 7), components = b[i + 9]!;
      if (!width || !height) return { ok: false, reason: "the JPEG frame has no dimensions" };
      if (components !== 1 && components !== 3) return { ok: false, reason: `the JPEG has ${components} colour components (CMYK); rescan as colour or greyscale` };
      return { ok: true, info: { width, height, components } };
    }
    i += 2 + len;
  }
  return { ok: false, reason: "the JPEG has no frame header" };
}

/** A page for a scan with no stored geometry: A4 width, the image's own aspect ratio. Deterministic from the pixels. */
export function pageSizeForImage(info: JpegInfo): { widthPt: number; heightPt: number } {
  return { widthPt: A4.w, heightPt: Math.round((A4.w * info.height / info.width) * 100) / 100 };
}

/* ------------------------------------------------------------------ */
/* Input                                                                 */
/* ------------------------------------------------------------------ */

export type SignedPdfMark = {
  markKind: string;
  inputKind: string;
  authMethod: string;
  /** Witnessed and paper-scan marks say so on the page, the certificate and the receipt (D-05). */
  witnessed: boolean;
  completedAt: Date;
  payloadHash: string;
  valueText: string | null;
  strokes: StrokeDocument | null;
};

export type SignedPdfField = {
  fieldKey: string;
  fieldType: string;
  page: number;
  xFrac: number; yFrac: number; widthFrac: number; heightFrac: number;
  required: boolean;
  signerLabel: string | null;
  /** Null when the field was not completed (an optional field left blank). Pending and voided read the same. */
  mark: SignedPdfMark | null;
};

export type SignedPdfInput = {
  revision: { revisionRef: string; instanceRef: string; revision: number; subjectType: string; subjectRef: string; revisionHash: string; finalizedAt: Date; chainHead: string };
  /** The source pages LeaseOS can render: sealed JPEG scans. Empty when the subject's pages are not re-rendered here. */
  pages: { widthPt: number; heightPt: number; jpeg: Buffer }[];
  fields: SignedPdfField[];
  signers: { signerRef: string; label: string; role: string; partyKind: string }[];
};

/* ------------------------------------------------------------------ */
/* Rendering                                                             */
/* ------------------------------------------------------------------ */

const esc = (s: string) => s.replace(/\\/g, "\\\\").replace(/\(/g, "\\(").replace(/\)/g, "\\)").replace(/[^\x20-\x7e]/g, "?");
const utc = (d: Date) => `${d.toISOString().slice(0, 16).replace("T", " ")} UTC`;
const byPosition = (a: SignedPdfField, b: SignedPdfField) => a.page - b.page || a.yFrac - b.yFrac || a.xFrac - b.xFrac || (a.fieldKey < b.fieldKey ? -1 : a.fieldKey > b.fieldKey ? 1 : 0);

/** What a non-drawn mark shows in its box. */
export function markText(m: SignedPdfMark): string {
  switch (m.markKind) {
    case "typed_name": case "comment": return m.valueText ?? "";
    case "approval": return m.valueText === "approved" ? "Approved" : m.valueText === "rejected" ? "Rejected" : (m.valueText ?? "");
    case "checkbox": return "X";
    case "date": return utc(m.completedAt);
    case "electronic_ack": return "Acknowledged";
    case "paper_scan": return "Signed on paper (scan on file)";
    default: return m.markKind;
  }
}

/** The strokes fitted into a box, aspect ratio kept, centred — the uniform scaling a signature needs. */
function fittedStrokeOps(doc: StrokeDocument, box: { xPt: number; yPt: number; widthPt: number; heightPt: number }, pageHeightPt: number): string {
  const scale = Math.min(box.widthPt / doc.canvas.widthPx, box.heightPt / doc.canvas.heightPx);
  const w = doc.canvas.widthPx * scale, h = doc.canvas.heightPx * scale;
  return toPdfPathOps(doc, { xPt: box.xPt + (box.widthPt - w) / 2, yPt: box.yPt + (box.heightPt - h) / 2, widthPt: w, heightPt: h }, pageHeightPt);
}

/** Helvetica averages ~0.52 em per character: enough to keep text inside its box without font metrics. */
const EM_PER_CHAR = 0.52;

function textIn(box: { xPt: number; yPt: number; widthPt: number; heightPt: number }, pageHeightPt: number, text: string, maxSize = 10): string {
  // Shrink to fit first — a narrow initials box still reads "Acknowledged" — and clip only below 5 pt.
  const usable = Math.max(1, box.widthPt - 4);
  const size = Math.max(5, Math.min(maxSize, box.heightPt * 0.6, usable / Math.max(1, text.length * EM_PER_CHAR)));
  const baseline = pageHeightPt - (box.yPt + box.heightPt) + (box.heightPt - size) / 2 + size * 0.2;
  const fits = Math.max(1, Math.floor(usable / (size * EM_PER_CHAR)));
  const shown = text.length > fits ? `${text.slice(0, Math.max(1, fits - 1))}~` : text;
  return `BT /F1 ${num(size)} Tf ${num(box.xPt + 2)} ${num(baseline)} Td (${esc(shown)}) Tj ET`;
}

function overlayOps(f: SignedPdfField, pageW: number, pageH: number): string[] {
  const box = { xPt: f.xFrac * pageW, yPt: f.yFrac * pageH, widthPt: f.widthFrac * pageW, heightPt: f.heightFrac * pageH };
  const ops: string[] = [];
  if (!f.mark) {
    // A field left blank is shown as blank, in words, not as an empty space a reader could fill.
    ops.push("q 0.6 G 0.5 w [3 2] 0 d", `${num(box.xPt)} ${num(pageH - box.yPt - box.heightPt)} ${num(box.widthPt)} ${num(box.heightPt)} re S Q`);
    ops.push(`q 0.45 g ${textIn(box, pageH, f.required ? "not signed" : "not signed (optional)", 7)} Q`);
    return ops;
  }
  if (f.mark.markKind === "drawn" && f.mark.strokes) ops.push(fittedStrokeOps(f.mark.strokes, box, pageH));
  else ops.push(textIn(box, pageH, markText(f.mark)));
  if (f.mark.witnessed) ops.push(`q 0.35 g BT /F1 5 Tf ${num(box.xPt)} ${num(pageH - box.yPt - box.heightPt - 6)} Td (${esc(f.mark.markKind === "paper_scan" ? "paper signature, filed by staff" : "witnessed")}) Tj ET Q`);
  return ops;
}

type CertLine = { kind: "text"; text: string; font: "F1" | "F2"; size: number; gap: number } | { kind: "mark"; field: SignedPdfField; height: number };

function certificateLines(input: SignedPdfInput): CertLine[] {
  const r = input.revision;
  const t = (text: string, font: "F1" | "F2" = "F2", size = 8, gap = 11): CertLine => ({ kind: "text", text, font, size, gap });
  const L: CertLine[] = [
    t("Signature certificate", "F1", 14, 22),
    t(`Document ${r.instanceRef}   revision ${r.revision}   (${r.subjectType} ${r.subjectRef})`),
    t(`Signing revision ${r.revisionRef}`),
    t(`Revision fingerprint (sha256) ${r.revisionHash}`),
    t(`Finalized ${utc(r.finalizedAt)}`),
    t(`Event chain head at finalization ${r.chainHead}`),
    t(input.pages.length
      ? `${input.pages.length} source page(s): the sealed scan, embedded unchanged, with each mark drawn in its field.`
      : "The source document's pages are not re-rendered by Sign & Attest; this certificate binds to its fingerprint.", "F2", 8, 18),
    t("Signers", "F1", 10, 14),
    ...input.signers.map(s => t(`${s.label}   ${s.role}   ${s.partyKind}`)),
    t("", "F2", 8, 6),
    t("Fields", "F1", 10, 14),
  ];
  for (const f of [...input.fields].sort(byPosition)) {
    L.push(t(`${f.fieldKey}   ${f.fieldType}   page ${f.page}   ${f.signerLabel ?? "unassigned"}${f.required ? "" : "   (optional)"}`, "F1", 8, 11));
    if (!f.mark) { L.push(t("    not signed", "F2", 8, 14)); continue; }
    const m = f.mark;
    L.push(t(`    ${m.markKind} by ${m.inputKind}   ${m.authMethod}${m.witnessed ? " (witnessed)" : ""}   ${utc(m.completedAt)}`));
    L.push(t(`    payload ${m.payloadHash}`));
    if (m.markKind === "drawn" && m.strokes) L.push({ kind: "mark", field: f, height: 44 });
    else L.push(t(`    shows: ${markText(m)}`, "F2", 8, 14));
  }
  return L;
}

/** The certificate, paginated on A4. */
function certificatePages(input: SignedPdfInput): string[] {
  const pages: string[][] = [[]];
  let y = A4.h - 50;
  const top = A4.h - 50, bottom = 50;
  for (const line of certificateLines(input)) {
    const need = line.kind === "text" ? line.gap : line.height + 6;
    if (y - need < bottom) { pages.push([]); y = top; }
    const cur = pages[pages.length - 1]!;
    if (line.kind === "text") {
      if (line.text) cur.push(`BT /${line.font} ${line.size} Tf 40 ${num(y - line.size)} Td (${esc(line.text)}) Tj ET`);
      y -= line.gap;
    } else {
      const box = { xPt: 60, yPt: A4.h - y, widthPt: 180, heightPt: line.height };
      cur.push(`q 0.8 G 0.4 w ${num(box.xPt)} ${num(y - line.height)} ${num(box.widthPt)} ${num(box.heightPt)} re S Q`);
      cur.push(fittedStrokeOps(line.field.mark!.strokes!, box, A4.h));
      y -= line.height + 6;
    }
  }
  const n = pages.length;
  return pages.map((ops, i) => [...ops, `BT /F2 7 Tf 40 30 Td (${esc(`Certificate page ${i + 1} of ${n}   ${input.revision.revisionRef}   ${SIGNED_PDF_RENDERER.rendererKey}/${SIGNED_PDF_RENDERER.rendererVersion}`)}) Tj ET`].join("\n"));
}

/**
 * The finalized PDF: the source pages (when there are any) with every mark in its field, then the
 * signature certificate. Same input, same bytes — on any machine, on any day.
 */
export function renderSignedPdf(input: SignedPdfInput): Buffer {
  const objs: (Buffer | null)[] = [null, null];          // 1 = catalog, 2 = pages; filled last
  const add = (b: Buffer | string) => { objs.push(typeof b === "string" ? Buffer.from(b, "latin1") : b); return objs.length; };
  const f1 = add("<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>");
  const f2 = add("<< /Type /Font /Subtype /Type1 /BaseFont /Courier /Encoding /WinAnsiEncoding >>");
  const fonts = `/Font << /F1 ${f1} 0 R /F2 ${f2} 0 R >>`;
  const pageIds: number[] = [];
  const stream = (content: string) => add(`<< /Length ${Buffer.byteLength(content, "latin1")} >>\nstream\n${content}\nendstream`);

  input.pages.forEach((p, idx) => {
    const info = jpegInfo(p.jpeg);
    if (!info.ok) throw new Error(`Page ${idx + 1}: ${info.reason}`);
    const head = Buffer.from(`<< /Type /XObject /Subtype /Image /Width ${info.info.width} /Height ${info.info.height} /ColorSpace /${info.info.components === 1 ? "DeviceGray" : "DeviceRGB"} /BitsPerComponent 8 /Filter /DCTDecode /Length ${p.jpeg.length} >>\nstream\n`, "latin1");
    const img = add(Buffer.concat([head, p.jpeg, Buffer.from("\nendstream", "latin1")]));
    const ops = [`q ${num(p.widthPt)} 0 0 ${num(p.heightPt)} 0 0 cm /Im1 Do Q`];
    for (const f of [...input.fields].sort(byPosition)) if (f.page === idx + 1) ops.push(...overlayOps(f, p.widthPt, p.heightPt));
    const c = stream(ops.join("\n"));
    pageIds.push(add(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${num(p.widthPt)} ${num(p.heightPt)}] /Resources << ${fonts} /XObject << /Im1 ${img} 0 R >> >> /Contents ${c} 0 R >>`));
  });
  for (const content of certificatePages(input)) {
    const c = stream(content);
    pageIds.push(add(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${A4.w} ${A4.h}] /Resources << ${fonts} >> /Contents ${c} 0 R >>`));
  }
  objs[0] = Buffer.from("<< /Type /Catalog /Pages 2 0 R >>", "latin1");
  objs[1] = Buffer.from(`<< /Type /Pages /Kids [${pageIds.map(i => `${i} 0 R`).join(" ")}] /Count ${pageIds.length} >>`, "latin1");

  const parts: Buffer[] = [Buffer.from("%PDF-1.4\n%\xe2\xe3\xcf\xd3\n", "latin1")];
  let length = parts[0]!.length;
  const offsets: number[] = [];
  objs.forEach((o, i) => {
    offsets.push(length);
    const chunk = Buffer.concat([Buffer.from(`${i + 1} 0 obj\n`, "latin1"), o!, Buffer.from("\nendobj\n", "latin1")]);
    parts.push(chunk); length += chunk.length;
  });
  const xref = `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n${offsets.map(o => `${String(o).padStart(10, "0")} 00000 n \n`).join("")}trailer\n<< /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${length}\n%%EOF\n`;
  parts.push(Buffer.from(xref, "latin1"));
  return Buffer.concat(parts);
}
