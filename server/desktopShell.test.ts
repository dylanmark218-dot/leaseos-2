/**
 * The Tauri shell's half of HS5, and the Agents Hub goals client.
 *
 * The website build sends no contract headers. The desktop build sends
 * `windows/tauri/<version>` (or the OS it was built for) and mounts a runtime
 * that confirms the session before a capture and clears a hold only when
 * sign-in or an app update actually happened. The goals client speaks Nexus
 * goals API version 1 and still lists goals from a hub on current main.
 */
import { readFileSync } from "node:fs";
import { afterEach, describe, expect, it } from "vitest";
import { CLIENT_HEADER, CONTRACT_HEADER, negotiateContract, parseClientIdentity } from "@shared/clientContract";
import { FlagConnectivity, MemoryKeystore, MemoryStore, MemoryVault, SettableClock } from "@/runtime/adapters/memory";
import { SyncEngine } from "@/runtime/syncEngine";
import type { Transport } from "@/runtime/contracts";
import { refreshViaHttp } from "@/lib/sessionRefresh";
import { mountDesktopShell } from "@/desktop/mountShell";
import {
  DESKTOP_APP_VERSION,
  captureBlockedReason,
  decideHoldClear,
  desktopApiOrigin,
  desktopEnrolmentPlatform,
  desktopShellHeaders,
  reconcileDesktopHold,
} from "@/desktop/shell";
import {
  GOALS_API_VERSION,
  controlHubGoal,
  hubRevisionNotice,
  loadHubGoals,
  normalizeHubToken,
  resolveHubBaseUrl,
  type HubTransport,
} from "@/desktop/hubGoals";

const unusedTransport = (): Transport => {
  const fail = () => Promise.reject(new Error("unused"));
  return { enroll: fail, activate: fail, rotateKey: fail, uploadEvidence: fail, sealEvidence: fail, receivePackage: fail };
};

function engine(store: MemoryStore) {
  const clock = new SettableClock(new Date("2026-01-01T00:00:00Z"));
  const keystore = new MemoryKeystore(clock);
  return new SyncEngine({
    store,
    vault: new MemoryVault(keystore),
    keystore,
    transport: unusedTransport(),
    connectivity: new FlagConnectivity(true),
    clock,
    platform: "windows",
  });
}

const GOAL_ID = "ab".repeat(16);
const TOKEN = "a".repeat(43);

afterEach(() => {
  delete (globalThis as { leaseosRuntime?: unknown }).leaseosRuntime;
});

describe("desktop contract headers", () => {
  it("the website build sends none", () => {
    expect(desktopShellHeaders({ shell: undefined, userAgent: "Windows NT" })).toEqual({});
    expect(desktopShellHeaders({ shell: "browser", configuredPlatform: "windows" })).toEqual({});
  });

  it("a Windows shell round-trips through the gate as a current client", () => {
    const headers = desktopShellHeaders({ shell: "tauri", configuredPlatform: "windows", userAgent: "Linux" });
    expect(headers[CONTRACT_HEADER]).toBe("1.0");
    expect(parseClientIdentity(headers[CLIENT_HEADER])).toEqual({ platform: "windows", shell: "tauri", appVersion: DESKTOP_APP_VERSION });
    expect(negotiateContract(headers[CONTRACT_HEADER])).toMatchObject({ outcome: "compatible", access: "full" });
  });

  it("does not invent a platform, and does not pair Android with Tauri", () => {
    expect(desktopShellHeaders({ shell: "tauri", userAgent: "SomethingElse" })).toEqual({});
    // An unknown build platform is ignored. The user agent still names Windows, so the header is windows/tauri, never android/tauri.
    expect(parseClientIdentity(desktopShellHeaders({ shell: "tauri", configuredPlatform: "android", userAgent: "Windows" })[CLIENT_HEADER])?.platform).toBe("windows");
    expect(desktopShellHeaders({ shell: "tauri", configuredPlatform: "android", userAgent: "SomethingElse" })).toEqual({});
    expect(desktopShellHeaders({ shell: "tauri", configuredPlatform: "windows", appVersion: "not a version!" })).toEqual({});
  });

  it("a Mac enrols as other, and the header still says macos/tauri", () => {
    expect(desktopEnrolmentPlatform("macos")).toEqual({ platform: "other", exact: false });
    expect(desktopEnrolmentPlatform("windows")).toEqual({ platform: "windows", exact: true });
    const headers = desktopShellHeaders({ shell: "tauri", userAgent: "Macintosh" });
    expect(parseClientIdentity(headers[CLIENT_HEADER])?.platform).toBe("macos");
  });

  it("an API origin is absolute only for the desktop shell, and only as an origin", () => {
    expect(desktopApiOrigin(undefined, "https://leaseos.example")).toBe("");
    expect(desktopApiOrigin("tauri", "https://leaseos.example/")).toBe("https://leaseos.example");
    expect(desktopApiOrigin("tauri", "https://user:pass@leaseos.example")).toBe("");
    expect(desktopApiOrigin("tauri", "https://leaseos.example/api")).toBe("");
    expect(desktopApiOrigin("tauri", "")).toBe("");
  });

  it("session refresh carries the shell headers and stays relative for the website", async () => {
    const seen: { url: string; headers: Headers }[] = [];
    const fetchImpl = (async (input: RequestInfo | URL, init?: RequestInit) => {
      seen.push({ url: String(input), headers: new Headers(init?.headers) });
      return new Response(null, { status: 200 });
    }) as typeof fetch;
    await refreshViaHttp(fetchImpl);
    expect(seen[0]?.url).toBe("/api/trpc/auth.refresh");
    expect(seen[0]?.headers.has(CONTRACT_HEADER)).toBe(false);

    const desktop = desktopShellHeaders({ shell: "tauri", configuredPlatform: "windows" });
    await refreshViaHttp(fetchImpl, "https://leaseos.example", desktop);
    expect(seen[1]?.url).toBe("https://leaseos.example/api/trpc/auth.refresh");
    expect(seen[1]?.headers.get(CLIENT_HEADER)).toBe(`windows/tauri/${DESKTOP_APP_VERSION}`);
  });
});

