/**
 * The desktop shell's client for the local Nexus Agents Hub.
 *
 * Two hubs must both work:
 *
 *   Current main (agent-hub/README.md). No version route. The list is
 *   `goals` on `GET /api/state`. Pause, resume, and cancel are
 *   `POST /api/goals/{id}/…` with `{}`.
 *
 *   The goals API contract version 1 (Nexus PR 348,
 *   `agent-hub/docs/goals-api.md` on `cursor/agent-hub-goals-client-d257`).
 *   `GET /api/version` (and `GET /api/meta`) reports `api_version` and the
 *   goal routes. The list is `GET /api/goals`. The same pause, resume, and
 *   cancel bodies stay. Every JSON response carries `X-Nexus-Api-Version`.
 *
 * This client speaks version 1. A higher `api_version` is reported and the
 * fields this client knows are still shown. A missing version route means
 * main, and the list falls back to `/api/state`. The token is sent only to
 * `127.0.0.1`. A request that never connects becomes `{ state: "not_running" }`
 * and does not throw.
 */

/** The goals API this desktop client speaks. Nexus PR 348. */
export const GOALS_API_VERSION = 1;
export const HUB_VERSION_HEADER = "x-nexus-api-version";
export const DEFAULT_AGENTS_HUB_URL = "http://127.0.0.1:8787";
export const HUB_TOKEN_HEADER = "X-Hub-Token";
export const HUB_URL_STORAGE_KEY = "leaseos.agentsHub.url";
export const HUB_TOKEN_STORAGE_KEY = "leaseos.agentsHub.token";
/** Slow enough that a stopped hub is not a request loop. The screen stays on its message between ticks. */
export const HUB_POLL_MS = 15_000;

const GOAL_ID = /^[a-f0-9]{32}$/;
const HUB_TOKEN = /^[A-Za-z0-9_-]{40,100}$/;
const FINAL_GOAL = new Set(["completed", "cancelled", "budget_exhausted"]);

export type HubGoal = {
  id: string;
  goal: string;
  status: string;
  summary: string;
  stepsUsed: number;
  maxSteps: number;
};

/** What `GET /api/version` told us. `legacy` is a hub still on current main. */
export type HubRevision =
  | { kind: "legacy" }
  | { kind: "supported"; apiVersion: number }
  | { kind: "newer"; apiVersion: number };

export type GoalsSnapshot =
  | { state: "ready"; baseUrl: string; goals: HubGoal[]; revision: HubRevision }
  | { state: "not_running"; baseUrl: string }
  | { state: "unauthorized"; baseUrl: string }
  | { state: "forbidden"; baseUrl: string; message: string }
  | { state: "error"; baseUrl: string; message: string }
  | { state: "misconfigured"; message: string };

export type HubControl = "pause" | "resume" | "cancel";

export type HubResponse = { status: number; text: string; headers?: Record<string, string> };

export type HubTransport = (
  url: string,
  init: { method: "GET" | "POST"; headers: Record<string, string>; body?: string; signal?: AbortSignal },
) => Promise<HubResponse>;

export function goalActions(status: string): { pause: boolean; resume: boolean; cancel: boolean } {
  const finished = FINAL_GOAL.has(status);
  return {
    pause: !finished && status !== "paused",
    resume: status === "paused" || status === "blocked",
    cancel: !finished,
  };
}

export function goalStatusLabel(status: string): string {
  switch (status) {
    case "running": return "Running";
    case "awaiting_approval": return "Awaiting approval";
    case "paused": return "Paused";
    case "blocked": return "Blocked";
    case "completed": return "Completed";
    case "cancelled": return "Cancelled";
    case "budget_exhausted": return "Budget exhausted";
    default: return status;
  }
}

/**
 * Loopback http only. A missing port means the hub's default, 8787. A stored
 * value wins over the build-time env value, which wins over the default.
 */
export function resolveHubBaseUrl(input: { envUrl?: string | null; storedUrl?: string | null }): { ok: true; url: string } | { ok: false; message: string } {
  const chosen = (input.storedUrl?.trim() || input.envUrl?.trim() || DEFAULT_AGENTS_HUB_URL).replace(/\/+$/, "");
  let url: URL;
  try {
    url = new URL(chosen);
  } catch {
    return { ok: false, message: "The hub address must be an http://127.0.0.1 or http://localhost URL." };
  }
  if (url.protocol !== "http:") return { ok: false, message: "The hub address must be http on this computer. The hub does not serve https." };
  if (url.hostname !== "127.0.0.1" && url.hostname !== "localhost") {
    return { ok: false, message: "The hub address must stay on this computer (127.0.0.1)." };
  }
  if (url.username || url.password || url.search || url.hash || (url.pathname !== "/" && url.pathname !== "")) {
    return { ok: false, message: "The hub address is only a host and port, with no path, query, or password." };
  }
  const port = url.port === "" ? "8787" : url.port;
  const parsed = Number(port);
  if (!Number.isInteger(parsed) || parsed < 1 || parsed > 65535) return { ok: false, message: "The hub port must be between 1 and 65535." };
  // The contract sends the token only to 127.0.0.1. localhost is the same
  // machine in the usual case; it is rewritten so the token never uses that name.
  return { ok: true, url: `http://127.0.0.1:${port}` };
}

