# Sign & Attest SA3 — the owner's instruction, and its limits

**Recorded 2026-10-04**, on branch `claude/leaseos-sign-attest-design-5993ar`, after SA2 was closed and
frozen on the same branch (see `checkpoints/SA_IMPLEMENTATION_RECORD.md`, "SA2 closure"), against
`main` `d41407f` merged in. Read `SA1_OWNER_RULING.md` and `SA2_OWNER_RULING.md` first; each later
checkpoint needs its own ruling, which is why this file exists.

## What the owner said

The owner's instruction of 2026-10-04 asked, after SA2 was closed with evidence, for "SA3 as the next
reviewable vertical slice": *"A LeaseOS document can be prepared with positioned Sign & Attest fields,
presented for signing using the SA2 signing surface, then finalized into a deterministic signed artifact
whose audit trail and fingerprint prove exactly what was signed."* It asked that SA3 follow the
existing design wherever the design assigns a capability elsewhere, prefer a narrow end-to-end slice
over a generic editor, use the existing PDF infrastructure, and not pull SA4's saved marks forward.

## What the existing authority says SA3 is

`SIGN_ATTEST_IMPLEMENTATION_PLAN.md`, Checkpoint SA3 — "templates, layouts, PDF": `attestFieldLayouts`
with a released-immutable trigger; opening from a template copies layout fields with `layoutRef`;
`ticketPdf`'s hand renderer extended with vector marks and JPEG page XObjects, renderer stamped,
deterministic bytes tested; overlay onto imported PDFs only if D-02 says yes; `attest.finalize` fills
the `finalized_pdf` artifact and a register row; outbox consequences; portal signing UI parity.

Decisions applied as the design recommended (recorded in `SA1_OWNER_RULING.md`): **D-02** — extend the
hand renderer now, no dependency; `pdf-lib` for overlay onto imported PDFs later, decided with Document
Control's DC2. **D-03** — field coordinates are page fractions. **D-05** — witnessed marks say so on the
row, the receipt and the PDF.

## What SA3 authorizes, exhaustively

- Migrations `0255` (`attestFieldLayouts`) and `0256` (trigger-only: a released layout is immutable and
  never deleted; an artifact's content is never rewritten and the row never deleted — the design's
  "finalized artifact" rule, which SA1 left to the service alone). Built as `0245`/`0246`; moved, unchanged,
  when `main` and open branches took `0245`–`0254` first.
- `server/_core/attest/attestLayouts.ts`: create (draft, versioned per template revision), update
  (draft only), release (fields and hash fixed), retire, list, get; `attest.open` with `layoutRef`
  copies a released layout's fields into the new revision, each field naming its layout.
- `server/_core/attest/attestPdf.ts` and `attestArtifact.ts`: the finalized signed PDF — sealed JPEG
  scan pages embedded unchanged with every mark drawn in its field, then a signature certificate;
  certificate only for subjects whose pages LeaseOS cannot render here. Every byte drawn is checked
  against the hash it was signed or sealed under. `attest.finalize` produces it inside the
  finalization transaction; `attest.verify` re-renders it and compares; `attest.exportArtifact`
  hands out a short-lived read with an `artifact_exported` event written first.
- Seven `roleProcedure`s: `attest.layoutCreate`, `layoutUpdate`, `layoutRelease`, `layoutRetire`
  (one new SENSITIVE permission, `attest.layout.manage`: office, management, safety),
  `layoutList`, `layoutGet` (under `attest.read`), `exportArtifact` (under `attest.export`).
- `client/src/attest/FieldPlacementEditor.tsx` (drag or type a field's box on a page) and
  `client/src/attest/AttestRevisionReview.tsx` (read-only staff review with verify, finalize a
  completed revision, export the signed PDF). The plan put both screens in SA2; the SA2 ruling
  deferred them without naming a checkpoint; this ruling assigns them here, because a layout cannot be
  prepared without the first and a finalized artifact cannot be inspected without the second.
- Tests, the inventory, the count pins, the register, the regenerated current-state document.

## What SA3 does NOT authorize, and why

- **Document Control template revisions.** The design keys a layout by a string `templateRevisionRef`
  "so the checkpoint compiles before DC merges"; DC's `documentTemplateRevisions` are not on `main`.
  SA3 builds the layout on the string and does not build, guess or substitute a template table.
- **Rendering a document from a template, and overlay onto imported PDFs** — DC2 and D-02's "later".
  A PDF or PNG scan gets the certificate only, said so on the certificate.
- **A register row for the signed artifact** (`commercialDocuments` / `commercialDocumentDeliveries`).
  It needs a Document Control definition for signed artifacts and DC's register intake; that is
  Document Control's to add. The artifact is referenced today through `attestArtifacts` and the proof
  contract (`attestProofFor`, which already prefers the `finalized_pdf`).
- **Filing the PDF into the evidence vault.** The artifact row carries `storageKey` and its hash; the
  `evidenceRecordId` pointer stays NULL until the vault has a server-side path for generated
  artifacts. The 0246 guard lets that pointer be added once, later, without rewriting the artifact.
- **The `attest.signing_requested` consumer.** The event is already emitted per signer (SA1). The
  workflow engine (`workflowEngine.ts`) assigns tasks to roles only; a signing request is addressed
  to one person, so the consumer waits for the engine to target a user — a change to the workflow
  domain, not to Sign & Attest.
- **Portal signing UI parity** (external identities signing with the pad) — the portal surface is
  its own slice; the portal procedures from SA1 are unchanged.
- **Offline decline.** The SA2 ruling excluded it and no checkpoint names it; it stays unassigned.
- **Saved signatures or initials and their adoption (SA4, D-06).** Nothing here stores a reusable
  mark or applies a mark on anyone's behalf.
- **Billing interpretation.** Sign & Attest owns the evidence of acknowledgement (the proof contract,
  the artifact, the hashes); billing owns what an acknowledgement means for an invoice.
