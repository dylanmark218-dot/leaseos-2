/**
 * The Driver Wallet — what a driver reads on a phone in a cab. Pure: every value arrives in props,
 * so the states (live, cached, stale, not ready, refused) are rendered and tested without a server.
 *
 * Reading order: the status and what it does NOT mean, then what needs the driver, then the
 * credentials. A cached copy says it is cached and when; a stale one says it is not an answer.
 */
import type { ReactNode } from "react";
import {
  appliesTo, cardTone, freshnessLine, groupCards, presentStatus, shortDate, sourceLine, stateWords, statusNow, verificationWords, walletAt, warnings,
  type WalletSource,
} from "./walletModel";
import type { WalletCardData } from "./walletTypes";

export type WalletScreenState =
  | { kind: "loading" }
  | { kind: "loaded"; source: WalletSource }
  /** Signed in, but no operator record is linked to this login in this organization. */
  | { kind: "no_operator"; message: string }
  | { kind: "unauthorized" }
  /** The read failed and this device holds no copy. */
  | { kind: "failed"; message: string; offline: boolean };

export type DriverWalletViewProps = {
  state: WalletScreenState;
  now: Date;
  online: boolean;
  refreshing: boolean;
  onRefresh: () => void;
  onOpenCredential: (code: string) => void;
};

const TONE = {
  ready: { mark: "✓", box: "border-emerald-700 bg-emerald-50 text-emerald-900" },
  review: { mark: "!", box: "border-amber-700 bg-amber-50 text-amber-900" },
  blocked: { mark: "×", box: "border-red-700 bg-red-50 text-red-900" },
  unknown: { mark: "?", box: "border-slate-500 bg-slate-50 text-slate-900" },
} as const;

export function ToneChip({ tone, children }: { tone: keyof typeof TONE; children: ReactNode }) {
  return <span className={`inline-flex items-center gap-1 rounded border px-2 py-0.5 text-xs font-medium ${TONE[tone].box}`}><span aria-hidden="true">{TONE[tone].mark}</span>{children}</span>;
}

export function DriverWalletView(p: DriverWalletViewProps) {
  return (
    <main className="mx-auto max-w-3xl space-y-4 p-4" aria-labelledby="wallet-heading">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h1 id="wallet-heading" className="text-xl font-semibold">My credential wallet</h1>
        <button type="button" onClick={p.onRefresh} disabled={!p.online || p.refreshing} className="rounded border border-slate-700 px-3 py-1 text-sm disabled:opacity-60">
          {p.refreshing ? "Refreshing…" : p.online ? "Refresh" : "Offline — refresh when connected"}
        </button>
      </div>
      <Body {...p} />
    </main>
  );
}

function Body(p: DriverWalletViewProps) {
  const s = p.state;
  switch (s.kind) {
    case "loading": return <p role="status" className="text-sm text-slate-700">Reading your wallet…</p>;
    case "unauthorized": return <p role="status" className="rounded border border-slate-300 bg-slate-50 p-3 text-sm">Your login does not hold the permission to read a wallet. The server refused the read.</p>;
    case "no_operator": return <p role="status" className="rounded border border-slate-300 bg-slate-50 p-3 text-sm" data-testid="no-operator">{s.message}. Ask your office to link your login to your operator record.</p>;
    case "failed": return (
      <div role="alert" className="rounded border border-red-700 bg-red-50 p-3 text-sm text-red-900">
        {s.offline ? "You are offline and this device holds no saved wallet." : `Your wallet could not be read: ${s.message}.`} A wallet that could not be read is not a wallet that is clear.
      </div>
    );
    case "loaded": return <Loaded source={s.source} now={p.now} onOpenCredential={p.onOpenCredential} />;
  }
}

