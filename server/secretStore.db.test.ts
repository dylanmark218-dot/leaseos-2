/**
 * S2-B — the store, against a real database.
 *
 * The crypto is proved in `secretCrypto.test.ts`. What this adds is what happens once a secret is
 * *persisted*: that the plaintext is genuinely absent from the row, that the reference cannot be
 * reversed into the value, that a rewrap changes the key without changing the reference, and that
 * a disabled secret stops resolving.
 *
 * B1 is the one that would be embarrassing to get wrong, so it does not trust the schema — it
 * reads every column of the stored row back as text and searches all of them for the plaintext.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import mysql from "mysql2/promise";
import { readFileSync } from "node:fs";

/**
 * The store's randomness, made suppliable for one test (B2b). A 24-byte draw takes the next queued
 * buffer when one is queued and is real randomness otherwise, so every other test here runs on the
 * real generator. The ref is the only 24-byte draw `createSecret` makes (the envelope's IV is 12).
 */
const supplied = vi.hoisted(() => ({ refBytes: [] as Buffer[] }));
vi.mock("node:crypto", async importOriginal => {
  const real = await importOriginal<typeof import("node:crypto")>();
  const randomBytes = ((size: number, ...rest: never[]) =>
    size === 24 && supplied.refBytes.length ? supplied.refBytes.shift()! : (real.randomBytes as (...a: unknown[]) => Buffer)(size, ...rest)) as typeof real.randomBytes;
  return { ...real, randomBytes, default: { ...real, randomBytes } };
});
import {
  createSecret,
  describeSecret,
  disableSecret,
  newSecretRef,
  resolveSecret,
  rewrapSecret,
  secretsUsingKey,
} from "./secretStore";
import { createEnvironmentKeyProvider, parseEnvelope } from "./_core/secretCrypto";

const DB_URL = process.env.DATABASE_URL;

describe("secret store — preconditions", () => {
  it("runs against a real database", () => {
    expect(DB_URL, "DATABASE_URL must be set").toBeTruthy();
  });
});

const d = DB_URL ? describe : describe.skip;
let pool: mysql.Pool;

beforeAll(() => {
  if (DB_URL) pool = mysql.createPool({ uri: DB_URL, connectionLimit: 4 });
});
afterAll(async () => {
  await pool?.end();
});

const hexKey = (seed: string) => seed.repeat(64).slice(0, 64);

/** Active `provider-v2`, with `provider-v1` retained decrypt-only. */
const keys = createEnvironmentKeyProvider({
  PROVIDER_CREDENTIAL: {
    active: { keyId: "provider-v2", hex: hexKey("1") },
    retired: [{ keyId: "provider-v1", hex: hexKey("2") }],
  },
  MFA_SECRET: { active: { keyId: "mfa-v1", hex: hexKey("3") } },
});

const rawRow = async (secretRef: string) => {
  const [r] = await pool.query<mysql.RowDataPacket[]>(
    "SELECT * FROM encryptedSecrets WHERE secretRef = ?",
    [secretRef]
  );
  return r[0]!;
};

