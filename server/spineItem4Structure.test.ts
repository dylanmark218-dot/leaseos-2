/**
 * SPINE item 4a — one answer to "what jurisdictions does this route traverse?", read from the AST.
 *
 *   1. `decideJurisdiction` and `aggregateRouteJurisdictions` have exactly one production caller: the
 *      route-geography resolver (`server/routeCommunicationGeography.ts`).
 *   2. The route jurisdiction result and its normalizer are declared once, in `_core/routeJurisdiction.ts`.
 *   3. That module is pure geography: it imports nothing but types from `commRoute` — no database,
 *      no legal-land source standing, no HOS, no permits, no authorization.
 *   4. `legalLand` does not feed it: no route-jurisdiction module imports `legalLand`.
 *   5. Commit B: dispatch reads the set in one place. `routeJurisdictionReadiness` is called in
 *      production only by `readinessComposer`, and `routeJurisdictionsOf` only by the composer.
 */
import { readdirSync, readFileSync } from "node:fs";
import ts from "typescript";
import { describe, expect, it } from "vitest";

const walk = (dir: string): string[] =>
  readdirSync(dir, { withFileTypes: true }).flatMap(e =>
    e.isDirectory() ? (e.name === "node_modules" ? [] : walk(`${dir}/${e.name}`))
      : /\.tsx?$/.test(e.name) && !/\.test\.tsx?$/.test(e.name) && !e.name.endsWith(".d.ts") ? [`${dir}/${e.name}`] : []);
const PRODUCTION = [...walk("server"), ...walk("shared"), ...walk("client/src")];
const parse = (f: string) => ts.createSourceFile(f, readFileSync(f, "utf8"), ts.ScriptTarget.Latest, true, f.endsWith(".tsx") ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
const each = (sf: ts.SourceFile, fn: (n: ts.Node) => void) => { const v = (n: ts.Node): void => { fn(n); ts.forEachChild(n, v); }; v(sf); };

// Parse the production tree once, indexing call and declaration sites by name (re-walking it per
// assertion is slow enough to time out on CI).
const CALLERS = new Map<string, Set<string>>();
const DECLARERS = new Map<string, Set<string>>();
const note = (m: Map<string, Set<string>>, name: string, f: string) => { if (!m.has(name)) m.set(name, new Set()); m.get(name)!.add(f); };
for (const f of PRODUCTION) each(parse(f), n => {
  if (ts.isCallExpression(n) && ts.isIdentifier(n.expression)) note(CALLERS, n.expression.text, f);
  if ((ts.isFunctionDeclaration(n) || ts.isTypeAliasDeclaration(n) || ts.isInterfaceDeclaration(n)) && n.name) note(DECLARERS, n.name.text, f);
});
const callersOf = (name: string) => Array.from(CALLERS.get(name) ?? []).sort();
const declarersOf = (name: string) => Array.from(DECLARERS.get(name) ?? []).sort();
const importsOf = (f: string) => { const out: { from: string; typeOnly: boolean }[] = []; each(parse(f), n => { if (ts.isImportDeclaration(n) && ts.isStringLiteral(n.moduleSpecifier)) out.push({ from: n.moduleSpecifier.text, typeOnly: !!n.importClause?.isTypeOnly }); }); return out; };

describe("SPINE item 4a — one route-jurisdiction answer", () => {
  it("decideJurisdiction and aggregateRouteJurisdictions are called in production only by the route-geography resolver", () => {
    expect(callersOf("decideJurisdiction")).toEqual(["server/routeCommunicationGeography.ts"]);
    expect(callersOf("aggregateRouteJurisdictions")).toEqual(["server/routeCommunicationGeography.ts"]);
  });
  it("dispatch readiness reads the set in one place: the composer", () => {
    expect(callersOf("routeJurisdictionReadiness")).toEqual(["server/readinessComposer.ts"]);
    expect(callersOf("routeJurisdictionsOf")).toEqual(["server/readinessComposer.ts"]);
    expect(declarersOf("routeJurisdictionReadiness")).toEqual(["server/_core/routeJurisdictionReadiness.ts"]);
  });
  it("the route jurisdiction result and its normalizer are declared once", () => {
    for (const name of ["RouteJurisdictionResult", "aggregateRouteJurisdictions", "canonicalJurisdiction"]) expect(declarersOf(name), name).toEqual(["server/_core/routeJurisdiction.ts"]);
  });
  it("the aggregation is pure geography: type-only imports, from commRoute alone", () => {
    expect(importsOf("server/_core/routeJurisdiction.ts")).toEqual([{ from: "./commRoute", typeOnly: true }]);
  });
  it("legal-land source standing does not feed the route jurisdiction set", () => {
    for (const f of ["server/_core/routeJurisdiction.ts", "server/_core/routeJurisdictionReadiness.ts", "server/_core/jurisdiction.ts", "server/routeCommunicationGeography.ts"]) {
      expect(importsOf(f).map(i => i.from).filter(m => /legalLand$/.test(m)), f).toEqual([]);
    }
  });
});
