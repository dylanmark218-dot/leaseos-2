/**
 * One driver's portfolio, for Safety / HR / management: the company baseline as it stands, every
 * credential with its history, equipment, expiry warnings and the audit trail. Medical and other
 * private records are not here; the screen says how many are withheld rather than implying there
 * are none. Opening it is recorded on the driver's audit trail (the server writes that row).
 */
import { StateBlock, type PageState } from "@/commercial/shared";
import { ToneChip } from "../DriverWalletView";
import { shortDate, stateWords } from "../walletModel";
import type { AuditPage, OperatorPortfolio } from "../walletTypes";

export type EmployeePortfolioViewProps = {
  portfolio: PageState<OperatorPortfolio>;
  audit: PageState<AuditPage["events"]>;
  onAuditMore: (() => void) | null;
  onBack: () => void;
};

const REASON: Record<string, string> = {
  superseded: "Replaced", expired: "Expired", rejected: "Rejected", awaiting_verification: "Awaiting verification", not_yet_effective: "Not yet in effect", incomplete: "Missing a date",
};
const EVENT: Record<string, string> = {
  credential_uploaded: "Credential entered", credential_verified: "Verified", credential_rejected: "Rejected", credential_superseded: "Superseded",
  requirement_bound: "Requirement bound", requirement_modified: "Requirement changed", requirement_retired: "Requirement retired",
  wallet_viewed: "Wallet viewed", portfolio_viewed: "Portfolio opened", credential_shared: "Shared", share_revoked: "Share revoked", share_verified: "Share checked", used_for_dispatch: "Used for dispatch",
};

export function EmployeePortfolioView(p: EmployeePortfolioViewProps) {
  return (
    <main className="mx-auto max-w-5xl space-y-4 p-4" aria-labelledby="portfolio-heading">
      <button type="button" onClick={p.onBack} className="text-sm underline">← Back to credential review</button>
      {p.portfolio.kind !== "loaded" ? (
        <>
          <h1 id="portfolio-heading" className="text-xl font-semibold">Driver portfolio</h1>
          <StateBlock state={p.portfolio} what="the portfolio" />
        </>
      ) : <Loaded {...p} data={p.portfolio.data} />}
    </main>
  );
}

