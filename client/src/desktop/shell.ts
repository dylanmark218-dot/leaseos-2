/**
 * HS5 identity for the Tauri shell, and the hold/capture decisions that shell owns.
 *
 * The website build does not set `VITE_LEASEOS_SHELL`. Every function here that
 * talks to LeaseOS no-ops in that case, so the website still sends no contract
 * headers. An installed shell always names a platform this tree ships with
 * `tauri` (`shared/clientContract.ts`). A platform it cannot name is omitted,
 * not guessed: the gate refuses a pair no build ships.
 */

import {
  CLIENT_CONTRACT_VERSION,
  classifySendFailure,
  clientContractHeaders,
  enrolmentPlatform,
  type ClientPlatform,
  type EnrolmentPlatform,
  type SessionObservation,
} from "@shared/clientContract";

/** Matches `package.json` and `src-tauri/tauri.conf.json`. The header parser allows this shape. */
export const DESKTOP_APP_VERSION = "1.0.0";

export const DESKTOP_VERSION_STORAGE_KEY = "leaseos.desktop.appVersion";

const DESKTOP_PLATFORMS = ["windows", "macos", "linux"] as const;
export type DesktopPlatform = (typeof DESKTOP_PLATFORMS)[number];

export type KeyValueStore = {
  get(key: string): string | null;
  set(key: string, value: string): void;
  remove(key: string): void;
};

export function browserStore(storage: Pick<Storage, "getItem" | "setItem" | "removeItem"> | null = typeof localStorage === "undefined" ? null : localStorage): KeyValueStore {
  return {
    get: key => {
      try { return storage?.getItem(key) ?? null; } catch { return null; }
    },
    set: (key, value) => {
      try { storage?.setItem(key, value); } catch { /* private mode: the value stays in memory for this call only */ }
    },
    remove: key => {
      try { storage?.removeItem(key); } catch { /* nothing stored */ }
    },
  };
}

export function parseDesktopPlatform(value: string | null | undefined): DesktopPlatform | null {
  return (DESKTOP_PLATFORMS as readonly string[]).includes(value ?? "") ? value as DesktopPlatform : null;
}

/** The OS the webview reports. Android and iOS are Capacitor, so they are not a Tauri platform. */
export function desktopPlatformFromUserAgent(userAgent: string): DesktopPlatform | null {
  if (/Windows/i.test(userAgent)) return "windows";
  if (/Macintosh|Mac OS X/i.test(userAgent)) return "macos";
  if (/\bLinux\b|X11/i.test(userAgent)) return "linux";
  return null;
}

/**
 * The build records the OS it was produced on (`VITE_LEASEOS_PLATFORM`). That
 * wins over the user agent, which a webview can disguise. The user agent is
 * only the fallback when the build did not say.
 */
export function resolveDesktopPlatform(input: { configured?: string | null; userAgent?: string | null }): DesktopPlatform | null {
  return parseDesktopPlatform(input.configured) ?? desktopPlatformFromUserAgent(input.userAgent ?? "");
}

/** What device enrolment stores. A Mac is `other` until the column grows a `macos` value. */
export function desktopEnrolmentPlatform(platform: DesktopPlatform): { platform: EnrolmentPlatform; exact: boolean } {
  return enrolmentPlatform(platform);
}

export function runningInsideTauri(scope: object = globalThis): boolean {
  if ("__TAURI_INTERNALS__" in scope && (scope as { __TAURI_INTERNALS__?: unknown }).__TAURI_INTERNALS__ != null) return true;
  const nested = (scope as { window?: { __TAURI_INTERNALS__?: unknown } }).window;
  return nested?.__TAURI_INTERNALS__ != null;
}

/**
 * Headers for one API request. Empty for the website, and empty when this
 * shell cannot name its platform — a blank identity is the website's privilege,
 * and a made-up one is refused.
 */
