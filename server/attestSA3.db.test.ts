/**
 * Sign & Attest SA3 — layouts, the signed PDF, verification and export, through the router.
 *
 * docs/sign-attest/SA3_OWNER_RULING.md. The scanner path end to end: a sealed JPEG scan → a document
 * opened from a released layout → seven initials, a witnessed consultant signature and a driver's
 * drawn signature → finalized into a deterministic PDF whose page is the sealed scan, byte for byte,
 * with every mark in its field → verified by re-rendering → exported under its own permission. Around
 * it: layout versions and immutability, independent instances, tenant isolation, the database guards,
 * and a finalization that cannot produce its PDF leaving the revision exactly as it was.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

const objects = new Map<string, Buffer>();
let failPutMatching: RegExp | null = null;
vi.mock("./storage", () => ({
  storagePut: async (relKey: string, data: Buffer | Uint8Array | string) => {
    if (failPutMatching && failPutMatching.test(relKey)) throw new Error("storage unavailable");
    objects.set(relKey, Buffer.from(data as never)); return { key: relKey, url: `mem://${relKey}` };
  },
  storageGet: async (relKey: string) => ({ key: relKey, url: `mem://${relKey}` }),
  storageGetSignedUrl: async (relKey: string) => `mem://${relKey}?signed`,
  storageRead: async (relKey: string) => { const b = objects.get(relKey); if (!b) throw new Error(`no object ${relKey}`); return b; },
}));

import mysql from "mysql2/promise";
import { createHash } from "node:crypto";
import { appRouter } from "./routers";
import { serializeStrokeDocument, STROKE_FORMAT_V1, type StrokeDocument } from "../shared/attest";
import { normaliseStrokeDocument } from "../shared/attestStrokes";
import { canonicalLayoutFields, layoutFieldsHash } from "./_core/attest/attestLayouts";
import { syntheticJpeg } from "./attestFixtures";

const DB_URL = process.env.DATABASE_URL;
const d = DB_URL ? describe : describe.skip;
let pool: mysql.Pool;
let seq = 294_000_000 + Math.floor(Math.random() * 50_000);   // its own band (testIdBands.test.ts): 293M is the offline suite, 296M restrictedVaultApi
const rnd = () => Math.random().toString(36).slice(2, 9).toUpperCase();
const sha = (s: string | Buffer) => createHash("sha256").update(s).digest("hex");
beforeAll(() => { if (DB_URL) pool = mysql.createPool({ uri: DB_URL, connectionLimit: 6 }); });
afterAll(async () => { await pool?.end(); });
const callerFor = (userId: number) => appRouter.createCaller({ req: {} as never, res: {} as never, user: { id: userId, role: "user" } as never });
async function rows<T extends mysql.RowDataPacket = mysql.RowDataPacket>(sql: string, params: (string | number | null)[] = []) { const [r] = await pool.execute<T[]>(sql, params); return r; }

async function org() { const orgRef = `ORG-${rnd()}`; await pool.execute("INSERT INTO organizations (orgRef, name, status) VALUES (?,?,'active')", [orgRef, `o ${orgRef}`]); return orgRef; }
async function member(orgRef: string, roles: string[]) {
  const userId = seq++;
  await pool.execute("INSERT INTO organizationMemberships (membershipRef, orgRef, userId, membershipType, status, effectiveFrom, createdByUserId) VALUES (?,?,?,'employee','active','2020-01-01',1)", [`MEM-${rnd()}`, orgRef, userId]);
  for (const role of roles) await pool.execute("INSERT INTO userRoleAssignments (userId, role, scopeType, grantedByUserId, grantedAt) VALUES (?,?,'global',1,NOW())", [userId, role]);
  return userId;
}
async function job(orgRef: string) {
  const [j] = await pool.execute<mysql.ResultSetHeader>("INSERT INTO jobs (jobCode, type, customer, location, status, orgRef) VALUES (?,?,?,?,'dispatched',?)", [`JOB-${rnd()}`, "Hydrovac", "Fixture Energy", "10-22-045-06-W5", orgRef]);
  return j.insertId;
}
/** A sealed evidence record whose stored bytes hash to its seal — a scan, or a stroke document. */
async function sealed(jobId: number, bytes: Buffer, mimeType: string, recordType = "disposal_ticket") {
  const storageKey = `test/evidence/${rnd()}`;
  objects.set(storageKey, bytes);
  const [e] = await pool.execute<mysql.ResultSetHeader>("INSERT INTO evidenceRecords (jobId, title, category, mimeType, storageKey, capturedAt, capturedBy, status, trackingNumber, recordType, sealState, currentVersion) VALUES (?,?,?,?,?,NOW(),1,'verified',?,?,'sealed',1)", [jobId, "Scan", "disposal", mimeType, storageKey, `EV-${rnd()}`, recordType]);
  await pool.execute("INSERT INTO evidenceSeals (evidenceRecordId, version, canonicalManifest, contentHash, manifestHash, sealedAt, sealedByUserId, verificationResult) VALUES (?,1,'{}',?,?,NOW(),1,'verified')", [e.insertId, sha(bytes), sha(`m-${sha(bytes)}`)]);
  return { evidenceId: e.insertId, storageKey, contentHash: sha(bytes), subjectRef: `evidence:${e.insertId}` };
}
const strokesFor = (fieldRef: string, shift = 0): StrokeDocument => normaliseStrokeDocument({
  format: STROKE_FORMAT_V1, canvas: { widthPx: 600, heightPx: 200, devicePixelRatio: 2, orientation: "landscape" },
  field: { fieldRef, widthFrac: 0.35, heightFrac: 0.07 }, inputKind: "pen", pressureAvailable: true,
  strokes: [{ points: [[20 + shift, 100, 0, 0.4], [70, 50, 16, 0.6], [140, 130, 33, 0.9], [230, 70, 50, 0.7], [300, 120, 70, 0.5]] }],
  startedAt: "2026-10-04T14:00:00.000Z", durationMs: 70,
});
/** A drawn mark the way the pad seals it: the stroke document as a sealed evidence record. */
async function drawnMark(jobId: number, fieldKey: string, fieldRef: string, shift = 0) {
  const doc = strokesFor(fieldRef, shift);
  const bytes = Buffer.from(serializeStrokeDocument(doc), "utf8");
  const ev = await sealed(jobId, bytes, "application/json", "signature");
  return { fieldKey, markKind: "drawn" as const, inputKind: "pen" as const, strokeEvidenceRecordId: ev.evidenceId, strokeHash: ev.contentHash, canvas: doc.canvas, pointCount: doc.strokes[0]!.points.length, strokeCount: 1, pressureAvailable: true };
}

