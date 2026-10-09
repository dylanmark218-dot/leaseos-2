/**
 * The wallet kept on the device: per user AND organization, certificate numbers masked, dates
 * intact; a copy that is anyone else's, or does not read, is no copy; a refusal forgets it; and a
 * saved copy's cards are re-judged against the clock.
 */
import { describe, expect, it } from "vitest";
import { EXPIRY_WARNING_DAYS } from "../../../server/_core/driverPortfolio";
import { clearWallet, LAST_IDENTITY_KEY, lastIdentity, loadWallet, maskIdentifier, saveWallet, walletCacheKey, type MetaStore } from "./walletCache";
import { cardAt, msUntilStale, statusNow, walletAt, WARNING_DAYS } from "./walletModel";
import { AT, card, notReady, wallet } from "../test/walletFixtures";

const memory = (): MetaStore & { map: Map<string, string> } => {
  const map = new Map<string, string>();
  return { map, async getMeta(k) { return map.get(k) ?? null; }, async setMeta(k, v) { map.set(k, v); } };
};
const A = { userId: 88_401, orgKey: "ORG-NORTH" };

describe("the device copy", () => {
  it("round-trips the server's answer with its dates, and masks certificate numbers", async () => {
    const s = memory();
    await saveWallet(s, A, wallet(), AT);
    const raw = s.map.get(walletCacheKey(A))!;
    expect(raw).not.toContain("H2S-99124411");
    expect(raw).not.toContain("AB-123456789");
    const back = await loadWallet(s, A);
    expect(back!.savedAt).toEqual(AT);
    expect(back!.wallet.cache.validUntil).toBeInstanceOf(Date);
    expect(back!.wallet.cards[0]!.identifier).toBe("••••4411");
    expect(back!.wallet.headline).toBe("BASELINE MET");
  });

  it("is per user and per organization: another login, or the same driver in another organization, reads nothing", async () => {
    const s = memory();
    await saveWallet(s, A, wallet(), AT);
    expect(await loadWallet(s, { ...A, userId: 88_402 })).toBeNull();
    expect(await loadWallet(s, { ...A, orgKey: "ORG-SOUTH" })).toBeNull();
    // A copy filed under one key but written for another is refused too.
    s.map.set(walletCacheKey({ ...A, orgKey: "ORG-SOUTH" }), s.map.get(walletCacheKey(A))!);
    expect(await loadWallet(s, { ...A, orgKey: "ORG-SOUTH" })).toBeNull();
  });

  it("remembers who last read a wallet, for an offline launch with no session to ask", async () => {
    const s = memory();
    expect(await lastIdentity(s)).toBeNull();
    await saveWallet(s, A, wallet(), AT);
    expect(await lastIdentity(s)).toEqual(A);
    s.map.set(LAST_IDENTITY_KEY, "{\"userId\":\"x\"}");
    expect(await lastIdentity(s)).toBeNull();
  });

  it("a refusal forgets the copy", async () => {
    const s = memory();
    await saveWallet(s, A, wallet(), AT);
    await clearWallet(s, A);
    expect(await loadWallet(s, A)).toBeNull();
  });

  it("a corrupt copy, or a store that throws, is no copy and no error", async () => {
    const s = memory();
    s.map.set(walletCacheKey(A), "{not json");
    expect(await loadWallet(s, A)).toBeNull();
    const broken: MetaStore = { async getMeta() { throw new Error("SecurityError"); }, async setMeta() { throw new Error("QuotaExceeded"); } };
    await expect(saveWallet(broken, A, wallet(), AT)).resolves.toBeUndefined();
    expect(await loadWallet(broken, A)).toBeNull();
    expect(await lastIdentity(broken)).toBeNull();
  });

  it("masks short and missing numbers without revealing them", () => {
    expect(maskIdentifier("AB1")).toBe("••••");
    expect(maskIdentifier(null)).toBeNull();
  });
});

describe("the stale transition", () => {
  it("counts down to validUntil, then reads STALE; NOT READY never schedules one", () => {
    const src = { kind: "cached" as const, wallet: wallet(), savedAt: AT, reason: "offline" as const };
    expect(msUntilStale(src, AT)).toBe(24 * 3_600_000);
    expect(statusNow(src, new Date(AT.getTime() + 24 * 3_600_000))).toBe("STALE");
    expect(msUntilStale(src, new Date(AT.getTime() + 24 * 3_600_000))).toBeNull();
    expect(msUntilStale({ kind: "live", wallet: notReady() }, AT)).toBeNull();
  });
});

describe("a saved copy is judged against the clock", () => {
  const cached = { kind: "cached" as const, wallet: wallet(), savedAt: AT, reason: "offline" as const };

  it("a ticket past its expiry on a saved copy is expired now, whatever the copy said", () => {
    const c = card({ code: "first_aid_cpr", label: "First Aid / CPR", expiresAt: new Date(AT.getTime() + 3_600_000), daysRemaining: 0, warningTier: 7 });
    const later = new Date(AT.getTime() + 2 * 3_600_000);
    expect(cardAt(c, later, cached)).toMatchObject({ state: "expired", satisfied: false, warningTier: "expired", asOfCopy: true });
    // The live answer is the server's; it is not second-guessed.
    expect(cardAt(c, later, { kind: "live", wallet: wallet() })).toMatchObject({ state: "satisfied", satisfied: true });
  });

  it("re-tiers the day count as days pass", () => {
    const w = walletAt(cached, new Date(AT.getTime() + 6 * 86_400_000));
    expect(w.cards.find(c => c.code === "first_aid_cpr")).toMatchObject({ daysRemaining: 6, warningTier: 7 });
    expect(w.upcomingExpirations[0]!.daysRemaining).toBe(6);
  });

  it("uses the server's own warning thresholds", () => {
    expect([...WARNING_DAYS]).toEqual([...EXPIRY_WARNING_DAYS]);
  });
});
