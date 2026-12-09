/**
 * One credential, in full: the card the wallet showed, the copy in force, and every earlier copy
 * with why it is no longer the one in force. The history needs a connection; offline, the card from
 * the saved wallet is shown and the history says it is not on this device.
 */
import { cardChip, ToneChip } from "./DriverWalletView";
import { cardTone, shortDate, verificationWords } from "./walletModel";
import type { CredentialHistory, CredentialSummaryData, WalletCardData } from "./walletTypes";

export type HistoryState =
  | { kind: "loading" }
  | { kind: "loaded"; data: CredentialHistory }
  | { kind: "offline" }
  | { kind: "failed"; message: string };

export type CredentialDetailViewProps = {
  code: string;
  /** The wallet's card for this code, from the live or the saved wallet; null when the wallet has none. */
  card: WalletCardData | null;
  /** True when the card came from the copy saved on this device. */
  cardIsCached: boolean;
  /** True when that copy is past its validUntil: nothing on it reads "Current". */
  stale: boolean;
  history: HistoryState;
  onBack: () => void;
};

const REASON: Record<string, string> = {
  superseded: "Replaced by a newer verified copy",
  expired: "Expired",
  rejected: "Rejected at verification",
  awaiting_verification: "Awaiting verification",
  not_yet_effective: "Not yet in effect",
  incomplete: "Missing a date it needs",
};
const STATUS: Record<string, string> = { verified: "Verified", needs_review: "Awaiting verification", rejected: "Rejected" };

export function CredentialDetailView(p: CredentialDetailViewProps) {
  const label = p.card?.label ?? (p.history.kind === "loaded" ? p.history.data.label : p.code);
  return (
    <main className="mx-auto max-w-3xl space-y-4 p-4" aria-labelledby="credential-heading">
      <button type="button" onClick={p.onBack} className="text-sm underline">← Back to my wallet</button>
      <h1 id="credential-heading" className="text-xl font-semibold">{label}</h1>

      {p.card ? (
        <section aria-labelledby="card-heading" className="rounded border border-slate-300 p-3 text-sm" data-testid="credential-card">
          <h2 id="card-heading" className="mb-2 flex flex-wrap items-center justify-between gap-2 font-semibold">
            <span>On your wallet</span>
            <ToneChip tone={p.stale && p.card.satisfied ? "unknown" : cardTone(p.card)}>{cardChip(p.card, p.stale)}</ToneChip>
          </h2>
          <dl className="grid grid-cols-[max-content_1fr] gap-x-4 gap-y-1">
            <dt className="text-slate-700">Requirement</dt><dd>{p.card.required === "mandatory" ? "Required by your company" : p.card.required === "informational" ? "Recommended by your company" : "Not required; held"}</dd>
            <dt className="text-slate-700">Verification</dt><dd>{verificationWords[p.card.verification]}</dd>
            <dt className="text-slate-700">Expires</dt><dd>{p.card.expiresAt ? `${shortDate(p.card.expiresAt)}${p.card.daysRemaining != null ? ` (${p.card.daysRemaining < 0 ? `${-p.card.daysRemaining} days ago` : `in ${p.card.daysRemaining} days`})` : ""}` : "No expiry recorded"}</dd>
            {p.card.identifier && <><dt className="text-slate-700">Number</dt><dd>{p.card.identifier}</dd></>}
          </dl>
          {p.card.reason && <p className="mt-2">{p.card.reason}</p>}
          {p.card.action && <p className="mt-1 font-medium">What to do: {p.card.action}</p>}
          {p.cardIsCached && <p className="mt-2 text-xs text-slate-700">From the copy saved on this device.</p>}
        </section>
      ) : (
        <p className="text-sm text-slate-700">This credential is not on your wallet.</p>
      )}

      <section aria-labelledby="history-heading" className="space-y-2">
        <h2 id="history-heading" className="text-base font-semibold">Copies on record</h2>
        <History state={p.history} />
      </section>
    </main>
  );
}

function History({ state }: { state: HistoryState }) {
  switch (state.kind) {
    case "loading": return <p role="status" className="text-sm text-slate-700">Reading the record…</p>;
    case "offline": return <p role="status" className="text-sm text-slate-700" data-testid="history-offline">The full record is not kept on this device. Reconnect to see every copy.</p>;
    case "failed": return <p role="alert" className="rounded border border-red-700 bg-red-50 p-2 text-sm text-red-900">The record could not be read: {state.message}.</p>;
    case "loaded": {
      const { current, history } = state.data;
      if (!current && history.length === 0) return <p className="text-sm text-slate-700">No copy of this credential is on record.</p>;
      return (
        <ol className="space-y-2" aria-label="Copies on record">
          {current && <li><Copy c={current} note="In force" /></li>}
          {history.map(h => <li key={h.credentialId}><Copy c={h} note={REASON[h.reason] ?? h.reason} /></li>)}
        </ol>
      );
    }
  }
}

function Copy({ c, note }: { c: CredentialSummaryData; note: string }) {
  return (
    <div className="rounded border border-slate-300 p-2 text-sm">
      <p className="flex flex-wrap justify-between gap-2"><span className="font-medium">{c.title}</span><span>{note}</span></p>
      <p className="text-xs text-slate-700">
        {STATUS[c.verificationStatus] ?? c.verificationStatus}
        {c.verifiedAt ? ` ${shortDate(c.verifiedAt)}` : ""}
        {" · issued "}{shortDate(c.issuedAt)}{" · expires "}{shortDate(c.expiresAt)}{" · uploaded "}{shortDate(c.capturedAt)}
      </p>
    </div>
  );
}
