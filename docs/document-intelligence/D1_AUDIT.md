# Document Intelligence — Checkpoint D1 audit

Status: **audit only, nothing implemented.** Branch `ccr-c682462d-352h2a`, based on `main` @ `8a500c1`, release `v23.32`. Working tree was clean.

## 1. Baseline

| Check | Result |
|---|---|
| `pnpm check` (tsc) | **pass**, 0 errors |
| `pnpm test` | 584 files: 422 passed, 47 failed, 115 skipped · 9162 tests: 6669 passed, **65 failed**, 2420 skipped, 8 todo (850 s) |

All 65 failures come from this container, not from the code:

| Count | Cause | Suites |
|---|---|---|
| 43 | `runs against a real database` guards fail when `DATABASE_URL` is unset (by design, so CI cannot skip them silently) | 43 `*.db.test.ts` |
| ~13 | `fieldroute.test.ts` setup returns early without a DB, so the caller has no user (`No authenticated user`) | `server/fieldroute.test.ts` |
| ~9 | Timezone data: the container runs Node 22.22.0 with tz `2025b`; `.nvmrc` pins 22.23.3 and the contract needs `2026c` (Nov 2026 DST rules) | `transportDateContract`, `eldDutyDay`, `canadianTransportProviders` |

Any failure **outside** this list after D1 counts as a new failure. The DB-backed D1 tests need a MariaDB, so they can only be run here once one is provided, or in CI.

## 2. What already exists (reuse, do not duplicate)

LeaseOS already has much of the D1 skeleton. The gap is narrower than the brief assumes.

| Need | Existing piece | State |
|---|---|---|
| Multi-page capture session | `client/src/runtime/scanSession.ts` (322 lines): pages hashed, judged, OCR'd on device, queued as one capture | Built and tested (`server/documentScanner.test.ts`), **but no UI calls it** |
| Capture quality gate | `client/src/runtime/captureQuality.ts`: resolution, focus, glare, edge confidence, coverage → `acceptable / unjudged / reshoot`. Advises, never confiscates | Built |
| Scanner, OCR and barcode contracts | `client/src/runtime/contracts.ts` (`DocumentScanner`, `OcrEngine`, `CaptureQualitySignals`) | Built |
| Native scanner (ML Kit / VisionKit edge detection) | `runtime/adapters/capacitor.ts` | **Stub**: throws `NotOnDeviceError`; no Capacitor packages installed |
| Browser adapters | `runtime/adapters/memory.ts`, mounted by `client/src/portal/runtimeBootstrap.ts` | In memory only; no IndexedDB, no `<input type=file>`, no `getUserMedia` anywhere in `client/src` |
| Offline outbox and sync | `runtime/outbox.ts`, `syncEngine.ts` (upload → seal → signed package), `server/deviceRouter.ts` `receivePackage`/`verifySeal` (server recomputes SHA-256) | Built |
| Immutable original | `evidenceRecords` + `evidenceSeals` + `evidenceVersions`; re-seal refused, `amend` creates versions | Built |
| Upload endpoint | `fieldRoute.evidence.upload` (`server/routers.ts:578`): base64, 15 MB, idempotent `clientCaptureRef` | Built, **with gaps (§4)** |
| Storage | `server/storage.ts`: Forge-presigned S3, signed short-lived reads, key validation (`_core/storageKey.ts`) | Built |
| Post-scan review | `server/_core/scanReview.ts`, `scanAutoLink.ts`, `documentGuidance.ts`, exposed as `paperwork.reviewScan` (`server/paperworkRouter.ts`) | Built |
| Extraction policy (D2/D3 later) | `_core/documentExtraction.ts` (sensitive/ask/review/auto_file gates), `documentFingerprint.ts`, tables `documentExtractions`, `documentFingerprints` | Built; OCR is assumed to happen on the device |
| PDF output (D4 later) | `_core/ticketPdf.ts`: hand-written, deterministic PDF 1.4 | Built; no PDF library in the tree on purpose |
| Signatures (D5 later) | `signatureAudits`, `fieldTicketSignatures`, `deviceSignature.ts` (P-256), portal `SignOffScreen.tsx`, `docs/sign-attest/` | Partial; D5 must build on these |
| Durable jobs | `domainEventOutbox` + `drainWorker.ts` (5 attempts, jittered backoff, dead letter), `pnpm worker` | Built |
| Auth and tenancy | `roleProcedure("<router>.<proc>")` → `recordsAuthorization.ts` permission map; org from session (`resolveActingScope`); cross-tenant answers `NOT_FOUND`; CI fails on unmapped procedures (`procedureAuthorization.test.ts`, `procedureCensus.test.ts`) | Built, enforced |

