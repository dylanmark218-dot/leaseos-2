/**
 * Sign & Attest SA3 — the staff review of one signing revision.
 *
 * What an office person needs to answer "what exactly was signed, by whom, and does the record still
 * prove it": the document and its fingerprint, every signer and field, every session (refusals
 * included, with their codes), the event chain, the artifacts, and — on request — a verification run
 * that recomputes the chain, the receipt and the signed PDF.
 *
 * It is read-only by construction. It renders data from `attest.view` / `attest.verify` and offers at
 * most three acts the server decides: verify, finalize a completed revision, export the signed PDF.
 * There is no control here that edits a field, a mark or a finalized revision; a finalized revision
 * says so, and that a correction is a superseding revision.
 */
export type ReviewField = { fieldRef: string; fieldKey: string; fieldType: string; page: number; signerRef: string | null; required: boolean; state: string; mark: { markKind: string; inputKind: string; payloadHash: string; completedAt: Date | string } | null };
export type ReviewSigner = { signerRef: string; partyKind: string; displayName: string; company: string | null; signerRole: string; requiredAuth: string; state: string };
export type ReviewSession = { sessionRef: string; signerRef: string | null; authMethod: string; state: string; rejectionCode: string | null; capturedOffline: boolean; completedAt: Date | string | null };
export type ReviewEvent = { sequence: number; eventType: string; eventHash: string; occurredAt: Date | string };
export type ReviewArtifact = { artifactRef: string; kind: string; contentHash: string; rendererKey?: string | null; rendererVersion?: string | null };

export type AttestReviewData = {
  revision: { revisionRef: string; instanceRef: string; revision: number; subjectType: string; subjectRef: string; revisionHash: string; state: string; finalizedAt: Date | string | null; receiptHash: string | null; eventChainHead: string | null; voidReason: string | null; supersedesRevisionId: number | null; supersededByRevisionId: number | null };
  fields: ReviewField[];
  signers: ReviewSigner[];
  sessions: ReviewSession[];
  events: ReviewEvent[];
  artifacts: ReviewArtifact[];
};

export type AttestVerification = {
  verified: boolean;
  chain: { ok: true; length: number } | { ok: false; brokenAtSequence: number; reason: string };
  receipt: { matches: boolean } | null;
  pdf?: { matches: boolean; reason?: string | null } | null;
};

export type AttestRevisionReviewProps = {
  data: AttestReviewData;
  verification?: AttestVerification | null;
  canFinalize?: boolean;
  canExport?: boolean;
  busy?: boolean;
  onVerify?: () => void;
  onFinalize?: () => void;
  onExportPdf?: () => void;
};

const short = (h: string | null | undefined) => (h ? `${h.slice(0, 12)}…` : "—");
const when = (d: Date | string | null | undefined) => (d == null ? "—" : `${new Date(d).toISOString().slice(0, 16).replace("T", " ")} UTC`);
const STATE_WORDS: Record<string, string> = {
  open: "Open for signing", completed: "Every required field is signed — not yet finalized", finalized: "Finalized",
  voided: "Voided", superseded: "Superseded by a corrected revision",
};

