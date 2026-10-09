/**
 * Safety / HR / management: credential review. Three tabs over the Driver Portfolio API —
 * the verification queue, the expiry dashboard, and requirement management. Pure; the container
 * makes the calls.
 *
 * What the screen will not do: it never decides who may verify. The server refuses a person's own
 * credential and the one they entered (the one verification door); the screen shows that refusal
 * in the server's words. A refused read is "not permitted", never an empty list.
 */
import { useState, type FormEvent } from "react";
import { StateBlock, type PageState } from "@/commercial/shared";
import { ToneChip } from "../DriverWalletView";
import { shortDate } from "../walletModel";
import type { Binding, BindingInput, ExpiryDashboard, QueueItem } from "../walletTypes";

export type ReviewTab = "queue" | "expiry" | "requirements";
export type Notice = { tone: "ok" | "error"; text: string } | null;

export type Decision = { credentialId: number; outcome: "verified" | "rejected"; note: string | null; expiresAt: Date | null };
/** The dashboard's filters, as `driverPortfolio.expiryDashboard` takes them. */
export type ExpiryFilters = {
  within?: "expired" | 7 | 14 | 30 | 60 | 90;
  verification?: "verified" | "unverified";
  readinessImpact?: "mandatory" | "informational" | "none";
  code?: string;
};

export type CredentialReviewViewProps = {
  tab: ReviewTab;
  onTab: (t: ReviewTab) => void;
  notice: Notice;
  onOpenOperator: (operatorId: number) => void;
  queue: PageState<QueueItem[]>;
  deciding: boolean;
  onDecide: (d: Decision) => void;
  expiry: PageState<ExpiryDashboard>;
  expiryFilters: ExpiryFilters;
  onExpiryFilters: (f: ExpiryFilters) => void;
  onExpiryMore: (() => void) | null;
  requirements: PageState<Binding[]>;
  includeRetired: boolean;
  onIncludeRetired: (v: boolean) => void;
  saving: boolean;
  onCreate: (b: BindingInput) => void;
  onChangeEnforcement: (bindingRef: string, enforcement: "mandatory" | "informational") => void;
  onRetire: (bindingRef: string, reason: string) => void;
};

const TABS: { key: ReviewTab; label: string }[] = [
  { key: "queue", label: "Verification queue" },
  { key: "expiry", label: "Expiry dashboard" },
  { key: "requirements", label: "Requirements" },
];

export function CredentialReviewView(p: CredentialReviewViewProps) {
  return (
    <main className="mx-auto max-w-5xl space-y-4 p-4" aria-labelledby="review-heading">
      <h1 id="review-heading" className="text-xl font-semibold">Driver credentials</h1>
      <div role="tablist" aria-label="Credential review" className="flex flex-wrap gap-2">
        {TABS.map(t => (
          <button key={t.key} id={`tab-${t.key}`} role="tab" type="button" aria-selected={p.tab === t.key} aria-controls={`panel-${t.key}`} onClick={() => p.onTab(t.key)}
            className={`rounded border px-3 py-1 text-sm ${p.tab === t.key ? "bg-slate-900 text-white" : "bg-white text-slate-900"}`}>{t.label}</button>
        ))}
      </div>
      {p.notice && <p role={p.notice.tone === "error" ? "alert" : "status"} className={`rounded border p-2 text-sm ${p.notice.tone === "error" ? "border-red-700 bg-red-50 text-red-900" : "border-emerald-700 bg-emerald-50 text-emerald-900"}`}>{p.notice.text}</p>}
      <section id={`panel-${p.tab}`} role="tabpanel" aria-labelledby={`tab-${p.tab}`}>
        {p.tab === "queue" && <Queue {...p} />}
        {p.tab === "expiry" && <Expiry {...p} />}
        {p.tab === "requirements" && <Requirements {...p} />}
      </section>
    </main>
  );
}

/* ---------------------------------------------------------------- */
/* Verification queue                                                 */
/* ---------------------------------------------------------------- */