d("B1/B2 — the plaintext is not there, and the reference does not encode it", () => {
  const PLAINTEXT = "alberta-511-key-9f3b2c7d1e";

  it("B1. no column of the stored row contains the plaintext", async () => {
    const { secretRef } = await createSecret({ purpose: "PROVIDER_CREDENTIAL", plaintext: PLAINTEXT, keys });

    const row = await rawRow(secretRef);
    const everyValue = Object.values(row).map(v => (v instanceof Date ? v.toISOString() : String(v))).join(" ");

    expect(everyValue, "the plaintext must appear in no column, not merely not in `envelope`").not.toContain(PLAINTEXT);
    // And not a fragment of it either — a truncated copy is still a disclosure.
    expect(everyValue).not.toContain(PLAINTEXT.slice(0, 12));
  });

  it("B2. the same plaintext stored twice yields different refs and different ciphertext", async () => {
    /*
     * If `secretRef` were derived from the plaintext, these would collide — and a ref would become
     * an offline oracle for guessing the value.
     */
    const a = await createSecret({ purpose: "PROVIDER_CREDENTIAL", plaintext: PLAINTEXT, keys });
    const b = await createSecret({ purpose: "PROVIDER_CREDENTIAL", plaintext: PLAINTEXT, keys });

    expect(a.secretRef).not.toBe(b.secretRef);
    expect((await rawRow(a.secretRef)).envelope).not.toBe((await rawRow(b.secretRef)).envelope);
  });

  it("B2b. a ref is 24 random bytes and nothing else — not the purpose, not the plaintext", async () => {
    /*
     * Opaque, as the store defines it: random, never derived from the value, carrying nothing about
     * it. Asserted exactly rather than by searching the ref for words. The bytes the store draws are
     * supplied, so the ref it must return is known in advance; a ref that mixed in the purpose or the
     * plaintext — a prefix, a hash, a counter — differs from it.
     *
     * The first supplied ref spells "mfa" and "MFA_SECRET" on purpose. Random bytes spell words; the
     * test this replaced searched for "mfa" and failed about once in 1,100 runs on a correct store.
     */
    const asBytes = (s: string) => Buffer.from(s, "base64url");
    // Fresh each run (the column is unique), but known before the store draws them.
    const { randomBytes: realRandomBytes } = await vi.importActual<typeof import("node:crypto")>("node:crypto");
    const spellsThePurpose = asBytes(`mfa_MFA_SECRET_${realRandomBytes(24).toString("base64url").slice(0, 17)}`);   // 32 chars = 24 bytes
    const another = realRandomBytes(24);
    supplied.refBytes.push(spellsThePurpose, another);

    const a = await createSecret({ purpose: "MFA_SECRET", plaintext: "JBSWY3DPEHPK3PXP", keys });
    const b = await createSecret({ purpose: "PROVIDER_CREDENTIAL", plaintext: "a-different-value-entirely", keys });

    expect(supplied.refBytes, "each ref came from one 24-byte draw").toEqual([]);
    expect(a.secretRef).toBe(`sec_${spellsThePurpose.toString("base64url")}`);
    expect(a.secretRef.startsWith("sec_mfa_MFA_SECRET_")).toBe(true);   // spells the purpose, and is still a valid ref
    expect(b.secretRef).toBe(`sec_${another.toString("base64url")}`);
    // What callers hold is what the row is keyed by.
    expect((await rawRow(a.secretRef)).purpose).toBe("MFA_SECRET");
    expect((await rawRow(b.secretRef)).purpose).toBe("PROVIDER_CREDENTIAL");

    // And on the real generator: the format, exactly 24 bytes behind it, and canonical encoding.
    const real = await createSecret({ purpose: "MFA_SECRET", plaintext: "JBSWY3DPEHPK3PXP", keys });
    expect(real.secretRef).toMatch(/^sec_[A-Za-z0-9_-]{32}$/);
    const body = real.secretRef.slice("sec_".length);
    expect(asBytes(body)).toHaveLength(24);
    expect(asBytes(body).toString("base64url")).toBe(body);
    expect(real.secretRef).not.toBe(a.secretRef);
  });
});

d("B3/B4 — the envelope carries identity, and resolution works", () => {
  it("B3. the stored envelope records purpose and key", async () => {
    const { secretRef, keyId } = await createSecret({ purpose: "PROVIDER_CREDENTIAL", plaintext: "k", keys });

    const parsed = parseEnvelope((await rawRow(secretRef)).envelope);
    expect(parsed.purpose).toBe("PROVIDER_CREDENTIAL");
    expect(parsed.keyId).toBe("provider-v2");
    expect(keyId).toBe("provider-v2");
    // And the row's own keyId column agrees, so a rewrap scan can trust the index.
    expect((await rawRow(secretRef)).keyId).toBe("provider-v2");
  });

  it("B4. resolve returns the exact plaintext", async () => {
    const plaintext = "bearer-token-with-symbols-/+=.:";
    const { secretRef } = await createSecret({ purpose: "PROVIDER_CREDENTIAL", plaintext, keys });

    expect(await resolveSecret({ purpose: "PROVIDER_CREDENTIAL", secretRef, keys })).toBe(plaintext);
  });
});

