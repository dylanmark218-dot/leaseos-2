/**
 * Integration Checkpoint 2 — source profiles: the list and one profile, pure. Facts in through props, actions out
 * through callbacks (the CustomersView shape). What the client said, what a machine read and what a second person
 * verified are never blended: every value carries who said it, the document behind it, and its review. A machine
 * reading is labelled a suggestion wherever it appears, and the screen says plainly what LeaseOS does not decide.
 *
 * A document is never picked or uploaded here (SPINE item 3: no surface opens a file picker itself). "Capture a
 * document" hands the capture to Quick Capture — the field runtime's gated outbox when one is mounted, otherwise the
 * evidence surface, which leaves this page; the unsaved fact is kept for the person's return. A fact names an evidence
 * record by its number.
 */
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useEffect, useState } from "react";
import { wasteCodeSchema } from "@shared/facilities";
import {
  FACT_KEYS, FACT_KEY_LABEL, FACT_SOURCE_KINDS, FACT_SOURCE_LABEL, KEY_STATE_LABEL, SOURCE_KINDS, SOURCE_KIND_LABEL, TDG_STATUSES, TDG_STATUS_LABEL, VERIFICATION_LABEL,
  isRegulatoryFact, type FactKey, type FactSourceKind, type KeyState,
} from "@shared/sourceProfileVocabulary";
import { Alert, day, Field, type PageState, Section, StateBlock } from "../commercial/shared";

export type FactRow = {
  factRef: string; factKey: FactKey; value: string; sourceKind: FactSourceKind;
  suppliedByContactId: number | null; suppliedByName: string | null; extractorRef: string | null; confidence: string | null;
  evidenceRecordId: number | null; evidenceSection: string | null; revisionLabel: string | null; revisionDate: string | null; effectiveFrom: string | null; expiresOn: string | null;
  recordedByUserId: number; recordedAt: Date | string; verificationStatus: "unverified" | "verified" | "rejected";
  reviewedByUserId: number | null; reviewedAt: Date | string | null; reviewNote: string | null;
  supersedesFactRef: string | null; supersededByFactRef: string | null; supersededAt: Date | string | null;
};
export type SiteView = { kind: "location" | "facility"; id: number; label: string } | null;
export type SourceProfileRow = {
  profileRef: string; sourceKind: string; label: string; clientIdentifier: string | null; customer: { accountRef: string; name: string } | null; site: SiteView;
  summary: { verified: number; awaitingReview: number; conflicts: number; expired: number };
};
export type ProfileDetail = {
  profileRef: string; sourceKind: string; label: string; clientIdentifier: string | null; createdAt: Date | string;
  customer: { accountRef: string; name: string; customerNumber: string | null }; site: SiteView;
  /** Active contacts, offered as suppliers. */
  contacts: { id: number; displayName: string }[];
  /** Every contact a fact names as its supplier, active or not, so a fact keeps saying who supplied it. */
  suppliers: { id: number; displayName: string; status: string }[];
  asOf: string;
  resolved: { factKey: FactKey; state: KeyState; current: FactRow | null; open: FactRow[] }[];
  history: FactRow[];
};
export type Option = { value: string; label: string };
export type CreateInput = { accountRef: string; siteKind: "location" | "facility"; siteId: number; sourceKind: string; label: string; clientIdentifier: string };
export type RecordInput = {
  factKey: FactKey; value: string; sourceKind: FactSourceKind; suppliedByContactId: number | null; suppliedByName: string; extractorRef: string; confidence: string;
  evidenceRecordId: number | null; evidenceSection: string; revisionLabel: string; revisionDate: string; effectiveFrom: string; expiresOn: string; supersedesFactRef: string;
};

