/**
 * The webhook secret backfill reaches every healthy row, however many broken rows come before it.
 *
 * Failed rows still match the backfill's batch predicate ("legacy present, no reference"), and the
 * loop stopped at the first batch that migrated nothing. So batchSize broken rows at the front of the
 * table — the lowest ids, fetched first every time — filled every batch, and the run ended before
 * any healthy row behind them, in every run. In production that takes batchSize corrupt rows (100 by
 * default); in the test suite it took three of another suite's rows, encrypted under a key this run
 * does not hold, which is how webhookCutoverPreflight.db.test.ts came to pass in one file order and
 * fail in another.
 *
 * This puts exactly batchSize unreadable rows ahead of one healthy row and requires the healthy row
 * migrated, each unreadable row reported, and no claim of completion.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import mysql from "mysql2/promise";
import { randomBytes } from "node:crypto";
import { migrateWebhookSecrets } from "./webhookSecretMigration";
import { resolveWebhookSigningSecret } from "./webhookSecretService";
import { createEnvironmentKeyProvider } from "./_core/secretCrypto";
import { encryptSecret as legacyEnc } from "./_core/externalIdentityPolicy";

const DB_URL = process.env.DATABASE_URL;
const d = DB_URL ? describe : describe.skip;
let pool: mysql.Pool;
beforeAll(() => { if (DB_URL) pool = mysql.createPool({ uri: DB_URL, connectionLimit: 2 }); });
afterAll(async () => { await pool?.end(); });

const hexKey = (seed: string) => seed.repeat(64).slice(0, 64);
const keys = createEnvironmentKeyProvider({ WEBHOOK_SECRET: { active: { keyId: "webhook-v1", hex: hexKey("7") } } });
const LEGACY = Buffer.from(hexKey("8"), "hex");
const RUN = randomBytes(4).toString("hex");
const ORG = `ORG-WALL-${RUN}`;
let seq = 0;

async function legacyRow(secretEnc: string) {
  const ref = `WH-WALL-${RUN}-${++seq}`;
  const [res] = await pool.execute<mysql.ResultSetHeader>(
    `INSERT INTO webhookSubscriptions
       (orgRef, subscriptionRef, name, url, secretEnc, eventTypesJson, status, createdByUserId, createdAt)
     VALUES (?, ?, ?, 'https://receiver.test/hook', ?, '["*"]', 'active', 1, NOW())`,
    [ORG, ref, `Wall ${ref}`, secretEnc]
  );
  return { id: res.insertId, ref };
}

d("the backfill is not walled off by rows it cannot read", () => {
  it("migrates the healthy row behind batchSize unreadable ones, and reports each of those", async () => {
    const BATCH = 3;
    const unreadable: { id: number; ref: string }[] = [];
    for (let i = 0; i < BATCH; i++) unreadable.push(await legacyRow("not.valid.ciphertext"));
    const healthy = await legacyRow(legacyEnc(`healthy-${RUN}`, LEGACY));

    const result = await migrateWebhookSecrets({ keys, legacyKey: LEGACY, isProduction: false, batchSize: BATCH });

    const [rows] = await pool.query<mysql.RowDataPacket[]>(
      "SELECT id, secretEnc, secretRef, status FROM webhookSubscriptions WHERE id IN (?)", [[healthy.id, ...unreadable.map(u => u.id)]]
    );
    const byId = new Map(rows.map(r => [Number(r.id), r]));
    expect(byId.get(healthy.id)!.secretRef, "the healthy row behind the wall is migrated").toMatch(/^sec_/);
    expect(await resolveWebhookSigningSecret(byId.get(healthy.id) as never, { keys, legacyKey: LEGACY, isProduction: false })).toBe(`healthy-${RUN}`);
    for (const u of unreadable) {
      expect(result.failures.some(f => f.subscriptionRef === u.ref), `${u.ref} reported`).toBe(true);
      expect(byId.get(u.id)!.secretRef, `${u.ref} left as it was`).toBeNull();
    }
    expect(result.complete, "a run with failures never claims completion").toBe(false);
  });
});
