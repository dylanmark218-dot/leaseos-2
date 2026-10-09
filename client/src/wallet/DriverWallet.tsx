/**
 * The Driver Wallet — the container. It reads `driverPortfolio.myWallet` (and, for one credential,
 * `myCredentialHistory`), keeps the last answer on this device for when there is no signal, and
 * hands the views what to show. It decides nothing about readiness: the status is the server's
 * headline put through the shared `walletStatusAt`, re-evaluated as the clock moves, so a cached
 * answer turns STALE on screen at the server's `validUntil` without a reload.
 *
 * Offline or unreachable: the saved copy, labelled as saved and when. No saved copy: an alert, never
 * an empty wallet that reads as clear. The live answer always wins over the saved one.
 */
import { useEffect, useMemo, useState } from "react";
import { useLocation } from "wouter";
import { trpc } from "@/lib/trpc";
import { useAuth } from "@/_core/hooks/useAuth";
import { CredentialDetailView, type HistoryState } from "./CredentialDetailView";
import { DriverWalletView, type WalletScreenState } from "./DriverWalletView";
import { forDevice, loadWallet, saveWallet, walletStore } from "./walletCache";
import { msUntilStale, type WalletSource } from "./walletModel";
import type { MyWallet } from "./walletTypes";

function useOnline(): boolean {
  const [online, setOnline] = useState(() => (typeof navigator === "undefined" ? true : navigator.onLine));
  useEffect(() => {
    const on = () => setOnline(true), off = () => setOnline(false);
    window.addEventListener("online", on);
    window.addEventListener("offline", off);
    return () => { window.removeEventListener("online", on); window.removeEventListener("offline", off); };
  }, []);
  return online;
}

/** The clock the status is judged against: ticks each minute, and exactly at the stale moment. */
function useNow(source: WalletSource | null): Date {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const minute = window.setInterval(() => setNow(new Date()), 60_000);
    return () => window.clearInterval(minute);
  }, []);
  useEffect(() => {
    if (!source) return;
    const ms = msUntilStale(source, new Date());
    if (ms == null) return;
    // setTimeout holds at most ~24.8 days; the minute tick covers anything further out.
    const t = window.setTimeout(() => setNow(new Date()), Math.min(ms + 50, 2_000_000_000));
    return () => window.clearTimeout(t);
  }, [source]);
  return now;
}

const codeOf = (e: unknown) => (e as { data?: { code?: string } } | null)?.data?.code;

export default function DriverWallet({ code }: { code?: string }) {
  const [, navigate] = useLocation();
  const { user } = useAuth();
  const userId = user?.id ?? null;
  const online = useOnline();
  const store = useMemo(() => walletStore(), []);

  const wallet = trpc.driverPortfolio.myWallet.useQuery(undefined, { enabled: userId != null && online, retry: online ? 1 : false });
  const history = trpc.driverPortfolio.myCredentialHistory.useQuery({ code: code ?? "" }, { enabled: !!code && online, retry: false });

  const [saved, setSaved] = useState<{ wallet: MyWallet; savedAt: Date } | null | undefined>(undefined);
  useEffect(() => {
    if (userId == null) return;
    let live = true;
    void loadWallet(store, userId).then(s => { if (live) setSaved(s); });
    return () => { live = false; };
  }, [store, userId]);
  useEffect(() => {
    if (userId == null || !wallet.data) return;
    const at = new Date();
    void saveWallet(store, userId, wallet.data, at);
    // The copy going offline mid-shift falls back to is this one, as the device holds it.
    setSaved({ wallet: forDevice(wallet.data), savedAt: at });
  }, [store, userId, wallet.data]);

  const errCode = codeOf(wallet.error);
  const source: WalletSource | null =
    wallet.data && online ? { kind: "live", wallet: wallet.data }
    : saved && (!online || wallet.isError) ? { kind: "cached", wallet: saved.wallet, savedAt: saved.savedAt, reason: online ? "read_failed" : "offline" }
    : null;
  const now = useNow(source);

  const state: WalletScreenState =
    source ? { kind: "loaded", source }
    : errCode === "FORBIDDEN" || errCode === "UNAUTHORIZED" ? { kind: "unauthorized" }
    : errCode === "NOT_FOUND" ? { kind: "no_operator", message: wallet.error!.message }
    : wallet.isError ? { kind: "failed", message: wallet.error.message, offline: false }
    : !online && saved === null ? { kind: "failed", message: "offline", offline: true }
    : { kind: "loading" };

  if (code) {
    const card = source?.wallet.cards.find(c => c.kind === "credential" && c.code === code) ?? null;
    const h: HistoryState =
      !online ? { kind: "offline" }
      : history.isError ? { kind: "failed", message: history.error.message }
      : history.data ? { kind: "loaded", data: history.data }
      : { kind: "loading" };
    return <CredentialDetailView code={code} card={card} cardIsCached={source?.kind === "cached"} history={h} onBack={() => navigate("/wallet")} />;
  }

  return (
    <DriverWalletView
      state={state}
      now={now}
      online={online}
      refreshing={wallet.isFetching}
      onRefresh={() => void wallet.refetch()}
      onOpenCredential={c => navigate(`/wallet/credentials/${encodeURIComponent(c)}`)}
    />
  );
}