d("B5-B9 — every wrong request is refused", () => {
  it("B5. the wrong purpose is refused", async () => {
    const { secretRef } = await createSecret({ purpose: "PROVIDER_CREDENTIAL", plaintext: "k", keys });

    await expect(resolveSecret({ purpose: "MFA_SECRET", secretRef, keys })).rejects.toThrow();
  });

  it("a wrong purpose is indistinguishable from a missing ref", async () => {
    /*
     * Deliberate: if the two answered differently, a caller could enumerate which refs exist and
     * what each is for by comparing refusals.
     */
    const { secretRef } = await createSecret({ purpose: "PROVIDER_CREDENTIAL", plaintext: "k", keys });

    const wrongPurpose = await resolveSecret({ purpose: "MFA_SECRET", secretRef, keys }).catch(e => (e as Error).message);
    const missing = await resolveSecret({ purpose: "MFA_SECRET", secretRef: newSecretRef(), keys }).catch(e => (e as Error).message);

    expect(wrongPurpose).toBe(missing);
  });

  it("B6. a disabled secret is refused", async () => {
    const { secretRef } = await createSecret({ purpose: "PROVIDER_CREDENTIAL", plaintext: "k", keys });
    await disableSecret(secretRef);

    await expect(resolveSecret({ purpose: "PROVIDER_CREDENTIAL", secretRef, keys })).rejects.toThrow(/disabled/);
    // Disabled, not deleted — the row survives for audit.
    expect(await rawRow(secretRef)).toBeTruthy();
  });

  it("B7. ownership is not expressible here, so it cannot be half-enforced here", async () => {
    /*
     * B7 asks that cross-tenant misuse be refused "where ownership applies". It does not apply at
     * this layer, deliberately: a store that also judged who may read would be the place every
     * future caller adds an exception, so tenancy lives one layer up in `providerCredentialService`
     * and is proved by C5 and C7.
     *
     * The risk that creates is a half-migration — someone passes an `orgRef` to a store call, the
     * store ignores it, and the caller believes the read is scoped when it is not. So this pins the
     * absence rather than leaving it implied: resolution is a function of (purpose, secretRef)
     * alone, and the store's surface names no tenant for a caller to misread.
     */
    const { secretRef } = await createSecret({ purpose: "PROVIDER_CREDENTIAL", plaintext: "scoped-value", keys });

    const withTenantArg = await resolveSecret({
      purpose: "PROVIDER_CREDENTIAL", secretRef, keys,
      ...({ orgRef: "org-a", ownership: "TENANT" } as Record<string, unknown>),
    } as Parameters<typeof resolveSecret>[0]);

    expect(
      withTenantArg,
      "if a tenant argument ever changes this result, the store has grown an authorization model and B7 must become a real isolation test"
    ).toBe("scoped-value");

    const source = readFileSync("server/secretStore.ts", "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
    expect(source, "the store must not name a tenant it does not enforce").not.toMatch(/\borgRef\b|\bownership\b/);
  });

  it("B8. a malformed envelope in the row fails closed", async () => {
    const { secretRef } = await createSecret({ purpose: "PROVIDER_CREDENTIAL", plaintext: "k", keys });
    await pool.query("UPDATE encryptedSecrets SET envelope = ? WHERE secretRef = ?", ["garbage", secretRef]);

    await expect(resolveSecret({ purpose: "PROVIDER_CREDENTIAL", secretRef, keys })).rejects.toThrow();
  });

  it("B9. an envelope referencing an unconfigured key fails closed", async () => {
    const { secretRef } = await createSecret({ purpose: "PROVIDER_CREDENTIAL", plaintext: "k", keys });
    const bare = createEnvironmentKeyProvider({ MFA_SECRET: { active: { keyId: "mfa-v1", hex: hexKey("3") } } });

    await expect(resolveSecret({ purpose: "PROVIDER_CREDENTIAL", secretRef, keys: bare })).rejects.toThrow();
  });

  it("B17. a production write under an environment key provider is refused", async () => {
    await expect(
      createSecret({ purpose: "PROVIDER_CREDENTIAL", plaintext: "k", keys, isProduction: true })
    ).rejects.toThrow(/production/i);
  });
});

d("B10-B13 — rewrap rotates the key and nothing else", () => {
  it("B10/B11. plaintext and secretRef survive; keyId changes", async () => {
    const plaintext = "rotate-me";
    // Written under the retired key, as a pre-rotation row would have been.
    const created = await createSecret({ purpose: "PROVIDER_CREDENTIAL", plaintext, keys });
    await pool.query("UPDATE encryptedSecrets SET keyId = 'provider-v1' WHERE secretRef = ?", [created.secretRef]);
    const reEncrypted = await pool.query("SELECT envelope FROM encryptedSecrets WHERE secretRef = ?", [created.secretRef]);
    void reEncrypted;

    // Re-create properly under v1 so the envelope and column agree.
    const old = await createSecretUnderKey(created.secretRef, plaintext, "provider-v1");
    void old;

    const result = await rewrapSecret({ purpose: "PROVIDER_CREDENTIAL", secretRef: created.secretRef, keys });

    expect(result.secretRef, "a rewrap that moved the ref would force every caller to be rewritten").toBe(created.secretRef);
    expect(result.keyId).toBe("provider-v2");
    expect(await resolveSecret({ purpose: "PROVIDER_CREDENTIAL", secretRef: created.secretRef, keys })).toBe(plaintext);
    expect((await rawRow(created.secretRef)).rewrappedAt).not.toBeNull();
  });

  /** Replace a row's envelope with one encrypted under a named key, keeping the same ref. */
  async function createSecretUnderKey(secretRef: string, plaintext: string, keyId: string) {
    const { encryptSecret } = await import("./_core/secretCrypto");
    const envelope = encryptSecret({ purpose: "PROVIDER_CREDENTIAL", plaintext, context: { secretRef }, keys, keyId });
    await pool.query("UPDATE encryptedSecrets SET envelope = ?, keyId = ? WHERE secretRef = ?", [envelope, keyId, secretRef]);
    return envelope;
  }

  it("B12. a row written under the retired key resolves before any rewrap", async () => {
    const { secretRef } = await createSecret({ purpose: "PROVIDER_CREDENTIAL", plaintext: "old-value", keys });
    await createSecretUnderKey(secretRef, "old-value", "provider-v1");

    expect((await rawRow(secretRef)).keyId).toBe("provider-v1");
    expect(await resolveSecret({ purpose: "PROVIDER_CREDENTIAL", secretRef, keys })).toBe("old-value");
  });

  it("B13. after rewrap the row no longer references the retired key", async () => {
    const { secretRef } = await createSecret({ purpose: "PROVIDER_CREDENTIAL", plaintext: "v", keys });
    await createSecretUnderKey(secretRef, "v", "provider-v1");

    expect(await secretsUsingKey("PROVIDER_CREDENTIAL", "provider-v1")).toContain(secretRef);

    await rewrapSecret({ purpose: "PROVIDER_CREDENTIAL", secretRef, keys });

    expect(
      await secretsUsingKey("PROVIDER_CREDENTIAL", "provider-v1"),
      "retiring a key is only safe when nothing references it"
    ).not.toContain(secretRef);
  });
});

d("B14-B16 — nothing on the way out carries a secret", () => {
  const PLAINTEXT = "leaky-candidate-8a7b6c";

  it("B14. the metadata description has no envelope or plaintext field", async () => {
    const { secretRef } = await createSecret({ purpose: "PROVIDER_CREDENTIAL", plaintext: PLAINTEXT, keys });

    const described = (await describeSecret(secretRef))!;
    expect(Object.keys(described).sort()).toEqual([
      "createdAt", "keyId", "purpose", "rewrappedAt", "secretRef", "status",
    ]);
    expect(JSON.stringify(described)).not.toContain(PLAINTEXT);
  });

  it("B15/B16. refusal messages carry neither the plaintext nor the envelope", async () => {
    const { secretRef } = await createSecret({ purpose: "PROVIDER_CREDENTIAL", plaintext: PLAINTEXT, keys });
    const envelope = (await rawRow(secretRef)).envelope as string;

    const messages: string[] = [];
    await resolveSecret({ purpose: "MFA_SECRET", secretRef, keys }).catch(e => messages.push((e as Error).message));
    await disableSecret(secretRef);
    await resolveSecret({ purpose: "PROVIDER_CREDENTIAL", secretRef, keys }).catch(e => messages.push((e as Error).message));

    const all = messages.join(" ");
    expect(messages.length).toBe(2);
    expect(all).not.toContain(PLAINTEXT);
    expect(all).not.toContain(envelope);
    expect(all).not.toContain(secretRef);
  });
});
