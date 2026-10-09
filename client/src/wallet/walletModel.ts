/**
 * The Driver Wallet's view model: pure, so the stale transition and the offline rules are tested
 * without a browser.
 *
 * Three rules it keeps:
 *   - the status is `walletStatusAt` (shared/driverWallet), the same function the server ran. A
 *     cached BASELINE MET or ACTION REQUIRED reads STALE from `validUntil`; NOT READY never improves.
 *   - BASELINE MET is the company baseline only. The wallet never says a driver may take a job; it
 *     names what it does not cover (`notCovered`) and points to dispatch readiness.
 *   - a cached wallet is labelled as cached, with when it was read. It is never shown as live.
 */
import { walletStatusAt, type WalletStatus } from "@shared/driverWallet";
import type { ExpiryAlertData, MyWallet, WalletCardData, WorkRequirement } from "./walletTypes";

export type WalletSource =
  | { kind: "live"; wallet: MyWallet }
  /** Read from this device. `reason` is why the live read is not shown. */
  | { kind: "cached"; wallet: MyWallet; savedAt: Date; reason: "offline" | "read_failed" };

export type StatusPresentation = {
  status: WalletStatus;
  label: string;
  tone: "ready" | "review" | "blocked" | "unknown";
  /** One sentence a driver reads first. */
  summary: string;
};

const toDate = (d: Date | string) => (d instanceof Date ? d : new Date(d));
const shortDateTime = (d: Date) => d.toISOString().slice(0, 16).replace("T", " ") + " UTC";
export const shortDate = (d: Date | string | null | undefined) => (d ? toDate(d).toISOString().slice(0, 10) : "—");

export function presentStatus(status: WalletStatus, validUntil: Date | string): StatusPresentation {
  switch (status) {
    case "BASELINE MET":
      return { status, label: "Baseline met", tone: "ready", summary: "Your company baseline credentials are in order. A particular job can need more; dispatch checks each job." };
    case "ACTION REQUIRED":
      return { status, label: "Action required", tone: "review", summary: "Your baseline holds for now, but something needs your attention before it lapses." };
    case "NOT READY":
      return { status, label: "Not ready", tone: "blocked", summary: "A credential your company requires is missing, expired, rejected or not yet verified." };
    case "STALE":
      return { status, label: "Stale — reconnect", tone: "unknown", summary: `This wallet was good until ${shortDateTime(toDate(validUntil))}. It is not an answer now; reconnect to refresh it.` };
  }
}

/** The wallet's status now, from whichever source is on screen. */
export const statusNow = (src: WalletSource, now: Date): WalletStatus =>
  walletStatusAt({ headline: src.wallet.headline, validUntil: src.wallet.cache.validUntil }, now);

/**
 * Milliseconds until the on-screen status changes by itself (it goes STALE), or null when nothing
 * will change it: NOT READY, or already stale.
 */
export function msUntilStale(src: WalletSource, now: Date): number | null {
  if (src.wallet.headline === "NOT READY") return null;
  const until = toDate(src.wallet.cache.validUntil).getTime();
  if (!Number.isFinite(until)) return null;
  const ms = until - now.getTime();
  return ms > 0 ? ms : null;
}

/** Where this answer came from, in the driver's words. */
export function sourceLine(src: WalletSource): string {
  if (src.kind === "live") return `Read from LeaseOS at ${shortDateTime(toDate(src.wallet.cache.generatedAt))}.`;
  const why = src.reason === "offline" ? "You are offline" : "LeaseOS could not be reached";
  return `${why}. Showing the copy saved on this device at ${shortDateTime(src.savedAt)} (read from LeaseOS at ${shortDateTime(toDate(src.wallet.cache.generatedAt))}).`;
}

/** What set the deadline, so the driver knows why the wallet will go stale when it does. */
export function freshnessLine(w: MyWallet): string {
  const until = shortDateTime(toDate(w.cache.validUntil));
  if (w.cache.limitedBy === "credential_expiry" && w.cache.limitingCredential) {
    return `Good offline until ${until}, when your ${w.cache.limitingCredential.label} expires.`;
  }
  return `Good offline until ${until} (the ${w.cache.offlineAllowanceHours}-hour offline allowance).`;
}

export type Warning = { key: string; tone: "blocked" | "review"; title: string; detail: string; action: string | null; code: string | null };

/**
 * What needs the driver, most urgent first: a required card that is not satisfied, then expiries
 * by tier, then a requirement that applies to some work only. Each line names its action.
 */
export function warnings(w: MyWallet): Warning[] {
  const out: Warning[] = [];
  for (const c of w.cards) {
    if (c.required === "mandatory" && !c.satisfied) {
      out.push({ key: `card:${c.kind}:${c.code}`, tone: "blocked", title: `${c.label}: ${stateWords(c.state)}`, detail: c.reason ?? "Required by your company.", action: c.action, code: c.kind === "credential" ? c.code : null });
    }
  }
  const seen = new Set(out.map(x => x.code));
  for (const a of [...w.upcomingExpirations].sort((x, y) => x.daysRemaining - y.daysRemaining)) {
    if (seen.has(a.code)) continue;
    seen.add(a.code);
    out.push({ key: `expiry:${a.code}`, tone: a.daysRemaining < 0 ? "blocked" : "review", title: expiryTitle(a), detail: a.pendingRenewal ? "A renewal you uploaded is waiting for verification." : a.verification === "unverified" ? "The copy awaiting verification is itself expiring." : "Upload the renewal before it lapses.", action: a.pendingRenewal ? null : "Upload the renewed certificate", code: a.code });
  }
  for (const r of w.requirementsForSomeWork) {
    if (r.satisfied || r.enforcement !== "mandatory") continue;
    out.push({ key: `work:${r.bindingRef}`, tone: "review", title: `${r.label}: needed for ${appliesTo(r)}`, detail: r.reason ?? "Not on file.", action: r.action, code: r.kind === "credential" ? r.code : null });
  }
  return out;
}

