/**
 * The master-key variables — NAMES ONLY, deliberately.
 *
 * README calls this module "the authority on configuration … it declares every variable the
 * server reads", and until 0193 that was quietly untrue: `LEASEOS_PORTAL_MFA_KEY` has been read by
 * `externalIdentityPolicy.ts` since the portal shipped and appeared nowhere in this file. A
 * deployment inventory that silently omits the variable protecting every MFA seed is worse than no
 * inventory, because it is trusted.
 *
 * THE VALUES ARE NOT IN `ENV`, AND THAT IS THE POINT. `ENV` is imported almost everywhere; putting
 * key material on it would put a master key one property access away from every module in the
 * server, and would break the invariant that only `_core/secretKeys.ts` reads these variables —
 * an invariant `secretBoundary.test.ts` enforces. Listing a name is not reading a value, so this
 * inventory can be here while the material stays behind the key provider.
 *
 * Each is 64 hex characters (32 bytes). A malformed value is treated as absent, never truncated
 * or padded, so a typo fails closed rather than silently weakening the key.
 */
export const SECRET_KEY_ENV_VARS = {
  /** Active key for each purpose in the canonical secret store. Read by `_core/secretKeys.ts`. */
  active: {
    MFA_SECRET: "LEASEOS_KEY_MFA_V1",
    WEBHOOK_SECRET: "LEASEOS_KEY_WEBHOOK_V1",
    PROVIDER_CREDENTIAL: "LEASEOS_KEY_PROVIDER_V1",
    INTEGRATION_SECRET: "LEASEOS_KEY_INTEGRATION_V1",
  },
  /**
   * The pre-S2 shared key, decrypt-only. Still required until BOTH legacy classes are migrated
   * and the compatibility readers are gone:
   *
   *   `externalIdentities.mfaSecretEnc`       — 0193 migrates it; readers retire after cutover.
   *   `webhookSubscriptions.secretEnc`        — still live; S2-E has not moved it.
   *
   * It cannot be removed while either remains. That it protects two unrelated secret classes at
   * once is the defect S2 exists to undo.
   */
  legacyShared: "LEASEOS_PORTAL_MFA_KEY",
  /**
   * S2-KMS-A. `managedSource` selects where keys come from (`environment` — the variables above —
   * or `managed`); `managedKeys` is JSON of wrapped references for the managed bootstrap. Neither
   * may carry raw key material: the bootstrap refuses a 64-hex value anywhere in `managedKeys`.
   * Read by `_core/secretKeys.ts` only.
   */
  managedSource: "LEASEOS_SECRET_KEYS_SOURCE",
  managedKeys: "LEASEOS_MANAGED_KEYS",
} as const;

/**
 * Provincial road-information feeds — NAMES ONLY, for the same reason as above.
 *
 * The keys are read by exactly one function, `httpFeedFetcher` in `_core/feedHttp.ts`, at the
 * moment it builds a request, from the environment object the server passes it. They are never on
 * `ENV`, never in a client bundle, never in a response, and never in a recorded error (the fetcher
 * redacts the raw and URL-encoded forms). A key held is access to a publisher's API; whether its
 * answers may be used is the `externalDataSources` row, and a key never overrides that.
 *
 * `enabled` is the owner's switch: a comma-separated list of source keys the runtime may schedule.
 * Unset means none. Turning a feed on is a production decision, not a deploy side effect.
 */
export const TRANSPORT_FEED_ENV_VARS = {
  enabled: "LEASEOS_TRANSPORT_FEEDS_ENABLED",
  keys: {
    ab511: "AB_511_API_KEY",
    on511: "ON_511_API_KEY",
    mb511: "MB_511_API_KEY",
    nb511: "NB_511_API_KEY",
    yt511: "YT_511_API_KEY",
    nl511: "NL_511_API_KEY",
  },
} as const;

/**
 * Variables read where they are used rather than through `ENV` — NAMES AND DECISIONS ONLY.
 *
 * README calls this file the authority that declares every variable the server reads, and until this
 * inventory fifteen were read elsewhere and named nowhere here. Each is read in place on purpose:
 * `llmConfig()` reads on every call so a test can unset it, `trustProxySetting(env)` and its siblings
 * take the environment as an argument so a test can pass its own. Moving those reads onto `ENV`, which
 * snapshots at import, would change behaviour, so this lists them instead of routing them.
 *
 * Each carries a decision taken from what its reader does when it is unset, not a default chosen here:
 *   required — the server or the feature refuses to work without it
 *   optional — the reader has a stated fallback, described in `whenUnset`
 *   dev-only — set by development or test tooling, never by a deployment
 *   undecided — the code does not settle it; a person must
 *
 * `server/envDeclarations.test.ts` fails when server code reads a variable this file does not declare,
 * when an entry's `readBy` file no longer reads it, or when a decision is missing.
 */