describe("desktop hold and capture", () => {
  it("clears a reauth hold only after the session is confirmed", async () => {
    const store = new MemoryStore();
    await store.setMeta("syncHold", "reauth");
    await store.setMeta("syncHoldReason", "expired");
    const sync = engine(store);
    expect(await reconcileDesktopHold(sync, async () => ({ state: "unconfirmed", why: "sign_in" }), { previous: "1.0.0", current: "1.0.0" })).toBe(false);
    expect(await sync.hold()).toMatchObject({ hold: "reauth" });
    expect(await reconcileDesktopHold(sync, async () => ({ state: "confirmed", scope: { userRef: "7", tenantId: "acme" } }), { previous: "1.0.0", current: "1.0.0" })).toBe(true);
    expect(await sync.hold()).toBeNull();
  });

  it("clears an upgrade hold only when the desktop version changed", async () => {
    expect(decideHoldClear({ hold: "upgrade", session: { state: "confirmed", scope: { userRef: "7", tenantId: "acme" } }, previousVersion: "1.0.0", currentVersion: "1.0.0" })).toBe(false);
    expect(decideHoldClear({ hold: "upgrade", session: { state: "unreachable" }, previousVersion: null, currentVersion: "1.0.0" })).toBe(false);
    expect(decideHoldClear({ hold: "upgrade", session: { state: "unreachable" }, previousVersion: "0.9.0", currentVersion: "1.0.0" })).toBe(true);
    const store = new MemoryStore();
    await store.setMeta("syncHold", "upgrade");
    await store.setMeta("syncHoldReason", "426");
    const sync = engine(store);
    expect(await reconcileDesktopHold(sync, async () => { throw new Error("offline"); }, { previous: "0.9.0", current: "1.0.0" })).toBe(true);
    expect(await sync.hold()).toBeNull();
  });

  it("refuses a capture until the session is confirmed, and does not sync without a transport", async () => {
    expect(captureBlockedReason({ state: "unconfirmed", why: "sign_in" })).toMatch(/Sign in/);
    expect(captureBlockedReason({ state: "confirmed", scope: { userRef: "7", tenantId: "acme" } })).toBeNull();
    const runtime = mountDesktopShell({
      observe: async () => ({ state: "unconfirmed", why: "sign_in" }),
      platform: "windows",
      appVersion: DESKTOP_APP_VERSION,
      storage: { get: () => null, set: () => {}, remove: () => {} },
    });
    await expect(runtime.capture({ key: "n", label: "Note", kind: "voice_note", formKey: null, category: "note", needsPhoto: false, needsVoice: true })).rejects.toThrow(/Sign in before capturing/);
    await expect(runtime.syncNow()).resolves.toMatchObject({ attempted: false });
  });
});