function Queue(p: CredentialReviewViewProps) {
  const [selected, setSelected] = useState<number | null>(null);
  if (p.queue.kind !== "loaded") return <StateBlock state={p.queue} what="the verification queue" />;
  const rows = p.queue.data;
  if (!rows.length) return <p className="text-sm text-slate-700" data-testid="queue-empty">Nothing is waiting for verification.</p>;
  const item = rows.find(r => r.credentialId === selected) ?? null;
  return (
    <div className="grid gap-4 md:grid-cols-2">
      <ul className="space-y-2" aria-label="Awaiting verification">
        {rows.map(r => (
          <li key={r.credentialId}>
            <button type="button" aria-pressed={selected === r.credentialId} onClick={() => setSelected(r.credentialId)}
              className={`block w-full rounded border p-2 text-left text-sm ${selected === r.credentialId ? "border-slate-900 bg-slate-50" : "border-slate-300"}`}>
              <span className="font-medium">{r.operatorName}</span> — {r.title}
              <span className="block text-xs text-slate-700">Uploaded {shortDate(r.capturedAt)} · expires {shortDate(r.expiresAt)}{r.hasDocument ? " · document on file" : " · no document image"}</span>
            </button>
          </li>
        ))}
      </ul>
      {item ? <DecisionForm key={item.credentialId} item={item} deciding={p.deciding} onDecide={p.onDecide} onOpenOperator={p.onOpenOperator} /> : <p className="text-sm text-slate-700">Choose a credential to review it.</p>}
    </div>
  );
}

function DecisionForm({ item, deciding, onDecide, onOpenOperator }: { item: QueueItem; deciding: boolean; onDecide: (d: Decision) => void; onOpenOperator: (id: number) => void }) {
  const [note, setNote] = useState("");
  const [expiry, setExpiry] = useState(item.expiresAt ? shortDate(item.expiresAt) : "");
  // Both decisions are explicit clicks: Enter in a field submits nothing, so a corrected date can
  // never verify a credential the reviewer meant to reject.
  const decide = (outcome: Decision["outcome"]) => () => {
    const corrected = expiry && expiry !== (item.expiresAt ? shortDate(item.expiresAt) : "") ? new Date(`${expiry}T00:00:00Z`) : null;
    onDecide({ credentialId: item.credentialId, outcome, note: note.trim() || null, expiresAt: corrected });
  };
  return (
    <form className="space-y-2 rounded border border-slate-300 p-3 text-sm" aria-label={`Decide ${item.title}`} onSubmit={(e: FormEvent) => e.preventDefault()}>
      <h2 className="font-semibold">{item.title}</h2>
      <dl className="grid grid-cols-[max-content_1fr] gap-x-3 gap-y-1">
        <dt className="text-slate-700">Driver</dt><dd><button type="button" className="underline" onClick={() => onOpenOperator(item.operatorId)}>{item.operatorName}</button></dd>
        <dt className="text-slate-700">Number</dt><dd>{item.identifier ?? "—"}</dd>
        <dt className="text-slate-700">Issued</dt><dd>{shortDate(item.issuedAt)}</dd>
      </dl>
      <p className="text-xs text-slate-700">Check the certificate itself, not only these fields. You cannot verify your own credential or one you entered; LeaseOS refuses it.</p>
      <label className="block">Expiry on the certificate
        <input type="date" value={expiry} onChange={e => setExpiry(e.target.value)} className="mt-1 block rounded border border-slate-400 px-2 py-1" />
      </label>
      <label className="block">Note (recorded with the decision)
        <textarea value={note} onChange={e => setNote(e.target.value)} maxLength={300} rows={2} className="mt-1 block w-full rounded border border-slate-400 px-2 py-1" />
      </label>
      <div className="flex gap-2">
        <button type="button" disabled={deciding} onClick={decide("verified")} className="rounded border border-emerald-800 bg-emerald-800 px-3 py-1 text-white disabled:opacity-60">Verify</button>
        <button type="button" disabled={deciding} onClick={decide("rejected")} className="rounded border border-red-800 px-3 py-1 text-red-900 disabled:opacity-60">Reject</button>
      </div>
    </form>
  );
}