export type SourceProfilesViewProps = {
  offline: boolean;
  list: PageState<SourceProfileRow[]>;
  /** More profiles exist than one read returns. */
  truncated: boolean;
  /** The customer the list is narrowed to, or "" for all; the choices are every customer that owns a source in the caller's books. */
  customerFilter: string; onCustomerFilter: (accountRef: string) => void;
  filterCustomers: { accountRef: string; name: string; archived: boolean }[];
  selected: string | null; onSelect: (profileRef: string | null) => void;
  profile: PageState<ProfileDetail>;
  customers: Option[]; locations: Option[]; facilities: Option[];
  /** From the server's `viewer`: what this caller may do. The server refuses the rest regardless. */
  canWrite: boolean; canVerify: boolean; canChooseCustomer: boolean;
  onCreate: (input: CreateInput) => void; creating: boolean;
  onRecord: (profileRef: string, input: RecordInput, done: () => void) => void; recording: boolean;
  /** Hands a document capture to Quick Capture; the screen itself picks and uploads nothing. */
  onCapture: () => void;
  /** A field runtime will take the capture here (it keeps captures through being offline); without one the hand-off leaves the page. */
  captureRuntime: boolean;
  /** Who is typing: an unsaved fact is kept for this person only, so a shared device never fills one person's form with another's words. Null keeps no draft. */
  draftOwner: number | null;
  onReview: (factRef: string, decision: "verified" | "rejected", note: string) => void; reviewing: boolean;
};

/** The same six-tone vocabulary the commercial screens use (design system §3): the mark and the word carry it. */
const TONE: Record<KeyState, { mark: string; className: string }> = {
  verified: { mark: "✓", className: "border-emerald-700 text-emerald-800 bg-emerald-50" },
  verified_expired: { mark: "!", className: "border-amber-700 text-amber-800 bg-amber-50" },
  conflict: { mark: "×", className: "border-red-700 text-red-800 bg-red-50" },
  client_supplied: { mark: "!", className: "border-amber-700 text-amber-800 bg-amber-50" },
  staff_recorded: { mark: "!", className: "border-amber-700 text-amber-800 bg-amber-50" },
  machine_suggested: { mark: "?", className: "border-slate-500 text-slate-700 bg-slate-50" },
  not_supplied: { mark: "○", className: "border-slate-400 text-slate-700 bg-white" },
};
export function KeyStateBadge({ state }: { state: KeyState }) {
  const t = TONE[state];
  return <span data-testid={`state-${state}`} className={`inline-flex items-center rounded border px-2 py-0.5 text-xs ${t.className}`}><span aria-hidden="true" className="mr-1">{t.mark}</span>{KEY_STATE_LABEL[state]}</span>;
}

/** A waste-stream code in words, as the disposal screens show it. */
const wasteLabel = (code: string) => code.replace(/_/g, " ");
const shown = (f: Pick<FactRow, "factKey" | "value">) =>
  f.factKey === "tdg_status" ? TDG_STATUS_LABEL[f.value as keyof typeof TDG_STATUS_LABEL] ?? f.value : f.factKey === "waste_stream_code" ? wasteLabel(f.value) : f.value;
type People = { id: number; displayName: string }[];
function whoSaid(f: FactRow, people: People) {
  if (f.sourceKind === "client_supplied") return `${FACT_SOURCE_LABEL.client_supplied}: ${f.suppliedByContactId != null ? people.find(c => c.id === f.suppliedByContactId)?.displayName ?? `contact #${f.suppliedByContactId}` : f.suppliedByName}`;
  if (f.sourceKind === "machine_extracted") return `${FACT_SOURCE_LABEL.machine_extracted}: ${f.extractorRef} (${f.confidence} confidence)`;
  return `${FACT_SOURCE_LABEL.staff_recorded}: user ${f.recordedByUserId}`;
}
/** The document and where in it, and the dates — the dates and section show whether or not a document is attached. */
function documentOf(f: FactRow) {
  const parts = [f.evidenceRecordId == null ? "No document" : `Evidence #${f.evidenceRecordId}`, f.evidenceSection, f.revisionLabel, f.revisionDate && `revised ${f.revisionDate}`, f.effectiveFrom && `from ${f.effectiveFrom}`, f.expiresOn && `expires ${f.expiresOn}`];
  return parts.filter(Boolean).join(" · ");
}
/** Among claims that agree, the one to show first: what the client said, then staff, then a machine reading. */
const STRENGTH: Record<FactSourceKind, number> = { client_supplied: 0, staff_recorded: 1, machine_extracted: 2 };
const strongest = (open: FactRow[]) => [...open].sort((a, b) => STRENGTH[a.sourceKind] - STRENGTH[b.sourceKind])[0] ?? null;
const historyStatus = (f: FactRow) => (f.verificationStatus === "unverified" && f.supersededByFactRef ? `Superseded — not reviewed · corrected by ${f.supersededByFactRef}` : `${VERIFICATION_LABEL[f.verificationStatus]}${f.supersededByFactRef ? ` · superseded by ${f.supersededByFactRef}` : ""}`);

