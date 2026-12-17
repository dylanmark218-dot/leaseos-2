/**
 * Agent goals — desktop only.
 *
 * The route that mounts this page is compiled into the Tauri build alone
 * (`VITE_LEASEOS_SHELL=tauri`). The page also renders nothing unless it is
 * inside a Tauri webview, so opening that build in a browser does not show it.
 */

import { useEffect, useMemo, useRef, useState } from "react";
import { useLocation } from "wouter";
import { Button } from "@/components/ui/button";
import { browserStore, runningInsideTauri, type KeyValueStore } from "./shell";
import {
  HUB_POLL_MS,
  HUB_TOKEN_STORAGE_KEY,
  HUB_URL_STORAGE_KEY,
  browserHubTransport,
  controlHubGoal,
  goalActions,
  goalStatusLabel,
  hubRevisionNotice,
  loadHubGoals,
  normalizeHubToken,
  resolveHubBaseUrl,
  type GoalsSnapshot,
  type HubGoal,
  type HubTransport,
} from "./hubGoals";

export function AgentGoalsPage(props: {
  /** Tests pass this. Production uses the Tauri global. */
  shell?: "tauri" | "browser";
  transport?: HubTransport;
  storage?: KeyValueStore;
  env?: { VITE_AGENTS_HUB_URL?: string; VITE_AGENTS_HUB_TOKEN?: string };
  pollMs?: number;
}) {
  const visible = props.shell === "tauri" || (props.shell !== "browser" && runningInsideTauri());
  const storage = props.storage ?? browserStore();
  const env = props.env ?? {
    VITE_AGENTS_HUB_URL: import.meta.env.VITE_AGENTS_HUB_URL,
    VITE_AGENTS_HUB_TOKEN: import.meta.env.VITE_AGENTS_HUB_TOKEN,
  };
  // Stable when the caller does not inject one. A new function every render would refetch forever.
  const transport = useMemo(() => props.transport ?? browserHubTransport(), [props.transport]);
  const pollMs = props.pollMs ?? HUB_POLL_MS;

  const [storedUrl, setStoredUrl] = useState(() => storage.get(HUB_URL_STORAGE_KEY));
  const [storedToken, setStoredToken] = useState(() => storage.get(HUB_TOKEN_STORAGE_KEY) ?? env.VITE_AGENTS_HUB_TOKEN ?? null);
  const [urlDraft, setUrlDraft] = useState(storedUrl ?? "");
  const [tokenDraft, setTokenDraft] = useState("");
  const [tokenVisible, setTokenVisible] = useState(false);
  const [formMessage, setFormMessage] = useState<string | null>(null);
  const [snapshot, setSnapshot] = useState<GoalsSnapshot | null>(null);
  const [rowMessage, setRowMessage] = useState<{ id: string; message: string } | null>(null);
  const [pendingId, setPendingId] = useState<string | null>(null);
  const [reload, setReload] = useState(0);
  const [, navigate] = useLocation();
  // A list that started before a pause, resume, or cancel must not paint over that result.
  const listEpoch = useRef(0);
  const pollAbort = useRef<AbortController | null>(null);
  // The hub a control was sent to. A late answer is dropped once this changes.
  const connectionRef = useRef("");

  const address = resolveHubBaseUrl({ envUrl: env.VITE_AGENTS_HUB_URL, storedUrl });
  const baseUrl = address.ok ? address.url : null;
  const token = normalizeHubToken(storedToken);
  const tokenRejected = Boolean(storedToken?.trim()) && token == null;
  const connectionKey = `${baseUrl ?? ""}\n${token ?? ""}`;
  connectionRef.current = connectionKey;
  // Drop the previous hub's goals before paint, so they cannot be sent to the new address.
  const [listedFor, setListedFor] = useState(connectionKey);
  if (listedFor !== connectionKey) {
    setListedFor(connectionKey);
    setSnapshot(null);
    setRowMessage(null);
    setPendingId(null);
  }

  useEffect(() => {
    if (!visible || baseUrl == null || tokenRejected) return;
    let cancelled = false;
    let inFlight: AbortController | null = null;
    const run = () => {
      // A slow answer is still the current list. Aborting it on every tick would leave the screen checking forever.
      if (inFlight && !inFlight.signal.aborted) return;
      const current = new AbortController();
      inFlight = current;
      pollAbort.current = current;
      const signal = current.signal;
      const epoch = listEpoch.current;
      void loadHubGoals({ baseUrl, token, transport, signal }).then(next => {
        if (inFlight === current) inFlight = null;
        if (cancelled || signal.aborted || next.state === "aborted" || epoch !== listEpoch.current) return;
        setSnapshot(prev => (prev && JSON.stringify(prev) === JSON.stringify(next) ? prev : next));
      });
    };
    run();
    const timer = window.setInterval(run, pollMs);
    return () => {
      cancelled = true;
      inFlight?.abort();
      window.clearInterval(timer);
    };
  }, [visible, baseUrl, token, tokenRejected, transport, pollMs, reload]);

  if (!visible) return null;

  const onSave = () => {
    const nextUrl = urlDraft.trim();
    let resolvedUrl: string | null = null;
    if (nextUrl) {
      const resolved = resolveHubBaseUrl({ storedUrl: nextUrl });
      if (!resolved.ok) {
        setFormMessage(resolved.message);
        return;
      }
      resolvedUrl = resolved.url;
    }
    const nextToken = tokenDraft.trim();
    // An empty token field leaves the saved token. Clearing it is its own button.
    let normalized: string | null = null;
    if (nextToken) {
      normalized = normalizeHubToken(nextToken);
      if (!normalized) {
        setFormMessage("That is not a hub session token. Paste the token, or the hub launch URL that contains #token=.");
        return;
      }
    }
    if (resolvedUrl == null) {
      storage.remove(HUB_URL_STORAGE_KEY);
      setStoredUrl(null);
    } else {
      storage.set(HUB_URL_STORAGE_KEY, resolvedUrl);
      setStoredUrl(resolvedUrl);
      setUrlDraft(resolvedUrl);
    }
    if (normalized) {
      storage.set(HUB_TOKEN_STORAGE_KEY, normalized);
      setStoredToken(normalized);
      setTokenDraft("");
    }
    const keptToken = normalized ?? token;
    const nextAddress = resolveHubBaseUrl({ envUrl: env.VITE_AGENTS_HUB_URL, storedUrl: resolvedUrl });
    connectionRef.current = `${nextAddress.ok ? nextAddress.url : ""}\n${keptToken ?? ""}`;
    setFormMessage(null);
    setReload(n => n + 1);
  };

  const onClearToken = () => {
    storage.remove(HUB_TOKEN_STORAGE_KEY);
    setStoredToken(null);
    setTokenDraft("");
    const nextAddress = resolveHubBaseUrl({ envUrl: env.VITE_AGENTS_HUB_URL, storedUrl });
    connectionRef.current = `${nextAddress.ok ? nextAddress.url : ""}\n`;
    setFormMessage(null);
    setReload(n => n + 1);
  };

  const onControl = (goal: HubGoal, action: "pause" | "resume" | "cancel") => {
    if (!address.ok || pendingId) return;
    const startedFor = connectionRef.current;
    pollAbort.current?.abort();
    setPendingId(goal.id);
    void controlHubGoal({ baseUrl: address.url, token, id: goal.id, action, transport }).then(result => {
      // A control sent to the previous hub must not clear a newer one on the same goal id.
      setPendingId(current => (connectionRef.current === startedFor && current === goal.id ? null : current));
      if (connectionRef.current !== startedFor) return;
      if (!result.ok) {
        if (result.snapshot.state === "aborted") return;
        if (result.snapshot.state === "error") {
          setRowMessage({ id: goal.id, message: result.snapshot.message });
          return;
        }
        setSnapshot(result.snapshot);
        return;
      }
      listEpoch.current += 1;
      setRowMessage(null);
      setSnapshot(prev => prev?.state === "ready"
        ? { ...prev, goals: prev.goals.map(item => item.id === result.goal.id ? result.goal : item) }
        : prev);
    });
  };

  const revisionNotice = snapshot?.state === "ready" ? hubRevisionNotice(snapshot.revision) : null;

  return (
    <main className="min-h-screen bg-background px-6 py-8 text-foreground" data-testid="agent-goals">
      <div className="mx-auto flex w-full max-w-3xl flex-col gap-6">
        <header className="flex flex-wrap items-end justify-between gap-3">
          <div>
            <p className="text-xs font-semibold uppercase tracking-[0.18em] text-muted-foreground">Desktop</p>
            <h1 className="text-2xl font-semibold tracking-tight">Agent goals</h1>
          </div>
          <div className="flex flex-wrap gap-2">
            <Button type="button" variant="outline" onClick={() => navigate("/")}>Back to LeaseOS</Button>
            <Button type="button" variant="outline" onClick={() => setReload(n => n + 1)}>Check again</Button>
          </div>
        </header>

        {!address.ok && <p role="status">{address.message}</p>}
        {address.ok && tokenRejected && (
          <p role="status">The saved hub token is not valid. Paste the token from the hub's launch URL.</p>
        )}
        {address.ok && !tokenRejected && snapshot == null && <p role="status">Checking the Agents Hub…</p>}
        {address.ok && !tokenRejected && revisionNotice && <p role="status">{revisionNotice}</p>}
        {address.ok && !tokenRejected && snapshot?.state === "not_running" && (
          <div role="status" className="rounded-lg border px-4 py-3">
            <p className="font-medium">Agents Hub is not running.</p>
            <p className="mt-1 text-sm text-muted-foreground">
              Nothing answered at {snapshot.baseUrl}. Start the hub on this computer. If it is already up, it must allow this desktop app.
            </p>
          </div>
        )}
        {address.ok && !tokenRejected && snapshot?.state === "unauthorized" && (
          <p role="status">The Agents Hub is running, but this app does not have its session token.</p>
        )}
        {address.ok && !tokenRejected && snapshot?.state === "forbidden" && (
          <div role="status">
            <p className="font-medium">The Agents Hub refused this desktop app.</p>
            <p className="mt-1 text-sm text-muted-foreground">{snapshot.message}</p>
          </div>
        )}
        {address.ok && !tokenRejected && snapshot?.state === "error" && <p role="status">{snapshot.message}</p>}
        {address.ok && !tokenRejected && snapshot?.state === "ready" && snapshot.goals.length === 0 && <p>No goals yet.</p>}
        {address.ok && !tokenRejected && snapshot?.state === "ready" && snapshot.goals.length > 0 && (
          <ul className="flex flex-col gap-3">
            {snapshot.goals.map(goal => {
              const actions = goalActions(goal.status);
              return (
                <li key={goal.id} className="rounded-lg border px-4 py-3">
                  <h2 className="font-medium">{goal.goal}</h2>
                  <p className="mt-1 text-sm">Status: {goalStatusLabel(goal.status)}</p>
                  {goal.summary && <p className="mt-1 text-sm text-muted-foreground">{goal.summary}</p>}
                  <p className="mt-1 text-sm text-muted-foreground">Steps {goal.stepsUsed} of {goal.maxSteps}</p>
                  {rowMessage?.id === goal.id && <p className="mt-2 text-sm" role="status">{rowMessage.message}</p>}
                  <div className="mt-3 flex flex-wrap gap-2">
                    {actions.pause && (
                      <Button type="button" variant="outline" disabled={pendingId != null} onClick={() => onControl(goal, "pause")}>Pause</Button>
                    )}
                    {actions.resume && (
                      <Button type="button" variant="outline" disabled={pendingId != null} onClick={() => onControl(goal, "resume")}>Resume</Button>
                    )}
                    {actions.cancel && (
                      <Button type="button" variant="outline" disabled={pendingId != null} onClick={() => onControl(goal, "cancel")}>Cancel</Button>
                    )}
                  </div>
                </li>
              );
            })}
          </ul>
        )}

        <details className="rounded-lg border px-4 py-3 text-sm">
          <summary className="cursor-pointer font-medium">Hub connection</summary>
          <div className="mt-3 flex flex-col gap-3">
            <p className="text-muted-foreground">
              {address.ok ? `Using ${address.url}.` : "Set a loopback address."} The token stays on this computer and is sent only to that address.
            </p>
            <label className="flex flex-col gap-1">
              Hub address
              <input
                className="rounded-md border bg-background px-3 py-2"
                value={urlDraft}
                onChange={event => setUrlDraft(event.target.value)}
                placeholder="http://127.0.0.1:8787"
                spellCheck={false}
              />
            </label>
            <div className="flex flex-col gap-1">
              <label htmlFor="agents-hub-session-token">Agents Hub session token</label>
              {tokenVisible ? (
                <input
                  id="agents-hub-session-token"
                  name="agents-hub-session-token"
                  className="rounded-md border bg-background px-3 py-2"
                  type="text"
                  autoComplete="off"
                  value={tokenDraft}
                  onChange={event => setTokenDraft(event.target.value)}
                  placeholder="Paste #token=… from the hub launch URL"
                  spellCheck={false}
                />
              ) : (
                <input
                  id="agents-hub-session-token"
                  name="agents-hub-session-token"
                  className="rounded-md border bg-background px-3 py-2"
                  type="password"
                  autoComplete="off"
                  value={tokenDraft}
                  onChange={event => setTokenDraft(event.target.value)}
                  placeholder="Paste #token=… from the hub launch URL"
                  spellCheck={false}
                />
              )}
              <div>
                <Button type="button" variant="outline" onClick={() => setTokenVisible(shown => !shown)}>
                  {tokenVisible ? "Hide token" : "Show token"}
                </Button>
              </div>
            </div>
            {formMessage && <p role="status">{formMessage}</p>}
            <div className="flex flex-wrap gap-2">
              <Button type="button" onClick={onSave}>Save hub connection</Button>
              {storedToken && (
                <Button type="button" variant="outline" onClick={onClearToken}>Clear saved token</Button>
              )}
            </div>
          </div>
        </details>
      </div>
    </main>
  );
}

export default AgentGoalsPage;
