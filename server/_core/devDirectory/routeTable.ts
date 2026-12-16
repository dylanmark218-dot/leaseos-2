/**
 * Developer Directory — the client's routes, read from `client/src/App.tsx`'s syntax tree.
 *
 * There is one router, and this is not a second one. The directory never declares a path: it reads
 * every `<Route>` in the `<Switch>` and reports what each mounts, so a route added to App.tsx shows
 * up here without anyone remembering to register it, and a route removed from App.tsx disappears.
 *
 * DEVELOPMENT ONLY. Reached from `../dev.ts` through `./index.ts` and from nothing the production
 * build bundles (`scripts/check-dev-exclusion.mjs` proves it on the built output).
 */
import { existsSync } from "node:fs";
import path from "node:path";
import ts from "typescript";

export type RouteKind = "page" | "redirect" | "not_found";

export type RouteEntry = {
  /** The path pattern as written, or null for the catch-all `<Route component={NotFound} />`. */
  path: string | null;
  line: number;
  kind: RouteKind;
  redirectTo: string | null;
  /** Every component the route renders, outermost first, with the file its import resolves to. */
  components: { name: string; file: string | null }[];
  /** True when the route sits inside `{import.meta.env.DEV && …}` and is absent from production builds. */
  devOnly: boolean;
};

const CLIENT_SRC = "client/src";

/** Resolve an import specifier from App.tsx to a repo-relative file, or null when it is a package. */
export function resolveClientImport(root: string, fromFile: string, spec: string): string | null {
  let base: string;
  if (spec.startsWith("@/")) base = path.join(CLIENT_SRC, spec.slice(2));
  else if (spec.startsWith(".")) base = path.join(path.dirname(fromFile), spec);
  else return null;
  for (const candidate of [base, `${base}.tsx`, `${base}.ts`, path.join(base, "index.tsx"), path.join(base, "index.ts")]) {
    if (/\.(tsx?|jsx?)$/.test(candidate) && existsSync(path.join(root, candidate))) return path.normalize(candidate);
  }
  return null;
}

/** Local binding name -> import specifier, including `const X = lazy(() => import("…"))`. */
function bindings(sf: ts.SourceFile): Map<string, string> {
  const out = new Map<string, string>();
  for (const st of sf.statements) {
    if (ts.isImportDeclaration(st) && ts.isStringLiteral(st.moduleSpecifier)) {
      const spec = st.moduleSpecifier.text;
      const clause = st.importClause;
      if (clause?.name) out.set(clause.name.text, spec);
      if (clause?.namedBindings && ts.isNamedImports(clause.namedBindings)) {
        for (const el of clause.namedBindings.elements) out.set(el.name.text, spec);
      }
    } else if (ts.isVariableStatement(st)) {
      for (const decl of st.declarationList.declarations) {
        if (!ts.isIdentifier(decl.name) || !decl.initializer) continue;
        let dynamic: string | null = null;
        const find = (n: ts.Node) => {
          if (ts.isCallExpression(n) && n.expression.kind === ts.SyntaxKind.ImportKeyword && n.arguments[0] && ts.isStringLiteral(n.arguments[0])) dynamic = n.arguments[0].text;
          else ts.forEachChild(n, find);
        };
        find(decl.initializer);
        if (dynamic) out.set(decl.name.text, dynamic);
      }
    }
  }
  return out;
}

/** True when `n` is `import.meta.env.DEV`, or an `&&` chain with it as one conjunct. */
const isDevGuard = (n: ts.Expression): boolean => {
  const e = ts.isParenthesizedExpression(n) ? n.expression : n;
  if (ts.isBinaryExpression(e) && e.operatorToken.kind === ts.SyntaxKind.AmpersandAmpersandToken) return isDevGuard(e.left) || isDevGuard(e.right);
  return e.getText().replace(/\s/g, "") === "import.meta.env.DEV";
};

