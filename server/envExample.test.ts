/**
 * `.env.example` is generated, never hand-written, and carries names only.
 *
 * README promised the file would be generated so it could not drift from the code. This holds it:
 * the committed file must equal what `scripts/env-example.ts` renders from the variables the code
 * reads today, so a new `process.env.X` (or `env.X`) without `pnpm env:example` fails here.
 */
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { ENV_EXAMPLE_PATH, renderEnvExample, SET_BY_TOOLING } from "../scripts/env-example";
import { envPresence } from "./_core/devDirectory/envPresence";

const committed = readFileSync(ENV_EXAMPLE_PATH, "utf8");

describe(".env.example", () => {
  it("is exactly what the generator renders from the code today — run `pnpm env:example` if this fails", () => {
    expect(committed).toBe(renderEnvExample(envPresence(process.cwd(), {})));
  }, 60_000);

  it("carries no value for any variable", () => {
    const assignments = committed.split("\n").filter(l => !l.startsWith("#") && l.trim() !== "");
    expect(assignments.length).toBeGreaterThan(30);
    for (const line of assignments) expect(line, line).toMatch(/^[A-Z][A-Z0-9_]*=$/);
  });

  it("does not list which files read each variable, so moving code cannot make it stale", () => {
    expect(committed).not.toContain("read in:");
  });

  it("prints each declared decision and what happens when the variable is unset", () => {
    expect(committed).toMatch(/^# optional\. Unset: .*ANY site may frame LeaseOS.*\nLEASEOS_FRAME_ANCESTORS=$/m);
    expect(committed).toMatch(/^# optional\. Unset: 3000\..*\nPORT=$/m);
  });

  it("lists the variables read only through a function handed the environment", () => {
    for (const name of ["LEASEOS_TRUST_PROXY", "LEASEOS_ALLOWED_ORIGINS", "LLM_BASE_URL", "LLM_MODEL", "LLM_API_KEY"]) expect(committed).toMatch(new RegExp(`^${name}=$`, "m"));
  });

  it("leaves out what tooling sets, and says so", () => {
    for (const name of Object.keys(SET_BY_TOOLING)) {
      expect(committed).not.toMatch(new RegExp(`^${name}=`, "m"));
      expect(committed).toContain(name);
    }
  });

  it("does not depend on the environment of whoever generates it", () => {
    const vars = envPresence(process.cwd(), { JWT_SECRET: "sentinel-should-not-appear", DATABASE_URL: "mysql://sentinel" });
    const text = renderEnvExample(vars);
    expect(text).toBe(committed);
    expect(text).not.toContain("sentinel");
  }, 60_000);

  it("puts every VITE_* variable under the browser warning, and nothing else there", () => {
    const browser = committed.slice(committed.indexOf("## Browser"));
    expect(browser).toContain("anyone who loads the page can read it");
    expect(committed.slice(0, committed.indexOf("## Browser"))).not.toMatch(/^VITE_/m);
    expect(browser.match(/^[A-Z][A-Z0-9_]*=$/gm)!.every(l => l.startsWith("VITE_"))).toBe(true);
  });
});
