/**
 * Developer Directory — how the server guards a procedure, read from the router's own composition.
 *
 * Starting at `appRouter` in `server/routers.ts`, this follows the syntax tree the way tRPC follows the
 * objects at runtime: each `router({ … })` property is a path segment; an identifier is followed to its
 * declaration (in the same file or through an import); a router factory (`widgetsRouter(deps)`) is
 * followed to the `router({ … })` it returns. At each leaf it finds the builder the chain starts from —
 * `roleProcedure("…")`, `publicProcedure`, a local alias of either — and classifies it with the procedure
 * census's `KIND_CLASS` (`scripts/procedure-census.ts`, restated below and pinned equal by test), so the
 * directory and Gate 5 cannot disagree about what "gated" means.
 *
 * A path is resolved only when the walk reaches it AND the live router has it. Anything else is
 * `unknown` (the walk did not reach it, or the leaf did not start from a known builder) or
 * `not_in_router` (the client calls a path the router does not have). It is never inferred.
 *
 * Static analysis, not a request: "gated" here means "declared through a gating builder", which is
 * what the census enforces. Whether the gate admits a given person is decided at request time and is
 * tested by the authorization suites, not here.
 *
 * DEVELOPMENT ONLY — see `./routeTable.ts`.
 */
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import ts from "typescript";

/**
 * The procedure census's classification (`KIND_CLASS` in `scripts/procedure-census.ts`), restated
 * because that script sits outside the type-checked tree and cannot be imported from here.
 * `devDirectory.test.ts` fails if the two differ by a single entry, so this cannot drift.
 */
export const KIND_CLASS: Record<string, "gated" | "ungated" | "forbidden" | "helper"> = {
  roleProcedure: "gated", externalProcedure: "gated", integrationProcedure: "gated", trackingProcedure: "gated",
  platformOrOrganizationProcedure: "gated",
  platformAuthorityProcedure: "gated",
  publicProcedure: "ungated", adminProcedure: "ungated", sessionProcedure: "ungated",
  protectedProcedure: "forbidden",
  permissionForProcedure: "helper", externalPermissionForProcedure: "helper", integrationPermissionForProcedure: "helper", trackingPermissionForProcedure: "helper",
};

/** `wrappedBy` names any function the builder was passed through (`moneyScoped(roleProcedure(…))`). */
export type MountedSite = { kind: string; file: string; line: number; name: string | null; wrappedBy: string[] };

export type Access =
  | { status: "resolved"; kind: string; class: "gated" | "ungated"; site: { file: string; line: number }; wrappedBy: string[] }
  | { status: "unknown"; reason: string }
  | { status: "not_in_router"; reason: string };

/** Modules whose `*Procedure` / `router` exports are the real constructors (the census's rule). */
const CONSTRUCTOR_MODULES = /(^|\/)(_core\/)?(trpc|recordsAuthorization)$/;
const MAX_DEPTH = 12;

type Binding = { file: string; expr: ts.Expression } | { file: string; fn: ts.FunctionLikeDeclaration };

class Walker {
  private sources = new Map<string, ts.SourceFile>();
  readonly sites = new Map<string, MountedSite | { unresolved: string }>();

  constructor(private root: string) {}

