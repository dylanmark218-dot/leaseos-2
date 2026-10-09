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

const VERSION = 2;

/**
 * Whose wallet: the signed-in user in the acting organization. One person can drive for two
 * organizations, with a different operator record — and a different baseline — in each, so a copy
 * is filed under both and read back only for both.
 */
export type WalletIdentity = { userId: number; orgKey: string };
export const walletCacheKey = (id: WalletIdentity) => `wallet.myWallet.v${VERSION}:${id.userId}:${id.orgKey}`;
/** Who last read a wallet on this device, so an offline launch (no session to ask) can open theirs. */
export const LAST_IDENTITY_KEY = `wallet.lastIdentity.v${VERSION}`;

type Saved = { v: number; userId: number; orgKey: string; savedAt: Date; wallet: MyWallet };

export const maskIdentifier = (id: string | null) => (id == null ? null : id.length <= 4 ? "••••" : `••••${id.slice(-4)}`);

/** The copy that goes to the device: the server's answer, certificate numbers masked. */
export function forDevice(w: MyWallet): MyWallet {
  return {
    ...w,
    cards: w.cards.map(c => ({ ...c, identifier: maskIdentifier(c.identifier) })),
    credentials: w.credentials.map(c => ({ ...c, identifier: maskIdentifier(c.identifier) })),
  };
}

export async function saveWallet(store: MetaStore, id: WalletIdentity, wallet: MyWallet, at: Date): Promise<void> {
  const saved: Saved = { v: VERSION, userId: id.userId, orgKey: id.orgKey, savedAt: at, wallet: forDevice(wallet) };
  try {
    await store.setMeta(walletCacheKey(id), superjson.stringify(saved));
    await store.setMeta(LAST_IDENTITY_KEY, JSON.stringify(id));
  } catch { /* no offline copy; the live answer is still on screen */ }
}

/** Forget the copy: the server refused the wallet (no operator here, or no permission), so the old one is not shown. */
export async function clearWallet(store: MetaStore, id: WalletIdentity): Promise<void> {
  try { await store.setMeta(walletCacheKey(id), ""); } catch { /* nothing kept to forget */ }
}

/** The saved copy for this user in this organization, or null — anyone else's, or one that does not read, is no copy. */
export async function loadWallet(store: MetaStore, id: WalletIdentity): Promise<{ wallet: MyWallet; savedAt: Date } | null> {
  let raw: string | null;
  try { raw = await store.getMeta(walletCacheKey(id)); } catch { return null; }
  if (!raw) return null;
  try {
    const s = superjson.parse<Saved>(raw);
    if (!s || s.v !== VERSION || s.userId !== id.userId || s.orgKey !== id.orgKey || !(s.savedAt instanceof Date)) return null;
    const w = s.wallet;
    if (!w || typeof w.headline !== "string" || !Array.isArray(w.cards) || !w.cache || !(new Date(w.cache.validUntil).getTime() > 0)) return null;
    return { wallet: w, savedAt: s.savedAt };
  } catch {
    return null;
  }
}

/** The last identity that read a wallet here, or null. */
export async function lastIdentity(store: MetaStore): Promise<WalletIdentity | null> {
  try {
    const raw = await store.getMeta(LAST_IDENTITY_KEY);
    const v = raw ? (JSON.parse(raw) as Partial<WalletIdentity>) : null;
    return v && Number.isInteger(v.userId) && typeof v.orgKey === "string" && v.orgKey ? { userId: v.userId!, orgKey: v.orgKey } : null;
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