export function desktopShellHeaders(input: {
  shell: string | undefined | null;
  configuredPlatform?: string | null;
  userAgent?: string | null;
  appVersion?: string;
}): Record<string, string> {
  if (input.shell !== "tauri") return {};
  const platform: ClientPlatform | null = resolveDesktopPlatform({ configured: input.configuredPlatform, userAgent: input.userAgent });
  if (platform !== "windows" && platform !== "macos" && platform !== "linux") return {};
  const appVersion = input.appVersion ?? DESKTOP_APP_VERSION;
  if (!/^[0-9A-Za-z.+-]{1,40}$/.test(appVersion)) return {};
  return clientContractHeaders({ platform, shell: "tauri", appVersion }, CLIENT_CONTRACT_VERSION);
}

/**
 * Absolute LeaseOS origin for a packaged shell, or "" when the page and the
 * API are the same origin (the website, and desktop dev behind the Vite proxy).
 * A path, query, or credential is rejected so this cannot be turned into an
 * open redirect base.
 */
export function desktopApiOrigin(shell: string | undefined | null, configured: string | undefined | null): string {
  if (shell !== "tauri") return "";
  const raw = (configured ?? "").trim().replace(/\/+$/, "");
  if (!raw) return "";
  try {
    const url = new URL(raw);
    if (url.protocol !== "https:" && url.protocol !== "http:") return "";
    if (url.username || url.password || url.search || url.hash) return "";
    if (url.pathname !== "/" && url.pathname !== "") return "";
    return url.origin;
  } catch {
    return "";
  }
}

export type SyncHoldKind = "reauth" | "upgrade";

/**
 * Whether the shell may clear a hold.
 *
 * `reauth` clears only once the server has confirmed who is signed in.
 * `upgrade` clears only when the desktop version changed after the hold was
 * recorded. A reload of the same version does not count as an update, and the
 * first launch (no recorded version) does not clear a hold it cannot attribute
 * to an update.
 */
export function decideHoldClear(input: {
  hold: SyncHoldKind | null;
  session: SessionObservation;
  previousVersion: string | null;
  currentVersion: string;
}): boolean {
  const updated = input.previousVersion != null && input.previousVersion !== input.currentVersion;
  if (input.hold === "upgrade" && updated) return true;
  if (input.hold === "reauth" && input.session.state === "confirmed") return true;
  return false;
}

export async function reconcileDesktopHold(
  engine: { hold: () => Promise<{ hold: SyncHoldKind; reason: string } | null>; clearHold: () => Promise<void> },
  observe: () => Promise<SessionObservation>,
  versions: { previous: string | null; current: string },
): Promise<boolean> {
  const held = await engine.hold();
  let session: SessionObservation = { state: "unreachable" };
  try {
    session = await observe();
  } catch {
    // The server did not answer. A reauth hold stays; an upgrade hold still
    // clears when the version changed, because that fact is local.
  }
  const clear = decideHoldClear({ hold: held?.hold ?? null, session, previousVersion: versions.previous, currentVersion: versions.current });
  if (clear) await engine.clearHold();
  return clear;
}

/**
 * `session.context` refuses an anonymous caller instead of returning
 * `unauthenticated`. That refusal is a sign-in, not a lost connection.
 */
export function sessionObservationFromError(error: unknown): SessionObservation {
  return classifySendFailure(error) === "unauthenticated"
    ? { state: "unconfirmed", why: "sign_in" }
    : { state: "unreachable" };
}

/** Why a capture must not be saved yet, or null when the session is confirmed. */
export function captureBlockedReason(observed: SessionObservation): string | null {
  if (observed.state === "confirmed") return null;
  if (observed.state === "revoked") return "Access was withdrawn. Captures stay off this session.";
  if (observed.state === "unreachable") return "Could not confirm your session. Captures stay off until it is confirmed.";
  if (observed.why === "choose_organization") return "Choose which company you are working for before capturing.";
  return "Sign in before capturing.";
}
