# Sign & Attest — implementation record

One record for the implementation checkpoints of `docs/sign-attest/SIGN_ATTEST_DESIGN.md`. Each section
names the SHA it was built on, the migrations it added, what it reused, what it tested, and what it
deliberately left out. Counts are read from the gate output, not written by hand.

Starting point: `main` = `c3f088b` (release `v23.30`, migration head `0209`); branch
`claude/leaseos-sign-attest-design-5993ar`, design commit `de481c2` (written against `6f52b57`).

**Baseline moved between design and build.** 328 commits landed on `main` in the week between: Document
Control A–C (`documentDefinitions`, the origin-aware register, `numberBlocks`/`numberAllocations`,
`documentControlEvents`), the mobile scanner (#78), SPINE item 2 (one signed-scope statement per
field-ticket signature; `openShifts` wired), the tenant-isolation security PRs, Live Assist LA-1a. The
design's survey remains correct in substance; three things changed in detail: the migration slots
(`0182`–`0184` → `0214`–`0216`), Document Control's events table and numbering ledger are now on `main`
(the design's "branch only" notes are history), and `fieldTicketSignatures` carries SPINE item 2's
single scope statement. Nothing in the entity model needed to change.

---

## Checkpoint SA1 — the drawn signature exists, is bound to a hash, and cannot be edited (0214–0216)

**Built on** `main` `c3f088b`, merged into the branch at `9e6b90c`.

**What it adds.** Seven tables (design §3): a signing revision that names a document revision and fixes
its fingerprint; fields in page fractions; signers by account, portal identity or witnessed name; one
session per act of signing with the authentication that proved it; marks bound by a payload hash to the
revision hash whatever the method; receipt artifacts; and a hash-chained, sequence-locked, append-only
event trail. Three guards: events may not be updated or deleted; a finalized revision may change only
to `superseded` and learn its successor. A persistent generated `finalizedKey` with a unique index makes
two finalized revisions of one instance collide in the database.

**What it reused.** `evidenceSeal.sha256`; `deviceSignature.canonical` (now exported as
`canonicalAttestPayload`) for everything a device signs; `checkSignatureAttestation` and `fieldDevices`
for device proof; `resolveActingScope` and the NULL-org rule for tenancy; `roleProcedure` /
`externalProcedure` with new permissions in the existing union, SENSITIVE and UNIVERSAL lists; the
domain-event outbox (`buildOutboxRow` into `domainEventOutbox` in the same transaction); the evidence
vault's relationship enum for stroke and render files; `auditPackage.canonicalJson` for the receipt; the
closeout router's own transaction as the producer boundary.

**Producer.** `closeoutRouter.recordSignature` writes the R1 revision first, opens a signing revision on
its `snapshotHash`, assigns the consultant (a portal identity, or a witnessed name), runs the one session,
and stores `attestSessionRef` on the signature row — all in one transaction with the signature and the
ticket's state. The closeout methods map honestly: `portal_link` → an acknowledgement under the portal
identity; `paper_scan` → a paper-scan mark naming the vault record; `drawn`/`pin`/`device_auth` → an
acknowledgement **witnessed** by the authenticated driver, because SA1 has no pad and records no drawing
it does not have. A `drawn` mark in Sign & Attest requires a sealed stroke record; the first one arrives
with SA2.

**What it tested** (`server/attest.db.test.ts`, `server/_core/attest/*.test.ts`, additions to
`siteCloseout.test.ts`): tenant isolation and cross-organization refusal (NOT_FOUND on view, open,
finalize, void, list); signer impersonation by another driver and by the office (rejected-session rows
with `WRONG_SIGNER`, field still pending); revision mismatch; a drawn mark without strokes; the payload
hash recomputed from the rows; a second completion refused; idempotent resubmission by `sessionRef`;
seven initials, a signature and an approval across three roles with an optional comment left pending;
finalize naming the missing field; concurrent finalization yielding one artifact; the proof's seven
acknowledged lines; export authorization and the receipt's contents; chain and receipt verification;
database refusal of edits to the finalized row and of edits or deletes to events; void and supersede
rules including the two-person rule and "nothing changed"; device attestation in both directions with a
real P-256 key and a tampered signature; the portal identity signing its own field and refused on
another identity's; the closeout producer's pointer. Pure suites cover the state machine, the binding
rules per subject type, the event chain (edited, removed, relinked), receipt determinism, the client
canonicalizer equivalence, and finger/stylus/mouse stroke serialization.

**Gate** (`scripts/ci-gate.sh`, run locally against MariaDB 10.11 on the pinned Node 22.23.3, 2026-10-01,
commit `d7316f5` plus the test fix in the follow-up commit): 189 migrations apply from an empty database;
table parity 436/436; `tsc --noEmit` clean; test-file type errors 0 (pinned ceiling 0); procedure census
clean; 443 test files / 6708 tests — 441 files green on the first full run, the two red ones being this
checkpoint's own `attest.db.test.ts` (an assertion that assumed which of two concurrent finalizers won;
now asserted against the row) and `commercialOffice.db.test.ts` P7.8 "reproducible manifest hash", which
touches nothing SA1 changed, passed on the two earlier full runs and on its re-run, and is a
pre-existing reproducibility flake; both green on re-run. Counts in `LEASEOS_CURRENT_STATE.md` are
regenerated: 436 tables, 189 migrations, 717 role-authorized procedures, 40 portal procedures, 382
permissions (148 sensitive, 15 universal).