export const expiryTitle = (a: ExpiryAlertData) =>
  a.daysRemaining < 0 ? `${a.label} expired ${shortDate(a.expiresAt)}` : a.daysRemaining === 0 ? `${a.label} expires today` : `${a.label} expires in ${a.daysRemaining} day${a.daysRemaining === 1 ? "" : "s"}`;

export const appliesTo = (r: WorkRequirement) =>
  r.appliesTo.subjectType === "job_type" ? `${r.appliesTo.subjectCode} jobs` : `${r.appliesTo.subjectType.replace(/_/g, " ")} ${r.appliesTo.subjectCode}`;

const STATE_WORDS: Record<string, string> = {
  satisfied: "current", expired: "expired", expires_during_job: "expires during the job", missing: "not on file", unverified: "awaiting verification",
  rejected: "rejected", no_expiry_recorded: "no expiry recorded", class_unknown: "licence class unknown", insufficient_class: "licence class too low",
  training_required: "training required", suspended: "suspended", not_authorized: "not authorized", unknown_requirement: "not a known requirement",
};
export const stateWords = (s: string) => STATE_WORDS[s] ?? s.replace(/_/g, " ");

export const cardTone = (c: Pick<WalletCardData, "satisfied" | "state" | "required" | "warningTier">): "ready" | "review" | "blocked" | "unknown" =>
  c.satisfied ? (c.warningTier != null ? "review" : "ready")
  : c.state === "unverified" || c.state === "no_expiry_recorded" ? "unknown"
  : c.required === "mandatory" ? "blocked" : "review";

const CATEGORY_ORDER = ["licence", "endorsement", "safety_ticket", "orientation", "company_training", "equipment"] as const;
export const CATEGORY_LABEL: Record<string, string> = {
  licence: "Licence", endorsement: "Endorsements", safety_ticket: "Safety tickets", orientation: "Orientations", company_training: "Company training", equipment: "Equipment authorizations",
};

/** The cards grouped as the server ordered them, by category. */
export function groupCards(cards: readonly WalletCardData[]): { category: string; label: string; cards: WalletCardData[] }[] {
  const groups = new Map<string, WalletCardData[]>();
  for (const c of cards) groups.set(c.category, [...(groups.get(c.category) ?? []), c]);
  return Array.from(groups.entries())
    .sort(([a], [b]) => CATEGORY_ORDER.indexOf(a as never) - CATEGORY_ORDER.indexOf(b as never))
    .map(([category, cs]) => ({ category, label: CATEGORY_LABEL[category] ?? category, cards: cs }));
}

export const verificationWords: Record<WalletCardData["verification"], string> = {
  verified: "Verified", awaiting_verification: "Awaiting verification", rejected: "Rejected", none: "Not on file",
};

/**
 * The server's warning thresholds (server/_core/driverPortfolio.ts EXPIRY_WARNING_DAYS; a DOM test
 * pins the two equal). Needed here only to re-tier a card on a saved copy as the clock moves.
 */
export const WARNING_DAYS = [90, 60, 30, 14, 7] as const;
const DAY_MS = 86_400_000;

export type CardAt = WalletCardData & {
  /** The card's verification and requirement are as of the copy; its expiry is judged now. */
  asOfCopy: boolean;
};

/**
 * A card as of `now`. A live answer is the server's, read moments ago; a saved copy is not, so its
 * day count and expiry are re-judged against the clock: a ticket past its `expiresAt` is expired,
 * whatever it said when the copy was saved, and nothing on a saved or stale copy reads "Current"
 * past that moment. Verification and whether it is required stay as the copy recorded them.
 */
export function cardAt(c: WalletCardData, now: Date, src: WalletSource): CardAt {
  if (src.kind === "live" || !c.expiresAt) return { ...c, asOfCopy: src.kind !== "live" };
  const exp = new Date(c.expiresAt).getTime();
  const daysRemaining = Math.floor((exp - now.getTime()) / DAY_MS);
  if (now.getTime() >= exp) {
    return { ...c, daysRemaining, state: "expired", satisfied: false, warningTier: "expired", reason: `${c.label} expired ${shortDate(c.expiresAt)}`, action: c.action ?? "Upload the renewed certificate", asOfCopy: true };
  }
  let tier: WalletCardData["warningTier"] = null;
  for (const t of WARNING_DAYS) if (daysRemaining <= t) tier = t;
  return { ...c, daysRemaining, warningTier: c.satisfied ? tier : c.warningTier, asOfCopy: true };
}

/** The wallet with every card judged as of `now` (see cardAt). */
export function walletAt(src: WalletSource, now: Date): MyWallet {
  if (src.kind === "live") return src.wallet;
  const days = (d: Date | string) => Math.floor((new Date(d).getTime() - now.getTime()) / DAY_MS);
  return {
    ...src.wallet,
    cards: src.wallet.cards.map(c => cardAt(c, now, src)),
    upcomingExpirations: src.wallet.upcomingExpirations.map(a => ({ ...a, daysRemaining: days(a.expiresAt) })),
  };
}
