/**
 * One way to apply migrations, and no way for drizzle-kit to write one.
 *
 * `pnpm db:push` was `drizzle-kit generate && drizzle-kit migrate`. The migrations are hand-written files that
 * drizzle-kit's journal has not followed since 0018, so `generate` put a second 0019 in drizzle/ and `migrate`
 * would have applied the journal's files and left out every later one. The script now goes through the ledger
 * (`scripts/migrate.ts up`), and drizzle.config.ts refuses the drizzle-kit commands that write. These cases need
 * no database: the ledger's are in migrationLedger.db.test.ts.
 */
import { spawnSync } from "node:child_process";
import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import type mysql from "mysql2/promise";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { migrateUp, type LedgerRow } from "./_core/migrationLedger";

const REFUSAL = /drizzle-kit may only check, export or studio/;
const NO_SERVER = "mysql://nobody@127.0.0.1:1/none";
const MIGRATIONS = readdirSync("drizzle").filter(f => f.endsWith(".sql"));

describe("pnpm db:push", () => {
  const scripts = (JSON.parse(readFileSync("package.json", "utf8")) as { scripts: Record<string, string> }).scripts;

  it("applies migrations through the ledger", () => {
    expect(scripts["db:push"]).toBe("tsx scripts/migrate.ts up");
  });

  it("is not joined by another script that has drizzle-kit write", () => {
    for (const [name, command] of Object.entries(scripts)) expect(command, name).not.toMatch(/drizzle-kit(?! (check|export|studio)\b)/);
  });
});

/** A connection that answers the ledger's two questions from memory and records every statement it is sent. */
function fakeConnection(otherTables: number, ledger: Pick<LedgerRow, "fileName" | "checksum">[] = []) {
  const sent: string[] = [];
  const query = async (sql: string) => {
    sent.push(sql);
    if (sql.includes("information_schema.tables")) return [[{ n: otherTables }]];
    return [sql.startsWith("SELECT fileName") ? ledger : []];
  };
  return { conn: { query } as unknown as mysql.Connection, sent };
}

describe("what the ledger does with the database it is given", () => {
  it("builds an empty one from every file in drizzle/, not only those the journal names", async () => {
    const { conn } = fakeConnection(0);
    const r = await migrateUp(conn, "drizzle", { appliedBy: "test" });
    expect(r).toMatchObject({ refused: null, stoppedAt: null });
    expect(r.applied.map(a => a.fileName)).toEqual([...MIGRATIONS].sort());
    const journal = JSON.parse(readFileSync("drizzle/meta/_journal.json", "utf8")) as { entries: unknown[] };
    expect(r.applied.length).toBeGreaterThan(journal.entries.length);
  });

  it("refuses one that has tables and no ledger row, says what to do, and runs no migration", async () => {
    for (const dryRun of [false, true]) {
      const { conn, sent } = fakeConnection(3);
      const r = await migrateUp(conn, "drizzle", { appliedBy: "test", dryRun });
      expect(r).toMatchObject({ applied: [], stoppedAt: null });
      expect(r.refused).toMatch(/has 3 table\(s\) but its ledger is empty.*baseline --yes/);
      expect(sent.filter(s => !/^(SELECT|CREATE TABLE IF NOT EXISTS `schemaMigrations`)/.test(s))).toEqual([]);
    }
  });
});

describe("drizzle.config.ts", () => {
  const realArgv = process.argv;
  beforeEach(() => { vi.stubEnv("DATABASE_URL", NO_SERVER); });
  afterEach(() => { process.argv = realArgv; vi.unstubAllEnvs(); });

  /** Load the config as `node <script> <args>` would. */
  async function load(script: string, ...args: string[]) {
    process.argv = ["node", script, ...args];
    vi.resetModules();
    return (await import("../drizzle.config")).default;
  }

  // What argv[1] is for pnpm, npx's symlink, npx's cache, and pnpm or npx on Windows.
  const LAUNCHERS = [
    "/repo/node_modules/.pnpm/drizzle-kit@0.31.11/node_modules/drizzle-kit/bin.cjs",
    "/repo/node_modules/.bin/drizzle-kit",
    "/home/dev/.npm/_npx/1a2b3c/node_modules/.bin/drizzle-kit",
    "C:\\repo\\node_modules\\drizzle-kit\\bin.cjs",
  ];

  it("refuses every drizzle-kit command that writes, however drizzle-kit was started", async () => {
    for (const launcher of LAUNCHERS) {
      for (const command of ["generate", "migrate", "push", "pull", "introspect", "drop", "up"]) {
        await expect(load(launcher, command), `${launcher} ${command}`).rejects.toThrow(REFUSAL);
      }
    }
  });

  it("refuses what it cannot recognise: no command, an unknown one, or one hidden behind a flag", async () => {
    for (const args of [[], ["reset"], ["--config=drizzle.config.ts", "generate"], ["--name", "check", "generate"]]) {
      await expect(load(LAUNCHERS[0]!, ...args), args.join(" ")).rejects.toThrow(REFUSAL);
    }
  });

  it("loads for check, export and studio", async () => {
    for (const launcher of LAUNCHERS) {
      for (const command of ["check", "export", "studio"]) {
        expect(await load(launcher, command, "--config=drizzle.config.ts"), `${launcher} ${command}`).toMatchObject({ dialect: "mysql", out: "./drizzle" });
      }
    }
  });

  it("loads for anything that is not drizzle-kit, even from a path that mentions it", async () => {
    for (const script of ["/repo/node_modules/vitest/vitest.mjs", "/home/dev/fix-drizzle-kit/node_modules/vitest/vitest.mjs", "C:\\work\\drizzle-kit\\scripts\\tool.ts"]) {
      expect(await load(script, "run"), script).toMatchObject({ dialect: "mysql" });
    }
  });

  it("stops the installed drizzle-kit before it writes a file", () => {
    // Run from an empty folder: the config's paths are relative, so a regression finds no schema and leaves the repository alone.
    const cwd = mkdtempSync(join(tmpdir(), "drizzle-guard-"));
    try {
      const r = spawnSync(process.execPath, [resolve("node_modules/drizzle-kit/bin.cjs"), "generate", `--config=${resolve("drizzle.config.ts")}`], { cwd, encoding: "utf8", env: { ...process.env, DATABASE_URL: NO_SERVER } });
      expect(`${r.stdout}${r.stderr}`).toMatch(REFUSAL);
      expect(r.status).not.toBe(0);
      expect(readdirSync(cwd)).toEqual([]);
    } finally { rmSync(cwd, { recursive: true, force: true }); }
  }, 60_000);
});