export type EnvRequirement = "required" | "optional" | "dev-only" | "undecided";

export const DIRECT_READ_ENV_VARS = {
  LEASEOS_ALLOWED_ORIGINS: { requirement: "optional", readBy: "server/_core/httpHardening.ts", whenUnset: "The cross-site guard still requires JSON on every API write, but does not check the Origin header. Set it to the comma-separated public origin(s) to refuse writes from any other origin." },
  LEASEOS_FRAME_ANCESTORS: { requirement: "optional", readBy: "server/_core/startup.ts", whenUnset: "No frame-ancestors policy is sent, so ANY site may frame LeaseOS (a clickjacking exposure). Left off by default only because the hosting preview frames the app; set it to the embedding origins, or `'none'`, wherever that preview is not in use." },
  LEASEOS_ROUTING_PROVIDER: { requirement: "optional", readBy: "server/_core/routingSource.ts", whenUnset: "Routing reports no source loaded. Setting it changes only the status text: no provider adapter is implemented, so a named provider is never a loaded source." },
  LEASEOS_TRUST_PROXY: { requirement: "optional", readBy: "server/_core/httpHardening.ts", whenUnset: "Express trusts no forwarding headers, so behind a proxy req.ip is the proxy and the rate limit is shared by every client. Set a hop count or subnets; `true` trusts any client that sends the header." },
  LIVE_ASSIST_ENABLED: { requirement: "optional", readBy: "server/_core/liveAssist/policy.ts", whenUnset: "Live Assist is off. It is the deployment kill switch: only the exact string `true` turns it on." },
  LLM_API_KEY: { requirement: "optional", readBy: "server/_core/ai/llm/config.ts", whenUnset: "No key is sent; local OpenAI-compatible servers usually want none. The AI modules that read it are unwired." },
  LLM_BASE_URL: { requirement: "optional", readBy: "server/_core/ai/llm/config.ts", whenUnset: "No model provider can be built; there is no default endpoint. Read only by unwired AI modules and `pnpm eval:secretary`, which refuses to run without it." },
  LLM_MODEL: { requirement: "optional", readBy: "server/_core/ai/llm/config.ts", whenUnset: "As LLM_BASE_URL: no provider, no default model." },
  PORT: { requirement: "optional", readBy: "server/_core/startup.ts", whenUnset: "3000. In development a busy port moves to the next free one; in production a busy port refuses to start." },
  WORKFLOW_BATCH_SIZE: { requirement: "optional", readBy: "server/_core/productionWorker.ts", whenUnset: "25 outbox events per drain." },
  WORKFLOW_DB_POOL_SIZE: { requirement: "optional", readBy: "server/_core/productionWorker.ts", whenUnset: "4 worker database connections." },
  WORKFLOW_POLL_MS: { requirement: "optional", readBy: "server/_core/productionWorker.ts", whenUnset: "1000 ms between idle polls." },
  WORKFLOW_WORKER_DISABLED: { requirement: "optional", readBy: "server/_core/productionWorker.ts", whenUnset: "The worker runs. `true` keeps the server from embedding one, and makes `pnpm worker` refuse to start." },
  WORKFLOW_WORKER_ID: { requirement: "optional", readBy: "server/_core/productionWorker.ts", whenUnset: "`leaseos-<pid>`, unique per process but not stable across restarts." },
  RENEWAL_SWEEP_DISABLED: { requirement: "optional", readBy: "server/_core/productionWorker.ts", whenUnset: "The scheduled credential renewal sweep runs on the worker heartbeat. Only the exact string `true` turns that sweep off." },
  RENEWAL_SWEEP_SLOT_MINUTES: { requirement: "optional", readBy: "server/_core/productionWorker.ts", whenUnset: "60. The sweep's slot length in minutes; one owner wins each slot, so two workers do not sweep the same hour twice." },
  VITEST: { requirement: "dev-only", readBy: "server/_core/knowledge/sourceGate.ts", whenUnset: "Set by the test runner; never set it in a deployment." },
} as const satisfies Record<string, { requirement: EnvRequirement; readBy: string; whenUnset: string }>;

