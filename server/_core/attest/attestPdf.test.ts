/**
 * Sign & Attest SA3 — the finalized PDF and the layout hash. Pure.
 *
 * The JPEG fixtures are synthetic: a valid frame header and marker stream around placeholder scan data.
 * That is exactly what the renderer reads — it embeds the sealed bytes unchanged and never decodes a
 * pixel — so a header-valid file exercises everything it does, and a real photograph would add nothing.
 */
import { describe, expect, it } from "vitest";
import { createHash } from "node:crypto";
import { STROKE_FORMAT_V1, type StrokeDocument } from "../../../shared/attest";
import { jpegInfo, markText, pageSizeForImage, renderSignedPdf, SIGNED_PDF_RENDERER, type SignedPdfInput } from "./attestPdf";
import { canonicalLayoutFields, layoutFieldsHash, validateLayoutFields } from "./attestLayouts";
import { syntheticJpeg } from "../../attestFixtures";

const sha = (b: Buffer | string) => createHash("sha256").update(b).digest("hex");

const strokes = (fieldRef = "ATF-1"): StrokeDocument => ({
  format: STROKE_FORMAT_V1,
  canvas: { widthPx: 600, heightPx: 200, devicePixelRatio: 2, orientation: "landscape" },
  field: { fieldRef, widthFrac: 0.3, heightFrac: 0.08 },
  inputKind: "pen", pressureAvailable: true,
  strokes: [{ points: [[20, 100, 0, 0.4], [60, 60, 16, 0.6], [120, 120, 33, 0.9], [200, 80, 50, 0.7]] }],
  startedAt: "2026-10-04T12:00:00.000Z", durationMs: 50,
});

const input = (over: Partial<SignedPdfInput> = {}): SignedPdfInput => ({
  revision: { revisionRef: "ATR-1", instanceRef: "EV-773621", revision: 1, subjectType: "evidence_record", subjectRef: "evidence:41:v1", revisionHash: "ab".repeat(32), finalizedAt: new Date("2026-10-04T15:30:00Z"), chainHead: "cd".repeat(32) },
  pages: [{ widthPt: 595, heightPt: 842, jpeg: syntheticJpeg(1240, 1754) }],
  fields: [
    { fieldKey: "consultant_sig", fieldType: "signature", page: 1, xFrac: 0.1, yFrac: 0.8, widthFrac: 0.35, heightFrac: 0.07, required: true, signerLabel: "M. Johnson, ABC Energy", mark: { markKind: "drawn", inputKind: "pen", authMethod: "witnessed", witnessed: true, completedAt: new Date("2026-10-04T15:00:00Z"), payloadHash: "11".repeat(32), valueText: null, strokes: strokes() } },
    { fieldKey: "driver_name", fieldType: "printed_name", page: 1, xFrac: 0.55, yFrac: 0.8, widthFrac: 0.35, heightFrac: 0.04, required: true, signerLabel: "Dana Driver", mark: { markKind: "typed_name", inputKind: "keyboard", authMethod: "device_auth", witnessed: false, completedAt: new Date("2026-10-04T15:01:00Z"), payloadHash: "22".repeat(32), valueText: "Dana Driver", strokes: null } },
    { fieldKey: "note", fieldType: "comment", page: 1, xFrac: 0.1, yFrac: 0.9, widthFrac: 0.8, heightFrac: 0.04, required: false, signerLabel: "Dana Driver", mark: null },
  ],
  signers: [{ signerRef: "ATS-1", label: "Dana Driver", role: "driver", partyKind: "internal_user" }, { signerRef: "ATS-2", label: "M. Johnson, ABC Energy", role: "consultant", partyKind: "named_witnessed" }],
  ...over,
});

/** Every xref offset must point at its own "n 0 obj" — a viewer reads the file through this table. */
function xrefIsSound(pdf: Buffer): boolean {
  const text = pdf.toString("latin1");
  const start = Number(/startxref\n(\d+)\n%%EOF\n$/.exec(text)![1]);
  const table = text.slice(start);
  const m = /^xref\n0 (\d+)\n0000000000 65535 f \n/.exec(table)!;
  const count = Number(m[1]);
  const rows = table.slice(m[0].length).split("\n").slice(0, count - 1);
  return rows.every((row, i) => text.startsWith(`${i + 1} 0 obj\n`, Number(row.slice(0, 10))));
}

