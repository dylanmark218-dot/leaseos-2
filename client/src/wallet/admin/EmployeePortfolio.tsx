/**
 * One driver's portfolio — the container. Reads `driverPortfolio.portfolio` (which records that it
 * was opened) and pages `auditHistory`. An operator another organization owns is "not found" from
 * the server, and is shown as that failure.
 */
import { useEffect, useState } from "react";
import { useLocation } from "wouter";
import { trpc } from "@/lib/trpc";
import { EmployeePortfolioView } from "./EmployeePortfolioView";
import { errorText, pageStateOf } from "./pageStateOf";
import type { AuditPage } from "../walletTypes";

export default function EmployeePortfolio({ operatorId }: { operatorId: number }) {
  const [, navigate] = useLocation();
  const valid = Number.isInteger(operatorId) && operatorId > 0;
  // Opening the portfolio writes an access row; it is not re-read on window focus.
  // Opening the portfolio writes an access row, so it is read once per visit — not again on focus or
  // reconnect — and each read is a real opening.
  const portfolio = trpc.driverPortfolio.portfolio.useQuery({ operatorId }, { enabled: valid, retry: false, refetchOnWindowFocus: false, refetchOnReconnect: false, staleTime: Infinity });
  // auditHistory pages by `beforeId`, not a tRPC cursor: the first page is a query, older pages are fetched and kept.
  const audit = trpc.driverPortfolio.auditHistory.useQuery({ operatorId, limit: 50 }, { enabled: valid, retry: false, refetchOnWindowFocus: false, refetchOnReconnect: false });
  const utils = trpc.useUtils();
  const [older, setOlder] = useState<{ events: AuditPage["events"]; nextBeforeId: number | null } | null>(null);
  const [olderError, setOlderError] = useState<string | null>(null);
  const [loadingOlder, setLoadingOlder] = useState(false);
  // Older pages hang off the first page they were fetched from; a re-read of the first page starts over,
  // so a shifted page boundary can neither drop nor repeat an event.
  const firstPageAt = audit.dataUpdatedAt;
  useEffect(() => { setOlder(null); setOlderError(null); }, [firstPageAt]);
  const events = audit.data ? [...audit.data.events, ...(older?.events ?? [])] : undefined;
  const nextBeforeId = older ? older.nextBeforeId : audit.data?.nextBeforeId ?? null;
  const loadOlder = async () => {
    if (nextBeforeId == null) return;
    setLoadingOlder(true);
    setOlderError(null);
    try {
      const page = await utils.driverPortfolio.auditHistory.fetch({ operatorId, limit: 50, beforeId: nextBeforeId });
      setOlder(o => ({ events: [...(o?.events ?? []), ...page.events], nextBeforeId: page.nextBeforeId }));
    } catch (e) {
      setOlderError(errorText(e));
    } finally {
      setLoadingOlder(false);
    }
  };
  return (
    <EmployeePortfolioView
      portfolio={valid ? pageStateOf(portfolio) : { kind: "failed", message: `"${String(operatorId)}" is not an operator` }}
      audit={olderError ? { kind: "failed", message: olderError } : pageStateOf({ data: events, error: audit.error, isPending: audit.isPending })}
      onAuditMore={nextBeforeId != null && !loadingOlder ? () => void loadOlder() : null}
      onBack={() => navigate("/credentials")}
    />
  );
}
