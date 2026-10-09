/**
 * The wallet kept on the device: per user, certificate numbers masked, dates intact, and a copy that
 * is anyone else's or does not read is no copy at all.
 */
import { describe, expect, it } from "vitest";
import { loadWallet, maskIdentifier, saveWallet, walletCacheKey, type MetaStore } from "./walletCache";
import { msUntilStale, statusNow } from "./walletModel";
import { AT, notReady, wallet } from "../test/walletFixtures";

const memory = (): MetaStore & { map: Map<string, string> } => {
  const map = new Map<string, string>();
  return { map, async getMeta(k) { return map.get(k) ?? null; }, async setMeta(k, v) { map.set(k, v); } };
};

describe("the device copy", () => {
  it("round-trips the server's answer with its dates, and masks certificate numbers", async () => {
    const s = memory();
    await saveWallet(s, 88_401, wallet(), AT);
    const raw = s.map.get(walletCacheKey(88_401))!;
    expect(raw).not.toContain("H2S-99124411");
    expect(raw).not.toContain("AB-123456789");
    const back = await loadWallet(s, 88_401);
    expect(back!.savedAt).toEqual(AT);
    expect(back!.wallet.cache.validUntil).toBeInstanceOf(Date);
    expect(back!.wallet.cards[0]!.identifier).toBe("••••4411");
    expect(back!.wallet.headline).toBe("BASELINE MET");
  });

  it("is per user: another login on the same device reads nothing", async () => {
    const s = memory();
    await saveWallet(s, 88_401, wallet(), AT);
    expect(await loadWallet(s, 88_402)).toBeNull();
    // A copy filed under one user's key but written for another is refused too.
    s.map.set(walletCacheKey(88_402), s.map.get(walletCacheKey(88_401))!);
    expect(await loadWallet(s, 88_402)).toBeNull();
  });

  it("a corrupt copy, or a store that throws, is no copy and no error", async () => {
    const s = memory();
    s.map.set(walletCacheKey(88_401), "{not json");
    expect(await loadWallet(s, 88_401)).toBeNull();
    const broken: MetaStore = { async getMeta() { throw new Error("SecurityError"); }, async setMeta() { throw new Error("QuotaExceeded"); } };
    await expect(saveWallet(broken, 88_401, wallet(), AT)).resolves.toBeUndefined();
    expect(await loadWallet(broken, 88_401)).toBeNull();
  });

  it("masks short and missing numbers without revealing them", () => {
    expect(maskIdentifier("AB1")).toBe("••••");
    expect(maskIdentifier(null)).toBeNull();
  });
});

describe("the stale transition", () => {
  it("counts down to validUntil, then reads STALE; NOT READY never schedules one", () => {
    const w = wallet();
    const src = { kind: "cached" as const, wallet: w, savedAt: AT, reason: "offline" as const };
    expect(msUntilStale(src, AT)).toBe(24 * 3_600_000);
    expect(statusNow(src, new Date(AT.getTime() + 24 * 3_600_000))).toBe("STALE");
    expect(msUntilStale(src, new Date(AT.getTime() + 24 * 3_600_000))).toBeNull();
    expect(msUntilStale({ kind: "live", wallet: notReady() }, AT)).toBeNull();
  });
});
