/**
 * SPINE item 4a — one answer to "what jurisdictions does this route traverse?", read from the AST.
 *
 *   1. `decideJurisdiction` and `aggregateRouteJurisdictions` have exactly one production caller: the
 *      route-geography resolver (`server/routeCommunicationGeography.ts`).
 *   2. The route jurisdiction result and its normalizer are declared once, in `_core/routeJurisdiction.ts`.
 *   3. That module is pure geography: it imports nothing but types from `commRoute` — no database,
 *      no legal-land source standing, no HOS, no permits, no authorization.
 *   4. `legalLand` does not feed it: no route-jurisdiction module imports `legalLand`.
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

const callersOf = (name: string) => PRODUCTION.filter(f => { let hit = false; each(parse(f), n => { if (ts.isCallExpression(n) && ts.isIdentifier(n.expression) && n.expression.text === name) hit = true; }); return hit; });
const declarersOf = (name: string) => PRODUCTION.filter(f => { let hit = false; each(parse(f), n => {
  if ((ts.isFunctionDeclaration(n) || ts.isTypeAliasDeclaration(n) || ts.isInterfaceDeclaration(n)) && n.name?.text === name) hit = true;
}); return hit; });
const importsOf = (f: string) => { const out: { from: string; typeOnly: boolean }[] = []; each(parse(f), n => { if (ts.isImportDeclaration(n) && ts.isStringLiteral(n.moduleSpecifier)) out.push({ from: n.moduleSpecifier.text, typeOnly: !!n.importClause?.isTypeOnly }); }); return out; };

describe("SPINE item 4a — one route-jurisdiction answer", () => {
  it("decideJurisdiction and aggregateRouteJurisdictions are called in production only by the route-geography resolver", () => {
    expect(callersOf("decideJurisdiction")).toEqual(["server/routeCommunicationGeography.ts"]);
    expect(callersOf("aggregateRouteJurisdictions")).toEqual(["server/routeCommunicationGeography.ts"]);
  });
  it("the route jurisdiction result and its normalizer are declared once", () => {
    for (const name of ["RouteJurisdictionResult", "aggregateRouteJurisdictions", "canonicalJurisdiction"]) expect(declarersOf(name), name).toEqual(["server/_core/routeJurisdiction.ts"]);
  });
  it("the aggregation is pure geography: type-only imports, from commRoute alone", () => {
    expect(importsOf("server/_core/routeJurisdiction.ts")).toEqual([{ from: "./commRoute", typeOnly: true }]);
  });
  it("legal-land source standing does not feed the route jurisdiction set", () => {
    for (const f of ["server/_core/routeJurisdiction.ts", "server/_core/jurisdiction.ts", "server/routeCommunicationGeography.ts"]) {
      expect(importsOf(f).map(i => i.from).filter(m => /legalLand$/.test(m)), f).toEqual([]);
    }
  });
});
