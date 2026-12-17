/**
 * The Developer Directory never reaches a production artifact.
 *
 * Three layers, each checking something the one before cannot:
 *   1. Source: the server modules are imported only by the development entrypoint and the terminal
 *      script; App.tsx reaches the page only inside `import.meta.env.DEV`.
 *   2. The production server bundle: esbuild bundles `server/_core/index.ts` and `worker.ts` here,
 *      exactly as `scripts/build-server.mjs` does, and the output carries no marker.
 *   3. The built output, after `pnpm build`: `scripts/check-dev-exclusion.mjs`, run by CI gate 7b.
 *      Its judgement is tested here on synthetic dist trees, since this suite runs before the build.
 */
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path/posix";
import { build } from "esbuild";
import { afterAll, describe, expect, it } from "vitest";
// @ts-expect-error — a plain .mjs script with no declaration file; its exports are checked below.
import { findDevArtifacts, MARKERS } from "../scripts/check-dev-exclusion.mjs";

const roots: string[] = [];
afterAll(() => { for (const r of roots) rmSync(r, { recursive: true, force: true }); });
const scratch = () => { const r = mkdtempSync(path.join(tmpdir(), "devexcl-")); roots.push(r); return r; };

function* sources(dir: string): Generator<string> {
  for (const e of readdirSync(dir)) {
    const f = path.join(dir, e);
    if (e === "node_modules") continue;
    if (statSync(f).isDirectory()) yield* sources(f);
    else if (/\.(ts|tsx|mjs)$/.test(e) && !/\.test\.tsx?$/.test(e)) yield f;
  }
}

describe("1 — source", () => {
  it("only the development entrypoint and the terminal scripts import the server modules", () => {
    const importers = [...sources("server"), ...sources("scripts"), ...sources("client/src")]
      .filter(f => !f.startsWith(path.join("server", "_core", "devDirectory")))
      .filter(f => /from\s+["'][^"']*_core\/devDirectory|from\s+["']\.\/devDirectory/.test(readFileSync(f, "utf8")))
      .filter(f => !/import type/.test(readFileSync(f, "utf8").match(/.*_core\/devDirectory.*|.*\.\/devDirectory.*/)?.[0] ?? ""))
      .sort();
    expect(importers).toEqual(["scripts/dev-coverage.ts", "scripts/dev-routes.ts", "scripts/env-example.ts", "server/_core/dev.ts"]);
  });

  it("the client reaches the page only through the DEV-guarded lazy import, and imports server code by type only", () => {
    const app = readFileSync("client/src/App.tsx", "utf8");
    expect(app).toMatch(/const DevDirectory = import\.meta\.env\.DEV \? lazy\(\(\) => import\("\.\/devtools\/DevDirectory"\)\) : null;/);
    expect(app.match(/devtools\//g)).toHaveLength(1);
    expect(app).toMatch(/\{import\.meta\.env\.DEV && DevDirectory && \(\s*<Route path="\/dev"/);
    for (const f of [...sources("client/src/devtools")]) {
      for (const line of readFileSync(f, "utf8").split("\n").filter(l => /server\/_core/.test(l) && /^import/.test(l))) {
        expect(line, f).toMatch(/^import type /);
      }
    }
  });

  it("startup.ts, shared by production, does not register the directory", () => {
    expect(readFileSync("server/_core/startup.ts", "utf8")).not.toMatch(/devDirectory|__dev/);
  });
});

describe("2 — the production server bundle", () => {
  it("bundles index.ts and worker.ts as the build does, with no directory marker in either", async () => {
    const out = scratch();
    await build({
      entryPoints: ["server/_core/index.ts", "server/_core/worker.ts"],
      platform: "node", packages: "external", bundle: true, format: "esm", outdir: out, logLevel: "silent",
      define: { __LEASEOS_BUILD_IDENTITY__: JSON.stringify(JSON.stringify({ sha: "test", release: "test", shaSource: "test" })) },
    });
    for (const f of ["index.js", "worker.js"]) {
      const text = readFileSync(path.join(out, f), "utf8");
      for (const m of MARKERS as string[]) expect(text.includes(m), `${f} contains ${m}`).toBe(false);
    }
  }, 120_000);
});

describe("3 — the built output check (gate 7b)", () => {
  const dist = (files: Record<string, string>) => {
    const d = scratch();
    for (const [rel, body] of Object.entries(files)) { mkdirSync(path.dirname(path.join(d, rel)), { recursive: true }); writeFileSync(path.join(d, rel), body); }
    return d;
  };
  const clean = { "index.js": "server", "worker.js": "worker", "public/index.html": "<div id=root></div>", "public/assets/index-abc.js": "app" };

  it("passes a clean build", () => {
    expect(findDevArtifacts(dist(clean))).toEqual([]);
  });

  it("refuses a build carrying any marker, naming the file and the marker", () => {
    for (const m of MARKERS as string[]) {
      const problems = findDevArtifacts(dist({ ...clean, "public/assets/DevDirectory-x.js": `fetch("${m}")` })) as string[];
      expect(problems.join("\n"), m).toMatch(new RegExp(`DevDirectory-x\\.js contains "${m.replace(/[.*+?^${}()|[\]\\/]/g, "\\$&")}"`));
    }
  });

  it("refuses a missing build rather than passing on nothing", () => {
    expect((findDevArtifacts(dist({ "index.js": "x" })) as string[]).join("\n")).toMatch(/missing .*worker\.js/);
  });

  it("CI gate 7b runs it after the production build", () => {
    const gate = readFileSync("scripts/ci-gate.sh", "utf8");
    const at = gate.indexOf("node scripts/check-dev-exclusion.mjs");
    expect(at).toBeGreaterThan(gate.indexOf("pnpm build"));
    expect(gate.indexOf("pnpm build")).toBeGreaterThan(-1);
  });
});