export function revisionFromVersion(apiVersion: number): HubRevision {
  return apiVersion > GOALS_API_VERSION ? { kind: "newer", apiVersion } : { kind: "supported", apiVersion };
}

/** Shown when the hub is newer than this client. Null for main and for version 1. */
export function hubRevisionNotice(revision: HubRevision): string | null {
  if (revision.kind !== "newer") return null;
  return `This Agents Hub speaks API version ${revision.apiVersion}. This app speaks version ${GOALS_API_VERSION} and keeps showing goals it understands.`;
}

function headerValue(headers: Record<string, string> | undefined, name: string): string {
  if (!headers) return "";
  const wanted = name.toLowerCase();
  for (const [key, value] of Object.entries(headers)) {
    if (key.toLowerCase() === wanted) return value;
  }
  return "";
}

/** Integer `api_version` from a version document, else from `X-Nexus-Api-Version`. */
export function readApiVersion(response: HubResponse): number | null {
  const fromBody = parseObject(response.text)?.api_version;
  if (typeof fromBody === "number" && Number.isInteger(fromBody) && fromBody >= 0 && fromBody <= 1_000_000) return fromBody;
  const header = headerValue(response.headers, HUB_VERSION_HEADER).trim();
  if (/^\d{1,6}$/.test(header)) return Number(header);
  return null;
}