describe("the scaffold matches the contract", () => {
  it("versions and the Windows bundle agree", () => {
    const pkg = JSON.parse(readFileSync("package.json", "utf8")) as { version: string; scripts: Record<string, string> };
    const tauri = JSON.parse(readFileSync("src-tauri/tauri.conf.json", "utf8")) as { version: string; build: { devUrl: string; frontendDist: string }; bundle: { targets: string[] } };
    const caps = JSON.parse(readFileSync("src-tauri/capabilities/default.json", "utf8")) as { permissions: string[]; windows: string[] };
    expect(DESKTOP_APP_VERSION).toBe(pkg.version);
    expect(tauri.version).toBe(DESKTOP_APP_VERSION);
    expect(tauri.build.devUrl).toBe("http://127.0.0.1:1420");
    expect(tauri.build.frontendDist).toBe("../dist/public");
    expect(tauri.bundle.targets).toEqual(["nsis"]);
    expect(caps.permissions).toEqual(["core:default"]);
    expect(caps.windows).toEqual(["main"]);
    expect(JSON.stringify(caps)).not.toMatch(/shell:|fs:|http:|sql:|process:/);
    expect(readFileSync("src-tauri/Cargo.toml", "utf8")).not.toMatch(/tauri-plugin/);
    expect(pkg.scripts["desktop:dev"]).toContain("scripts/desktop.mjs dev");
    expect(pkg.scripts["desktop:build:windows"]).toContain("build-windows");
  });

  it("the website sources gate the desktop route, and the shell wires headers, session, and clearHold", () => {
    const app = readFileSync("client/src/App.tsx", "utf8");
    const main = readFileSync("client/src/main.tsx", "utf8");
    const mount = readFileSync("client/src/desktop/mountShell.ts", "utf8");
    expect(app).toContain('import.meta.env.VITE_LEASEOS_SHELL === "tauri"');
    expect(app).toContain('import("./desktop/AgentGoalsPage")');
    expect(readFileSync("client/src/components/DashboardLayout.tsx", "utf8")).toContain('VITE_LEASEOS_SHELL === "tauri"');
    expect(main).toContain("desktopShellHeaders");
    expect(main).toContain("observeSession(");
    expect(mount).toContain("reconcileDesktopHold");
    expect(readFileSync("client/src/desktop/shell.ts", "utf8")).toContain("clearHold");
    expect(mount).toContain("session: input.observe");
    expect(mount).toContain("captureBlockedReason");
  });
});

