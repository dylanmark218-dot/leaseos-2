/**
 * Credential review — the container. Reads `driverPortfolio.verificationQueue`, `expiryDashboard`
 * and `requirementList`, and writes through `credentialVerify` and `requirement{Create,Update,Retire}`.
 * It decides nothing: separation of duties, scope and state are the server's; a refusal is shown in
 * the server's words and the lists are re-read.
 */
import { useState } from "react";
import { useLocation } from "wouter";
import { trpc } from "@/lib/trpc";
import { CredentialReviewView, type Decision, type ExpiryFilters, type Notice, type ReviewTab } from "./CredentialReviewView";
import { errorText, pageStateOf } from "./pageStateOf";
import type { BindingInput } from "../walletTypes";

export default function CredentialReview() {
  const [, navigate] = useLocation();
  const utils = trpc.useUtils();
  const [tab, setTab] = useState<ReviewTab>("queue");
  const [notice, setNotice] = useState<Notice>(null);
  const [filters, setFilters] = useState<ExpiryFilters>({ within: 90 });
  const [includeRetired, setIncludeRetired] = useState(false);

  const queue = trpc.driverPortfolio.verificationQueue.useQuery({ limit: 200 }, { enabled: tab === "queue", retry: false });
  const expiry = trpc.driverPortfolio.expiryDashboard.useInfiniteQuery(
    { within: filters.within ?? 90, verification: filters.verification ?? null, readinessImpact: filters.readinessImpact ?? null, code: filters.code?.trim() || null, limit: 50 },
    { enabled: tab === "expiry", retry: false, getNextPageParam: last => last.nextCursor ?? undefined },
  );
  const requirements = trpc.driverPortfolio.requirementList.useQuery({ includeRetired, limit: 200 }, { enabled: tab === "requirements", retry: false });

  const verify = trpc.driverPortfolio.credentialVerify.useMutation();
  const create = trpc.driverPortfolio.requirementCreate.useMutation();
  const update = trpc.driverPortfolio.requirementUpdate.useMutation();
  const retire = trpc.driverPortfolio.requirementRetire.useMutation();

  const run = async (what: () => Promise<unknown>, ok: string, after: () => Promise<unknown>) => {
    setNotice(null);
    try { await what(); setNotice({ tone: "ok", text: ok }); }
    catch (e) { setNotice({ tone: "error", text: errorText(e) }); }
    finally { await after(); }
  };

  const onDecide = (d: Decision) => void run(
    () => verify.mutateAsync({ credentialId: d.credentialId, outcome: d.outcome, note: d.note ?? undefined, ...(d.expiresAt ? { expiresAt: d.expiresAt } : {}) }),
    d.outcome === "verified" ? "Verified. The driver's wallet reflects it on its next read." : "Rejected. The driver is asked to submit it again.",
    () => Promise.all([utils.driverPortfolio.verificationQueue.invalidate(), utils.driverPortfolio.expiryDashboard.invalidate()]),
  );
  const onCreate = (b: BindingInput) => void run(() => create.mutateAsync(b), "Requirement bound.", () => utils.driverPortfolio.requirementList.invalidate());
  const onChangeEnforcement = (bindingRef: string, enforcement: "mandatory" | "informational") => void run(
    () => update.mutateAsync({ bindingRef, changes: { enforcement } }), `Changed to ${enforcement}; the old binding is retired and kept.`, () => utils.driverPortfolio.requirementList.invalidate());
  const onRetire = (bindingRef: string, reason: string) => void run(() => retire.mutateAsync({ bindingRef, reason }), "Requirement retired.", () => utils.driverPortfolio.requirementList.invalidate());

  const expiryData = expiry.data
    ? { ...expiry.data.pages[0]!, alerts: expiry.data.pages.flatMap(pg => pg.alerts), nextCursor: expiry.data.pages.at(-1)!.nextCursor }
    : undefined;

  return (
    <CredentialReviewView
      tab={tab}
      onTab={t => { setTab(t); setNotice(null); }}
      notice={notice}
      onOpenOperator={id => navigate(`/credentials/operators/${id}`)}
      queue={pageStateOf(queue)}
      deciding={verify.isPending}
      onDecide={onDecide}
      expiry={pageStateOf({ data: expiryData, error: expiry.error, isPending: expiry.isPending })}
      expiryFilters={filters}
      onExpiryFilters={setFilters}
      onExpiryMore={expiry.hasNextPage && !expiry.isFetchingNextPage ? () => void expiry.fetchNextPage() : null}
      requirements={pageStateOf(requirements)}
      includeRetired={includeRetired}
      onIncludeRetired={setIncludeRetired}
      saving={create.isPending || update.isPending || retire.isPending}
      onCreate={onCreate}
      onChangeEnforcement={onChangeEnforcement}
      onRetire={onRetire}
    />
  );
}
