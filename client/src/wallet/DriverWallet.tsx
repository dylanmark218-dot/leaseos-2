/**
 * The Driver Wallet — the container. It reads `driverPortfolio.myWallet` (and, for one credential,
 * `myCredentialHistory`), keeps the last answer on this device for when there is no signal, and
 * hands the views what to show. It decides nothing about readiness: the status is the server's
 * headline put through the shared `walletStatusAt`, judged against the clock at every render, so a
 * saved answer turns STALE on screen at the server's `validUntil` without a reload.
 *
 * The rules of its sources:
 *   - live is an answer read during this visit that did not fail. An answer held over from before
 *     (another organization's, or one whose re-read failed) is never shown as live;
 *   - a refusal (no operator here, no permission) shows no wallet, and forgets the saved copy;
 *   - otherwise, offline or unreachable: the saved copy for this user in this organization, labelled
 *     as saved and when. No copy: an alert, never an empty wallet that reads as clear.
 *
 * Offline launch: with no signal there is no session to ask, so the page is served outside the
 * signed-in layout and opens the copy of whoever last read a wallet on this device (`WalletPage`).
 */
import { useEffect, useMemo, useRef, useState } from "react";
import { useLocation } from "wouter";
import { trpc } from "@/lib/trpc";
import { useAuth } from "@/_core/hooks/useAuth";
import DashboardLayout from "@/components/DashboardLayout";
import { CredentialDetailView, type HistoryState } from "./CredentialDetailView";
import { DriverWalletView, type WalletScreenState } from "./DriverWalletView";
import { clearWallet, forDevice, lastIdentity, loadWallet, saveWallet, walletStore, type WalletIdentity } from "./walletCache";
import { cardAt, msUntilStale, statusNow, type WalletSource } from "./walletModel";
import type { MyWallet } from "./walletTypes";

export function useOnline(): boolean {
  const [online, setOnline] = useState(() => (typeof navigator === "undefined" ? true : navigator.onLine));
  useEffect(() => {
    const on = () => setOnline(true), off = () => setOnline(false);
    window.addEventListener("online", on);
    window.addEventListener("offline", off);
    return () => { window.removeEventListener("online", on); window.removeEventListener("offline", off); };
  }, []);
  return online;
}

/** Re-renders each minute and exactly at the stale moment; the status itself is judged at render. */
function useTick(source: WalletSource | null): void {
  const [, setTick] = useState(0);
  useEffect(() => {
    const minute = window.setInterval(() => setTick(t => t + 1), 60_000);
    return () => window.clearInterval(minute);
  }, []);
  useEffect(() => {
    if (!source) return;
    const ms = msUntilStale(source, new Date());
    if (ms == null) return;
    // setTimeout holds at most ~24.8 days; the minute tick covers anything further out.
    const t = window.setTimeout(() => setTick(x => x + 1), Math.min(ms + 50, 2_000_000_000));
    return () => window.clearTimeout(t);
  }, [source]);
}

const codeOf = (e: unknown) => (e as { data?: { code?: string } } | null)?.data?.code;
const REFUSED = new Set(["FORBIDDEN", "UNAUTHORIZED", "NOT_FOUND"]);
/** The single tenant has no organization reference; its copies are filed under this key. */
const SINGLE_TENANT_KEY = "single-tenant";

/**
 * The route. Online: inside the signed-in layout, as every page. Offline: there is no session to
 * ask (the sign-in check would wait for a network that is not there), so the wallet opens on its own.
 */
export function WalletPage({ code }: { code?: string }) {
  const online = useOnline();
  return online ? <DashboardLayout><DriverWallet code={code} /></DashboardLayout> : <DriverWallet code={code} />;
}