function Loaded({ source, now, onOpenCredential }: { source: WalletSource; now: Date; onOpenCredential: (code: string) => void }) {
  // A saved copy's cards are re-judged against the clock: a ticket past its expiry is expired now.
  const w = walletAt(source, now);
  const status = statusNow(source, now);
  const st = presentStatus(status, w.cache.validUntil);
  const ws = warnings(w);
  const groups = groupCards(w.cards);
  const stale = status === "STALE";
  return (
    <>
      <section aria-labelledby="status-heading" className={`rounded border-2 p-4 ${TONE[st.tone].box}`} data-testid="wallet-status" data-status={status}>
        <h2 id="status-heading" className="flex items-center gap-2 text-lg font-semibold"><span aria-hidden="true">{TONE[st.tone].mark}</span>{st.label}</h2>
        <p className="mt-1 text-sm">{st.summary}</p>
        <p className="mt-2 text-xs" data-testid="wallet-source">{sourceLine(source)}</p>
        {!stale && <p className="text-xs">{freshnessLine(w)}</p>}
        <p className="mt-1 text-xs">For {w.operator.name}.</p>
      </section>

      <section aria-labelledby="not-dispatch-heading" className="rounded border border-slate-400 bg-white p-3 text-sm" data-testid="not-dispatch">
        <h2 id="not-dispatch-heading" className="font-semibold">This is not a dispatch authorization</h2>
        <p className="mt-1">The wallet checks your company's baseline only. Dispatch decides each job, and also checks:</p>
        <ul className="mt-1 list-disc pl-5">{w.notCovered.map(n => <li key={n}>{n}</li>)}</ul>
      </section>

      {stale && (
        <p role="status" className="rounded border border-slate-500 bg-slate-50 p-3 text-sm" data-testid="stale-note">
          The details below are what was on record when this copy was saved. Expiry dates still apply; whether you are ready is not known until you reconnect.
        </p>
      )}

      <section aria-labelledby="warnings-heading" className="space-y-2">
        <h2 id="warnings-heading" className="text-base font-semibold">Needs your attention</h2>
        {ws.length === 0 ? <p className="text-sm text-slate-700" data-testid="no-warnings">Nothing needs your attention right now.</p> : (
          <ul className="space-y-2" aria-label="Warnings">
            {ws.map(x => (
              <li key={x.key} className={`rounded border p-3 text-sm ${TONE[x.tone].box}`}>
                <p className="font-medium"><span aria-hidden="true" className="mr-1">{TONE[x.tone].mark}</span>{x.title}</p>
                <p className="mt-1">{x.detail}</p>
                {x.action && <p className="mt-1 font-medium">What to do: {x.action}</p>}
                {x.code && <button type="button" onClick={() => onOpenCredential(x.code!)} className="mt-2 rounded border border-current px-2 py-0.5 text-xs">View details<span className="sr-only"> for {x.title}</span></button>}
              </li>
            ))}
          </ul>
        )}
      </section>

      <section aria-labelledby="credentials-heading" className="space-y-3">
        <h2 id="credentials-heading" className="text-base font-semibold">Credentials</h2>
        {groups.length === 0 ? <p className="text-sm text-slate-700">No credentials are on file and your company requires none.</p> : groups.map(g => (
          <div key={g.category}>
            <h3 className="mb-1 text-sm font-semibold text-slate-800">{g.label}</h3>
            <ul className="space-y-2" aria-label={g.label}>
              {g.cards.map(c => <li key={`${c.kind}:${c.code}`}><CardRow card={c} stale={stale} onOpen={onOpenCredential} /></li>)}
            </ul>
          </div>
        ))}
      </section>

      {w.requirementsForSomeWork.length > 0 && (
        <section aria-labelledby="some-work-heading" className="space-y-2">
          <h2 id="some-work-heading" className="text-base font-semibold">Needed for some work</h2>
          <p className="text-xs text-slate-700">These apply only to particular customers, sites, job types or equipment. They do not change your baseline.</p>
          <ul className="space-y-1 text-sm" aria-label="Requirements for some work">
            {w.requirementsForSomeWork.map(r => (
              <li key={r.bindingRef} className="flex flex-wrap items-center justify-between gap-2 rounded border border-slate-300 p-2">
                <span>{r.label} <span className="text-slate-700">— {appliesTo(r)}{r.enforcement === "informational" ? " (informational)" : ""}</span></span>
                <ToneChip tone={r.satisfied ? "ready" : r.enforcement === "mandatory" ? "review" : "unknown"}>{r.satisfied ? "On file" : stateWords(r.state)}</ToneChip>
              </li>
            ))}
          </ul>
        </section>
      )}
    </>
  );
}

/** What a card's chip says. On a stale copy nothing reads "Current": it was current when saved. */
export const cardChip = (c: WalletCardData, stale: boolean) =>
  !c.satisfied ? stateWords(c.state)
  : stale ? "Current when saved"
  : c.warningTier != null ? `Expires in ${c.daysRemaining} days`
  : "Current";

function CardRow({ card: c, stale, onOpen }: { card: WalletCardData; stale: boolean; onOpen: (code: string) => void }) {
  const tone = stale && c.satisfied ? "unknown" : cardTone(c);
  const body = (
    <>
      <span className="flex flex-wrap items-center justify-between gap-2">
        <span className="font-medium">{c.label}</span>
        <ToneChip tone={tone}>{cardChip(c, stale)}</ToneChip>
      </span>
      <span className="mt-1 block text-xs text-slate-700">
        {c.required === "mandatory" ? "Required by your company" : c.required === "informational" ? "Recommended by your company" : "Held"}
        {" · "}{verificationWords[c.verification]}
        {c.expiresAt ? ` · expires ${shortDate(c.expiresAt)}` : ""}
        {c.identifier ? ` · no. ${c.identifier}` : ""}
      </span>
    </>
  );
  if (c.kind !== "credential") return <div className="block rounded border border-slate-300 p-3 text-sm">{body}</div>;
  return <button type="button" onClick={() => onOpen(c.code)} className="block w-full rounded border border-slate-300 p-3 text-left text-sm hover:bg-slate-50">{body}</button>;
}
