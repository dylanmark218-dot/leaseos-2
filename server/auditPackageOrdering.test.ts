/**
 * Every read that feeds an audit package manifest has an order, or is one row by a unique key.
 *
 * The manifest numbers items in the order they are gathered and is hashed, so a multi-row read with
 * no ORDER BY made the hash follow whichever index the database chose. Two prepares of one vendor
 * package 48 ms apart in a full run listed its bills in two orders and hashed differently
 * (commercialOffice.db.test.ts forces each plan to reproduce it). That fix put ORDER BY id on every
 * such read; this keeps the next read added to the gatherer from quietly going back.
 *
 * The scan is textual on purpose — a balanced-parenthesis walk over `db.select(...)` chains, not
 * the TypeScript compiler API, which TypeScript 7 no longer exposes at the root import.
 */
import { describe, expect, it } from "vitest";
import { readFileSync } from "fs";

const SOURCE = readFileSync("server/auditRouter.ts", "utf8");
const GATHERERS = ["registryDocumentsFor", "capabilityPictureItems", "gather"];

/** Index of the parenthesis closing the one at `open`, skipping strings and template literals. */
function closing(s: string, open: number): number {
  let depth = 0;
  let quote: string | null = null;
  for (let i = open; i < s.length; i++) {
    const c = s[i];
    if (quote) {
      if (c === "\\") { i++; continue; }
      if (c === quote) quote = null;
      continue;
    }
    if (c === '"' || c === "'" || c === "`") quote = c;
    else if (c === "(") depth++;
    else if (c === ")" && --depth === 0) return i;
  }
  throw new Error(`unbalanced parenthesis from offset ${open}`);
}

/** The text of a top-level `async function name(` declaration, through its closing brace. */
function functionBody(name: string): string {
  const start = SOURCE.indexOf(`async function ${name}(`);
  if (start < 0) throw new Error(`auditRouter.ts has no function ${name} — update GATHERERS`);
  const end = SOURCE.indexOf("\n}\n", start);
  return SOURCE.slice(start, end + 2);
}

/** Every `db.select(...)` chain in `body`, as the list of method names called on it. */
function selectChains(body: string): { text: string; full: string; methods: string[] }[] {
  const chains: { text: string; full: string; methods: string[] }[] = [];
  for (let at = body.indexOf("db.select("); at >= 0; at = body.indexOf("db.select(", at + 1)) {
    let i = closing(body, at + "db.select".length) + 1;
    const methods: string[] = [];
    for (;;) {
      const m = /^\s*\.(\w+)\(/.exec(body.slice(i));
      if (!m) break;
      methods.push(m[1]);
      i = closing(body, i + m[0].length - 1) + 1;
    }
    const full = body.slice(at, i).replace(/\s+/g, " ");
    chains.push({ text: full.slice(0, 140), full, methods });
  }
  return chains;
}

describe("audit package reads are ordered", () => {
  const chains = GATHERERS.flatMap(name => selectChains(functionBody(name)).map(c => ({ ...c, in: name })));

  it("finds the gatherers' reads at all", () => {
    // An empty scan would pass the next test for the wrong reason.
    expect(chains.length).toBeGreaterThan(30);
  });

  it("gives every multi-row read an ORDER BY", () => {
    // `.limit(1)` is the single-row lookup by a unique key; any other limit is still many rows.
    const unordered = chains.filter(c => !c.methods.includes("orderBy") && !/\.limit\(1\)$/.test(c.full));
    expect(unordered.map(c => `${c.in}: ${c.text}`)).toEqual([]);
  });

  it("knows what an unordered read looks like", () => {
    const [bare] = selectChains("db.select().from(vendorBills).where(eq(vendorBills.vendorId, v.id))");
    expect(bare.methods).toEqual(["from", "where"]);
    const [ordered] = selectChains('db.select({ a: t.a }).from(t).where(eq(t.x, ")")).orderBy(t.id)');
    expect(ordered.methods).toEqual(["from", "where", "orderBy"]);
  });
});
