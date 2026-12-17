/**
 * Developer Directory — which configuration variables the code reads, and whether each is set.
 *
 * PRESENCE ONLY. The report is a name, where it is read, and a boolean. No value, no length, no
 * prefix, no hash: each of those leaks something about a secret, and the directory is a convenience,
 * not a place a key should be one HTTP request away. `devDirectory.test.ts` plants a known value in
 * the environment and fails if any byte of it appears in the serialized report.
 *
 * The names come from the source, not from a list kept here:
 *   - every `process.env.NAME` read in non-test server code,
 *   - every `import.meta.env.NAME` read in client code (Vite exposes only `VITE_*` to the browser),
 *   - every `env.NAME` — this codebase's convention for a function that is handed the environment
 *     (`trustProxySetting(env)`, `llmConfig(env)`, `installAnalytics(doc, env)`) so a test can pass
 *     its own. Without this the report missed LEASEOS_TRUST_PROXY, LEASEOS_ALLOWED_ORIGINS and the
 *     LLM_* settings, which are read only that way,
 *   - every UPPER_SNAKE string inside `server/_core/env.ts`'s names-only inventories
 *     (`SECRET_KEY_ENV_VARS`, `TRANSPORT_FEED_ENV_VARS`), which are read indirectly by name, and
 *     every entry key of `DIRECT_READ_ENV_VARS`, which declares the variables read in place.
 *
 * DEVELOPMENT ONLY — see `./routeTable.ts`.
 */
import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path/posix";
import ts from "typescript";

export type EnvVariable = { name: string; present: boolean; readIn: string[]; declaredInEnvTs: boolean };

const NAME = /^[A-Z][A-Z0-9_]*$/;
const INVENTORIES = new Set(["SECRET_KEY_ENV_VARS", "TRANSPORT_FEED_ENV_VARS", "DIRECT_READ_ENV_VARS"]);
/** Vite's own `import.meta.env` flags: set by the build, never by an operator. */
const VITE_BUILTINS = new Set(["DEV", "PROD", "MODE", "SSR", "BASE_URL"]);

function sourceFiles(dir: string): string[] {
  return readdirSync(dir).flatMap(entry => {
    const full = path.join(dir, entry);
    if (entry === "node_modules") return [];
    if (statSync(full).isDirectory()) return sourceFiles(full);
    return /\.tsx?$/.test(entry) && !/\.test\.tsx?$/.test(entry) && !/\.d\.ts$/.test(entry) ? [full] : [];
  });
}

/** `process.env`, `import.meta.env`, or an identifier named `env` (a function handed the environment). */
const isEnvOwner = (e: ts.Expression): boolean => {
  const owner = e.getText().replace(/\s/g, "");
  return owner === "process.env" || owner === "import.meta.env" || owner === "env";
};

/** Every environment name one file reads. Pure over its text. */
export function envReadsIn(file: string, source: string): string[] {
  const sf = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true, file.endsWith(".tsx") ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
  const names = new Set<string>();
  const visit = (n: ts.Node) => {
    if (ts.isPropertyAccessExpression(n) && NAME.test(n.name.text) && isEnvOwner(n.expression) && !VITE_BUILTINS.has(n.name.text)) names.add(n.name.text);
    if (ts.isElementAccessExpression(n) && ts.isStringLiteralLike(n.argumentExpression) && NAME.test(n.argumentExpression.text) && isEnvOwner(n.expression) && !VITE_BUILTINS.has(n.argumentExpression.text)) {
      names.add(n.argumentExpression.text);
    }
    if (ts.isVariableDeclaration(n) && ts.isIdentifier(n.name) && INVENTORIES.has(n.name.text) && n.initializer) {
      const strings = (m: ts.Node) => {
        if (ts.isStringLiteralLike(m) && NAME.test(m.text)) names.add(m.text);
        // `DIRECT_READ_ENV_VARS` keys its entries by name: `PORT: { requirement: … }`.
        if (ts.isPropertyAssignment(m) && ts.isIdentifier(m.name) && NAME.test(m.name.text) && ts.isObjectLiteralExpression(m.initializer)) names.add(m.name.text);
        ts.forEachChild(m, strings);
      };
      strings(n.initializer);
    }
    ts.forEachChild(n, visit);
  };
  visit(sf);
  return Array.from(names);
}

const isPresent = (v: string | undefined) => typeof v === "string" && v.trim() !== "";

/**
 * The report. `env` is the environment to judge presence against — `process.env` in the server — and
 * is consulted with a truthiness test only; nothing read from it is copied into the result.
 */
export function envPresence(root: string, env: Record<string, string | undefined>): EnvVariable[] {
  const readIn = new Map<string, Set<string>>();
  ["server", "shared", "client/src"].flatMap(dir => sourceFiles(path.join(root, dir))).forEach(full => {
    const rel = path.relative(root, full);
    envReadsIn(rel, readFileSync(full, "utf8")).forEach(name => readIn.set(name, (readIn.get(name) ?? new Set<string>()).add(rel)));
  });
  const declared = new Set(envReadsIn("server/_core/env.ts", readFileSync(path.join(root, "server/_core/env.ts"), "utf8")));
  return Array.from(readIn.entries())
    .map(([name, files]) => ({ name, present: isPresent(env[name]), readIn: Array.from(files).sort(), declaredInEnvTs: declared.has(name) }))
    .sort((a, b) => a.name.localeCompare(b.name));
}