## 3. What D1 actually has to add

1. **A capture/import screen**: the first UI consumer of `scanSession`, mounted in the existing field/records shell. It takes a camera photo or file pick (`<input type=file accept capture>`) and a PDF import, then gives page order, reorder and delete, a quality verdict per page, and manual four-corner adjustment.
2. **Browser page geometry**: corner detection, perspective warp, rotation, crop and enhancement for browser and desktop, where ML Kit is not available. On a device with ML Kit, its corners are used and stay adjustable.
3. **Server-side file validation**: magic bytes, an allow-list, page-count, dimension and decompression-bomb limits, and SHA-256 at arrival.
4. **A derivative model**: enhanced page images stored apart from the original and linked to it by original hash plus recorded transform parameters, so every derivative can be reproduced.
5. **Processing states and retry** on the existing outbox and drain worker.

## 4. Security findings in existing code (in scope for D1)

| # | Finding | Where | Proposed fix |
|---|---|---|---|
| S1 | Client `mimeType` is trusted and stored as the object's Content-Type. No magic-byte check, so `evil.html` renamed `.jpg` is stored as `image/jpeg` (or the reverse, served as HTML from a signed URL) | `routers.ts:584,615` | Sniff the signature, allow only JPEG/PNG/WebP/HEIC/PDF, store the **detected** type, refuse a mismatch |
| S2 | No SHA-256 when the file arrives; a hash only appears at seal time | `routers.ts:597–633` | Hash on receipt and store it with the record |
| S3 | Object key is prefixed by user id, not organization | `routers.ts:613` | New document keys prefixed by tenant; existing keys left alone |
| S4 | No PDF page-count or image-dimension limits; a 15 MB PNG can decode to gigapixels | — | Read dimensions from the header before any decode; cap pixels and pages |

S1 changes behaviour on an existing procedure, so I propose fixing it inside D1 behind a shared validator, with a test for every existing caller. Say if you would rather ship it separately.

## 5. Dependency assessment

The tree has deliberately avoided image and PDF libraries. Options:

| Need | Option | Recommendation |
|---|---|---|
| Edge detection and warp in the browser | OpenCV.js (~8 MB wasm), jscanify (wraps OpenCV.js), **or a small hand-written detector** (grayscale → Sobel → largest quadrilateral → 3×3 homography) in plain TypeScript on a canvas | **Hand-written, ~400 lines**, pure functions testable under Node with synthetic pixel buffers. Keeps the bundle small and the math auditable. Lower accuracy than OpenCV is acceptable because the corners are always user-adjustable and ML Kit covers devices. OpenCV.js stays behind the same interface as a later swap |
| Server image metadata | `sharp` (native libvips) | **Not in D1.** The server only needs header parsing for dimensions; enhancement runs on the client, and the server stores the derivative with its parameters. Revisit for server-side OCR in D2 |
| PDF import (page count, render) | `pdfjs-dist` (client) | **Add `pdfjs-dist`** for rendering pages to images on the client and counting pages. The server checks the `%PDF-` header and `/Type /Page` count with a bounded parser, and refuses encrypted PDFs or PDFs with JavaScript |
| Native scanner | `@capacitor-mlkit/document-scanner` | Out of scope; there is no native shell in this repo. The stub contract stays |

Net new runtime dependency: **`pdfjs-dist` only.** It is pinned and its licence checked (Apache-2.0).

## 6. Proposed file-level plan