function insideDevGuard(node: ts.Node): boolean {
  for (let p = node.parent; p; p = p.parent) {
    if (ts.isBinaryExpression(p) && p.operatorToken.kind === ts.SyntaxKind.AmpersandAmpersandToken && isDevGuard(p.left)) return true;
    if (ts.isConditionalExpression(p) && isDevGuard(p.condition)) return true;
  }
  return false;
}

function attr(el: ts.JsxOpeningLikeElement, name: string): ts.JsxAttribute | undefined {
  return el.attributes.properties.find((a): a is ts.JsxAttribute => ts.isJsxAttribute(a) && a.name.getText() === name);
}

function stringAttr(el: ts.JsxOpeningLikeElement, name: string): string | null {
  const a = attr(el, name);
  if (!a?.initializer) return null;
  if (ts.isStringLiteral(a.initializer)) return a.initializer.text;
  if (ts.isJsxExpression(a.initializer) && a.initializer.expression && ts.isStringLiteralLike(a.initializer.expression)) return a.initializer.expression.text;
  return null;
}

/** Parse App.tsx source into its route entries, in declaration order. Pure: the text and its path in, entries out. */
export function parseRoutes(root: string, appFile: string, source: string): RouteEntry[] {
  const sf = ts.createSourceFile(appFile, source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const imports = bindings(sf);
  const routes: RouteEntry[] = [];
  // A wrapper declared in App.tsx itself (`function DashboardRoute`) has no import to resolve; what it
  // renders does, so it is expanded to the components inside it.
  const locals = new Map<string, ts.FunctionDeclaration>();
  for (const st of sf.statements) if (ts.isFunctionDeclaration(st) && st.name) locals.set(st.name.text, st);

  const visit = (node: ts.Node) => {
    const opening = ts.isJsxElement(node) ? node.openingElement : ts.isJsxSelfClosingElement(node) ? node : null;
    if (opening && opening.tagName.getText() === "Route") {
      const names: string[] = [];
      let redirectTo: string | null = null;
      const collect = (n: ts.Node) => {
        const el = ts.isJsxElement(n) ? n.openingElement : ts.isJsxSelfClosingElement(n) ? n : null;
        if (el) {
          const tag = el.tagName.getText();
          if (tag === "Redirect") redirectTo = stringAttr(el, "to");
          else if (/^[A-Z]/.test(tag) && !names.includes(tag)) names.push(tag);
        }
        ts.forEachChild(n, collect);
      };
      const component = attr(opening, "component");
      if (component?.initializer && ts.isJsxExpression(component.initializer) && component.initializer.expression) {
        const expr = component.initializer.expression;
        if (ts.isIdentifier(expr)) names.push(expr.text);
        else collect(expr);
      }
      if (ts.isJsxElement(node)) node.children.forEach(collect);
      // Snapshot first: collect() appends component names while this loop runs.
      for (const name of names.slice()) {
        const local = locals.get(name);
        if (local?.body) collect(local.body);
      }

      const routePath = stringAttr(opening, "path");
      routes.push({
        path: routePath,
        line: sf.getLineAndCharacterOfPosition(node.getStart(sf)).line + 1,
        kind: redirectTo !== null ? "redirect" : routePath === null || names.includes("NotFound") ? "not_found" : "page",
        redirectTo,
        // A package component (`Suspense`) is plumbing, not part of the screen; a local one (no
        // import at all, like `DashboardRoute`) stays, with no file.
        components: names
          .filter(name => { const spec = imports.get(name); return !spec || spec.startsWith(".") || spec.startsWith("@/"); })
          .map(name => {
            const spec = imports.get(name);
            return { name, file: spec ? resolveClientImport(root, appFile, spec) : null };
          }),
        devOnly: insideDevGuard(node),
      });
      return;
    }
    ts.forEachChild(node, visit);
  };
  visit(sf);
  return routes;
}
