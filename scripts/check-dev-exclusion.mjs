// The Developer Directory is absent from the production build — checked on the BUILT OUTPUT.
//
// `import.meta.env.DEV` being false in a production build is a property of Vite, and `dev.ts` being
// outside the server bundle is a property of `scripts/build-server.mjs`. Both are what the source
// intends; this script checks what the build actually produced. Run after `pnpm build` (the CI gate
// does, beside the runtime smoke).
//
// It refuses when:
//   - dist/ or a bundle it expects is missing (a check that finds nothing to read has not passed);
//   - any marker of the directory appears in dist/index.js, dist/worker.js or any file under
//     dist/public — the endpoint prefix, the page's test id, its module path, its title.
//
// Usage: node scripts/check-dev-exclusion.mjs [distDir]
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";

export const MARKERS = ["/__dev/api", "leaseos-dev-directory", "devtools/DevDirectory", "Developer Directory", "registerDevDirectory"];

function* files(dir) {
  for (const entry of readdirSync(dir)) {
    const full = path.join(dir, entry);
    if (statSync(full).isDirectory()) yield* files(full);
    else if (/\.(m?js|html|css|map|json)$/.test(entry)) yield full;
  }
}

/** The findings for one dist directory: `[]` means clean. Exported for the test. */
export function findDevArtifacts(dist) {
  const problems = [];
  for (const required of ["index.js", "worker.js", "public/index.html"]) {
    if (!existsSync(path.join(dist, required))) problems.push(`missing ${path.join(dist, required)} — build first; an absent bundle is not a clean one`);
  }
  if (problems.length) return problems;
  const targets = [path.join(dist, "index.js"), path.join(dist, "worker.js"), ...files(path.join(dist, "public"))];
  for (const file of targets) {
    const text = readFileSync(file, "utf8");
    for (const marker of MARKERS) if (text.includes(marker)) problems.push(`${path.relative(process.cwd(), file)} contains "${marker}"`);
  }
  return problems;
}

if (process.argv[1] && process.argv[1].endsWith("check-dev-exclusion.mjs")) {
  const dist = path.resolve(process.argv[2] ?? "dist");
  const problems = findDevArtifacts(dist);
  if (problems.length) {
    console.error("Developer Directory found in the production build:\n  " + problems.join("\n  "));
    process.exit(1);
  }
  console.log(`dev exclusion: no Developer Directory marker in ${path.relative(process.cwd(), dist) || dist}`);
}