**Deliberately not in SA1.** See `SA1_OWNER_RULING.md`. In addition: the receipt is held on the artifact
row (canonical JSON, hashed) rather than in object storage, because storage is unconfigured in the gate
and the receipt is self-verifying by hash; the register row for a signed artifact waits for the PDF
artifact (SA3) and a Document Control definition for it; `evidenceAccessEvents` are not written for
receipt exports because a receipt has no evidence record yet — the export is an `artifact_exported` event
on the chain instead.

---

## Checkpoint SA2 — the finger / stylus pad, and the session signed where there is no signal (no migration)

**Built on** `main` `240b2dd` (SA1 merged as #104 at `e1d8fd5`; #108 after it). Owner ruling:
`docs/sign-attest/SA2_OWNER_RULING.md`.

**What it adds.** One stroke engine shared by the pad, the device and the server
(`shared/attestStrokes.ts`): normalisation (samples closer than 0.5 px coalesce; coordinates never
rounded), a deterministic SVG renderer (Catmull-Rom → cubic Béziers, width from pressure when a pen
reported it, fixed number formatting, no raster) and PDF path operators for SA3. The pad
(`client/src/attest/SignaturePad.tsx` over `strokeCapture.ts`): Pointer Events with coalesced samples,
`pointerType` recorded as the input kind, pressure only from a pen, a captured pointer clamped into the
canvas, one kind of pointer per mark (a field's stroke document — not per signing document), undo,
clear; it draws into an SVG through the sealed render's own path generator, so a finished stroke on
screen has the sealed render's geometry (see "Closure review" below for exactly what is and is not
byte-identical). The signing screen (`AttestSigningScreen.tsx`): one signer's pending
fields, a pad per drawn field, typed name, checkbox, approval, comment, the server's date; the consent
sentence beside the revision's fingerprint; Sign only when every required field is marked; decline with
a reason. The device runtime: `LocalSignableRevision` and `LocalAttestSession` on the `LocalStore`
(memory adapter and the test stores), `AttestSigning` (a drawn mark is two `signature` captures in the
encrypted vault — the stroke document and its render, both hashed — and the device key signs the
session at completion over exactly the object the server hashes), and the sync engine's second step: a
session is sent only after its mark files are on the server, as an envelope signed again at send time
with a fresh nonce, and the answer is a code the device acts on (a replay settles; a wrong clock holds
the queue with the instruction; everything else is retained as failed with the office's reason). The
server: `attest.submitSession` (`server/_core/attest/attestOffline.ts`) — exact-wire shape, device
admission (enrolled by the active organization, bound to the caller, active, keyed), envelope freshness
by the device's clock with the skew recorded, envelope signature, nonce, the inner signature with
whatever key the device held at completion and no ten-minute rule, then the sealed stroke bytes
re-parsed, re-assessed and re-rendered against the declared hashes, then SA1's service. Events written
from an offline session carry `clockSource = device`; the session row carries `deviceClockAt`,
`clockSkewMs`, `capturedOffline`. `preDepartureCache` lists a `signable_document` as needed on site.

**What it reused.** SA1's service unchanged in its rules (`submitSessionInTx` gained three recorded
facts and `recordRejectedSession` was lifted out of it); `sessionPayloadBytes` now canonicalises the
shared `sessionSigningObject`, so the device and the server build one object; `signatureFreshness`,
`verifyP256PackageSignature`, `deviceKeyEvents` for a key rotated between capture and sync,
`deviceSyncNonces` for the nonce; the evidence upload → seal → signed-package pipeline for the mark
files exactly as for a photograph (`clientCaptureRef` idempotency included); the universal
`attest.sign_own` for the envelope, with `attest.witness` checked in the handler for a witnessed
session; `handleSyncRefusal`'s shape for the device-facing handling.

**What it tested.** `server/attestOffline.db.test.ts`, through the router with the memory runtime: a
driver signs a field ticket offline (strokes, a typed name, the server's date), the marks sync first and
the session after in one pass, the rows name the device, the method, the skew and the device's time, the
mark names its sealed strokes and render, events say `device`, the office's view and `attest.verify`
agree, finalize and the receipt carry it; a duplicate sync answers `already_recorded` with no second row,
and the very same bytes replayed answer the same; two devices signing one field — first completes it,
second is a `FIELD_ALREADY_COMPLETED` row with both marks kept; voided while offline; the device revoked
between its marks' arrival and its session's (`DEVICE_NOT_ACTIVE`, no session row, the device stops);
a connection dropped before the envelope (back to queued), then a clock two days wrong
(`CLOCK_SKEW_TOO_LARGE`, held as queued with "stop and prompt", no row), then the fixed clock sending
the same session; a consultant's drawing witnessed on the driver's tablet; a mechanic refused
`AUTH_METHOD_INSUFFICIENT` as a row; a device that edits its session after signing it
(`SIGNATURE_INVALID`); a vault whose stored strokes are not the sealed ones (`MARK_HASH_MISMATCH`, field
still pending). `server/_core/attest/attestStrokes.test.ts`: normalisation, render determinism across key
order and across finger/pen, pressure runs, the dot, number formatting, PDF operators with y flipped, the
bytes check in every refusing shape, the pad's state (pen with pressure, finger without, unknown pointer,
mixing refused, clamping, undo, clear, byte-stable round trip), and a handling for every refusal code.
`client/src/attest/SignaturePad.dom.test.tsx`: synthetic pointer events for a pen, a finger and a mouse;
the words a signer reads; undo, clear and a cancelled stroke; the signing screen's gating of Sign on
required marks and consent, the marks it hands over, the decline that needs a reason, the non-signer
refused. `preDepartureCache.test.ts` gained the on-site item. Pins moved by one: 759 operational
procedures, 833 cross-layer paths, 402 in the inventory.

**Gate** (`scripts/ci-gate.sh`, run locally against MariaDB 10.11 on the pinned Node 22.23.3, 2026-10-01,
commit `dbd1810`): 194 migrations apply from an empty database (none new); table parity 451/451;
`tsc --noEmit` clean on both configs; procedure census clean; 464 test files / 6965 tests — 461 files
green, three red: `a11yCoverage` (the two new components had jsdom suites but were not yet run through
the axe rules — five surfaces added to `client/src/a11y/a11y.dom.test.tsx` in the follow-up commit, 177
cases green), `registerClaims` (the register said `preDepartureCache.test.ts` had 11 cases; it has 12 —
the register row now says so), and `documentValidityCanonical`'s census, which asserts that
`_core/openShifts.ts` does not import `./documentValidity` and fails identically on `main` at
`e1d8fd5` before any SA2 change (the import arrived with #59's merge of `main`); SA2 touches neither
file. Counts in `LEASEOS_CURRENT_STATE.md` are regenerated: 779 role-authorized procedures, 464 test
files.

**Deliberately not in SA2.** See `SA2_OWNER_RULING.md`. In addition: envelope-level refusals (device,
clock, key, nonce) are answered with codes and not written as session rows, because the handling asks
the device to fix itself and send the same session again, and a rejected row under that `sessionRef`
would refuse the retry — they remain visible in the authorization trail the gate writes; the server
re-reads stroke bytes only on the offline path, where the bytes arrived through the vault pipeline
(SA1's online `attest.sign` still checks the seal hash alone); a replaced drawn mark's vault files are
deleted and its capture rows stay as drafts that were never queued; the pad records no keyboard input
(a signer who cannot draw uses the typed-name or acknowledgement field the screen offers).

### SA2 closure (2026-10-04) — frozen at `463c1d3`

SA2 was not frozen when it was first pushed (`29810ab`): the confirmation gate was still running, and
the record above claimed a full gate when the canonical gate (`set -euo pipefail`) had stopped at the
test suite, so fixture isolation, the production build, the production-only boot, the portal and
machine pins and the current-state check had never run. This section is the closure, with evidence.

**What was verified first, unchanged.** The canonical gate on `29810ab` (`bash scripts/ci-gate.sh`,
pinned Node 22.23.3, MariaDB 10.11) exited 1: 464 files (462 passed, 2 failed), 6980 tests (6975
passed, 2 failed, 3 skipped) — not "one remaining failure" as first reported. The steps the gate skipped
were then run by hand on the same tree, all green: fixture isolation verified, production build,
production-only boot (`/healthz`, `/readyz`, SPA, tRPC, clean SIGTERM for server and worker), 40
externally-gated portal procedures with no role procedure in the portal, 2 integration procedures with
no role or external procedure inbound, current-state current. Both failures were proved pre-existing
by running them in an isolated worktree of SA2's untouched base `240b2dd`, where they fail with the
same assertion: `calendarFixtures` (a clock-driven warning about `server/cash.test.ts`'s 2026-10-10
fixture) and `documentValidityCanonical`'s census (`_core/openShifts.ts` imports `./documentValidity`).
Neither file is touched by SA2. Current `main` (`d41407f`) passes both: fixed upstream.

**Closure review** (the owner's concerns A–H, each verified from the code; red-before-green where a
defect was found):

| | Concern | Finding | Action |
|---|---|---|---|
| A | Nonce / replay persistence | Nonces live in `deviceSyncNonces` (unique per device) and sessions in `attestSigningSessions` (unique `sessionRef`): nothing is held in memory, so a restart replays nothing. **Defect:** a spent nonce with no session recorded answered `REPLAY`, which the device settles — a request interrupted between the nonce insert and the session commit, redelivered byte-for-byte, was marked synchronized with nothing stored. Proven red on the pre-fix code. Envelope freshness is judged by the device's own clock (the 0142 rule) and so bounds replay only at the 24-hour skew limit; the replay guard is the persisted nonce plus `sessionRef`, and the record says so. | New answer `IN_FLIGHT` with a `retry` handling: the device keeps the session queued and resends with a fresh nonce, idempotent on `sessionRef`. Tests: an interrupted request (nonce persisted, no session) and a concurrent doubled delivery — one session, one mark, at most one `accepted`. |
| B | Byte-identical replay | A resend (fresh nonce) and an exact replay (spent nonce) both reconcile to the recorded session through the service's `sessionRef` lookup or `recorded()`; neither writes. | Coverage added: event count unchanged, payload hashes identical, the idempotent answer names the same marks; after finalization a late resend and an exact replay leave the receipt, chain head and artifacts unchanged and finalize stays `alreadyFinalized`. |
| C | Offline revision conflict | The session names its revision; the server never looks for another. A voided revision was covered; a superseded one was not. | Coverage added: revision A downloaded, the scan amended and A superseded by B, A signed offline → `DOCUMENT_SUPERSEDED` as a row; B's field pending with no mark; A's pending field voided. |
| D | Authority after capture | The design answers it (§6.5 races 7–8): **submit-time authority**. Device status, the envelope key, signer state and assignment, membership and the document's state are judged when the session arrives; capture-time facts (the device's claimed time, skew, capture-authorization claim) are recorded, never obeyed. The one deliberate hybrid is the completion-time signature's key: any key the device held, because a tablet that completes offline and rotates on reconnect is legitimate. **Defect:** the envelope (signed at send time) accepted any key the device ever held, so rotation retired nothing for signatures; the sync protocol's own rule (`admitPackage`: current key, or retired inside 72 h, never compromised) was not applied. Proven red: an envelope signed with a key retired four days earlier was accepted. | Envelope key held to `admitPackage`; inner key may be any key the device held, never a compromised one. Coverage added: rotation on reconnect accepted (row names the completion-time key); an envelope key retired beyond the grace window refused, not a row; a signer who declined from another device refused as a row; a membership ended between marks and session refused by the gate at submit, nothing recorded, the device keeps the session. Revoked device was already covered. Signer reassignment has no API in SA1 (assigned fields refuse reassignment); a changed assignment arrives as a superseding revision, covered under C. |
| E | Renderer equivalence | `renderStrokeSvg` produces the sealed render on the device, and the server recomputes it from the sealed stroke bytes byte-for-byte (verified at submit, against the declared hash and the stored render's bytes). The pad's preview used the same path generator over the **un-normalised** samples, so a finished stroke could differ from the sealed one by coalesced jitter, and the preview's file (React SVG, baseline guide, layout scaling) is not the sealed file. "The preview is the evidence" overstated it. | Preview now draws the normalised strokes: a finished stroke's path data equals the sealed render's, tested path for path. Wording corrected in `SignaturePad.tsx`, the SA2 ruling and this record: identical geometry, not identical bytes. The final stored render is the device's sealed file, accepted only if it equals the server's recomputation. |
| F | Pointer-kind scope | The rule is per mark — one `StrokeCapture` per pad, one pad per field — not per signing document; the record's "per document" was misleading. | Wording corrected. DOM test: a pen on the signature and a finger on the initials, both accepted, each recording its own input kind. |
| G | Pressure | Recorded only for `pointerType === "pen"`; finger and mouse are null and render at constant width; nothing is derived from pressure but line width; no biometrics. **Gap:** a pen without a sensor reports the Pointer Events default (0.5 pressed) on every sample, which was recorded as pressure. | Such a document now records no pressure (`pressureAvailable: false`, all null). Tested; touch signatures were and remain fully usable. |
| H | Sensitive data | No SA2 module logs; tRPC is mounted without an error logger; analytics only injects a page script; refusal messages carry refs, codes and key-fingerprint prefixes, never strokes; event details and outbox payloads carry hashes and refs; strokes and renders live only in the evidence vault. Typed names are stored on the mark because they are the mark. | None needed. |

**A failure SA2 caused on current main, repaired.** Merging `main` (`d41407f`, 283 commits; merge
`1f8ba48`) brought SPINE item 3's rule that every client `Outbox` saving drafts is built with a capture
gate (`server/spineItem3Structure.test.ts`); SA2's `AttestSigning` built one without it. The gate on
`1f8ba48` exited 1 on that single test (513 files, 7799 tests). Repaired in `463c1d3`: a required
`CaptureGate`, no ungated construction; a device without the vault is refused at the first mark
(`NotOnDeviceError`), tested.

**Final gate, `463c1d3`** (`bash scripts/ci-gate.sh`, 2026-10-04): version truth Node 22.23.3 / pnpm
10.4.1; reserved slots 0016/0017; 212 migrations from an empty database, table parity OK (490 tables), 0170 backfill
verified; `tsc` clean, test-file type errors 0 (ceiling 0); procedure census clean (926 role, 40
external, 2 integration, 4 session); test suite 513 files (512 passed, 1 failed), 7800 tests (7796
passed, 1 failed, 3 skipped). Steps 6b–8 run by hand on the same tree: fixture isolation verified,
production build, production-only boot, portal and machine pins, current-state current.

**The one exception, baseline-equivalent:** `server/integrationGateway.test.ts` › "subscribes a
webhook … and goes dead" reads the **last** delivered webhook as its own event, but dispatch delivers
every outbox event matching `test.*`, including `test.event` rows other suites leave in the shared
database (`outboxLease.test.ts`, the two `webhook*.db.test.ts`). Whether it passes depends on vitest's
file order: it passed on `1f8ba48` (where `outboxLease` ran after it) and failed on `463c1d3` (before
it). Reproduced on clean `main` `d41407f` in an isolated worktree against the same database: fails the
same way. SA2's commits touch none of these files. Proposed one-line fix for main's owners, not made
here: select the delivery whose body carries the test's own `eventId` instead of `seen[seen.length - 1]`.

**SA2 as frozen.** Files: `shared/attest.ts` (offline session and envelope vocabularies, refusal
handling incl. `IN_FLIGHT`), `shared/attestStrokes.ts`, `client/src/attest/{SignaturePad.tsx,
strokeCapture.ts, AttestSigningScreen.tsx}`, `client/src/runtime/{attestSession.ts, contracts.ts,
syncEngine.ts, adapters/memory.ts}`, `server/_core/attest/{attestOffline.ts, attestStrokes.ts}`,
`server/attestRouter.ts` (`attest.submitSession`), `server/_core/attest/attestService.ts` (offline facts,
`recordRejectedSession`), `server/_core/attest/attestPayload.ts`, `server/_core/preDepartureCache.ts`.
Migrations: **none**. Tests: `server/attestOffline.db.test.ts` (7), `server/_core/attest/attestStrokes.test.ts`
(12), `client/src/attest/SignaturePad.dom.test.tsx` (7), five accessibility surfaces, the pre-departure
case. Known limitations: envelope-level refusals (device, clock, key, nonce) are codes, not session rows,
by design; the online `attest.sign` checks a drawn mark's seal hash but does not re-render it (the
offline path does); a stroke document keeps per-point time offsets (the SA1 format) though the renderer
uses only pressure; the native shell is still not exercised (memory adapters, as for the rest of the
field runtime). Deferred, per the SA2 ruling: the field-placement editor and staff review (assigned to
SA3 by its ruling), offline decline (unassigned), templates and PDF (SA3), saved marks (SA4).

---

## Checkpoint SA3 — a document prepared with positioned fields, signed, and finalized into a deterministic signed PDF (0258–0259)

**Built on** the SA2-frozen branch (`8f5f91d`, `main` `d41407f` merged in). Owner ruling:
`docs/sign-attest/SA3_OWNER_RULING.md`. Migration slots re-scanned at commit time against `main`
`251f7586` and every remote ref (`0242`–`0244` are other branches'; nothing claimed `0245`+), so SA3 was built
as `0245`–`0246`. While it was unmerged, `main` took `0245` (Client Services Portal) and `0247` (billing) and open
branches took `0246`, `0248`, `0249` and `0254`–`0257`, and `main` took `0250`–`0253`; on merging `main` `8a500c1`
(2026-10-08) SA3 moved, unchanged, to **`0258`–`0259`**, the first slots free on `main` and every remote ref. Two earlier
choices never reached the remote: `0249`–`0250` from a scan that was stale (the owner stopped it), and `0255`–`0256`,
taken by other branches while the gate ran and caught by the pre-push rescan. The SHAs below (`b2aca98`) carry the old file names.

**Authority reconciled.** The plan's SA3 (templates, layouts, PDF) and the design's §3.8, §5 and D-02,
against what `main` actually has:

| Requirement | Existing design says | Repo currently has | SA3 action |
|---|---|---|---|
| Templates | Layout keyed by DC `documentTemplateRevisions.revisionRef`, held as a string "so the checkpoint compiles before DC merges" | No template revision table on `main` (DC A–C only: definitions, register, numbering) | Layout on the string `templateRevisionRef`, no foreign key, no substitute table |
| Field placement / editor | Plan put the editor in SA2; SA2's ruling deferred it unassigned | Fields placed only by API (SA1) | `attestFieldLayouts` + `FieldPlacementEditor.tsx`; `attest.open` with `layoutRef` copies a released layout |
| PDF | Extend the hand renderer (D-02); JPEG pages by `/DCTDecode`; vector marks; renderer stamped; deterministic | `ticketPdf.ts` (field ticket's own output), `attestStrokes.toPdfPathOps` (SA2) | New `attestPdf.ts` in the same dependency-free style; `ticketPdf.ts` untouched |
| Overlay onto imported PDFs | `pdf-lib` later, with DC2 | No PDF parser | Refused by design: a PDF or PNG subject gets the certificate only, which says so |
| Artifact storage | `finalized_pdf` artifact; register row through `commercialDocumentDeliveries` | `attestArtifacts` (SA1) with `storageKey`, `rendererKey/Version`, `registerDocumentId`, `evidenceRecordId`; `storagePut/Read` | PDF stored content-addressed; artifact row written in the finalization transaction; register row and vault filing deferred (no DC definition, no server-side vault path for generated files) |
| Staff review | Plan put it in SA2 | `attest.view`, `attest.verify` (SA1) | `AttestRevisionReview.tsx`: read-only; verify, finalize a completed revision, export with `attest.export` |
| Offline decline | Unassigned by SA2's ruling | Online decline only | Unchanged; still unassigned |
| Signing requests | `attest.signing_requested` → notification/task | Event emitted per signer since SA1; the workflow engine assigns tasks to roles only | Consumer deferred: needs a person-targeted task in the workflow domain |
| Rendering | Deterministic, renderer stamped | SA2's one stroke renderer | Marks drawn with `toPdfPathOps`; no dates or IDs except the finalization's own time and chain head, which are stored on the artifact |
| Scanner | Scan → sealed evidence → signing revision on its hash | Mobile scanner (#78) produces sealed evidence records | The signed scan's stored bytes must hash to `revisionHash` before a page is drawn; a page named by page geometry must hash to its seal |
| Billing | Sign & Attest owns the evidence; invoicing reads `attestProofFor` | `attestProofFor` (SA1) prefers a `finalized_pdf` artifact | No billing code; the proof now names the signed PDF's ref and hash |

Contradictions called out: the plan names `018x` for the migration and places the editor and the
review screen in SA2, both overtaken (slots `0258`–`0259`; the screens moved here by the ruling). The
plan says "extend `ticketPdf.ts`"; changing the field ticket's renderer would change that document's
bytes, so the approach is followed in a new module instead.

**What it adds.** `attestFieldLayouts` (`0258`): a versioned set of fields for one template revision,
`draft` → `released` → `retired`; one draft at a time; release fixes the fields and their hash
(`sha256` of the canonical field list); a new version supersedes the last for new documents only.
`0259` (trigger-only): a released layout's fields, hash, version and template never change and it is
never deleted (only a retirement may be recorded once); an artifact's content, hash, storage key and
renderer are never rewritten, the row is never deleted, and a filing pointer (`evidenceRecordId`,
`registerDocumentId`) may go from NULL to a value once. `attest.open` with `layoutRef` (exclusive with
`fields`) copies a released layout's fields into the new revision, each field naming its layout, and
the `fields_placed` event records the layout's ref, version and fields hash. `attest.finalize` now
renders the signed PDF from the rows and the sealed bytes, stores it, writes the `finalized_pdf`
artifact and an `artifact_generated` event, all inside the finalization transaction: a PDF that cannot
be produced or stored leaves the revision `completed` with no artifact and no finalization event.
`attest.verify` re-renders from the same rows with the time and chain head stored on the artifact and
compares the declared, re-rendered and stored hashes; tampering is reported, never repaired.
`attest.exportArtifact` writes the `artifact_exported` event first, then returns a short-lived signed
read. A second finalization returns the existing artifacts.

**The PDF.** Byte determinism is a contract and is tested: the same rows produce the same bytes. Pages
are the sealed JPEG scan embedded unchanged (`/DCTDecode`, its own dimensions; the stored bytes appear
verbatim in the PDF). Each completed field draws its mark in its box: strokes as vector paths, typed
names and comments as text that shrinks to fit before it would truncate, acknowledgements in words, a
blank optional field as "not signed (optional)", and "witnessed" on every witnessed or paper-scan mark
(D-05). A certificate page follows with the revision fingerprint, the finalization time, the chain
head, the signers and each mark's payload hash. Every drawn byte is checked first: a scan that no
longer hashes to the signed fingerprint, a page whose bytes do not match its seal, strokes that do not
hash to the mark's `strokeHash` or do not parse, or a rotated page each refuse finalization with a
named reason (`PRECONDITION_FAILED`).

**Authorization.** One new SENSITIVE permission, `attest.layout.manage` (office, management, safety),
for `layoutCreate`, `layoutUpdate`, `layoutRelease`, `layoutRetire`; `layoutList` and `layoutGet` under
`attest.read`; `exportArtifact` under `attest.export`. Seven `roleProcedure`s; no portal procedure.
Pins: 912 operational procedures, 990 cross-layer paths; the inventory's attest row regenerated.

**Offline.** Unchanged. A revision opened from a layout is an ordinary revision to the device; SA2's
envelope, nonce and authority rules apply as frozen. Offline sessions on a revision later finalized
render like any other marks.

**What it tested.** `server/attestSA3.db.test.ts` (3), through the router: layout versions, the one-draft
rule, canonical field order and hash, cross-organization refusal (get, list, release), release fixed in
the service and by the database (fields, status, delete), the same layout opening two independent
documents, signing one leaving the other pending, a second version that supersedes the first for new
documents while documents issued from the first keep every field, a retired layout refused; the
scanner path: a sealed JPEG, a released layout, seven witnessed initials, a witnessed drawn consultant
signature and a driver's own drawn signature; a storage failure rolling the finalization back; the
PDF containing the scan's bytes, the vector marks, the witnessed label, the fingerprint and the signers;
exactly-once finalization; the proof naming the PDF; verify by re-rendering; export refused to a driver
and to another organization, allowed to the office with one export event; placement and void refused
after finalization; the database refusing a rewritten hash, a moved storage key and a deletion, and
allowing one filing pointer; tampered stored bytes reported; a swapped scan and garbled strokes
refusing finalization; a PDF subject receiving the certificate alone and verifying.
`server/_core/attest/attestPdf.test.ts` (10): determinism and sensitivity to every signed input,
well-formedness (header, cross-reference offsets, catalog, page tree), the JPEG embedded unchanged,
marks in their fields, certificate-only output, pagination, text fitting, mark descriptions, JPEG
parsing and refusals, layout canonicalisation and validation.
`client/src/attest/AttestPrepareReview.dom.test.tsx` (8): drag and typed placement into fractions, a
stray tap refused, required toggling and removal, problems listed before saving, a released layout
read-only, finalize offered only on a completed revision, refusals shown with codes, a finalized
revision offering no edit, export only with permission, a failed verification offering no repair.
Five accessibility surfaces added. `server/attest.db.test.ts`: concurrent finalization yields one
receipt and one PDF; a superseded revision's PDF still verifies against its stored bytes.
`server/attestOffline.db.test.ts`: the offline suite's sealed fixtures now store their bytes, so its
finalizations render real PDFs. Covered by SA1/SA2 and unchanged: stale offline revision refusal
(`DOCUMENT_SUPERSEDED`), signer impersonation, void and supersede rules.

**Deliberately not in SA3.** See `SA3_OWNER_RULING.md`: Document Control template revisions and
rendering from them, overlay onto imported PDFs, the register row, filing into the evidence vault, the
`signing_requested` consumer, portal UI parity, offline decline, saved marks (SA4), billing
interpretation. Known limitations: a rotated scan page is refused rather than rotated; only baseline and
progressive greyscale or RGB JPEGs are embedded (CMYK and other frame types refuse with a rescan
instruction); text uses the standard Helvetica font, and any character outside printable ASCII is drawn
as "?" (the stored mark keeps the exact text, and the certificate's payload hash binds it); layouts are not yet bound to a real template table, so two
spellings of one template ref are two templates.

**Gate, `b2aca98`** (`bash scripts/ci-gate.sh`, 2026-10-04, run whole — every step, no manual
continuation): **PASS, exit 0.** Version truth Node 22.23.3 / pnpm 10.4.1; reserved slots 0016/0017
untouched; 214 migrations from an empty database, table parity OK (491 tables), 0170 backfill verified;
`tsc` clean, test-file type errors 0 (ceiling 0); procedure census clean (933 role, 40 external, 2
integration, 4 session; bare `protectedProcedure` 0, 13 ungated sites pinned); test suite 516 files
(516 passed), 7836 tests (7833 passed, 0 failed, 3 skipped); fixture isolation verified (4 files, 67
tests); production build; production-only boot (`/healthz`, `/readyz`, SPA, tRPC, clean SIGTERM for
server and worker); 40 portal and 2 machine procedures pinned; current-state current. No failure to
compare against `main`: the order-dependent `integrationGateway` case recorded at SA2's closure passed
in this run's file order, and remains main's to fix as proposed there.

*Correction to the SA2 closure above:* its final gate line first said "490 migrations"; 490 was the
table count, and 212 migrations applied.