/** Accepts the token itself or a launch URL whose fragment is `#token=...`. */
export function normalizeHubToken(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const fromUrl = /(?:^|[#&?])token=([A-Za-z0-9_-]{40,100})(?:&|$)/.exec(trimmed);
  const token = fromUrl?.[1] ?? trimmed;
  return HUB_TOKEN.test(token) ? token : null;
}

export function parseHubGoal(value: unknown): HubGoal | null {
  if (!value || typeof value !== "object") return null;
  const row = value as Record<string, unknown>;
  if (typeof row.id !== "string" || !GOAL_ID.test(row.id)) return null;
  if (typeof row.goal !== "string") return null;
  if (typeof row.status !== "string" || row.status.length === 0) return null;
  return {
    id: row.id,
    goal: row.goal,
    status: row.status,
    summary: typeof row.summary === "string" ? row.summary : "",
    stepsUsed: typeof row.steps_used === "number" && Number.isFinite(row.steps_used) ? row.steps_used : 0,
    maxSteps: typeof row.max_steps === "number" && Number.isFinite(row.max_steps) ? row.max_steps : 0,
  };
}

function parseObject(text: string): Record<string, unknown> | null {
  try {
    const value = JSON.parse(text) as unknown;
    if (!value || typeof value !== "object" || Array.isArray(value)) return null;
    return value as Record<string, unknown>;
  } catch {
    return null;
  }
}

function publicMessage(message: string, token: string | null): string {
  const clipped = message.replace(/\s+/g, " ").trim().slice(0, 500);
  return token ? clipped.split(token).join("[token]") : clipped;
}

function isAbort(error: unknown): boolean {
  return error instanceof Error && error.name === "AbortError";
}

function isTimeout(error: unknown): boolean {
  return error instanceof Error && (error.name === "TimeoutError" || /timed out|timeout/i.test(error.message));
}

/** A failed connection, as opposed to an HTTP answer or a caller abort. */
export function isHubConnectionFailure(error: unknown): boolean {
  if (!(error instanceof Error) || isAbort(error) || isTimeout(error)) return false;
  return error.name === "TypeError" || /ECONNREFUSED|ECONNRESET|ENOTFOUND|EHOSTUNREACH|EAI_AGAIN|Failed to fetch|fetch failed|NetworkError|Load failed/i.test(error.message);
}

function classifyThrown(error: unknown, baseUrl: string): GoalsSnapshot | { state: "aborted" } {
  if (isAbort(error) && !isTimeout(error)) return { state: "aborted" };
  if (isTimeout(error)) return { state: "error", baseUrl, message: "The Agents Hub did not answer." };
  if (isHubConnectionFailure(error)) return { state: "not_running", baseUrl };
  return { state: "error", baseUrl, message: "The Agents Hub could not be read." };
}

function snapshotFromStatus(baseUrl: string, response: HubResponse, token: string | null, kind: "list" | "control", revision?: HubRevision): GoalsSnapshot {
  const body = parseObject(response.text);
  const message = publicMessage(typeof body?.error === "string" ? body.error : `The hub answered ${response.status}.`, token);
  if (response.status === 401) return { state: "unauthorized", baseUrl };
  if (response.status === 403) return { state: "forbidden", baseUrl, message };
  if (response.status === 200 && kind === "list") {
    if (!body || !Array.isArray(body.goals)) return { state: "error", baseUrl, message: "The Agents Hub did not include goals." };
    const goals = body.goals.map(parseHubGoal).filter((goal): goal is HubGoal => goal != null);
    return { state: "ready", baseUrl, goals, revision: revision ?? { kind: "legacy" } };
  }
  return { state: "error", baseUrl, message };
}

function headersFor(token: string | null, json: boolean): Record<string, string> {
  const headers: Record<string, string> = { Accept: "application/json" };
  if (json) headers["Content-Type"] = "application/json";
  if (token) headers[HUB_TOKEN_HEADER] = token;
  return headers;
}

export function browserHubTransport(fetchImpl: typeof fetch = globalThis.fetch): HubTransport {
  return async (url, init) => {
    const response = await fetchImpl(url, {
      method: init.method,
      headers: init.headers,
      body: init.body,
      signal: init.signal,
      credentials: "omit",
      cache: "no-store",
      redirect: "error",
    });
    const headers: Record<string, string> = {};
    response.headers.forEach((value, key) => { headers[key.toLowerCase()] = value; });
    return { status: response.status, text: await response.text(), headers };
  };
}

async function hubCall(input: {
  baseUrl: string;
  path: string;
  token: string | null;
  transport: HubTransport;
  signal?: AbortSignal;
}): Promise<HubResponse | GoalsSnapshot | { state: "aborted" }> {
  try {
    return await input.transport(`${input.baseUrl}${input.path}`, {
      method: "GET",
      headers: headersFor(input.token, false),
      signal: input.signal,
    });
  } catch (error) {
    return classifyThrown(error, input.baseUrl);
  }
}

function isHubResponse(value: HubResponse | GoalsSnapshot | { state: "aborted" }): value is HubResponse {
  return "status" in value && typeof value.status === "number";
}

/**
 * `GET /api/version` when the hub speaks the goals contract, otherwise the
 * main list on `GET /api/state`. One probe, then one list. A dead hub stops
 * after the probe.
 */
export async function loadHubGoals(input: {
  baseUrl: string;
  token: string | null;
  transport: HubTransport;
  signal?: AbortSignal;
}): Promise<GoalsSnapshot | { state: "aborted" }> {
  const version = await hubCall({ ...input, path: "/api/version" });
  if (!isHubResponse(version)) return version;
  if (version.status === 401 || version.status === 403 || (version.status !== 200 && version.status !== 404)) {
    return snapshotFromStatus(input.baseUrl, version, input.token, "control");
  }

  let revision: HubRevision;
  let listPath: "/api/goals" | "/api/state";
  if (version.status === 404) {
    revision = { kind: "legacy" };
    listPath = "/api/state";
  } else {
    const apiVersion = readApiVersion(version);
    if (apiVersion == null) return { state: "error", baseUrl: input.baseUrl, message: "The hub's API version could not be read." };
    revision = revisionFromVersion(apiVersion);
    listPath = "/api/goals";
  }

  const listed = await hubCall({ ...input, path: listPath });
  if (!isHubResponse(listed)) return listed;
  if (listed.status === 404 && listPath === "/api/goals") {
    const fallback = await hubCall({ ...input, path: "/api/state" });
    if (!isHubResponse(fallback)) return fallback;
    return finishList(input.baseUrl, fallback, input.token, revision);
  }
  return finishList(input.baseUrl, listed, input.token, revision);
}

function finishList(baseUrl: string, response: HubResponse, token: string | null, revision: HubRevision): GoalsSnapshot {
  const headerVersion = readApiVersion({ status: response.status, text: "", headers: response.headers });
  const seen = headerVersion != null && headerVersion > GOALS_API_VERSION ? revisionFromVersion(headerVersion) : revision;
  return snapshotFromStatus(baseUrl, response, token, "list", seen);
}

export async function controlHubGoal(input: {
  baseUrl: string;
  token: string | null;
  id: string;
  action: HubControl;
  transport: HubTransport;
  signal?: AbortSignal;
}): Promise<{ ok: true; goal: HubGoal } | { ok: false; snapshot: GoalsSnapshot | { state: "aborted" } }> {
  if (!GOAL_ID.test(input.id) || (input.action !== "pause" && input.action !== "resume" && input.action !== "cancel")) {
    return { ok: false, snapshot: { state: "error", baseUrl: input.baseUrl, message: "That goal cannot be changed from this screen." } };
  }
  try {
    const response = await input.transport(`${input.baseUrl}/api/goals/${input.id}/${input.action}`, {
      method: "POST",
      headers: headersFor(input.token, true),
      body: "{}",
      signal: input.signal,
    });
    if (response.status === 200) {
      const goal = parseHubGoal(parseObject(response.text));
      if (!goal) return { ok: false, snapshot: { state: "error", baseUrl: input.baseUrl, message: "The hub answered, but the goal could not be read." } };
      return { ok: true, goal };
    }
    return { ok: false, snapshot: snapshotFromStatus(input.baseUrl, response, input.token, "control") };
  } catch (error) {
    return { ok: false, snapshot: classifyThrown(error, input.baseUrl) };
  }
}