const EMPTY_RECORD = { factKey: "material_name" as FactKey, value: "", sourceKind: "client_supplied" as FactSourceKind, suppliedByContactId: "", suppliedByName: "", extractorRef: "", confidence: "", evidenceRecordId: "", evidenceSection: "", revisionLabel: "", revisionDate: "", effectiveFrom: "", expiresOn: "", supersedesFactRef: "" };
const EMPTY_DRAFT = { accountRef: "", siteKind: "location" as "location" | "facility", siteId: "", siteNumber: "", sourceKind: "tank", label: "", clientIdentifier: "" };
/**
 * The unsaved fact one person was typing for one source, kept across the Quick Capture hand-off (which may leave the
 * page). Keyed by the person as well as the source: a fact is recorded in the name of whoever presses Record, so a
 * draft must never reappear for someone else signed in on the same device. A convenience: losing it loses only typing.
 */
const draftKey = (owner: number, profileRef: string) => `leaseos.sourceProfiles.recordDraft.${owner}.${profileRef}`;
function loadDraft(owner: number | null, profileRef: string | null): typeof EMPTY_RECORD {
  if (owner == null || !profileRef) return EMPTY_RECORD;
  try { const raw = sessionStorage.getItem(draftKey(owner, profileRef)); return raw ? { ...EMPTY_RECORD, ...(JSON.parse(raw) as Partial<typeof EMPTY_RECORD>) } : EMPTY_RECORD; } catch { return EMPTY_RECORD; }
}
function keepDraft(owner: number | null, profileRef: string, rec: typeof EMPTY_RECORD | null) {
  if (owner == null) return;
  try { if (rec) sessionStorage.setItem(draftKey(owner, profileRef), JSON.stringify(rec)); else sessionStorage.removeItem(draftKey(owner, profileRef)); } catch { /* storage unavailable: the draft is only typing */ }
}