export function AttestRevisionReview(props: AttestRevisionReviewProps) {
  const { revision: r } = props.data;
  const pdf = props.data.artifacts.find(a => a.kind === "finalized_pdf") ?? null;
  const signerName = (ref: string | null) => props.data.signers.find(s => s.signerRef === ref)?.displayName ?? "unassigned";
  const required = props.data.fields.filter(f => f.required);
  const done = required.filter(f => f.state === "completed").length;
  const v = props.verification;

  return (
    <section aria-labelledby="review-title" data-testid="attest-review">
      <h2 id="review-title">Signing revision {r.revisionRef}</h2>
      <dl>
        <dt>Document</dt><dd>{r.instanceRef}, revision {r.revision} ({r.subjectType} {r.subjectRef})</dd>
        <dt>State</dt><dd data-testid="review-state">{STATE_WORDS[r.state] ?? r.state}</dd>
        <dt>Fingerprint</dt><dd><code title={r.revisionHash}>{short(r.revisionHash)}</code></dd>
        <dt>Required fields signed</dt><dd data-testid="review-progress">{done} of {required.length}</dd>
        {r.finalizedAt ? <><dt>Finalized</dt><dd>{when(r.finalizedAt)} · receipt <code title={r.receiptHash ?? ""}>{short(r.receiptHash)}</code> · chain head <code title={r.eventChainHead ?? ""}>{short(r.eventChainHead)}</code></dd></> : null}
        {r.voidReason ? <><dt>Voided because</dt><dd>{r.voidReason}</dd></> : null}
      </dl>
      {r.state === "finalized" || r.state === "superseded" ? (
        <p role="note" data-testid="review-sealed">This revision is {r.state}. Nothing on it can be edited; a correction is a superseding revision, opened from the corrected document.</p>
      ) : null}

      <h3>Signers</h3>
      <table>
        <thead><tr><th scope="col">Signer</th><th scope="col">Role</th><th scope="col">Kind</th><th scope="col">Must authenticate by</th><th scope="col">State</th></tr></thead>
        <tbody>{props.data.signers.map(s => <tr key={s.signerRef}><th scope="row">{s.displayName}{s.company ? `, ${s.company}` : ""}</th><td>{s.signerRole}</td><td>{s.partyKind === "named_witnessed" ? "named, witnessed" : s.partyKind.replace("_", " ")}</td><td>{s.requiredAuth}</td><td>{s.state}</td></tr>)}</tbody>
      </table>

      <h3>Fields</h3>
      <table data-testid="review-fields">
        <thead><tr><th scope="col">Field</th><th scope="col">Type</th><th scope="col">Page</th><th scope="col">Signer</th><th scope="col">State</th><th scope="col">Mark</th></tr></thead>
        <tbody>{props.data.fields.map(f => (
          <tr key={f.fieldRef}>
            <th scope="row">{f.fieldKey}{f.required ? "" : " (optional)"}</th><td>{f.fieldType}</td><td>{f.page}</td><td>{signerName(f.signerRef)}</td><td>{f.state}</td>
            <td>{f.mark ? <>{f.mark.markKind} by {f.mark.inputKind}, {when(f.mark.completedAt)} · <code title={f.mark.payloadHash}>{short(f.mark.payloadHash)}</code></> : "—"}</td>
          </tr>
        ))}</tbody>
      </table>

      <h3>Sessions</h3>
      <table>
        <thead><tr><th scope="col">Session</th><th scope="col">Signer</th><th scope="col">Method</th><th scope="col">Outcome</th></tr></thead>
        <tbody>{props.data.sessions.map(s => (
          <tr key={s.sessionRef}><th scope="row"><code>{s.sessionRef}</code></th><td>{signerName(s.signerRef)}</td><td>{s.authMethod}{s.capturedOffline ? " · captured offline" : ""}</td>
            <td>{s.state === "rejected" ? `Refused: ${s.rejectionCode ?? "no code"}` : `${s.state} ${when(s.completedAt)}`}</td></tr>
        ))}</tbody>
      </table>

      <h3>Artifacts</h3>
      {props.data.artifacts.length ? (
        <ul>{props.data.artifacts.map(a => <li key={a.artifactRef}>{a.kind === "finalized_pdf" ? "Signed PDF" : a.kind === "audit_receipt" ? "Audit receipt" : a.kind} · <code title={a.contentHash}>{short(a.contentHash)}</code>{a.rendererKey ? ` · ${a.rendererKey}/${a.rendererVersion}` : ""}</li>)}</ul>
      ) : <p>None until the revision is finalized.</p>}

      <h3>Event trail</h3>
      <ol data-testid="review-events">{props.data.events.map(e => <li key={e.sequence}>{e.sequence}. {e.eventType} · {when(e.occurredAt)} · <code title={e.eventHash}>{short(e.eventHash)}</code></li>)}</ol>

      <h3>Verification</h3>
      {v ? (
        <ul data-testid="review-verification" aria-live="polite">
          <li>{v.chain.ok ? `Event chain recomputed: ${v.chain.length} events, unbroken.` : `Event chain broken at event ${v.chain.brokenAtSequence}: ${v.chain.reason}.`}</li>
          {v.receipt ? <li>{v.receipt.matches ? "Audit receipt recomputes to its recorded hash." : "Audit receipt does NOT match its recorded hash."}</li> : null}
          {v.pdf ? <li>{v.pdf.matches ? "Signed PDF re-rendered from the sealed record and matches the stored bytes." : `Signed PDF does NOT match: ${v.pdf.reason ?? "re-render or stored bytes differ"}.`}</li> : null}
          <li><strong>{v.verified ? "Verified." : "Not verified — report it; nothing is repaired automatically."}</strong></li>
        </ul>
      ) : <p>Not verified in this view yet.</p>}

      <div role="group" aria-label="Actions">
        {props.onVerify ? <button type="button" onClick={props.onVerify} disabled={props.busy}>Verify</button> : null}{" "}
        {props.onFinalize && props.canFinalize && r.state === "completed" ? <button type="button" onClick={props.onFinalize} disabled={props.busy}>Finalize</button> : null}{" "}
        {props.onExportPdf && props.canExport && pdf ? <button type="button" onClick={props.onExportPdf} disabled={props.busy}>Export signed PDF</button> : null}
      </div>
    </section>
  );
}
