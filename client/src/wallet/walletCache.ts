/**
 * The wallet kept on the device for when there is no signal.
 *
 * What is kept: the last `myWallet` answer for THIS signed-in user, exactly as the server sent it,
 * except that certificate numbers are cut to their last four characters — a phone left in a cab
 * should not carry a driver's full ticket numbers. Nothing else is derived or recomputed: the
 * status read back is `walletStatusAt` over the saved `validUntil`, so a cached answer goes STALE
 * on the server's own deadline.
 *
 * Where it is kept: any `getMeta`/`setMeta` store (the runtime's `LocalStore` has that shape; a
 * native build backs it with the encrypted store). In a browser without one, `localStorage`. A store
 * that refuses (private mode, quota) means no offline copy, never an error on screen.
 */
import superjson from "superjson";
import type { MyWallet } from "./walletTypes";

export type MetaStore = { getMeta(key: string): Promise<string | null>; setMeta(key: string, value: string): Promise<void> };

const VERSION = 1;
export const walletCacheKey = (userId: number) => `wallet.myWallet.v${VERSION}:${userId}`;

type Saved = { v: number; userId: number; savedAt: Date; wallet: MyWallet };

export const maskIdentifier = (id: string | null) => (id == null ? null : id.length <= 4 ? "••••" : `••••${id.slice(-4)}`);

/** The copy that goes to the device: the server's answer, certificate numbers masked. */
export function forDevice(w: MyWallet): MyWallet {
  return {
    ...w,
    cards: w.cards.map(c => ({ ...c, identifier: maskIdentifier(c.identifier) })),
    credentials: w.credentials.map(c => ({ ...c, identifier: maskIdentifier(c.identifier) })),
  };
}

export async function saveWallet(store: MetaStore, userId: number, wallet: MyWallet, at: Date): Promise<void> {
  const saved: Saved = { v: VERSION, userId, savedAt: at, wallet: forDevice(wallet) };
  try { await store.setMeta(walletCacheKey(userId), superjson.stringify(saved)); } catch { /* no offline copy; the live answer is still on screen */ }
}

/** The saved copy for this user, or null — a copy for anyone else, or one that does not read, is no copy. */
export async function loadWallet(store: MetaStore, userId: number): Promise<{ wallet: MyWallet; savedAt: Date } | null> {
  let raw: string | null;
  try { raw = await store.getMeta(walletCacheKey(userId)); } catch { return null; }
  if (!raw) return null;
  try {
    const s = superjson.parse<Saved>(raw);
    if (!s || s.v !== VERSION || s.userId !== userId || !(s.savedAt instanceof Date)) return null;
    const w = s.wallet;
    if (!w || typeof w.headline !== "string" || !Array.isArray(w.cards) || !w.cache || !(new Date(w.cache.validUntil).getTime() > 0)) return null;
    return { wallet: w, savedAt: s.savedAt };
  } catch {
    return null;
  }
}

/** `localStorage` as a MetaStore, for a browser with no device runtime store. */
export const browserMetaStore = (): MetaStore => ({
  async getMeta(key) { return typeof localStorage === "undefined" ? null : localStorage.getItem(key); },
  async setMeta(key, value) { if (typeof localStorage !== "undefined") localStorage.setItem(key, value); },
});

/** The store the wallet uses: a device runtime's, when one is mounted, else the browser's. */
export function walletStore(): MetaStore {
  const g = globalThis as { leaseosWalletStore?: MetaStore };
  return g.leaseosWalletStore ?? browserMetaStore();
}
