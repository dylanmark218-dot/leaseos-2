/**
 * `server/_core/env.ts` declares every variable the server reads — and each one read in place carries
 * a decision.
 *
 * README has long called env.ts "the authority on configuration … it declares every variable the
 * server reads". On 2026-10-09 fifteen variables were read in server code and named nowhere in it.
 * They are now declared in `DIRECT_READ_ENV_VARS`, each with a requirement taken from what its reader
 * does when it is unset. This keeps the claim true: a new read without a declaration fails here, with
 * the decision it needs, rather than being declared in bulk as if it were known.
 */
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { envPresence, envReadsIn } from "./_core/devDirectory/envPresence";
import { DIRECT_READ_ENV_VARS, type EnvRequirement } from "./_core/env";

const ENV_TS = "server/_core/env.ts";
const envSource = readFileSync(ENV_TS, "utf8");
const entries = Object.entries(DIRECT_READ_ENV_VARS) as [string, { requirement: EnvRequirement; readBy: string; whenUnset: string }][];

describe("every variable the server reads is declared in env.ts", () => {
  it("leaves no server or shared read undeclared", { timeout: 60_000 }, () => {
    const undeclared = envPresence(process.cwd(), {})
      .filter(v => v.readIn.some(f => f.startsWith("server/") || f.startsWith("shared/")))
      .filter(v => !v.declaredInEnvTs)
      .map(v => `${v.name} (read in ${v.readIn.join(", ")})`);
    expect(
      undeclared,
      "Declare each in DIRECT_READ_ENV_VARS in server/_core/env.ts with requirement required | optional | dev-only | undecided, " +
        "taken from what the reader does when it is unset — or read it through ENV. Then run `pnpm env:example`.",
    ).toEqual([]);
  });
});

describe("DIRECT_READ_ENV_VARS", () => {
  it("names a file that really reads each variable", () => {
    for (const [name, e] of entries) {
      expect(envReadsIn(e.readBy, readFileSync(e.readBy, "utf8")), `${name} is not read in ${e.readBy}`).toContain(name);
    }
  });

  it("gives each a decision and says what happens when it is unset", () => {
    for (const [name, e] of entries) {
      expect(["required", "optional", "dev-only", "undecided"], name).toContain(e.requirement);
      expect(e.whenUnset.length, `${name} needs a whenUnset that says what its reader does`).toBeGreaterThan(20);
    }
  });

  it("does not also route any of them through ENV, which snapshots at import", () => {
    for (const [name] of entries) expect(envSource, name).not.toMatch(new RegExp(`process\\.env\\.${name}\\b`));
  });

  it("records the decisions taken on 2026-10-09, plus the renewal sweep settings, with none required or undecided", () => {
    const by = (r: EnvRequirement) => entries.filter(([, e]) => e.requirement === r).map(([n]) => n).sort();
    expect(by("dev-only")).toEqual(["VITEST"]);
    // The first fourteen were decided on 2026-10-09. The two RENEWAL_SWEEP_* settings were added with
    // the scheduled credential sweep: both optional, because unset leaves the sweep running at 60 minutes.
    expect(by("optional")).toEqual([
      "LEASEOS_ALLOWED_ORIGINS", "LEASEOS_FRAME_ANCESTORS", "LEASEOS_ROUTING_PROVIDER", "LEASEOS_TRUST_PROXY",
      "LIVE_ASSIST_ENABLED", "LLM_API_KEY", "LLM_BASE_URL", "LLM_MODEL", "PORT",
      "RENEWAL_SWEEP_DISABLED", "RENEWAL_SWEEP_SLOT_MINUTES",
      "WORKFLOW_BATCH_SIZE", "WORKFLOW_DB_POOL_SIZE", "WORKFLOW_POLL_MS", "WORKFLOW_WORKER_DISABLED", "WORKFLOW_WORKER_ID",
    ]);
    expect(by("required")).toEqual([]);
    expect(by("undecided")).toEqual([]);
  });
});