describe("Agents Hub goals client", () => {
  const goal = { id: GOAL_ID, goal: "Find the startup command", status: "running", summary: "Working", steps_used: 1, max_steps: 6, future_field: true };

  function scripted(handler: (url: string, init: { method: string; headers: Record<string, string>; body?: string }) => { status: number; text: string; headers?: Record<string, string> } | Promise<never>): { transport: HubTransport; calls: string[] } {
    const calls: string[] = [];
    const transport: HubTransport = async (url, init) => {
      calls.push(`${init.method} ${url}`);
      const result = await handler(url, init);
      return result;
    };
    return { transport, calls };
  }

  it("uses GET /api/goals when the hub speaks version 1, and ignores unknown fields", async () => {
    const { transport, calls } = scripted(url => {
      if (url.endsWith("/api/version")) return { status: 200, text: JSON.stringify({ api_version: 1, service: "nexus-agent-hub", goals: { list: "GET /api/goals" } }), headers: { "X-Nexus-Api-Version": "1" } };
      if (url.endsWith("/api/goals")) return { status: 200, text: JSON.stringify({ goals: [goal] }), headers: { "x-nexus-api-version": "1" } };
      return { status: 500, text: "{}" };
    });
    const snapshot = await loadHubGoals({ baseUrl: "http://127.0.0.1:8787", token: TOKEN, transport });
    expect(calls).toEqual(["GET http://127.0.0.1:8787/api/version", "GET http://127.0.0.1:8787/api/goals"]);
    expect(snapshot).toMatchObject({ state: "ready", revision: { kind: "supported", apiVersion: 1 }, goals: [{ id: GOAL_ID, goal: "Find the startup command", status: "running" }] });
    expect(hubRevisionNotice({ kind: "supported", apiVersion: GOALS_API_VERSION })).toBeNull();
  });

  it("reports a newer hub and still lists the goals it understands", async () => {
    const { transport, calls } = scripted(url => {
      if (url.endsWith("/api/version")) return { status: 200, text: JSON.stringify({ api_version: 4, goals: { list: "GET /api/goals" } }) };
      return { status: 200, text: JSON.stringify({ goals: [goal] }) };
    });
    const snapshot = await loadHubGoals({ baseUrl: "http://127.0.0.1:8787", token: TOKEN, transport });
    expect(calls[1]).toBe("GET http://127.0.0.1:8787/api/goals");
    expect(snapshot).toMatchObject({ state: "ready", revision: { kind: "newer", apiVersion: 4 } });
    if (snapshot.state === "ready") expect(hubRevisionNotice(snapshot.revision)).toMatch(/API version 4/);
  });

  it("a hub on current main has no version route, so the list stays GET /api/state", async () => {
    const { transport, calls } = scripted(url => {
      if (url.endsWith("/api/version")) return { status: 404, text: JSON.stringify({ error: "API route not found." }) };
      if (url.endsWith("/api/state")) return { status: 200, text: JSON.stringify({ goals: [goal], jobs: [] }) };
      return { status: 500, text: "{}" };
    });
    const snapshot = await loadHubGoals({ baseUrl: "http://127.0.0.1:8787", token: TOKEN, transport });
    expect(calls).toEqual(["GET http://127.0.0.1:8787/api/version", "GET http://127.0.0.1:8787/api/state"]);
    expect(snapshot).toMatchObject({ state: "ready", revision: { kind: "legacy" } });
  });

  it("a hub that does not answer is not running, and the list is not also requested", async () => {
    const { transport, calls } = scripted(() => { throw new TypeError("Failed to fetch"); });
    const snapshot = await loadHubGoals({ baseUrl: "http://127.0.0.1:8787", token: TOKEN, transport });
    expect(snapshot).toEqual({ state: "not_running", baseUrl: "http://127.0.0.1:8787" });
    expect(calls).toEqual(["GET http://127.0.0.1:8787/api/version"]);
  });

  it("pause, resume, and cancel post an empty object to the goal route", async () => {
    const seen: { url: string; body?: string; token?: string }[] = [];
    const transport: HubTransport = async (url, init) => {
      seen.push({ url, body: init.body, token: init.headers["X-Hub-Token"] });
      return { status: 200, text: JSON.stringify({ ...goal, status: "paused", summary: "Paused." }) };
    };
    const result = await controlHubGoal({ baseUrl: "http://127.0.0.1:8787", token: TOKEN, id: GOAL_ID, action: "pause", transport });
    expect(seen).toEqual([{ url: `http://127.0.0.1:8787/api/goals/${GOAL_ID}/pause`, body: "{}", token: TOKEN }]);
    expect(result).toMatchObject({ ok: true, goal: { status: "paused" } });
  });

  it("a refused control keeps the hub's message and strips the token", async () => {
    const transport: HubTransport = async () => ({ status: 400, text: JSON.stringify({ error: `nope ${TOKEN}`, api_version: 1 }) });
    const result = await controlHubGoal({ baseUrl: "http://127.0.0.1:8787", token: TOKEN, id: GOAL_ID, action: "resume", transport });
    expect(result.ok).toBe(false);
    if (!result.ok && result.snapshot.state === "error") {
      expect(result.snapshot.message).toBe("nope [token]");
      expect(result.snapshot.message).not.toContain(TOKEN);
    }
  });

  it("the token is only sent to 127.0.0.1, and a launch URL fragment is accepted", () => {
    expect(resolveHubBaseUrl({ storedUrl: "http://localhost:8790" })).toEqual({ ok: true, url: "http://127.0.0.1:8790" });
    expect(resolveHubBaseUrl({})).toEqual({ ok: true, url: "http://127.0.0.1:8787" });
    expect(resolveHubBaseUrl({ storedUrl: "https://127.0.0.1:8787" }).ok).toBe(false);
    expect(resolveHubBaseUrl({ storedUrl: "http://example.com:8787" }).ok).toBe(false);
    expect(normalizeHubToken(`http://127.0.0.1:8787/#token=${TOKEN}`)).toBe(TOKEN);
    expect(normalizeHubToken("short")).toBeNull();
  });
});