function Loaded({ data: d, audit, onAuditMore }: EmployeePortfolioViewProps & { data: OperatorPortfolio }) {
  return (
    <>
      <h1 id="portfolio-heading" className="text-xl font-semibold">{d.operator.name}</h1>
      <p className="text-sm text-slate-700">Licence class {d.operator.licenceClass ?? "not recorded"}.</p>
      {d.privateCredentialsWithheld > 0 && (
        <p role="status" className="rounded border border-slate-400 bg-slate-50 p-2 text-sm" data-testid="private-withheld">
          {d.privateCredentialsWithheld} private record{d.privateCredentialsWithheld === 1 ? " is" : "s are"} withheld here (medical and similar). HR holds them; dispatch sees only the medical eligibility answer.
        </p>
      )}

      <section aria-labelledby="baseline-heading" className="space-y-2">
        <h2 id="baseline-heading" className="text-base font-semibold">Company baseline</h2>
        {d.companyBaseline.length === 0 ? <p className="text-sm text-slate-700">No company-wide requirement is bound.</p> : (
          <ul className="space-y-1 text-sm" aria-label="Company baseline">
            {d.companyBaseline.map(i => (
              <li key={`${i.kind}:${i.code}`} className="flex flex-wrap items-center justify-between gap-2 rounded border border-slate-300 p-2">
                <span>{i.label}{i.enforcement === "informational" ? " (informational)" : ""}{!i.satisfied && i.detail ? <span className="block text-xs text-slate-700">{i.detail}</span> : null}</span>
                <ToneChip tone={i.satisfied ? "ready" : i.state === "unverified" ? "unknown" : i.enforcement === "mandatory" ? "blocked" : "review"}>{i.satisfied ? "Current" : stateWords(i.state)}</ToneChip>
              </li>
            ))}
          </ul>
        )}
      </section>

      {d.expiryWarnings.length > 0 && (
        <section aria-labelledby="warn-heading" className="space-y-1">
          <h2 id="warn-heading" className="text-base font-semibold">Expiry warnings</h2>
          <ul className="space-y-1 text-sm" aria-label="Expiry warnings">
            {d.expiryWarnings.map(a => <li key={a.code} className="rounded border border-amber-700 bg-amber-50 p-2 text-amber-900">{a.label}: {a.daysRemaining < 0 ? `expired ${shortDate(a.expiresAt)}` : `expires ${shortDate(a.expiresAt)} (${a.daysRemaining} days)`}{a.pendingRenewal ? " — renewal awaiting verification" : ""}</li>)}
          </ul>
        </section>
      )}

      <section aria-labelledby="creds-heading" className="space-y-2">
        <h2 id="creds-heading" className="text-base font-semibold">Credentials</h2>
        {d.credentials.length === 0 ? <p className="text-sm text-slate-700">No catalogue credential is on file.</p> : d.credentials.map(c => (
          <div key={c.code} className="rounded border border-slate-300 p-2 text-sm">
            <h3 className="font-medium">{c.label}</h3>
            {c.current ? <p>In force: {c.current.title} — verified {shortDate(c.current.verifiedAt)}, expires {shortDate(c.current.expiresAt)}{c.current.identifier ? `, no. ${c.current.identifier}` : ""}</p> : <p className="text-slate-700">No copy in force.</p>}
            {c.history.length > 0 && (
              <ul className="mt-1 text-xs text-slate-700" aria-label={`${c.label} history`}>
                {c.history.map(h => <li key={h.credentialId}>{REASON[h.reason] ?? h.reason}: {h.title}, uploaded {shortDate(h.capturedAt)}, expires {shortDate(h.expiresAt)}</li>)}
              </ul>
            )}
          </div>
        ))}
        {d.unrecognisedCredentials.length > 0 && <p className="text-xs text-slate-700">{d.unrecognisedCredentials.length} other document{d.unrecognisedCredentials.length === 1 ? "" : "s"} on file outside the credential catalogue.</p>}
      </section>

      <section aria-labelledby="equip-heading" className="space-y-1">
        <h2 id="equip-heading" className="text-base font-semibold">Equipment authorizations</h2>
        {d.equipment.length === 0 ? <p className="text-sm text-slate-700">None from this organization.</p> : (
          <ul className="text-sm" aria-label="Equipment authorizations">{d.equipment.map(e => <li key={e.equipmentType}>{e.equipmentType.replace(/_/g, " ")} — {e.status}{e.expiresAt ? `, until ${shortDate(e.expiresAt)}` : ""}</li>)}</ul>
        )}
      </section>

      <section aria-labelledby="audit-heading" className="space-y-1">
        <h2 id="audit-heading" className="text-base font-semibold">Audit trail</h2>
        {audit.kind !== "loaded" ? <StateBlock state={audit} what="the audit trail" /> : audit.data.length === 0 ? <p className="text-sm text-slate-700">Nothing recorded yet.</p> : (
          <ol className="space-y-1 text-sm" aria-label="Audit trail">
            {audit.data.map(e => <li key={e.eventRef} className="rounded border border-slate-200 p-1"><span className="font-medium">{EVENT[e.eventType] ?? e.eventType}</span> <span className="text-xs text-slate-700">{shortDate(e.occurredAt)}{e.actorUserId != null ? ` · user ${e.actorUserId}` : " · public share check"}</span>{e.detail ? <span className="block text-xs">{e.detail}</span> : null}</li>)}
          </ol>
        )}
        {onAuditMore && <button type="button" onClick={onAuditMore} className="rounded border border-slate-700 px-3 py-1 text-sm">Older events</button>}
      </section>
    </>
  );
}
