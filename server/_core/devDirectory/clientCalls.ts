/**
 * Developer Directory — which server procedures a route's screen can call.
 *
 * From each component a route mounts, this follows the client's own imports (relative and `@/`,
 * never a package) and collects every tRPC call it can see in the syntax tree:
 *
 *   trpc.<path>.useQuery / useMutation / …        the React client (`@/lib/trpc`)
 *   portalClient.<path>.query / .mutate           the external portal's vanilla client
 *   trackingClient.<path>.query / .mutate         the tracking link's vanilla client
 *
 * What it cannot see, it does not claim: a procedure reached through a computed property, a helper
 * that receives the client as an argument, or a raw `fetch` is invisible here, and the directory
 * says "calls found in the import graph", never "the calls this page makes".
 *
 * DEVELOPMENT ONLY — see `./routeTable.ts`.
 */
import { readFileSync } from "node:fs";
import path from "node:path/posix";
import ts from "typescript";
import { resolveClientImport } from "./routeTable";

export type ClientCall = { path: string; via: "react" | "portal" | "tracking"; op: "query" | "mutation"; file: string };

const REACT_HOOKS: Record<string, "query" | "mutation"> = {
  useQuery: "query", useSuspenseQuery: "query", useInfiniteQuery: "query", useSuspenseInfiniteQuery: "query", useQueries: "query",
  useMutation: "mutation",
};
const VANILLA: Record<string, "query" | "mutation"> = { query: "query", mutate: "mutation" };
const ROOTS = { trpc: "react", portalClient: "portal", trackingClient: "tracking" } as const;

/** `a.b.c.d` -> ["a","b","c","d"], or null when any link is not a plain property access. */
function chain(expr: ts.Expression): string[] | null {
  const out: string[] = [];
  let cur: ts.Expression = expr;
  while (ts.isPropertyAccessExpression(cur)) {
    out.unshift(cur.name.text);
    cur = cur.expression;
  }
  if (!ts.isIdentifier(cur)) return null;
  out.unshift(cur.text);
  return out;
}

/** The tRPC calls and the client-local imports of one file. Pure over its text. */
export function scanFile(file: string, source: string): { calls: ClientCall[]; imports: string[] } {
  const sf = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true, file.endsWith(".tsx") ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
  const calls: ClientCall[] = [];
  const imports: string[] = [];
  const visit = (n: ts.Node) => {
    if (ts.isImportDeclaration(n) && ts.isStringLiteral(n.moduleSpecifier) && !n.importClause?.isTypeOnly) imports.push(n.moduleSpecifier.text);
    else if (ts.isCallExpression(n) && n.expression.kind === ts.SyntaxKind.ImportKeyword && n.arguments[0] && ts.isStringLiteral(n.arguments[0])) imports.push(n.arguments[0].text);
    else if (ts.isCallExpression(n) && ts.isPropertyAccessExpression(n.expression)) {
      const parts = chain(n.expression);
      if (parts && parts.length >= 4 && parts[0] in ROOTS) {
        const via = ROOTS[parts[0] as keyof typeof ROOTS];
        const method = parts[parts.length - 1]!;
        const op = via === "react" ? REACT_HOOKS[method] : VANILLA[method];
        if (op) calls.push({ path: parts.slice(1, -1).join("."), via, op, file });
      }
    }
    ts.forEachChild(n, visit);
  };
  visit(sf);
  return { calls, imports };
}

/**
 * Every call reachable from the given entry files through client-local imports, de-duplicated by
 * path and operation. `visited` lists the files read, so the directory can say how far it looked.
 */
export function collectCalls(root: string, entries: string[], read: (rel: string) => string = rel => readFileSync(path.join(root, rel), "utf8")): { calls: ClientCall[]; visited: string[] } {
  const seen = new Set<string>();
  const queue = [...entries];
  const byKey = new Map<string, ClientCall>();
  while (queue.length) {
    const file = queue.shift()!;
    if (seen.has(file)) continue;
    seen.add(file);
    let source: string;
    try { source = read(file); } catch { continue; }
    const { calls, imports } = scanFile(file, source);
    for (const c of calls) {
      const key = `${c.op} ${c.path}`;
      if (!byKey.has(key)) byKey.set(key, c);
    }
    for (const spec of imports) {
      const next = resolveClientImport(root, file, spec);
      if (next && next.startsWith("client/src/") && !seen.has(next)) queue.push(next);
    }
  }
  return { calls: Array.from(byKey.values()).sort((a, b) => a.path.localeCompare(b.path) || a.op.localeCompare(b.op)), visited: Array.from(seen).sort() };
}