Server:
- `server/_core/fileSignature.ts` + `.test.ts`: magic-byte sniffing, allow-list, header dimension readers (JPEG SOF, PNG IHDR, WebP), bounded PDF inspection (page count, encryption and JavaScript refusal)
- `server/_core/documentCapture.ts` + `.test.ts`: pure state machine (`received → validating → ready_for_review | failed`, retry counts) and derivative-parameter validation (corners, rotation, enhancement)
- `server/documentCaptureRouter.ts`: `documentCapture.create`, `.addPage` (original), `.addDerivative`, `.reorder`, `.get`, `.list`, `.retry`, all `roleProcedure` and tenant-scoped
- `server/_core/recordsAuthorization.ts`: new procedure→permission entries (reuse `evidence.upload` / `evidence.list` grants where they fit)
- `server/routers.ts`: mount `documentCapture`; route `evidence.upload` through `fileSignature` (S1/S2)
- `drizzle/NNNN_document_capture.sql` + `schema.ts`: `documentCaptures` (tenantId, state, kind, pageCount), `documentCapturePages` (captureId, ordinal, originalEvidenceId, originalSha256, detectedMime, width, height), `documentPageDerivatives` (pageId, sha256, storageKey, transform JSON, quality verdict). Slot chosen per `LEASEOS_MIGRATION_POLICY.md` across all remote branches (currently ≥0254)
- `server/documentCapture.db.test.ts`: cross-tenant `NOT_FOUND`, unauthorized role, page order, original immutability, retry; added to `REQUIRED_SUITES`

Client:
- `client/src/runtime/pageGeometry.ts` + test: Sobel edges, quadrilateral finder, homography, warp, rotation, auto-contrast and shadow flattening, all on `ImageData`-shaped buffers
- `client/src/runtime/adapters/browserScanner.ts`: a `DocumentScanner` built on file input, canvas and `pageGeometry`, so `scanSession` runs unchanged in the browser
- `client/src/records/capture/DocumentCapture.tsx` + `CornerEditor.tsx` (+ `.dom.test.tsx`): multi-page capture, reorder, keyboard-operable corner handles (arrow keys move the focused corner), quality advice, state and retry, axe check
- Route registered in the existing shell next to `/records`

Docs: `LEASEOS_D1_DOCUMENT_CAPTURE.md` checkpoint report; regenerate `LEASEOS_CURRENT_STATE.md` and `PROCEDURE_AUTHORIZATION_INVENTORY.md` with their scripts.

## 7. Test plan

The fixtures are **generated in code**: synthetic pages drawn into pixel buffers (a white page with text bars on a dark background), then flat, rotated 90°/7°, perspective-skewed, darkened (low light), gradient-shadowed and partially occluded. No real documents are used.

| Area | Tests |
|---|---|
| Geometry | Corners found within N px on flat, skewed and rotated pages; low light, shadow and occlusion either succeed or report low edge confidence; failed detection returns `null` plus full-frame default corners for manual adjustment, never a guess presented as a detection |
| Manual correction | Corners entered by the user override detection; invalid quadrilaterals (self-intersecting, off-image, zero area) are refused |
| File validation | Empty file; oversized file; renamed `.html`/`.svg`/`.exe` refused; truncated JPEG/PNG; corrupt, encrypted or JavaScript-bearing PDF; page count over the limit; pixel-bomb header |
| Persistence (DB) | Original bytes and hash unchanged after derivatives are added; page order kept and reordered; cross-tenant read, write and retry return `NOT_FOUND`; a role without the permission gets `FORBIDDEN`; retry after an interrupted `validating` state; idempotent re-upload |
| UI (jsdom) | Page add/reorder/delete, keyboard corner movement, error and retry messages, axe with no violations |
| Regression | Full `pnpm check` + `pnpm test`, compared against the 65 environmental failures above |

## 8. Out of scope for D1

OCR engine choice, extraction, autofill, e-signatures and native Capacitor bindings. D1 leaves the hooks that `scanSession`/`documentExtraction` already define and does not implement them.

## 9. Decisions needed before implementation

1. Approve the hand-written edge detector, with OpenCV.js deferred behind the same interface.
2. Approve `pdfjs-dist` as the single new dependency.
3. Fix S1–S4 on the existing `evidence.upload` inside D1, or as a separate PR first.
4. Is a MariaDB available for the `*.db.test.ts` runs, or does CI count as the evidence for those?