export default function DriverWallet({ code }: { code?: string }) {
  const [, navigate] = useLocation();
  const online = useOnline();
  const store = useMemo(() => walletStore(), []);
  const { user } = useAuth();
  const session = trpc.session.context.useQuery({}, { enabled: online, retry: false, refetchOnWindowFocus: false });

  // Whose wallet: the session's when online, else the last reader's on this device.
  const [offlineIdentity, setOfflineIdentity] = useState<WalletIdentity | null | undefined>(undefined);
  useEffect(() => {
    if (online) return;
    let live = true;
    void lastIdentity(store).then(id => { if (live) setOfflineIdentity(id); });
    return () => { live = false; };
  }, [online, store]);
  const onlineIdentity: WalletIdentity | null = user && session.data
    ? { userId: user.id, orgKey: session.data.activeOrganization?.orgRef ?? SINGLE_TENANT_KEY }
    : null;
  const identity = online ? onlineIdentity : offlineIdentity ?? null;
  const idKey = identity ? `${identity.userId}:${identity.orgKey}` : null;

  const wallet = trpc.driverPortfolio.myWallet.useQuery(undefined, { enabled: online && onlineIdentity != null, retry: online ? 1 : false });
  const history = trpc.driverPortfolio.myCredentialHistory.useQuery({ code: code ?? "" }, { enabled: !!code && online, retry: false });

  // Only an answer read during this visit is live: data held from before (another organization's,
  // or a previous session's) is not, whatever the cache still holds.
  const mountedAt = useRef(Date.now());
  const errCode = codeOf(wallet.error);
  const refused = errCode != null && REFUSED.has(errCode);
  const liveData = online && wallet.data && !wallet.isError && wallet.dataUpdatedAt >= mountedAt.current ? wallet.data : null;

  // The saved copy for this identity. A save made during this visit wins over a load still in flight.
  const [saved, setSaved] = useState<{ key: string; copy: { wallet: MyWallet; savedAt: Date } | null } | null>(null);
  const savedThisVisit = useRef<string | null>(null);
  useEffect(() => {
    if (!identity || !idKey) return;
    let live = true;
    void loadWallet(store, identity).then(copy => { if (live && savedThisVisit.current !== idKey) setSaved({ key: idKey, copy }); });
    return () => { live = false; };
  }, [store, idKey]);
  useEffect(() => {
    if (!onlineIdentity || !liveData) return;
    const at = new Date();
    const key = `${onlineIdentity.userId}:${onlineIdentity.orgKey}`;
    savedThisVisit.current = key;
    void saveWallet(store, onlineIdentity, liveData, at);
    setSaved({ key, copy: { wallet: forDevice(liveData), savedAt: at } });
  }, [store, liveData]);
  useEffect(() => {
    // The server refused the wallet: the copy on this device is not shown again.
    if (!refused || !onlineIdentity) return;
    void clearWallet(store, onlineIdentity);
    setSaved({ key: `${onlineIdentity.userId}:${onlineIdentity.orgKey}`, copy: null });
  }, [store, refused, idKey]);
  const copy = saved && saved.key === idKey ? saved.copy : null;
  const copyKnown = saved != null && saved.key === idKey;

  const source: WalletSource | null =
    refused ? null
    : liveData ? { kind: "live", wallet: liveData }
    : copy && (!online || wallet.isError) ? { kind: "cached", wallet: copy.wallet, savedAt: copy.savedAt, reason: online ? "read_failed" : "offline" }
    : null;
  useTick(source);
  const now = new Date();

  const state: WalletScreenState =
    errCode === "FORBIDDEN" || errCode === "UNAUTHORIZED" ? { kind: "unauthorized" }
    : errCode === "NOT_FOUND" ? { kind: "no_operator", message: wallet.error!.message }
    : source ? { kind: "loaded", source }
    : wallet.isError ? { kind: "failed", message: wallet.error.message, offline: false }
    : !online && (offlineIdentity === null || copyKnown) ? { kind: "failed", message: "offline", offline: true }
    : online && session.isError ? { kind: "failed", message: session.error.message, offline: false }
    : { kind: "loading" };

  if (code) {
    const raw = source?.wallet.cards.find(c => c.kind === "credential" && c.code === code) ?? null;
    const h: HistoryState =
      !online ? { kind: "offline" }
      : history.isError ? { kind: "failed", message: history.error.message }
      : history.data ? { kind: "loaded", data: history.data }
      : { kind: "loading" };
    return (
      <CredentialDetailView
        code={code}
        card={raw && source ? cardAt(raw, now, source) : null}
        cardIsCached={source?.kind === "cached"}
        stale={source ? statusNow(source, now) === "STALE" : false}
        history={h}
        onBack={() => navigate("/wallet")}
      />
    );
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