describe("the finalized PDF is deterministic (the contract `attest.verify` relies on)", () => {
  it("renders the same bytes for the same input, every time, and different bytes when anything signed changes", () => {
    const a = renderSignedPdf(input()), b = renderSignedPdf(input());
    expect(a.equals(b)).toBe(true);
    expect(sha(a)).toBe(sha(b));
    const moved = input(); moved.fields[0]!.mark!.strokes!.strokes[0]!.points[1] = [61, 60, 16, 0.6];
    expect(sha(renderSignedPdf(moved))).not.toBe(sha(a));
    const otherHash = input(); otherHash.revision.revisionHash = "ef".repeat(32);
    expect(sha(renderSignedPdf(otherHash))).not.toBe(sha(a));
    // No clock, no random ID: nothing but the input reaches the bytes.
    const text = a.toString("latin1");
    expect(text).not.toMatch(/CreationDate|ModDate|\/ID \[/);
  });

  it("is a well-formed PDF: header, sound cross-reference table, one catalog, every page in the tree", () => {
    const pdf = renderSignedPdf(input());
    const text = pdf.toString("latin1");
    expect(text.startsWith("%PDF-1.4\n")).toBe(true);
    expect(xrefIsSound(pdf)).toBe(true);
    expect(text.match(/\/Type \/Catalog/g)).toHaveLength(1);
    const count = Number(/\/Type \/Pages \/Kids \[[^\]]*\] \/Count (\d+)/.exec(text)![1]);
    expect(count).toBe(2);   // the scan, then one certificate page
    expect(text.match(/\/Type \/Page /g)).toHaveLength(count);
  });
});

describe("what the PDF shows", () => {
  it("embeds the sealed JPEG unchanged as a DCTDecode image with its own dimensions", () => {
    const jpeg = syntheticJpeg(1240, 1754);
    const pdf = renderSignedPdf(input({ pages: [{ widthPt: 595, heightPt: 842, jpeg }] }));
    expect(pdf.includes(jpeg)).toBe(true);
    const text = pdf.toString("latin1");
    expect(text).toContain(`/Subtype /Image /Width 1240 /Height 1754 /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${jpeg.length}`);
    expect(text).toContain("q 595 0 0 842 0 0 cm /Im1 Do Q");
  });

  it("draws the signature as vector paths inside its field, the typed name as text, a blank optional field in words, and says witnessed", () => {
    const text = renderSignedPdf(input()).toString("latin1");
    expect(text).toMatch(/ c\n/);                             // Bézier segments: the strokes, as paths
    expect(text).not.toMatch(/\/Subtype \/Image[^>]*\/Width 600/);   // never rasterised
    expect(text).toContain("(Dana Driver) Tj");
    expect(text).toContain("(not signed \\(optional\\)) Tj");
    expect(text).toContain("(witnessed) Tj");
    expect(text).toContain(`(Revision fingerprint \\(sha256\\) ${"ab".repeat(32)}) Tj`);
    expect(text).toContain(`(Event chain head at finalization ${"cd".repeat(32)}) Tj`);
    expect(text).toContain(`${SIGNED_PDF_RENDERER.rendererKey}/${SIGNED_PDF_RENDERER.rendererVersion}`);
    expect(text).toContain(`(    payload ${"11".repeat(32)}) Tj`);
  });

  it("gives a subject with no renderable pages the certificate alone, and says why", () => {
    const pdf = renderSignedPdf(input({ pages: [] }));
    const text = pdf.toString("latin1");
    expect(xrefIsSound(pdf)).toBe(true);
    expect(text).not.toContain("/Subtype /Image");
    expect(text).toContain("this certificate binds to its fingerprint");
    expect(text).toMatch(/ c\n/);   // the drawn mark still appears, on the certificate
  });

  it("paginates a long certificate and numbers its pages", () => {
    const many = input({ pages: [] });
    many.fields = Array.from({ length: 40 }, (_, i) => ({ ...many.fields[1]!, fieldKey: `line_${String(i + 1).padStart(2, "0")}`, yFrac: (i % 20) * 0.04 }));
    const text = renderSignedPdf(many).toString("latin1");
    expect(text).toMatch(/Certificate page 1 of [2-9]/);
  });

  it("shrinks a mark's text to fit a narrow box before it would ever clip it", () => {
    const narrow = input();
    narrow.fields = [{ ...narrow.fields[1]!, fieldKey: "line_1", fieldType: "initials", widthFrac: 0.1, heightFrac: 0.04, mark: { ...narrow.fields[1]!.mark!, markKind: "electronic_ack", valueText: null } }];
    const text = renderSignedPdf(narrow).toString("latin1");
    expect(text).toContain("(Acknowledged) Tj");
    expect(text).not.toMatch(/\(Acknowledg[^e)]*~\)/);
  });

  it("names what each kind of mark shows", () => {
    const base = { inputKind: "keyboard", authMethod: "session_login", witnessed: false, completedAt: new Date("2026-10-04T15:00:00Z"), payloadHash: "0".repeat(64), strokes: null };
    expect(markText({ ...base, markKind: "approval", valueText: "approved" })).toBe("Approved");
    expect(markText({ ...base, markKind: "checkbox", valueText: "checked" })).toBe("X");
    expect(markText({ ...base, markKind: "date", valueText: null })).toBe("2026-10-04 15:00 UTC");
    expect(markText({ ...base, markKind: "electronic_ack", valueText: null })).toBe("Acknowledged");
  });
});