const LINES = [1, 2, 3, 4, 5, 6, 7];
const LAYOUT_FIELDS = [
  ...LINES.map(i => ({ fieldKey: `line_${i}`, fieldType: "initials" as const, page: 1, xFrac: 0.82, yFrac: 0.2 + i * 0.06, widthFrac: 0.1, heightFrac: 0.04, signerRole: "consultant" })),
  { fieldKey: "consultant_sig", fieldType: "signature" as const, page: 1, xFrac: 0.08, yFrac: 0.82, widthFrac: 0.35, heightFrac: 0.07, signerRole: "consultant" },
  { fieldKey: "driver_sig", fieldType: "signature" as const, page: 1, xFrac: 0.55, yFrac: 0.82, widthFrac: 0.35, heightFrac: 0.07, signerRole: "driver" },
  { fieldKey: "note", fieldType: "comment" as const, page: 1, xFrac: 0.08, yFrac: 0.92, widthFrac: 0.84, heightFrac: 0.04, signerRole: "consultant", required: false },
];
const signersFor = (driver: number) => [
  { partyKind: "named_witnessed" as const, displayName: "M. Johnson", company: "ABC Energy", signerRole: "consultant", fieldKeys: [...LINES.map(i => `line_${i}`), "consultant_sig", "note"] },
  { partyKind: "internal_user" as const, userId: driver, displayName: "Dana Driver", signerRole: "driver", fieldKeys: ["driver_sig"] },
];