/* ---------------------------------------------------------------- */
/* Expiry dashboard                                                   */
/* ---------------------------------------------------------------- */

const WINDOWS: { value: ExpiryFilters["within"]; label: string }[] = [
  { value: "expired", label: "Expired" }, { value: 7, label: "7 days" }, { value: 14, label: "14 days" },
  { value: 30, label: "30 days" }, { value: 60, label: "60 days" }, { value: 90, label: "90 days" },
];

function Expiry(p: CredentialReviewViewProps) {
  const f = p.expiryFilters;
  const set = (patch: Partial<ExpiryFilters>) => p.onExpiryFilters({ ...f, ...patch });
  return (
    <div className="space-y-3">
      <form className="flex flex-wrap items-end gap-3 text-sm" aria-label="Filter expirations" onSubmit={e => e.preventDefault()}>
        <label className="block">Within
          <select value={String(f.within ?? 90)} onChange={e => set({ within: (e.target.value === "expired" ? "expired" : Number(e.target.value)) as ExpiryFilters["within"] })} className="mt-1 block rounded border border-slate-400 px-2 py-1">
            {WINDOWS.map(w => <option key={String(w.value)} value={String(w.value)}>{w.label}</option>)}
          </select>
        </label>
        <label className="block">Verification
          <select value={f.verification ?? ""} onChange={e => set({ verification: (e.target.value || undefined) as ExpiryFilters["verification"] })} className="mt-1 block rounded border border-slate-400 px-2 py-1">
            <option value="">Any</option><option value="verified">Verified copy lapsing</option><option value="unverified">Awaiting verification</option>
          </select>
        </label>
        <label className="block">Readiness impact
          <select value={f.readinessImpact ?? ""} onChange={e => set({ readinessImpact: (e.target.value || undefined) as ExpiryFilters["readinessImpact"] })} className="mt-1 block rounded border border-slate-400 px-2 py-1">
            <option value="">Any</option><option value="mandatory">Blocks dispatch where required</option><option value="informational">Informational</option><option value="none">Not required</option>
          </select>
        </label>
        <label className="block">Credential code
          <input value={f.code ?? ""} onChange={e => set({ code: e.target.value || undefined })} className="mt-1 block rounded border border-slate-400 px-2 py-1" placeholder="e.g. h2s_alive" />
        </label>
      </form>
      {p.expiry.kind !== "loaded" ? <StateBlock state={p.expiry} what="the expiry dashboard" /> : (
        <>
          <dl className="grid grid-cols-3 gap-2 text-sm sm:grid-cols-6" aria-label="Expiry summary">
            {([["Expired", p.expiry.data.summary.expired], ["7 days", p.expiry.data.summary.within7], ["14 days", p.expiry.data.summary.within14], ["30 days", p.expiry.data.summary.within30], ["60 days", p.expiry.data.summary.within60], ["90 days", p.expiry.data.summary.within90]] as const).map(([k, v]) => (
              <div key={k} className="rounded border border-slate-300 p-2"><dt className="text-xs text-slate-700">{k}</dt><dd className="text-lg font-semibold">{v}</dd></div>
            ))}
          </dl>
          {p.expiry.data.alerts.length === 0 ? <p className="text-sm text-slate-700" data-testid="expiry-empty">No credential matches these filters.</p> : (
            <table className="w-full text-left text-sm">
              <caption className="sr-only">Expiring credentials, soonest first</caption>
              <thead><tr><th scope="col">Driver</th><th scope="col">Credential</th><th scope="col">Expires</th><th scope="col">Status</th><th scope="col">Impact</th></tr></thead>
              <tbody>
                {p.expiry.data.alerts.map(a => (
                  <tr key={`${a.operatorId}:${a.code}`} className="border-t">
                    <td><button type="button" className="underline" onClick={() => p.onOpenOperator(a.operatorId)}>{a.name}</button></td>
                    <td>{a.label}</td>
                    <td>{shortDate(a.expiresAt)} <span className="text-xs text-slate-700">({a.daysRemaining < 0 ? `${-a.daysRemaining} days ago` : `${a.daysRemaining} days`})</span></td>
                    <td><ToneChip tone={a.daysRemaining < 0 ? "blocked" : "review"}>{a.daysRemaining < 0 ? "Expired" : a.pendingRenewal ? "Renewal awaiting verification" : a.verification === "unverified" ? "Awaiting verification" : "Lapsing"}</ToneChip></td>
                    <td>{a.readinessImpact === "mandatory" ? "Required" : a.readinessImpact === "informational" ? "Informational" : "Not required"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
          {p.onExpiryMore && <button type="button" onClick={p.onExpiryMore} className="rounded border border-slate-700 px-3 py-1 text-sm">Show more</button>}
        </>
      )}
    </div>
  );
}

/* ---------------------------------------------------------------- */
/* Requirements                                                       */
/* ---------------------------------------------------------------- */

const SUBJECTS: { value: BindingInput["subjectType"]; label: string }[] = [
  { value: "company", label: "Whole company" }, { value: "customer", label: "Customer" }, { value: "site", label: "Site" },
  { value: "job_type", label: "Job type" }, { value: "equipment", label: "Equipment" }, { value: "job", label: "One job" },
];
const subjectWords = (b: Binding) => (b.subjectType === "company" ? "Whole company" : `${SUBJECTS.find(s => s.value === b.subjectType)?.label ?? b.subjectType}: ${b.subjectCode}`);

function Requirements(p: CredentialReviewViewProps) {
  return (
    <div className="space-y-4">
      <CreateRequirement saving={p.saving} onCreate={p.onCreate} />
      <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={p.includeRetired} onChange={e => p.onIncludeRetired(e.target.checked)} />Show retired and superseded requirements</label>
      {p.requirements.kind !== "loaded" ? <StateBlock state={p.requirements} what="requirements" /> : p.requirements.data.length === 0 ? <p className="text-sm text-slate-700" data-testid="requirements-empty">No requirements are bound yet.</p> : (
        <ul className="space-y-2" aria-label="Requirements">
          {p.requirements.data.map(b => <li key={b.bindingRef}><RequirementRow b={b} saving={p.saving} onChangeEnforcement={p.onChangeEnforcement} onRetire={p.onRetire} /></li>)}
        </ul>
      )}
    </div>
  );
}

function RequirementRow({ b, saving, onChangeEnforcement, onRetire }: { b: Binding; saving: boolean; onChangeEnforcement: CredentialReviewViewProps["onChangeEnforcement"]; onRetire: CredentialReviewViewProps["onRetire"] }) {
  const [reason, setReason] = useState("");
  const [retiring, setRetiring] = useState(false);
  return (
    <div className="rounded border border-slate-300 p-2 text-sm">
      <p className="flex flex-wrap items-center justify-between gap-2">
        <span><span className="font-medium">{b.label ?? b.requirementCode}</span> <span className="text-slate-700">({b.requirementKind.replace(/_/g, " ")}) — {subjectWords(b)}</span></span>
        <ToneChip tone={!b.active ? "unknown" : b.enforcement === "mandatory" ? "blocked" : "review"}>{!b.active ? "Retired" : b.enforcement === "mandatory" ? "Mandatory" : "Informational"}</ToneChip>
      </p>
      <p className="text-xs text-slate-700">{b.bindingRef}{b.supersedesBindingRef ? ` · replaces ${b.supersedesBindingRef}` : ""} · from {shortDate(b.effectiveAt ?? b.createdAt)}{b.expiresAt ? ` until ${shortDate(b.expiresAt)}` : ""}{b.retiredAt ? ` · retired ${shortDate(b.retiredAt)}` : ""}</p>
      {b.active && (
        <div className="mt-2 flex flex-wrap items-end gap-2">
          <button type="button" disabled={saving} onClick={() => onChangeEnforcement(b.bindingRef, b.enforcement === "mandatory" ? "informational" : "mandatory")} className="rounded border border-slate-700 px-2 py-0.5 text-xs disabled:opacity-60">
            Make {b.enforcement === "mandatory" ? "informational" : "mandatory"}<span className="sr-only"> — {b.label ?? b.requirementCode}</span>
          </button>
          {retiring ? (
            <form className="flex flex-wrap items-end gap-2" onSubmit={e => { e.preventDefault(); if (reason.trim().length >= 5) onRetire(b.bindingRef, reason.trim()); }}>
              <label className="text-xs">Why it is retired
                <input value={reason} onChange={e => setReason(e.target.value)} minLength={5} maxLength={300} required className="ml-1 rounded border border-slate-400 px-1 py-0.5" />
              </label>
              <button type="submit" disabled={saving || reason.trim().length < 5} className="rounded border border-red-800 px-2 py-0.5 text-xs text-red-900 disabled:opacity-60">Retire</button>
            </form>
          ) : (
            <button type="button" onClick={() => setRetiring(true)} className="rounded border border-red-800 px-2 py-0.5 text-xs text-red-900">Retire…<span className="sr-only"> {b.label ?? b.requirementCode}</span></button>
          )}
        </div>
      )}
    </div>
  );
}

function CreateRequirement({ saving, onCreate }: { saving: boolean; onCreate: (b: BindingInput) => void }) {
  const [subjectType, setSubjectType] = useState<BindingInput["subjectType"]>("company");
  const [subjectCode, setSubjectCode] = useState("");
  const [requirementKind, setKind] = useState<BindingInput["requirementKind"]>("credential");
  const [requirementCode, setCode] = useState("");
  const [enforcement, setEnforcement] = useState<"mandatory" | "informational">("mandatory");
  const submit = (e: FormEvent) => {
    e.preventDefault();
    onCreate({ subjectType, subjectCode: subjectType === "company" ? "*" : subjectCode.trim(), requirementKind, requirementCode: requirementCode.trim(), enforcement });
  };
  return (
    <form onSubmit={submit} aria-label="Bind a requirement" className="space-y-2 rounded border border-slate-300 p-3 text-sm">
      <h2 className="font-semibold">Bind a requirement</h2>
      <p className="text-xs text-slate-700">A company-wide requirement is part of every driver's baseline. The others apply only where named, and dispatch reads them for those jobs. Nothing is edited in place: a change retires the old binding and creates its successor.</p>
      <div className="flex flex-wrap items-end gap-3">
        <label className="block">Applies to
          <select value={subjectType} onChange={e => setSubjectType(e.target.value as BindingInput["subjectType"])} className="mt-1 block rounded border border-slate-400 px-2 py-1">
            {SUBJECTS.map(s => <option key={s.value} value={s.value}>{s.label}</option>)}
          </select>
        </label>
        {subjectType !== "company" && (
          <label className="block">Which
            <input value={subjectCode} onChange={e => setSubjectCode(e.target.value)} required className="mt-1 block rounded border border-slate-400 px-2 py-1" />
          </label>
        )}
        <label className="block">Kind
          <select value={requirementKind} onChange={e => setKind(e.target.value as BindingInput["requirementKind"])} className="mt-1 block rounded border border-slate-400 px-2 py-1">
            <option value="credential">Credential</option><option value="licence_class">Licence class</option><option value="equipment">Equipment authorization</option>
          </select>
        </label>
        <label className="block">Code
          <input value={requirementCode} onChange={e => setCode(e.target.value)} required className="mt-1 block rounded border border-slate-400 px-2 py-1" placeholder={requirementKind === "licence_class" ? "e.g. 1" : "e.g. h2s_alive"} />
        </label>
        <label className="block">Enforcement
          <select value={enforcement} onChange={e => setEnforcement(e.target.value as "mandatory" | "informational")} className="mt-1 block rounded border border-slate-400 px-2 py-1">
            <option value="mandatory">Mandatory</option><option value="informational">Informational</option>
          </select>
        </label>
        <button type="submit" disabled={saving} className="rounded border border-slate-900 bg-slate-900 px-3 py-1 text-white disabled:opacity-60">Bind</button>
      </div>
    </form>
  );
}
