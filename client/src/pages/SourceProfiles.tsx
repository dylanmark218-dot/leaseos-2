/**
 * Integration Checkpoint 2 — the source-profile screen's container: sourceProfile.* for the profiles and facts, and
 * the existing customer, location and facility lists for the "add a source" choices. SourceProfilesView is the
 * surface. What the page offers follows the server's `viewer` (authorize, in the acting organization); a refusal is
 * still shown as a refusal. A document is captured through Quick Capture (`startQuickCapture`, SPINE item 3), never
 * through a picker or upload of this page's own (`./sourceProfileCapture`); what was typed before the hand-off is kept
 * for the signed-in person only (`useAuth`), never for whoever signs in next on the same device.
 */
import { useAuth } from "@/_core/hooks/useAuth";
import { trpc } from "@/lib/trpc";
import { keepPreviousData } from "@tanstack/react-query";
import { useState } from "react";
import { useLocation } from "wouter";
import { toast } from "sonner";
import { captureRuntimeAvailable, captureSourceDocument } from "./sourceProfileCapture";
import { SourceProfilesView, type ProfileDetail, type SourceProfileRow } from "./SourceProfilesView";
import type { PageState } from "../commercial/shared";

type QueryLike = { isPending: boolean; isError: boolean; error: { message: string; data?: { code?: string } | null } | null; data: unknown };
const isDenied = (e: { data?: { code?: string } | null } | null | undefined) => e?.data?.code === "FORBIDDEN" || e?.data?.code === "UNAUTHORIZED";
function stateOf<T>(q: QueryLike, data: T | undefined, emptyNote: string, isEmpty: (d: T) => boolean): PageState<T> {
  if (q.isPending) return { kind: "loading" };
  if (q.isError) return isDenied(q.error) ? { kind: "unauthorized" } : { kind: "failed", message: q.error?.message ?? "unknown error" };
  return isEmpty(data as T) ? { kind: "empty", note: emptyNote } : { kind: "loaded", data: data as T };
}
const orNull = (s: string) => (s.trim() ? s.trim() : null);

export default function SourceProfiles({ profileRef }: { profileRef?: string }) {
  const [, navigate] = useLocation();
  const utils = trpc.useUtils();
  const { user } = useAuth();
  const [customerFilter, setCustomerFilter] = useState("");
  const selected = profileRef ?? null;
  // The previous page stays on screen while a narrowed read loads, so the filter and the flags do not flicker away.
  const list = trpc.sourceProfile.list.useQuery({ accountRef: customerFilter || undefined }, { placeholderData: keepPreviousData });
  const profile = trpc.sourceProfile.get.useQuery({ profileRef: selected ?? "" }, { enabled: selected !== null });
  const viewer = profile.data?.viewer ?? list.data?.viewer;
  const customers = trpc.customerCommercial.customers.list.useQuery({}, { retry: false, enabled: viewer?.canChooseCustomer === true });
  const locations = trpc.fieldRoute.locations.list.useQuery(undefined, { retry: false, enabled: viewer?.canWrite === true });
  const facilities = trpc.fieldRoute.compliance.facilities.list.useQuery(undefined, { retry: false, enabled: viewer?.canWrite === true });
  const refresh = () => { void utils.sourceProfile.list.invalidate(); if (selected) void utils.sourceProfile.get.invalidate({ profileRef: selected }); };
  const onErr = (e: { message: string }) => toast.error(e.message);
  const create = trpc.sourceProfile.create.useMutation({ onSuccess: r => { toast.success("Source added"); refresh(); navigate(`/source-profiles/${r.profileRef}`); }, onError: onErr });
  const record = trpc.sourceProfile.factRecord.useMutation({ onSuccess: r => { toast.success(`Recorded ${r.value} — unverified until a second person reviews it`); refresh(); }, onError: onErr });
  const review = trpc.sourceProfile.factReview.useMutation({ onSuccess: r => { toast.success(r.verificationStatus === "verified" ? "Verified" : "Rejected"); refresh(); }, onError: onErr });
  return (
    <SourceProfilesView
      offline={typeof navigator !== "undefined" && !navigator.onLine}
      list={stateOf<SourceProfileRow[]>(list, list.data?.profiles, "No source is recorded yet. A source is a customer's tank, container or pit at one of its sites.", d => d.length === 0)}
      truncated={list.data?.truncated ?? false}
      customerFilter={customerFilter} onCustomerFilter={setCustomerFilter} filterCustomers={list.data?.customers ?? []}
      selected={selected} onSelect={ref => navigate(ref ? `/source-profiles/${ref}` : "/source-profiles")}
      profile={selected ? stateOf<ProfileDetail>(profile, profile.data, "", () => false) : { kind: "loading" }}
      customers={(customers.data ?? []).map(c => ({ value: c.accountRef, label: c.name }))}
      locations={(locations.data ?? []).map(l => ({ value: String(l.id), label: `${l.name} (${l.surfaceLsd})` }))}
      facilities={(facilities.data ?? []).map(f => ({ value: String(f.id), label: f.name }))}
      canWrite={viewer?.canWrite === true} canVerify={viewer?.canVerify === true} canChooseCustomer={viewer?.canChooseCustomer === true}
      onCreate={i => create.mutate({ accountRef: i.accountRef, site: i.siteKind === "location" ? { kind: "location", locationIdentityId: i.siteId } : { kind: "facility", facilityId: i.siteId }, sourceKind: i.sourceKind as never, label: i.label, clientIdentifier: orNull(i.clientIdentifier) })}
      creating={create.isPending}
      onRecord={(ref, i, done) => record.mutate({
        profileRef: ref, factKey: i.factKey, value: i.value, sourceKind: i.sourceKind,
        suppliedByContactId: i.sourceKind === "client_supplied" ? i.suppliedByContactId : null, suppliedByName: i.sourceKind === "client_supplied" ? orNull(i.suppliedByName) : null,
        extractorRef: i.sourceKind === "machine_extracted" ? orNull(i.extractorRef) : null, confidence: i.sourceKind === "machine_extracted" && i.confidence ? (i.confidence as "low" | "medium" | "high") : null,
        evidenceRecordId: i.evidenceRecordId, evidenceSection: orNull(i.evidenceSection), revisionLabel: orNull(i.revisionLabel), revisionDate: orNull(i.revisionDate), effectiveFrom: orNull(i.effectiveFrom), expiresOn: orNull(i.expiresOn),
        supersedesFactRef: orNull(i.supersedesFactRef),
      }, { onSuccess: () => done() })}
      recording={record.isPending}
      onCapture={captureSourceDocument} captureRuntime={captureRuntimeAvailable()} draftOwner={user?.id ?? null}
      onReview={(factRef, decision, note) => review.mutate({ factRef, decision, note })} reviewing={review.isPending}
    />
  );
}
