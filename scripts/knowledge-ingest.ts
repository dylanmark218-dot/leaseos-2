/**
 * Intelligence Engine Checkpoint 2 — run ingestion for catalogued sources. Operator-run only.
 *
 *   LEASEOS_CRAWLER_CONTACT=https://… pnpm exec tsx scripts/knowledge-ingest.ts --as <userId> [--seed] [--force] [--source <id> …]
 *
 *   --as <userId>   the person running it; recorded on every document and snapshot. Required.
 *   --seed          (re)register the seed catalogue first, then mirror each seed's licence assessment
 *                   from the registry (sourceGate) into its row, recorded as assessed by --as. The
 *                   catalogue write never touches a licence column; the assessment write never
 *                   touches a catalogue column.
 *   --source <id>   limit the run; repeatable. Default: every seed source.
 *   --force         ignore each source's refresh interval.
 *
 * What it will actually do depends on the licence assessments, not on this script. A source with
 * none is refused before any request is made. Since 2026-10-08 the federal HOS regulation is
 * authorized (SI/97-5) and is stored and chunked; the Alberta and AER seeds are linking-and-metadata
 * only, so they are fetched and fingerprinted for change detection but no text or bytes are kept.
 * A crawler contact is required; an anonymous crawler does not run.
 */
import { SEED_CATALOGUE } from "../server/_core/knowledge/sourceCatalogue";
import { registerCatalogueEntry, registerSource } from "../server/_core/knowledge/repository";
import { licenceFor } from "../server/_core/knowledge/sourceGate";
import { crawlerIdentity } from "../server/_core/knowledge/collectors";
import { ingestSource } from "../server/_core/knowledge/ingestion";
import { guardedCollectorFetch } from "../server/_core/knowledge/guardedFetch";
import { httpsTransport, systemResolver } from "../server/_core/egressHttp";

const args = process.argv.slice(2);
const flag = (name: string) => args.includes(name);
const values = (name: string) => args.flatMap((a, i) => (a === name && args[i + 1] ? [args[i + 1]!] : []));

const operator = Number(values("--as")[0]);
if (!Number.isInteger(operator) || operator < 1) {
  console.error("usage: knowledge-ingest.ts --as <userId> [--seed] [--force] [--source <id> …]");
  process.exit(1);
}

if (flag("--seed")) {
  for (const e of SEED_CATALOGUE) {
    const r = await registerCatalogueEntry(e);
    console.log(`catalogue ${e.sourceId}: ${r.written ? "registered" : `${r.code} — ${r.reason}`}`);
    const assessment = licenceFor(e.sourceId);
    if (!assessment) { console.log(`  licence ${e.sourceId}: no assessment on record — every use refused`); continue; }
    await registerSource(assessment, operator);
    console.log(`  licence ${e.sourceId}: ${assessment.status} (${assessment.assessment_id})`);
  }
}

const identity = crawlerIdentity(process.env.LEASEOS_CRAWLER_CONTACT);
if (!identity) console.warn("LEASEOS_CRAWLER_CONTACT is not set to an https or mailto URL; every source will be refused NO_CRAWLER_IDENTITY");

const sources = values("--source").length ? values("--source") : SEED_CATALOGUE.map((e) => e.sourceId);
let failed = 0;
for (const sourceId of sources) {
  const report = await ingestSource(sourceId, {
    // Every request goes through the egress guard: resolved addresses checked and pinned, one
    // deadline, the source's byte ceiling, redirects reported and never followed.
    fetch: guardedCollectorFetch({ resolve: systemResolver, transport: httpsTransport }),
    now: () => new Date(),
    sleep: (ms) => new Promise((r) => setTimeout(r, ms)),
    identity,
    operatorUserId: operator,
    force: flag("--force"),
  });
  if (report.result === "failed") failed++;
  console.log(`\n${sourceId}: ${report.result.toUpperCase()} (${report.requests} request${report.requests === 1 ? "" : "s"})`);
  for (const s of report.steps) console.log(`  ${s.ok ? "✓" : "✗"} ${s.step.padEnd(9)} ${s.detail}`);
  if (report.change) console.log(`  ! ${report.change.kind}: ${report.change.fromVersionRef} → ${report.change.toVersionRef}`);
}
process.exit(failed ? 2 : 0);