d("layouts on a template revision: versions, immutability, independent instances, isolation", () => {
  it("drafts, releases and retires a layout; opens independent documents from it; never edits what was released or issued", async () => {
    const A = await org(), B = await org();
    const office = await member(A, ["office"]), driver = await member(A, ["driver"]), officeB = await member(B, ["office"]);
    const template = `DTR-FIELD-TICKET-${rnd()}`;
    await expect(callerFor(driver).attest.layoutCreate({ templateRevisionRef: template, name: "Field ticket", pageCount: 1, fields: LAYOUT_FIELDS })).rejects.toMatchObject({ code: "FORBIDDEN" });
    const v1 = await callerFor(office).attest.layoutCreate({ templateRevisionRef: template, name: "Field ticket — signatures", pageCount: 1, fields: [...LAYOUT_FIELDS].reverse() });
    expect(v1).toMatchObject({ status: "draft", layoutVersion: 1, supersedesLayoutRef: null });
    expect(v1.fields.map(f => f.fieldKey)).toEqual([...LAYOUT_FIELDS.map(f => f.fieldKey)].sort());   // canonical order, whatever order placed
    expect(v1.fieldsHash).toBe(layoutFieldsHash(canonicalLayoutFields(LAYOUT_FIELDS)));
    // A draft is not opened from, edited freely, and only one draft at a time.
    const scan1 = await sealed(await job(A), Buffer.from(`scan-${rnd()}`), "application/pdf");
    await expect(callerFor(office).attest.open({ subjectType: "evidence_record", subjectRef: scan1.subjectRef, layoutRef: v1.layoutRef })).rejects.toMatchObject({ code: "PRECONDITION_FAILED", message: expect.stringContaining("draft") });
    await expect(callerFor(office).attest.layoutCreate({ templateRevisionRef: template, name: "x", pageCount: 1, fields: LAYOUT_FIELDS })).rejects.toMatchObject({ code: "CONFLICT" });
    const edited = await callerFor(office).attest.layoutUpdate({ layoutRef: v1.layoutRef, fields: LAYOUT_FIELDS.map(f => (f.fieldKey === "note" ? { ...f, heightFrac: 0.05 } : f)) });
    expect(edited.fieldsHash).not.toBe(v1.fieldsHash);
    // Another organization sees nothing.
    await expect(callerFor(officeB).attest.layoutGet({ layoutRef: v1.layoutRef })).rejects.toMatchObject({ code: "NOT_FOUND" });
    expect((await callerFor(officeB).attest.layoutList({ templateRevisionRef: template })).length).toBe(0);
    await expect(callerFor(officeB).attest.layoutRelease({ layoutRef: v1.layoutRef })).rejects.toMatchObject({ code: "NOT_FOUND" });
    // Released: fixed, in the service and beneath it.
    const r1 = await callerFor(office).attest.layoutRelease({ layoutRef: v1.layoutRef });
    expect(r1).toMatchObject({ status: "released", fieldsHash: edited.fieldsHash });
    await expect(callerFor(office).attest.layoutUpdate({ layoutRef: v1.layoutRef, fields: LAYOUT_FIELDS })).rejects.toMatchObject({ code: "PRECONDITION_FAILED" });
    await expect(pool.execute("UPDATE attestFieldLayouts SET fieldsJson = '[]' WHERE layoutRef = ?", [v1.layoutRef])).rejects.toMatchObject({ sqlState: "45000" });
    await expect(pool.execute("UPDATE attestFieldLayouts SET status = 'draft' WHERE layoutRef = ?", [v1.layoutRef])).rejects.toMatchObject({ sqlState: "45000" });
    await expect(pool.execute("DELETE FROM attestFieldLayouts WHERE layoutRef = ?", [v1.layoutRef])).rejects.toMatchObject({ sqlState: "45000" });

    // The same layout, two documents: independent instances, each field naming its layout.
    const scan2 = await sealed(await job(A), Buffer.from(`scan-${rnd()}`), "application/pdf");
    await expect(callerFor(office).attest.open({ subjectType: "evidence_record", subjectRef: scan1.subjectRef, layoutRef: v1.layoutRef, fields: [LAYOUT_FIELDS[0]!] })).rejects.toMatchObject({ code: "BAD_REQUEST" });
    const doc1 = await callerFor(office).attest.open({ subjectType: "evidence_record", subjectRef: scan1.subjectRef, layoutRef: v1.layoutRef, signers: signersFor(driver) });
    const doc2 = await callerFor(office).attest.open({ subjectType: "evidence_record", subjectRef: scan2.subjectRef, layoutRef: v1.layoutRef, signers: signersFor(driver) });
    expect(doc1.fields).toHaveLength(LAYOUT_FIELDS.length);
    expect(new Set([...doc1.fields, ...doc2.fields].map(f => f.fieldRef)).size).toBe(2 * LAYOUT_FIELDS.length);
    expect((await rows("SELECT DISTINCT f.layoutRef FROM attestFields f JOIN attestDocumentRevisions r ON r.id = f.revisionId WHERE r.revisionRef IN (?, ?)", [doc1.revisionRef, doc2.revisionRef])).map(r => r.layoutRef)).toEqual([v1.layoutRef]);
    const placed = (await callerFor(office).attest.view({ revisionRef: doc1.revisionRef })).events.find(e => e.eventType === "fields_placed")!;
    expect(placed.detail).toMatchObject({ layoutRef: v1.layoutRef, layoutVersion: 1, layoutFieldsHash: edited.fieldsHash });
    // Signing one instance touches nothing in the other.
    await callerFor(driver).attest.sign({ revisionRef: doc1.revisionRef, signerRef: doc1.signers[1]!.signerRef, revisionHashAtStart: doc1.revisionHash, marks: [await drawnMark(await job(A), "driver_sig", doc1.fields.find(f => f.fieldKey === "driver_sig")!.fieldRef)] });
    expect((await callerFor(office).attest.view({ revisionRef: doc2.revisionRef })).fields.every(f => f.state === "pending")).toBe(true);

    // Version 2 (one field fewer) supersedes v1 for new documents; documents issued from v1 keep all of theirs.
    const v2 = await callerFor(office).attest.layoutCreate({ templateRevisionRef: template, name: "Field ticket — signatures", pageCount: 1, fields: LAYOUT_FIELDS.filter(f => f.fieldKey !== "line_7") });
    expect(v2).toMatchObject({ layoutVersion: 2, supersedesLayoutRef: v1.layoutRef, status: "draft" });
    await callerFor(office).attest.layoutRelease({ layoutRef: v2.layoutRef });
    await callerFor(office).attest.layoutRetire({ layoutRef: v1.layoutRef, reason: "Line 7 was removed from the form in the R4 template" });
    const scan3 = await sealed(await job(A), Buffer.from(`scan-${rnd()}`), "application/pdf");
    await expect(callerFor(office).attest.open({ subjectType: "evidence_record", subjectRef: scan3.subjectRef, layoutRef: v1.layoutRef })).rejects.toMatchObject({ code: "PRECONDITION_FAILED", message: expect.stringContaining("retired") });
    const doc3 = await callerFor(office).attest.open({ subjectType: "evidence_record", subjectRef: scan3.subjectRef, layoutRef: v2.layoutRef });
    expect(doc3.fields).toHaveLength(LAYOUT_FIELDS.length - 1);
    expect((await callerFor(office).attest.view({ revisionRef: doc1.revisionRef })).fields).toHaveLength(LAYOUT_FIELDS.length);
    await expect(pool.execute("UPDATE attestFieldLayouts SET retireReason = 'changed my mind' WHERE layoutRef = ?", [v1.layoutRef])).rejects.toMatchObject({ sqlState: "45000" });
    expect((await callerFor(office).attest.layoutList({ templateRevisionRef: template })).map(l => [l.layoutVersion, l.status])).toEqual([[2, "released"], [1, "retired"]]);
  }, 120_000);
});