/**
 * DEPLOYMENT PREREQUISITE, from 0193.
 *
 * `LEASEOS_KEY_MFA_V1` must be provisioned before this code reaches an environment where portal
 * MFA enrolment is expected to work. `portal.mfaEnroll` refuses without it, by design: writing new
 * seeds under the legacy key would make retiring that key impossible, which is the whole point of
 * the migration. The refusal must not be softened to remove the prerequisite.
 *
 * It is not enforced at boot here. The rule that would be correct — refuse to start when a purpose
 * key is missing *for a purpose that has stored rows* — needs a database read, and absent-but-
 * unused is legitimately not a failure: an environment with no portal identities needs no MFA key.
 * Making it a blanket startup requirement would refuse to boot deployments that are entirely fine.
 * `mfaKeyReadiness()` in `_core/secretKeys.ts` answers the question for an operator today.
 */
export const ENV = {
  appId: process.env.VITE_APP_ID ?? "",
  cookieSecret: process.env.JWT_SECRET ?? "",
  databaseUrl: process.env.DATABASE_URL ?? "",
  oAuthServerUrl: process.env.OAUTH_SERVER_URL ?? "",
  ownerOpenId: process.env.OWNER_OPEN_ID ?? "",
  isProduction: process.env.NODE_ENV === "production",
  forgeApiUrl: process.env.BUILT_IN_FORGE_API_URL ?? "",
  forgeApiKey: process.env.BUILT_IN_FORGE_API_KEY ?? "",
  /** 0245 — the origin a customer opens a tracking link on, e.g. https://leaseos.app. Empty means links are returned as paths. */
  publicBaseUrl: process.env.LEASEOS_PUBLIC_URL ?? "",
};

/**
 * The shortest `JWT_SECRET` that may sign a session, in BYTES.
 *
 * HS256's security argument assumes a key with at least as much entropy as the
 * hash it keys, and 32 bytes is that floor. The measure is bytes rather than
 * characters because the two differ for exactly the secrets people use here: a
 * 32-character hex string is 16 bytes, and half the entropy the number promises.
 */
export const MIN_COOKIE_SECRET_LENGTH = 32;

/**
 * Refuse to start a production server that cannot authenticate anyone.
 *
 * `cookieSecret` and `appId` fall back to `""` so that development and the test
 * suite do not each need them configured before this module can be imported.
 * That fallback is survivable in those places and is not survivable in
 * production.
 *
 * What an empty `JWT_SECRET` actually does, stated precisely because an earlier
 * version of this comment got it wrong: `jose` refuses a zero-length HS256 key
 * outright — `SignJWT.sign()` throws `DOMException: Zero-length key is not
 * supported`. So the failure is closed, not open: no session can be minted and
 * `verifySession` rejects everything. Nobody forges a session; nobody logs in
 * at all, and the only symptom is a login loop with a stack trace in the server
 * log. The guard exists to turn that into a refusal at boot that names the
 * cause.
 *
 * A SHORT secret is the open failure, and it is why the length floor is here
 * rather than a mere non-empty check: a low-entropy key can be recovered
 * offline from any session token its holder already has, and every session
 * token is handed to a browser.
 *
 * `VITE_APP_ID` is required for a second reason. `verifySession` already
 * refuses a token whose `appId` is not a non-empty string, and `signSession`
 * fills that claim from `ENV.appId` — so with it unset the server mints tokens
 * it will itself reject. It is already mandatory in fact; the only thing
 * missing was saying so before the first request rather than after. Requiring
 * it here is also what makes the appId equality check in `verifySession` do
 * anything at all: that check is conditional on `ENV.appId` being set.
 *
 * Throws rather than exiting: the caller decides what a failed start looks
 * like, and a thrown error carries the reason into whatever logs it.
 */
export function assertProductionSecrets(
  env: typeof ENV = ENV,
  enforce: boolean = env.isProduction
): void {
  if (!enforce) return;

  const problems: string[] = [];

  // Bytes, not characters — see MIN_COOKIE_SECRET_LENGTH.
  const secretBytes = Buffer.byteLength(env.cookieSecret, "utf8");

  if (!env.cookieSecret) {
    problems.push(
      "JWT_SECRET is not set. jose refuses a zero-length HS256 key, so no session " +
        "could be signed or verified and every sign-in would fail."
    );
  } else if (secretBytes < MIN_COOKIE_SECRET_LENGTH) {
    // The length, never the secret.
    problems.push(
      `JWT_SECRET is ${secretBytes} bytes; at least ${MIN_COOKIE_SECRET_LENGTH} are required ` +
        "so that a session token cannot be brute-forced offline."
    );
  }

  if (!env.appId) {
    problems.push(
      "VITE_APP_ID is not set. Sessions are signed with it and verifySession refuses " +
        "a token whose appId is empty, so the server would reject every session it mints."
    );
  }

  if (problems.length > 0) {
    throw new Error(
      `Refusing to start in production:\n  - ${problems.join("\n  - ")}`
    );
  }
}