export function SourceProfilesView(p: SourceProfilesViewProps) {
  const [draft, setDraft] = useState(EMPTY_DRAFT);
  const [rec, setRec] = useState(() => loadDraft(p.draftOwner, p.selected));
  const [notes, setNotes] = useState<Record<string, string>>({});
  // Choosing another source, or another person signing in, resets only that pane; a half-filled "Add a source" stays as it was.
  useEffect(() => { setRec(loadDraft(p.draftOwner, p.selected)); setNotes({}); }, [p.selected, p.draftOwner]);
  const siteOptions = draft.siteKind === "location" ? p.locations : p.facilities;
  const siteId = draft.siteNumber.trim() ? Number(draft.siteNumber) : Number(draft.siteId);
  const canCreate = p.canWrite && p.canChooseCustomer && !p.offline && draft.accountRef && Number.isInteger(siteId) && siteId > 0 && draft.label.trim();
  const filterOptions = p.filterCustomers.map(c => ({ value: c.accountRef, label: c.archived ? `${c.name} (archived)` : c.name }));
  return (
    <div className="mx-auto max-w-6xl space-y-4 p-4" data-testid="source-profiles">
      <h1 className="text-xl font-semibold">Source profiles</h1>
      <Alert tone="note">
        <span data-testid="truth-notice">A source profile keeps three things apart: what the client said, what a machine read from a document, and what a second person verified against that document. A machine reading is a suggestion, never a fact. LeaseOS does not determine placards or disposal authorization.</span>
      </Alert>
      {p.offline && <StateBlock state={{ kind: "offline" }} what="source profiles" />}
      {/* One column below md, sized to the screen: an implicit grid column would grow to the facts table's width. */}
      <div className="grid grid-cols-1 gap-4 md:grid-cols-[minmax(0,1fr)_minmax(0,2fr)]">
        <div className="space-y-3">
          <Section title="Sources" id="sources">
            {filterOptions.length > 0 && (
              <label className="mb-2 grid gap-1 text-xs">Customer
                <select className="rounded border bg-background px-2 py-1 text-sm" value={p.customerFilter} onChange={e => p.onCustomerFilter(e.target.value)}>
                  <option value="">all customers</option>
                  {filterOptions.map(o => <option key={o.value} value={o.value}>{o.label}</option>)}
                </select>
              </label>
            )}
            <StateBlock state={p.list} what="source profiles" />
            {p.list.kind === "loaded" && p.truncated && <p className="mb-2 text-xs" data-testid="list-truncated">Showing the newest sources only; there are more. Choose a customer to narrow the list.</p>}
            {p.list.kind === "loaded" && (
              <ul className="space-y-2" aria-label="Source profiles">
                {p.list.data.map(r => (
                  <li key={r.profileRef}>
                    <button className={`w-full rounded border p-2 text-left text-sm ${p.selected === r.profileRef ? "border-slate-900 bg-slate-50" : ""}`} aria-current={p.selected === r.profileRef ? "true" : undefined} onClick={() => p.onSelect(r.profileRef)}>
                      <span className="block font-medium">{r.label}{r.clientIdentifier ? ` (${r.clientIdentifier})` : ""}</span>
                      <span className="block text-xs text-muted-foreground">{SOURCE_KIND_LABEL[r.sourceKind as keyof typeof SOURCE_KIND_LABEL] ?? r.sourceKind} · {r.customer?.name ?? "—"} · {r.site?.label ?? "site not found"}</span>
                      <span className="block text-xs">{r.summary.verified} verified · {r.summary.awaitingReview} awaiting review{r.summary.conflicts ? ` · ${r.summary.conflicts} in conflict` : ""}{r.summary.expired ? ` · ${r.summary.expired} expired` : ""}</span>
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </Section>
          {p.canWrite && (
            <Section title="Add a source" id="add-source">
              {!p.canChooseCustomer ? (
                <p className="text-sm" data-testid="add-needs-customer-read">Adding a source starts from the customer list, which your role does not read. Ask the office or a dispatcher to add the source; you can record and review its facts once it exists.</p>
              ) : (
                <div className="grid gap-2 text-sm">
                  <label className="grid gap-1">Customer
                    <select className="rounded border bg-background px-2 py-1" value={draft.accountRef} onChange={e => setDraft({ ...draft, accountRef: e.target.value })}>
                      <option value="">choose a customer</option>
                      {p.customers.map(o => <option key={o.value} value={o.value}>{o.label}</option>)}
                    </select>
                  </label>
                  <fieldset className="flex gap-3"><legend className="sr-only">Site kind</legend>
                    <label><input type="radio" name="siteKind" checked={draft.siteKind === "location"} onChange={() => setDraft({ ...draft, siteKind: "location", siteId: "", siteNumber: "" })} /> Lease / well location</label>
                    <label><input type="radio" name="siteKind" checked={draft.siteKind === "facility"} onChange={() => setDraft({ ...draft, siteKind: "facility", siteId: "", siteNumber: "" })} /> Facility</label>
                  </fieldset>
                  <label className="grid gap-1">Site
                    <select className="rounded border bg-background px-2 py-1" value={draft.siteId} onChange={e => setDraft({ ...draft, siteId: e.target.value, siteNumber: "" })}>
                      <option value="">choose a site</option>
                      {siteOptions.map(o => <option key={o.value} value={o.value}>{o.label}</option>)}
                    </select>
                  </label>
                  <label className="grid gap-1">Or the site's number, if it is not listed<Input inputMode="numeric" value={draft.siteNumber} onChange={e => setDraft({ ...draft, siteNumber: e.target.value.replace(/\D/g, ""), siteId: "" })} placeholder={draft.siteKind === "location" ? "location #" : "facility #"} /></label>
                  <label className="grid gap-1">Kind of source
                    <select className="rounded border bg-background px-2 py-1" value={draft.sourceKind} onChange={e => setDraft({ ...draft, sourceKind: e.target.value })}>
                      {SOURCE_KINDS.map(k => <option key={k} value={k}>{SOURCE_KIND_LABEL[k]}</option>)}
                    </select>
                  </label>
                  <label className="grid gap-1">Name<Input value={draft.label} onChange={e => setDraft({ ...draft, label: e.target.value })} placeholder="Tank 3 — produced water" /></label>
                  <label className="grid gap-1">Client's identifier<Input value={draft.clientIdentifier} onChange={e => setDraft({ ...draft, clientIdentifier: e.target.value })} placeholder="T-3" /></label>
                  <Button disabled={!canCreate || p.creating} onClick={() => p.onCreate({ accountRef: draft.accountRef, siteKind: draft.siteKind, siteId, sourceKind: draft.sourceKind, label: draft.label.trim(), clientIdentifier: draft.clientIdentifier.trim() })}>{p.creating ? "Adding…" : "Add source"}</Button>
                </div>
              )}
            </Section>
          )}
        </div>
        <div className="space-y-3">
          {p.selected === null ? <p className="text-sm text-muted-foreground" data-testid="nothing-selected">Choose a source to see what is known about it.</p> : <StateBlock state={p.profile} what="the source profile" />}
          {p.selected !== null && p.profile.kind === "loaded" && (() => {
            const d = p.profile.data;
            const people: People = [...d.suppliers, ...d.contacts];
            const open = d.resolved.flatMap(k => k.open);
            const correctable = open.filter(f => f.factKey === rec.factKey);
            const needsDocument = (f: FactRow) => isRegulatoryFact(f.factKey) && f.evidenceRecordId == null;
            const notYetEffective = (f: FactRow) => f.effectiveFrom != null && f.effectiveFrom > d.asOf;
            const reviewable = (f: FactRow) => !needsDocument(f) && !notYetEffective(f);
            const send = () => p.onRecord(d.profileRef, {
              factKey: rec.factKey, value: rec.value.trim(), sourceKind: rec.sourceKind,
              // Only what the form still offers is sent: a contact on this customer, a correction of an open claim about this fact.
              suppliedByContactId: rec.suppliedByContactId && d.contacts.some(c => String(c.id) === rec.suppliedByContactId) ? Number(rec.suppliedByContactId) : null,
              suppliedByName: rec.suppliedByName.trim(), extractorRef: rec.extractorRef.trim(), confidence: rec.confidence,
              evidenceRecordId: rec.evidenceRecordId ? Number(rec.evidenceRecordId) : null, evidenceSection: rec.evidenceSection.trim(),
              revisionLabel: rec.revisionLabel.trim(), revisionDate: rec.revisionDate, effectiveFrom: rec.effectiveFrom, expiresOn: rec.expiresOn,
              supersedesFactRef: correctable.some(f => f.factRef === rec.supersedesFactRef) ? rec.supersedesFactRef : "",
            }, () => { setRec(EMPTY_RECORD); keepDraft(p.draftOwner, d.profileRef, null); });
            return (
              <>
                <Section title={d.label} id="profile">
                  <dl className="space-y-1">
                    <Field label="Customer" value={`${d.customer.name}${d.customer.customerNumber ? ` (${d.customer.customerNumber})` : ""}`} />
                    <Field label="Site" value={d.site ? `${d.site.label} — ${d.site.kind === "location" ? "lease / well" : "facility"}` : "site not found"} />
                    <Field label="Kind" value={SOURCE_KIND_LABEL[d.sourceKind as keyof typeof SOURCE_KIND_LABEL] ?? d.sourceKind} />
                    <Field label="Client's identifier" value={d.clientIdentifier ?? "—"} />
                  </dl>
                </Section>
                <Section title={`What is known, as of ${d.asOf}`} id="known">
                  <div className="overflow-x-auto">
                    <table className="w-full text-sm" data-testid="known-table">
                      <caption className="sr-only">Each fact about this source, where it stands, who said it and the document behind it</caption>
                      <thead><tr className="text-left text-xs text-muted-foreground"><th scope="col">Fact</th><th scope="col">Standing</th><th scope="col">Value</th><th scope="col">Who said it</th><th scope="col">Document</th><th scope="col">Reviewed</th></tr></thead>
                      <tbody>
                        {d.resolved.map(k => {
                          // Not a conflict: every open claim says the same thing, so the strongest of them speaks for the row.
                          const f = k.current ?? (k.state === "conflict" ? null : strongest(k.open));
                          const agreeing = !k.current && k.state !== "conflict" ? k.open.length - 1 : 0;
                          return (
                            <tr key={k.factKey} className="border-t align-top" data-testid={`known-${k.factKey}`}>
                              <th scope="row" className="py-1 pr-2 text-left font-medium">{FACT_KEY_LABEL[k.factKey]}</th>
                              <td className="py-1 pr-2"><KeyStateBadge state={k.state} /></td>
                              <td className="py-1 pr-2">{k.state === "conflict" ? Array.from(new Set([k.current, ...k.open].filter((x): x is FactRow => x != null).map(shown))).join(" vs ") : f ? shown(f) : "—"}</td>
                              <td className="py-1 pr-2">{f ? `${whoSaid(f, people)}${agreeing > 0 ? ` (and ${agreeing} more in agreement)` : ""}` : k.open.length ? `${k.open.length} open claims` : "—"}</td>
                              <td className="py-1 pr-2">{f ? documentOf(f) : "—"}</td>
                              <td className="py-1">{k.current ? `user ${k.current.reviewedByUserId}, ${day(k.current.reviewedAt)}` : "Not verified"}</td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                </Section>
                <Section title="Awaiting review" id="awaiting">
                  {!open.length && <p className="text-sm text-muted-foreground" data-testid="nothing-open">Nothing is waiting for a review.</p>}
                  {!!open.length && !p.canVerify && <p className="mb-2 text-sm" data-testid="verify-not-held">Verifying a fact is a second person's act, held by safety and management. You can see what is waiting; you cannot verify it.</p>}
                  <ul className="space-y-2">
                    {open.map(f => (
                      <li key={f.factRef} className="rounded border p-2 text-sm" data-testid={`open-${f.factRef}`}>
                        <div className="flex flex-wrap items-center justify-between gap-2"><span className="font-medium">{FACT_KEY_LABEL[f.factKey]}: {shown(f)}</span><span className="text-xs">{f.sourceKind === "machine_extracted" ? "Suggestion — not a fact" : VERIFICATION_LABEL[f.verificationStatus]}</span></div>
                        <div className="text-xs text-muted-foreground">{whoSaid(f, people)} · {documentOf(f)} · recorded {day(f.recordedAt)} by user {f.recordedByUserId}{f.supersedesFactRef ? ` · corrects ${f.supersedesFactRef}` : ""}</div>
                        {p.canVerify && (
                          <>
                            {needsDocument(f) && <p className="mt-1 text-xs" data-testid={`needs-document-${f.factRef}`}>A regulatory fact is verified against a document, and this one has none. It can be rejected, or recorded again with the document.</p>}
                            {notYetEffective(f) && <p className="mt-1 text-xs" data-testid={`not-yet-effective-${f.factRef}`}>This takes effect on {f.effectiveFrom}; it can be verified from that day. Until then the value in force stays current.</p>}
                            <div className="mt-2 flex flex-wrap items-center gap-2">
                              <Input aria-label={`Review note for ${FACT_KEY_LABEL[f.factKey]} ${shown(f)}`} className="max-w-sm" placeholder="what you checked, against which document" value={notes[f.factRef] ?? ""} onChange={e => setNotes({ ...notes, [f.factRef]: e.target.value })} />
                              <Button size="sm" disabled={p.offline || p.reviewing || !reviewable(f) || (notes[f.factRef] ?? "").trim().length < 10} onClick={() => p.onReview(f.factRef, "verified", notes[f.factRef]!.trim())}>Verify</Button>
                              <Button size="sm" variant="outline" disabled={p.offline || p.reviewing || (notes[f.factRef] ?? "").trim().length < 10} onClick={() => p.onReview(f.factRef, "rejected", notes[f.factRef]!.trim())}>Reject</Button>
                            </div>
                          </>
                        )}
                      </li>
                    ))}
                  </ul>
                </Section>
                {p.canWrite && (
                  <Section title="Record a fact" id="record">
                    <div className="grid gap-2 text-sm sm:grid-cols-2">
                      <label className="grid gap-1">Fact
                        <select className="rounded border bg-background px-2 py-1" value={rec.factKey} onChange={e => setRec({ ...rec, factKey: e.target.value as FactKey, value: "", supersedesFactRef: "" })}>
                          {FACT_KEYS.map(k => <option key={k} value={k}>{FACT_KEY_LABEL[k]}</option>)}
                        </select>
                      </label>
                      {rec.factKey === "waste_stream_code" ? (
                        <label className="grid gap-1">Value
                          <select className="rounded border bg-background px-2 py-1" value={rec.value} onChange={e => setRec({ ...rec, value: e.target.value })}>
                            <option value="">choose a waste stream</option>
                            {wasteCodeSchema.options.map(c => <option key={c} value={c}>{wasteLabel(c)}</option>)}
                          </select>
                        </label>
                      ) : rec.factKey === "tdg_status" ? (
                        <label className="grid gap-1">Value
                          <select className="rounded border bg-background px-2 py-1" value={rec.value} onChange={e => setRec({ ...rec, value: e.target.value })}>
                            <option value="">choose</option>
                            {TDG_STATUSES.map(t => <option key={t} value={t}>{TDG_STATUS_LABEL[t]}</option>)}
                          </select>
                        </label>
                      ) : (
                        <label className="grid gap-1">Value<Input value={rec.value} onChange={e => setRec({ ...rec, value: e.target.value })} placeholder={rec.factKey === "dg_class" ? "as printed, e.g. 3 (6.1)" : "as printed on the document"} /></label>
                      )}
                      <label className="grid gap-1">Who said it
                        <select className="rounded border bg-background px-2 py-1" value={rec.sourceKind} onChange={e => setRec({ ...rec, sourceKind: e.target.value as FactSourceKind })}>
                          {FACT_SOURCE_KINDS.map(k => <option key={k} value={k}>{FACT_SOURCE_LABEL[k]}</option>)}
                        </select>
                      </label>
                      {rec.sourceKind === "client_supplied" && (
                        <>
                          <label className="grid gap-1">Client contact
                            <select className="rounded border bg-background px-2 py-1" value={rec.suppliedByContactId} onChange={e => setRec({ ...rec, suppliedByContactId: e.target.value })}>
                              <option value="">not a contact on file</option>
                              {d.contacts.map(c => <option key={c.id} value={String(c.id)}>{c.displayName}</option>)}
                            </select>
                          </label>
                          <label className="grid gap-1">Or their name<Input value={rec.suppliedByName} onChange={e => setRec({ ...rec, suppliedByName: e.target.value })} /></label>
                        </>
                      )}
                      {rec.sourceKind === "machine_extracted" && (
                        <>
                          <label className="grid gap-1">Extractor<Input value={rec.extractorRef} onChange={e => setRec({ ...rec, extractorRef: e.target.value })} placeholder="what read it" /></label>
                          <label className="grid gap-1">Its confidence
                            <select className="rounded border bg-background px-2 py-1" value={rec.confidence} onChange={e => setRec({ ...rec, confidence: e.target.value })}>
                              <option value="">choose</option><option value="low">Low</option><option value="medium">Medium</option><option value="high">High</option>
                            </select>
                          </label>
                        </>
                      )}
                      <label className="grid gap-1">Document (evidence record)<Input inputMode="numeric" value={rec.evidenceRecordId} onChange={e => setRec({ ...rec, evidenceRecordId: e.target.value.replace(/\D/g, "") })} placeholder="evidence #" /></label>
                      <div className="grid gap-1">
                        <span>Not captured yet?</span>
                        {/* Offline, only a mounted runtime can take the capture (its outbox keeps it); without one the hand-off would leave for a page that cannot load. */}
                        <Button type="button" variant="outline" disabled={p.offline && !p.captureRuntime} onClick={() => { keepDraft(p.draftOwner, d.profileRef, rec); p.onCapture(); }}>Capture a document</Button>
                        <span className="text-xs text-muted-foreground" data-testid="capture-note">{p.captureRuntime
                          ? "Quick Capture keeps it on this device. A document that belongs to no job or unit is not yet filed as evidence by capture, so link the fact to the evidence record that holds the document."
                          : p.offline
                            ? "Capturing needs a connection here; this device has no capture runtime to keep it offline."
                            : "Opens the evidence surface; what you have typed here is kept. Link the fact to the evidence record that holds the document, by its number."}</span>
                      </div>
                      <label className="grid gap-1">Where in the document<Input value={rec.evidenceSection} onChange={e => setRec({ ...rec, evidenceSection: e.target.value })} placeholder="SDS §14" /></label>
                      <label className="grid gap-1">Revision<Input value={rec.revisionLabel} onChange={e => setRec({ ...rec, revisionLabel: e.target.value })} placeholder="Rev 4" /></label>
                      <label className="grid gap-1">Revision date<Input type="date" value={rec.revisionDate} onChange={e => setRec({ ...rec, revisionDate: e.target.value })} /></label>
                      <label className="grid gap-1">Effective from<Input type="date" value={rec.effectiveFrom} onChange={e => setRec({ ...rec, effectiveFrom: e.target.value })} /></label>
                      <label className="grid gap-1">Expires on<Input type="date" value={rec.expiresOn} onChange={e => setRec({ ...rec, expiresOn: e.target.value })} /></label>
                      <label className="grid gap-1">Corrects an open claim
                        <select className="rounded border bg-background px-2 py-1" value={correctable.some(f => f.factRef === rec.supersedesFactRef) ? rec.supersedesFactRef : ""} onChange={e => setRec({ ...rec, supersedesFactRef: e.target.value })}>
                          <option value="">no — a new statement</option>
                          {correctable.map(f => <option key={f.factRef} value={f.factRef}>{shown(f)} ({FACT_SOURCE_LABEL[f.sourceKind]})</option>)}
                        </select>
                      </label>
                    </div>
                    <div className="mt-2 flex items-center gap-2">
                      <Button disabled={p.offline || p.recording || !rec.value.trim()} onClick={send}>{p.recording ? "Recording…" : "Record — unverified until reviewed"}</Button>
                      <Button variant="outline" onClick={() => { setRec(EMPTY_RECORD); keepDraft(p.draftOwner, d.profileRef, null); }}>Clear</Button>
                    </div>
                  </Section>
                )}
                <Section title="History" id="history">
                  <ol className="space-y-1 text-sm" aria-label="Every fact recorded about this source">
                    {d.history.map(f => (
                      <li key={f.factRef} className="rounded border p-2" data-testid={`history-${f.factRef}`}>
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span className="font-medium">{FACT_KEY_LABEL[f.factKey]}: {shown(f)}</span>
                          <span className="text-xs">{historyStatus(f)}</span>
                        </div>
                        <div className="text-xs text-muted-foreground">{whoSaid(f, people)} · {documentOf(f)} · recorded {day(f.recordedAt)}{f.reviewedByUserId != null ? ` · reviewed by user ${f.reviewedByUserId}: ${f.reviewNote}` : ""}</div>
                      </li>
                    ))}
                    {!d.history.length && <li className="text-muted-foreground" data-testid="history-empty">Nothing has been recorded about this source yet.</li>}
                  </ol>
                </Section>
              </>
            );
          })()}
        </div>
      </div>
    </div>
  );
}