describe("the JPEG frame header", () => {
  it("reads dimensions and components, sizes a page from them, and refuses what DCTDecode cannot carry", () => {
    expect(jpegInfo(syntheticJpeg(800, 600, 1))).toEqual({ ok: true, info: { width: 800, height: 600, components: 1 } });
    expect(jpegInfo(syntheticJpeg(800, 600, 3, 0xc2))).toMatchObject({ ok: true });   // progressive
    expect(pageSizeForImage({ width: 1000, height: 2000, components: 3 })).toEqual({ widthPt: 595, heightPt: 1190 });
    expect(jpegInfo(Buffer.from("\x89PNG\r\n\x1a\n", "latin1"))).toMatchObject({ ok: false, reason: expect.stringContaining("not a JPEG") });
    const cmyk = syntheticJpeg(10, 10, 3); cmyk[cmyk.indexOf(0xc0) + 8] = 4;   // components byte
    expect(jpegInfo(cmyk)).toMatchObject({ ok: false, reason: expect.stringContaining("CMYK") });
    expect(jpegInfo(syntheticJpeg(10, 10, 3, 0xc3))).toMatchObject({ ok: false, reason: expect.stringContaining("SOF3") });   // lossless
    expect(jpegInfo(syntheticJpeg(10, 10).subarray(0, 12))).toMatchObject({ ok: false });
    expect(() => renderSignedPdf(input({ pages: [{ widthPt: 595, heightPt: 842, jpeg: Buffer.from("not a jpeg") }] }))).toThrow(/Page 1: the page is not a JPEG/);
  });
});

describe("a layout's fields hash the same whatever order they were placed in", () => {
  const f = (fieldKey: string, page = 1) => ({ fieldKey, fieldType: "initials" as const, page, xFrac: 0.1, yFrac: 0.1, widthFrac: 0.1, heightFrac: 0.05, signerRole: "consultant" });
  it("canonicalises, hashes, and refuses a layout that could not be opened", () => {
    expect(layoutFieldsHash(canonicalLayoutFields([f("b"), f("a")]))).toBe(layoutFieldsHash(canonicalLayoutFields([f("a"), f("b")])));
    expect(layoutFieldsHash(canonicalLayoutFields([f("a")]))).not.toBe(layoutFieldsHash(canonicalLayoutFields([{ ...f("a"), required: false }])));
    expect(canonicalLayoutFields([f("a")])[0]).toEqual({ ...f("a"), required: true, signingOrder: null, subjectLineRef: null, groupKey: null });
    expect(() => validateLayoutFields([], 1)).toThrow(/at least one field/);
    expect(() => validateLayoutFields([f("a"), f("a")], 1)).toThrow(/twice/);
    expect(() => validateLayoutFields([f("a", 3)], 2)).toThrow(/page 3/);
    expect(() => validateLayoutFields([{ ...f("a"), xFrac: 0.95 }], 1)).toThrow(/within page/);
    expect(() => validateLayoutFields([{ ...f("a"), signerRole: " " }], 1)).toThrow(/role/);
  });
});
