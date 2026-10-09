/**
 * S0 — Sync status. Every record this device holds for the server, in its sync state, and the one
 * place a person retries a refused one. Presentational; `SyncStatusPanel` reads the stores.
 *
 * All six states are always shown, zeros included: "nothing failed" is a fact to state, and a state
 * that disappears when empty reads the same as one nobody checked.
 */
import { SYNC_STATES } from "../boardModel";
import { presentState, retryAbility, STATE_NAMES, syncCounts, unsynced, type SourceState, type SyncRecord, type SyncSource } from "../fieldModels";

export type SyncStatusViewProps = {
  board: SourceState;
  device: SourceState;
  /** Whether the device runtime offers a retry for its refused captures. */
  deviceCanRetry: boolean;
  online: boolean;
  /** localIds being retried now. */
  retrying: readonly string[];
  onRetry: (r: SyncRecord) => void;
};

const TONE = { pending: "bg-[#fff4e5] text-[#8a4b0a]", ok: "bg-[#e6f4ea] text-[#1e6b3a]", failed: "bg-[#fdecec] text-[#b42318]", attention: "bg-[#fdf2e0] text-[#7a3e00]" } as const;
const SOURCE_NAME: Record<SyncSource, string> = { board: "Board messages", device: "Captures on this device" };

const loaded = (s: SourceState): SyncRecord[] => (s.kind === "loaded" ? s.records : []);

export function SyncStatusView(props: SyncStatusViewProps) {
  const all = [...loaded(props.board), ...loaded(props.device)];
  const counts = syncCounts(all);
  const waiting = unsynced(all);
  return (
    <section aria-labelledby="sync-status-heading" className="min-w-0 space-y-4">
      <div className="flex flex-wrap items-baseline gap-2">
        <h2 id="sync-status-heading" className="text-lg font-semibold">Sync status</h2>
        <span className="text-sm text-[#5b6b82]">{props.online ? "Online" : "Offline — nothing is sent until the connection is back"}</span>
      </div>

      <dl aria-label="Records by sync state" className="grid grid-cols-2 gap-2 sm:grid-cols-3">
        {SYNC_STATES.map(s => (
          <div key={s} className="rounded-lg border border-[#dfe5ee] bg-white p-2">
            <dt className="text-xs text-[#5b6b82]">{STATE_NAMES[s]}</dt>
            <dd className="text-xl font-semibold">{counts[s]}</dd>
          </div>
        ))}
      </dl>

      {(["board", "device"] as const).map(src => {
        const s = props[src];
        return (
          <p key={src} className="text-sm text-[#5b6b82]">
            <span className="font-medium text-[#172033]">{SOURCE_NAME[src]}:</span>{" "}
            {s.kind === "loading" ? "reading…" : s.kind === "failed" ? <span role="alert" className="text-[#b42318]">could not be read — {s.message}. Counts above leave these out.</span> : s.kind === "absent" ? s.reason : `${s.records.length} on this device${s.note ? ` — ${s.note}` : ""}`}
          </p>
        );
      })}

      <h3 className="text-base font-semibold">Not yet on the server</h3>
      {waiting.length === 0 ? (
        <p className="text-sm text-[#5b6b82]">Nothing is waiting in the stores that could be read.</p>
      ) : (
        <ul className="space-y-2">
          {waiting.map(r => {
            const p = presentState(r.syncState);
            const can = retryAbility(r, props.deviceCanRetry);
            const busy = props.retrying.includes(r.localId);
            return (
              <li key={`${r.source}:${r.localId}`} className="min-w-0 rounded-lg border border-[#dfe5ee] bg-white p-3">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="min-w-0 break-words font-medium">{r.title}</span>
                  <span className={`rounded-full px-2 py-0.5 text-xs ${TONE[p.tone]}`}>{p.label}</span>
                </div>
                <p className="mt-1 text-xs text-[#5b6b82]">
                  {SOURCE_NAME[r.source]} · captured {r.capturedAt}{r.attempts > 0 ? ` · ${r.attempts} attempt${r.attempts === 1 ? "" : "s"}` : ""}
                </p>
                {r.lastError && <p className="mt-1 break-words text-sm text-[#b42318]">{r.lastError}</p>}
                {can.canRetry ? (
                  <button onClick={() => props.onRetry(r)} disabled={busy} className="mt-2 inline-flex min-h-[44px] items-center rounded-lg bg-[#132a4a] px-3 text-sm text-white disabled:opacity-60">
                    {busy ? "Retrying…" : `Retry ${r.title.toLowerCase()}`}
                  </button>
                ) : can.why ? <p className="mt-1 text-sm text-[#5b6b82]">{can.why}</p> : null}
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
