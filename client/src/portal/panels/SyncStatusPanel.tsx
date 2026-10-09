/**
 * S0 — Sync status, live. Reads the two stores a record can wait in on this device — the Board's
 * queue and the field runtime's outbox — and renders `SyncStatusView`.
 *
 * In a plain browser no field runtime is mounted (`runtimeBootstrap.ts` is not called), so there is
 * no capture outbox here, and the screen says that rather than showing an empty list as if it had
 * been read. The Board's queue is opened under the same scope the Board uses: the organization the
 * session acts for and the signed-in person.
 */
import { useCallback, useEffect, useState } from "react";
import { trpc } from "@/lib/trpc";
import type { LocalCapture } from "../../runtime/contracts";
import { toSyncRecord, type SourceState, type SyncRecord } from "../fieldModels";
import { boardQueue } from "./BoardPanel";
import { SyncStatusView } from "./SyncStatusView";

type RuntimeLike = { captures?: () => Promise<LocalCapture[]>; retry?: (localId: string) => Promise<void> };
const runtime = (): RuntimeLike | undefined => (globalThis as { leaseosRuntime?: RuntimeLike }).leaseosRuntime;

const message = (e: unknown) => (e instanceof Error ? e.message : String(e));

/**
 * Both stores, re-read every 15 seconds. `userId` comes from the caller's own `auth.me`, so each
 * screen that shows sync state declares that call in its own panel contract.
 */
export function useSyncSources(orgKey: string | null, userId: number | null, identityPending: boolean) {
  const [board, setBoard] = useState<SourceState>({ kind: "loading" });
  const [device, setDevice] = useState<SourceState>({ kind: "loading" });

  const read = useCallback(async () => {
    if (!orgKey || !userId) {
      setBoard(identityPending ? { kind: "loading" } : { kind: "absent", reason: "not open — no signed-in person in an organization, so nothing is listed" });
    } else {
      try {
        const { queue, durable } = boardQueue();
        await queue.open({ orgKey, userId });
        const records = (await queue.list()).map(c => toSyncRecord(c, "board"));
        // The browser's Board queue is in memory: an unsent message does not survive closing the tab.
        setBoard({ kind: "loaded", records, note: durable ? undefined : "held in this tab's memory only — closing it loses anything not yet sent" });
      } catch (e) { setBoard({ kind: "failed", message: message(e) }); }
    }
    const rt = runtime();
    if (!rt) setDevice({ kind: "absent", reason: "no field runtime on this browser — captures are not stored here, so there is nothing of them to sync" });
    else if (!rt.captures) setDevice({ kind: "absent", reason: "this device's runtime does not list its records" });
    else {
      try { setDevice({ kind: "loaded", records: (await rt.captures()).map(c => toSyncRecord(c, "device")) }); }
      catch (e) { setDevice({ kind: "failed", message: message(e) }); }
    }
  }, [orgKey, userId, identityPending]);

  useEffect(() => {
    void read();
    const h = setInterval(() => { void read(); }, 15_000);
    return () => clearInterval(h);
  }, [read]);

  return { board, device, read };
}

export function SyncStatusPanel({ online, orgKey }: { online: boolean; orgKey: string | null }) {
  const me = trpc.auth.me.useQuery();
  const { board, device, read } = useSyncSources(orgKey, me.data?.id ?? null, me.isPending);
  const [retrying, setRetrying] = useState<string[]>([]);

  const onRetry = async (r: SyncRecord) => {
    setRetrying(ids => [...ids, r.localId]);
    try {
      if (r.source === "board") {
        const { queue } = boardQueue();
        await queue.retry(r.localId);
        await queue.flush();
      } else {
        await runtime()?.retry?.(r.localId);
      }
    } catch { /* the store keeps the reason; the re-read shows it */ }
    finally {
      setRetrying(ids => ids.filter(id => id !== r.localId));
      await read();
    }
  };

  return <SyncStatusView board={board} device={device} deviceCanRetry={Boolean(runtime()?.retry)} online={online} retrying={retrying} onRetry={r => { void onRetry(r); }} />;
}