  private source(rel: string): ts.SourceFile | null {
    if (this.sources.has(rel)) return this.sources.get(rel)!;
    const full = path.join(this.root, rel);
    if (!existsSync(full)) return null;
    const sf = ts.createSourceFile(rel, readFileSync(full, "utf8"), ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
    this.sources.set(rel, sf);
    return sf;
  }

  private resolveModule(from: string, spec: string): string | null {
    if (!spec.startsWith(".")) return null;
    const base = path.normalize(path.join(path.dirname(from), spec));
    const hit = [`${base}.ts`, path.join(base, "index.ts"), base].find(c => c.endsWith(".ts") && existsSync(path.join(this.root, c)));
    return hit ?? null;
  }

  /** The original name and module of an imported binding, or null when `name` is not imported. */
  private importOf(sf: ts.SourceFile, name: string): { spec: string; original: string } | null {
    for (const st of sf.statements) {
      if (!ts.isImportDeclaration(st) || !ts.isStringLiteral(st.moduleSpecifier)) continue;
      const nb = st.importClause?.namedBindings;
      if (nb && ts.isNamedImports(nb)) {
        for (const el of nb.elements) if (el.name.text === name) return { spec: st.moduleSpecifier.text, original: (el.propertyName ?? el.name).text };
      }
    }
    return null;
  }

  /** The constructor `name` is, in this file: `roleProcedure`, `router`, … or null. */
  private constructorName(file: string, name: string): string | null {
    const sf = this.source(file);
    if (!sf) return null;
    const imp = this.importOf(sf, name);
    if (imp && CONSTRUCTOR_MODULES.test(imp.spec)) return imp.original;
    if (/(^|\/)_core\/trpc\.ts$/.test(file) && (name === "router" || name in KIND_CLASS)) return name;
    return null;
  }

  private binding(file: string, name: string, depth = 0): Binding | null {
    if (depth > MAX_DEPTH) return null;
    const sf = this.source(file);
    if (!sf) return null;
    for (const st of sf.statements) {
      if (ts.isVariableStatement(st)) {
        for (const d of st.declarationList.declarations) if (ts.isIdentifier(d.name) && d.name.text === name && d.initializer) return { file, expr: d.initializer };
      } else if (ts.isFunctionDeclaration(st) && st.name?.text === name) {
        return { file, fn: st };
      }
    }
    const imp = this.importOf(sf, name);
    if (!imp) return null;
    const target = this.resolveModule(file, imp.spec);
    return target ? this.binding(target, imp.original, depth + 1) : null;
  }

  private static unwrap(e: ts.Expression): ts.Expression {
    while (ts.isParenthesizedExpression(e) || ts.isAsExpression(e) || ts.isSatisfiesExpression(e) || ts.isNonNullExpression(e)) e = e.expression;
    return e;
  }

  /** The `router({ … })` a factory function returns, if it returns one directly. */
  private returnedRouter(file: string, fn: ts.FunctionLikeDeclaration): ts.ObjectLiteralExpression | null {
    let found: ts.ObjectLiteralExpression | null = null;
    const check = (e: ts.Expression) => {
      const x = Walker.unwrap(e);
      if (ts.isCallExpression(x) && ts.isIdentifier(x.expression) && this.constructorName(file, x.expression.text) === "router" && x.arguments[0] && ts.isObjectLiteralExpression(x.arguments[0])) found = x.arguments[0];
    };
    if (fn.body && !ts.isBlock(fn.body)) check(fn.body);
    const visit = (n: ts.Node) => {
      if (found) return;
      if (ts.isReturnStatement(n) && n.expression) check(n.expression);
      if (ts.isFunctionLike(n) && n !== fn) return;
      ts.forEachChild(n, visit);
    };
    if (fn.body) visit(fn.body);
    return found;
  }

  walkRouter(file: string, obj: ts.ObjectLiteralExpression, prefix: string, depth: number): void {
    for (const prop of obj.properties) {
      let key: string | null = null;
      let value: ts.Expression | null = null;
      if (ts.isPropertyAssignment(prop)) { key = prop.name.getText().replace(/^["']|["']$/g, ""); value = prop.initializer; }
      else if (ts.isShorthandPropertyAssignment(prop)) { key = prop.name.text; value = prop.name; }
      else if (ts.isSpreadAssignment(prop)) {
        // `...fleetAssetProcedures`: a plain object of procedures merged in at this level.
        const spread = Walker.unwrap(prop.expression);
        const b = ts.isIdentifier(spread) ? this.binding(file, spread.text) : null;
        const target = b && "expr" in b ? Walker.unwrap(b.expr) : null;
        if (b && target && ts.isObjectLiteralExpression(target)) this.walkRouter(b.file, target, prefix, depth + 1);
        continue;
      }
      if (key === null || value === null) continue;
      this.value(file, value, prefix ? `${prefix}.${key}` : key, depth + 1);
    }
  }

  private value(file: string, raw: ts.Expression, at: string, depth: number): void {
    if (depth > MAX_DEPTH) { this.sites.set(at, { unresolved: "router nesting deeper than the walk follows" }); return; }
    const e = Walker.unwrap(raw);
    if (ts.isCallExpression(e) && ts.isIdentifier(e.expression)) {
      const ctor = this.constructorName(file, e.expression.text);
      if (ctor === "router" && e.arguments[0] && ts.isObjectLiteralExpression(e.arguments[0])) return this.walkRouter(file, e.arguments[0], at, depth);
      if (!ctor) {
        // A router factory: `widgetsRouter(widgetDeps)`.
        const b = this.binding(file, e.expression.text);
        const fn = b && "fn" in b ? b.fn : b && "expr" in b && (ts.isArrowFunction(b.expr) || ts.isFunctionExpression(b.expr)) ? b.expr : null;
        const obj = b && fn ? this.returnedRouter(b.file, fn) : null;
        if (b && obj) return this.walkRouter(b.file, obj, at, depth);
      }
    }
    if (ts.isIdentifier(e)) {
      const b = this.binding(file, e.text);
      if (b && "expr" in b) return this.value(b.file, b.expr, at, depth + 1);
    }
    this.sites.set(at, this.leaf(file, e, 0) ?? { unresolved: "the procedure does not start from a builder this walk recognises" });
  }

  /** Descend a `.input(…).query(…)` chain to the builder it starts from. */
  private leaf(file: string, start: ts.Expression, depth: number): MountedSite | null {
    if (depth > MAX_DEPTH) return null;
    const sf = this.source(file)!;
    let e: ts.Expression = Walker.unwrap(start);
    for (;;) {
      if (ts.isCallExpression(e)) {
        if (ts.isIdentifier(e.expression)) {
          const ctor = this.constructorName(file, e.expression.text);
          if (ctor && ctor in KIND_CLASS) {
            const arg = e.arguments[0];
            return { kind: ctor, file, line: sf.getLineAndCharacterOfPosition(e.getStart(sf)).line + 1, name: arg && ts.isStringLiteralLike(arg) ? arg.text : null, wrappedBy: [] };
          }
          // A wrapper: `moneyScoped(roleProcedure("payroll.myPay"))`. Reported as the builder inside it,
          // with the wrapper named, and only when exactly one argument traces to a builder.
          const inner = e.arguments.map(a => this.leaf(file, a, depth + 1)).filter((x): x is MountedSite => x !== null);
          if (inner.length === 1) return { ...inner[0]!, wrappedBy: [e.expression.text, ...inner[0]!.wrappedBy] };
          return null;
        }
        e = Walker.unwrap(e.expression);
      } else if (ts.isPropertyAccessExpression(e)) {
        e = Walker.unwrap(e.expression);
      } else if (ts.isIdentifier(e)) {
        const ctor = this.constructorName(file, e.text);
        if (ctor && ctor in KIND_CLASS) return { kind: ctor, file, line: sf.getLineAndCharacterOfPosition(e.getStart(sf)).line + 1, name: null, wrappedBy: [] };
        const b = this.binding(file, e.text);
        return b && "expr" in b ? this.leaf(b.file, b.expr, depth + 1) : null;
      } else {
        return null;
      }
    }
  }
}

/** Every procedure path the static walk reaches from `appRouter`, with the builder at its leaf. */
export function mountedProcedures(root: string, routersFile = "server/routers.ts"): Map<string, MountedSite | { unresolved: string }> {
  const w = new Walker(root);
  const sf = ts.createSourceFile(routersFile, readFileSync(path.join(root, routersFile), "utf8"), ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
  for (const st of sf.statements) {
    if (!ts.isVariableStatement(st)) continue;
    for (const d of st.declarationList.declarations) {
      if (ts.isIdentifier(d.name) && d.name.text === "appRouter" && d.initializer) {
        const call = d.initializer;
        if (ts.isCallExpression(call) && call.arguments[0] && ts.isObjectLiteralExpression(call.arguments[0])) w.walkRouter(routersFile, call.arguments[0], "", 0);
      }
    }
  }
  return w.sites;
}

/**
 * The access for one client call path. `routerPaths` is the live app router's procedure paths
 * (`appRouter._def.procedures`): a path is resolved only when the walk and the router agree it exists.
 */
export function accessFor(callPath: string, mounted: Map<string, MountedSite | { unresolved: string }>, routerPaths: ReadonlySet<string>): Access {
  if (!routerPaths.has(callPath)) return { status: "not_in_router", reason: `the app router has no procedure at ${callPath}` };
  const site = mounted.get(callPath);
  if (!site) return { status: "unknown", reason: "the static walk from appRouter did not reach this path" };
  if ("unresolved" in site) return { status: "unknown", reason: site.unresolved };
  const cls = KIND_CLASS[site.kind];
  if (cls !== "gated" && cls !== "ungated") return { status: "unknown", reason: `${site.kind} is not a procedure builder the census classifies as gated or ungated` };
  return { status: "resolved", kind: site.kind, class: cls, site: { file: site.file, line: site.line }, wrappedBy: site.wrappedBy };
}
