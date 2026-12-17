import { defineConfig } from "drizzle-kit";

// LeaseOS migrations are hand-written SQL files, drizzle/NNNN_<name>.sql, applied in file-name order:
// scripts/apply-migrations.sh for the CI gate's empty database, scripts/migrate.ts through the checksummed
// ledger for any other (`pnpm db:push`). drizzle-kit's own bookkeeping takes no part in either. Its journal
// stops at 0018 and its snapshots at 0007, so `generate` writes a second 0019 that creates every table added
// since 0007 over again, and `migrate` applies only the files the journal names.
//
// So only the commands that leave drizzle/ and the database's schema alone may load this file: check, studio,
// and export, which prints the DDL drizzle derives from schema.ts. It is an allow-list, and the command must be
// the first argument, so anything unrecognised is refused. One way round it remains: a command given its whole
// configuration as flags (`generate --dialect=… --schema=…`) never reads this file.
// server/migrationPath.test.ts keeps the refusal in place.
const ALLOWED_COMMANDS = ["check", "export", "studio"];
const runByDrizzleKit = /[\\/]drizzle-kit([\\/]bin\.[cm]?js)?$/.test(process.argv[1] ?? "");
if (runByDrizzleKit && !ALLOWED_COMMANDS.includes(process.argv[2] ?? "")) {
  throw new Error(
    "LeaseOS migrations are hand-written, so drizzle-kit may only check, export or studio here (the command first, then its flags). " +
      "To add a migration, write drizzle/NNNN_<name>.sql in a slot that is free on every branch (LEASEOS_MIGRATION_POLICY.md) and make the same change in drizzle/schema.ts; " +
      "`pnpm exec drizzle-kit export` prints the DDL drizzle derives from schema.ts. " +
      "To bring the database in DATABASE_URL up to date, run `pnpm db:push`."
  );
}

const connectionString = process.env.DATABASE_URL;
if (!connectionString) {
  throw new Error("DATABASE_URL is required to run drizzle commands");
}

export default defineConfig({
  schema: "./drizzle/schema.ts",
  out: "./drizzle",
  dialect: "mysql",
  dbCredentials: {
    url: connectionString,
  },
});