d("the scanner path to a signed PDF: a sealed JPEG, a layout, three signers, one deterministic artifact", () => {
  it("finalizes into a PDF whose page is the sealed scan with every mark in its field, verifies it by re-rendering, exports it under its permission, and reports tampering", async () => {
    const A = await org(), B = await org();
    const office = await member(A, ["office"]), office2 = await member(A, ["office"]), driver = await member(A, ["driver"]), officeB = await member(B, ["office"]);
    const jobId = await job(A);
    const layout = await callerFor(office).attest.layoutCreate({ templateRevisionRef: `DTR-DISPOSAL-${rnd()}`, name: "Disposal ticket", pageCount: 1, fields: LAYOUT_FIELDS });
    await callerFor(office).attest.layoutRelease({ layoutRef: layout.layoutRef });
    const jpeg = syntheticJpeg(1240, 1754);
    const scan = await sealed(jobId, jpeg, "image/jpeg");
    const opened = await callerFor(office).attest.open({ subjectType: "evidence_record", subjectRef: scan.subjectRef, layoutRef: layout.layoutRef, signers: signersFor(driver) });
    expect(opened.revisionHash).toBe(sha(jpeg));
    const ref = (k: string) => opened.fields.find(f => f.fieldKey === k)!.fieldRef;
    const [consultant, driverSigner] = opened.signers;
    // The driver signs their own field with a pen; the office witnesses the consultant's seven initials and drawn signature.
    await callerFor(driver).attest.sign({ revisionRef: opened.revisionRef, signerRef: driverSigner!.signerRef, revisionHashAtStart: opened.revisionHash, marks: [await drawnMark(jobId, "driver_sig", ref("driver_sig"))] });
    await callerFor(office).attest.witness({ revisionRef: opened.revisionRef, signerRef: consultant!.signerRef, revisionHashAtStart: opened.revisionHash, marks: [...LINES.map(i => ({ fieldKey: `line_${i}`, markKind: "electronic_ack" as const, inputKind: "touch" as const })), await drawnMark(jobId, "consultant_sig", ref("consultant_sig"), 7)] });
    expect((await callerFor(office).attest.view({ revisionRef: opened.revisionRef })).revision.state).toBe("completed");

    // A PDF the renderer cannot store leaves the revision exactly as it was: no artifact, no finalization event.
    failPutMatching = /^attest\//;
    await expect(callerFor(office).attest.finalize({ revisionRef: opened.revisionRef })).rejects.toThrow(/storage unavailable/);
    failPutMatching = null;
    const before = await callerFor(office).attest.view({ revisionRef: opened.revisionRef });
    expect(before.revision.state).toBe("completed");
    expect(before.artifacts).toHaveLength(0);
    expect(before.events.map(e => e.eventType)).not.toContain("document_finalized");

    const fin = await callerFor(office).attest.finalize({ revisionRef: opened.revisionRef });
    expect(fin.pdf).toMatchObject({ rendererKey: "attest-signed-pdf", rendererVersion: "1" });
    const [art] = await rows("SELECT a.* FROM attestArtifacts a JOIN attestDocumentRevisions r ON r.id = a.revisionId WHERE r.revisionRef = ? AND a.kind = 'finalized_pdf'", [opened.revisionRef]);
    expect(art).toMatchObject({ artifactRef: fin.pdf!.artifactRef, contentHash: fin.pdf!.contentHash, sourceRevisionHash: opened.revisionHash, eventChainHead: fin.eventChainHead, mimeType: "application/pdf", rendererKey: "attest-signed-pdf", rendererVersion: "1", evidenceRecordId: null });
    const pdf = objects.get(String(art!.storageKey))!;
    expect(sha(pdf)).toBe(fin.pdf!.contentHash);
    expect(Number(art!.byteLength)).toBe(pdf.length);
    // The page is the sealed scan, unchanged; the marks are paths on it; the witnessed marks say so; the fingerprint is on the certificate.
    expect(pdf.includes(jpeg)).toBe(true);
    const text = pdf.toString("latin1");
    expect(text).toContain("/Filter /DCTDecode");
    expect(text).toContain(`/Width 1240 /Height 1754`);
    expect(text.match(/ c\n/g)!.length).toBeGreaterThan(8);
    expect(text).toContain("(witnessed) Tj");
    expect(text).toContain("(Acknowledged) Tj");
    expect(text).toContain("(not signed \\(optional\\)) Tj");
    expect(text).toContain(`(Revision fingerprint \\(sha256\\) ${opened.revisionHash}) Tj`);
    expect(text).toContain("(M. Johnson, ABC Energy   consultant   named_witnessed) Tj");
    // Exactly once: a second finalize returns the same artifacts and writes nothing.
    const again = await callerFor(office2).attest.finalize({ revisionRef: opened.revisionRef });
    expect(again).toMatchObject({ alreadyFinalized: true, artifactRef: fin.artifactRef, pdf: fin.pdf });
    expect(Number((await rows("SELECT COUNT(*) AS n FROM attestArtifacts a JOIN attestDocumentRevisions r ON r.id = a.revisionId WHERE r.revisionRef = ?", [opened.revisionRef]))[0]!.n)).toBe(2);
    // The proof billing reads names the signed PDF; billing interprets it, Sign & Attest does not.
    const proof = (await callerFor(office).attest.proof({ subjectType: "evidence_record", instanceRef: opened.instanceRef }))!;
    expect(proof.artifact).toMatchObject({ kind: "finalized_pdf", contentHash: fin.pdf!.contentHash });

    // Verified by re-rendering from the rows and sealed bytes.
    const ok = await callerFor(office).attest.verify({ revisionRef: opened.revisionRef });
    expect(ok.pdf).toMatchObject({ declared: fin.pdf!.contentHash, rerendered: fin.pdf!.contentHash, stored: fin.pdf!.contentHash, matches: true });
    expect(ok.verified).toBe(true);

    // Export: under attest.export, inside the organization, with the export event written first.
    await expect(callerFor(driver).attest.exportArtifact({ revisionRef: opened.revisionRef })).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(callerFor(officeB).attest.exportArtifact({ revisionRef: opened.revisionRef })).rejects.toMatchObject({ code: "NOT_FOUND" });
    const exported = await callerFor(office).attest.exportArtifact({ revisionRef: opened.revisionRef });
    expect(exported).toMatchObject({ artifactRef: fin.pdf!.artifactRef, contentHash: fin.pdf!.contentHash, mimeType: "application/pdf", renderer: "attest-signed-pdf/1", url: `mem://${art!.storageKey}?signed` });
    expect((await callerFor(office).attest.view({ revisionRef: opened.revisionRef })).events.filter(e => e.eventType === "artifact_exported")).toHaveLength(1);

    // The record cannot be edited after finalization — not by the service, not beneath it.
    await expect(callerFor(office).attest.placeFields({ revisionRef: opened.revisionRef, fields: [LAYOUT_FIELDS[0]!] })).rejects.toMatchObject({ code: "PRECONDITION_FAILED" });
    await expect(callerFor(office).attest.void({ revisionRef: opened.revisionRef, reason: "trying to void a finalized document" })).rejects.toMatchObject({ code: "PRECONDITION_FAILED" });
    await expect(pool.execute("UPDATE attestArtifacts SET contentHash = ? WHERE artifactRef = ?", ["0".repeat(64), fin.pdf!.artifactRef])).rejects.toMatchObject({ sqlState: "45000" });
    await expect(pool.execute("UPDATE attestArtifacts SET storageKey = 'elsewhere' WHERE artifactRef = ?", [fin.pdf!.artifactRef])).rejects.toMatchObject({ sqlState: "45000" });
    await expect(pool.execute("DELETE FROM attestArtifacts WHERE artifactRef = ?", [fin.pdf!.artifactRef])).rejects.toMatchObject({ sqlState: "45000" });
    // A filing pointer may be added once, never moved.
    await pool.execute("UPDATE attestArtifacts SET evidenceRecordId = ? WHERE artifactRef = ?", [scan.evidenceId, fin.pdf!.artifactRef]);
    await expect(pool.execute("UPDATE attestArtifacts SET evidenceRecordId = ? WHERE artifactRef = ?", [scan.evidenceId + 1, fin.pdf!.artifactRef])).rejects.toMatchObject({ sqlState: "45000" });

    // Tampered stored bytes: reported, not repaired.
    objects.set(String(art!.storageKey), Buffer.concat([pdf, Buffer.from("%tampered\n")]));
    const bad = await callerFor(office).attest.verify({ revisionRef: opened.revisionRef });
    expect(bad.pdf).toMatchObject({ rerendered: fin.pdf!.contentHash, matches: false, reason: expect.stringContaining("stored bytes") });
    expect(bad.verified).toBe(false);
    expect(sha(objects.get(String(art!.storageKey))!)).not.toBe(fin.pdf!.contentHash);   // nothing rewrote it
  }, 180_000);

  it("refuses to finalize over a scan that no longer hashes to the signed fingerprint, and gives a non-image subject the certificate alone", async () => {
    const A = await org();
    const office = await member(A, ["office"]), driver = await member(A, ["driver"]);
    const jobId = await job(A);
    const openOne = async (bytes: Buffer, mime: string) => {
      const scan = await sealed(jobId, bytes, mime);
      const o = await callerFor(office).attest.open({ subjectType: "evidence_record", subjectRef: scan.subjectRef, fields: [{ fieldKey: "sig", fieldType: "signature", page: 1, xFrac: 0.1, yFrac: 0.8, widthFrac: 0.35, heightFrac: 0.07, signerRole: "driver" }], signers: [{ partyKind: "internal_user", userId: driver, displayName: "Dana Driver", signerRole: "driver", fieldKeys: ["sig"] }] });
      await callerFor(driver).attest.sign({ revisionRef: o.revisionRef, signerRef: o.signers[0]!.signerRef, revisionHashAtStart: o.revisionHash, marks: [await drawnMark(jobId, "sig", o.fields[0]!.fieldRef)] });
      return { ...o, scan };
    };
    // The vault's copy of the scan was replaced after signing: the PDF would show something nobody signed.
    const swapped = await openOne(syntheticJpeg(800, 1100), "image/jpeg");
    objects.set(swapped.scan.storageKey, syntheticJpeg(800, 1101));
    await expect(callerFor(office).attest.finalize({ revisionRef: swapped.revisionRef })).rejects.toMatchObject({ code: "PRECONDITION_FAILED", message: expect.stringContaining("no longer hashes to the signed fingerprint") });
    expect((await callerFor(office).attest.view({ revisionRef: swapped.revisionRef })).revision.state).toBe("completed");
    // Strokes in the vault that are not a stroke document: a named refusal, never a half-made PDF.
    const garbled = await openOne(syntheticJpeg(800, 1100), "image/jpeg");
    const [mk] = await rows("SELECT e.storageKey FROM attestMarks m JOIN attestSigningSessions s ON s.id = m.sessionId JOIN attestDocumentRevisions r ON r.id = s.revisionId JOIN evidenceRecords e ON e.id = m.strokeEvidenceRecordId WHERE r.revisionRef = ?", [garbled.revisionRef]);
    const garbage = Buffer.from("not json at all");
    objects.set(String(mk!.storageKey), garbage);
    await pool.execute("UPDATE attestMarks m JOIN attestSigningSessions s ON s.id = m.sessionId JOIN attestDocumentRevisions r ON r.id = s.revisionId SET m.strokeHash = ? WHERE r.revisionRef = ?", [sha(garbage), garbled.revisionRef]);
    await expect(callerFor(office).attest.finalize({ revisionRef: garbled.revisionRef })).rejects.toMatchObject({ code: "PRECONDITION_FAILED", message: expect.stringContaining("not JSON") });
    // A PDF scan: no overlay onto an imported document (D-02); the certificate binds to its fingerprint.
    const pdfScan = await openOne(Buffer.from("%PDF-1.7 a customer's form"), "application/pdf");
    const fin = await callerFor(office).attest.finalize({ revisionRef: pdfScan.revisionRef });
    const [art] = await rows("SELECT storageKey FROM attestArtifacts WHERE artifactRef = ?", [fin.pdf!.artifactRef]);
    const text = objects.get(String(art!.storageKey))!.toString("latin1");
    expect(text).not.toContain("/Subtype /Image");
    expect(text).toContain("this certificate binds to its fingerprint");
    expect((await callerFor(office).attest.verify({ revisionRef: pdfScan.revisionRef })).verified).toBe(true);
  }, 120_000);
});
