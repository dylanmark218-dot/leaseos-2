/**
 * v22.20 — an engine nothing imports is a rule waiting to be written twice.
 *
 * This session found the same defect five times by hand: readyForTomorrow
 * beside shiftReadiness, two receipt vocabularies, two never-automatic floors,
 * four inline copies of the document-validity rule, and an overwritten
 * migration. Every one was two correct things that did not know about each
 * other, and every one was found by a person noticing.
 *
 * The mechanical signal is simple. A `_core` engine written as the canonical
 * answer, imported by its own test and by nothing else, is either not wired yet
 * or has been quietly reimplemented somewhere. Both are worth knowing; only one
 * is a bug. So the position is declared rather than discovered: an engine is
 * either reached by production code, or named below with the reason.
 */
import { describe, expect, it } from "vitest";
import { readdirSync, readFileSync, statSync } from "fs";
import { join } from "path";

/**
 * Engines deliberately not reached from production yet.
 *
 * Being on this list is a claim: "this is built and not wired, on purpose."
 * Removing an engine from the list without wiring it fails the gate, and so
 * does wiring one without removing it — which keeps the list honest in both
 * directions.
 */
const DECLARED_UNWIRED: Record<string, string> = {
  /* ----------------------------------------------------------------------
   * The AI Secretary model layer — 21 modules, every one unwired on purpose.
   *
   * These landed as `server/ai/`, OUTSIDE this census, and were moved under
   * `_core/` for exactly the reason the `coreEngines` header gives about
   * `server/_core/knowledge/`: a guard against unwired engines that cannot see
   * a directory reports health about a subsystem it has never looked at. Twenty
   * one modules were in that position. Being outside `_core` was not a
   * permission to skip the declaration; it was the declaration going unasked.
   *
   * They stay unwired because `docs/register/SPINE_WIRING_PLAN.md:3` says so:
   * "no new engines until this path is wired". All 13 spine engines are still
   * on this list, so the moratorium is fully in force, and the plan places the
   * AI-adjacent engines (`modelGateway`, `voiceTranscription`) off the spine in
   * "later phases" (line 40). Wiring these ahead of the spine is the thing the
   * moratorium exists to prevent.
   * -------------------------------------------------------------------- */
  "ai/llm/provider": "the model boundary — the LlmProvider interface. Unwired under the SPINE moratorium",
  "ai/llm/config": "LLM_BASE_URL/LLM_MODEL/LLM_API_KEY, read at call time. No default endpoint, so an unconfigured deployment fails closed rather than reaching a vendor nobody chose",
  "ai/llm/mockProvider": "deterministic fixtures; the only provider the test suite constructs, which is what keeps CI off the network",
  "ai/llm/openAiCompatibleProvider": "llama.cpp / Ollama / vLLM over chat-completions. Unwired: nothing may call a model until the spine is wired",
  "ai/prompts/index": "versioned prompt loader and the run fingerprint (model, prompt version, prompt hash, input hash)",
  // G1 Trust & Governance kernel (docs/governance/TRUST_GOVERNANCE_SURVEY.md §18): pure, and unreached on
  // purpose. It is wired at G2 through a governed procedure builder; until then nothing in production
  // asks it anything, so it changes no behaviour. Pinned by server/governanceConformance.test.ts.
  "governance/decision": "the governance decision contract — PolicyAuthority extends complianceFinding.AuthorityClass. Unwired until G2",
  "governance/rules": "the LeaseOS mandatory rules (tenant, permission, signatures, safeguards, record integrity, acceptance). Unwired until G2",
  "governance/evaluate": "evaluate(): one decision per request, worst outcome first, with the trace and the rule-set hash. Unwired until G2",
  "governance/adapters": "translation from authorize(), DispatchBlocker and the action gateway, and onto the inter-engine contract. Unwired until G2",
  "ai/extraction/contract": "ExtractedField — value, status, evidenceQuote, evidenceRef. A wire contract, not a second stored shape",
  "ai/extraction/formSchema": "FORMS -> zod -> JSON Schema. Derived twice from one source so no hand-written parallel schema exists",
  "ai/extraction/runExtraction": "perimeter -> fence -> prompt -> provider -> parse -> scan -> validate. Calls a model, so it stays unwired under the moratorium",
  "ai/context/contextPack": "the projection a model is handed. Imports nothing at all, which is what lets contextPerimeter.test prove it cannot reach the restricted vault or a medical record",
  "ai/validate/normalizers": "volume, times, legal land, ticket numbers. Deterministic; the reasoning the prompt forbids the model from doing",
  "ai/validate/validator": "the judge — the verbatim-quote tripwire and the rule that a missing term never rounds up to PASS",
  "ai/validate/questions": "templated clarification questions, written by people and chosen by code",
  "ai/dialogue/machine": "the conversation as pure functions over a state value; one question per turn, three rounds, then a draft for the office",
  "ai/injection/guard": "fences untrusted text as data and scans it independently of what the model reported",
  "ai/proposal/bridge": "maps ExtractedField onto the ProposedField the database already holds, so there is one persisted shape and one provenance chain",
  "ai/tools/registry": "the agent's tool list. Every procedure is typed ProcedureName, so a made-up name does not compile",
  "ai/tools/caller": "the thin wrappers over a driver-scoped tRPC caller. createCaller is a required dependency, never an appRouter import, so the engine layer does not close a cycle back into the router layer",
  "ai/worker/secretaryExtractionJob": "the job body for one narration. Returns what should be written; the worker that owns claims and transactions would do the writing, and does not call this yet",
  "ai/eval/goldenSet": "the 12 golden narrations and their expectations",
  "ai/eval/scoreCase": "scores one case; shared by the CI suite and eval:secretary so both report the same number",
  "ai/eval/runEval": "pnpm eval:secretary against a real model. Refuses to start unconfigured; never run by CI",

  demoDataset: "the demonstration dataset's rules and step shape; reached from server/demoDataset.db.test.ts and scripts/demo-dataset.ts (the demo path), not from a router — a router that could seed demonstration rows into a customer's database is not something to build",
  // B28 widget engine (v22.23): the v1 service (widgetService/widgetDashboard/widgetLayoutWrite/
  // widgetRegistry/widgetPayload/roleActor) is reached through widgetsRouter. The layer below is
  // the promotion gate and the client's rendering semantics — read by tests and by
  // client/src/widgets, not by any server procedure. Wiring it server-side is B28 step 6+.
  boardSemantics: "board-level semantics (tone, ordering); consumed by the client and the promotion-gate tests",
  deviceManifest: "device-class manifest for the client; no server procedure reads it",
  hosClockPresentation: "HOS clock presentation for the hosRemaining tile; hosRemaining is not promoted yet (P0.5 step 6)",
  widgetProjection: "per-widget value projection for the client renderer; not read server-side",
  widgetRegistryV2: "the promotion-gate registry (source tiers); promotionGate.test is not yet ported",
  widgetSemantics: "per-widget semantics (variants, subjects); consumed by the client and tests",
  widgetSourceContract: "the twelve-source contract; enforced by widgetSourceContract.test, not by a procedure",
  preDepartureCache: "P1.5 - what a job needs on the device before it leaves coverage, and whether what is there is still current. Not reached from a router yet: the procedure has to report what THIS device holds, and the device side of that (the cache index) is P1.1 work on hardware. Mounting a server-side guess about a device's contents would answer confidently about a machine it cannot see.",
  monitoringNotice: "P4.6 - whether a worker has been told what is collected about them. Not reached from a router yet, and deliberately not enforcing: whether unacknowledged monitoring should stop a dispatch is a decision with real operational teeth - a hard block would strand trucks over paperwork - and it belongs to the owner through the automation policy, not to a module that happens to know the answer. The procedures and the Exception Centre surfacing are the next step.",
  routeApprovalPolicy: "S10.4 - coverage as evidence, risk as the trigger. Not mounted: it needs the evaluator's per-check outcomes tagged with applicability (does this route actually cross that bridge), which is the importer's job in M2. Feeding it untagged checks would make every unknown high-consequence and demand a second signature for every route - the exact failure the percentage threshold was rejected for.",
  sourcePrecedence: "S10.3 - asymmetric precedence between road sources. Not mounted: the evaluator consumes segment attributes, and wiring this means deciding where a field observation enters that stream, which is M3's evidence compiler rather than a wiring choice.",
  phoneLocationGate: "S10.1 - whether LeaseOS may collect location from a driver's personal phone. Not mounted: there is no phone yet. The collector it governs is P1.1 device work, and a gate wired ahead of the thing it gates is a gate nothing passes through - it would report a decision about a collection that cannot happen, which is worse than reporting nothing.",
  osmImport: "M2 - an OSM way becomes a road edge or says why it did not. Pure and validated against all 734,600 Alberta highway ways; not mounted because the bulk loader that would call it is the rest of M2, and a conversion wired to nothing is easier to review than a half-written import job.",
  osmTopology: "M2 - where roads meet. Pure; validated on Alberta's 508,807 routable ways, 536,506 junctions and 883,380 edges. Not mounted for the same reason as osmImport: the bulk loader that would call it is the rest of M2.",
  osmLoad: "M2 - an extract becomes a graph build. Pure by design: it returns a plan rather than writing one, because a road graph is worth counting and diffing against the build in use before it replaces it. Proven on 103,001 real Edmonton ways. The write step is the remaining piece and wants a database that is not dropped between gate runs.",
  migrationLedger: "the production migration ledger; reached from scripts/migrate.ts (the deploy path), not from a router — declared by the session that reconciled 5f3bef4",
  requiredSuites: "B23.1B — which test suites the gate refuses to pass without, and the pure check that reads vitest's JSON report. Unwired on purpose and permanently: its caller is scripts/verify-gate-run.ts, run by ci-gate.sh after the suite. A request has no opinion about whether the authorization suites ran.",
  migrationSlots: "B23.1A — the migration filename guard. Unwired on purpose and permanently: it inspects the repository's own `drizzle/` filenames, which is a fact about the tree rather than about any request, so the only caller is `migrationSlots.test.ts` and gate 0 of ci-gate.sh. A router that could answer 'is our migration numbering sound' would be answering it about the server's deployed copy, too late to matter.",
  offlineCapability: "SPINE item 3 — CONTRACT WIRED, RUNTIME NOT ACTIVATED. runtimeAvailability (HS1 hardware + requiresOnline via actionGateway.mayRunWithoutServer + connectivity) is called by the device runtime's capture gate (client/src/runtime/capabilities.ts) through Outbox, and the browser-fallback root (runtimeBootstrap.ts) passes it; that root has no caller and there is no native shell, and this census counts server importers only. It leaves this list when a production device runtime is mounted, not before",
  modelGateway: "model routing and licence gate; no AI provider is configured yet",
  dashboardWidget: "widget contract; no dashboard surface consumes it yet",
  financialCalendar: "AP/AR and company-event projections; no financial surface yet",
  billing: "billing engine predates this audit; reachability not yet established",
  billingAdjustment: "adjustment rules; same unestablished reachability as billing",
  dataApi: "shape declarations only",
  dataIngestion: "import path not wired",
  dispatchMatching: "suitability match and posting visibility; no live counterpart (no posting feed or capability data yet). Booking conflicts were a duplicate of the award's own check and were removed (SPINE item 2)",
  disposalReconciliation: "reconciliation engine; no procedure calls it",
  domainEmitters: "event vocabulary; emitted from raw SQL paths",
  fieldTicket: "scope validation and job reconciliation have no live counterpart (job close). Its disposition split and statement builder duplicated closeout/invoicing and were removed (SPINE item 2); its signature-status roll-up contradicted the owner's ruling (a signature is the state recorded at signing) and was removed too",
  heartbeat: "liveness helper; no monitor calls it",
  "managedKeyBackend.fake": "S2-KMS-A: the managed key backend tests stand in for a vendor adapter — a KEK it never exports, AES-GCM wrapping, the failure modes a real backend has. Imported by tests only, never by production (secretKeyWiring.test.ts pins that); the production backend registry is empty until S2-KMS-B proves the hosting platform",
  imageGeneration: "unused capability",
  jurisdiction: "profile lookup; callers use their own",
  map: "map geometry helpers; callers use the routing adapter path instead",
  loadSenseMaterialMovement: "recovered LoadSense manifest/billing projection; persistence is present but no device ingestion path calls it yet",
  loadSenseEvents: "recovered LoadSense event vocabulary; device ingestion does not emit it yet",
  remoteWorkEvidence: "evidence helper",
  tracking: "tracking-number format; generators inline",
  truckRoutingAdapter: "routing adapter; no live feed",
  voiceTranscription: "transcription edge; no device path",
  /*
   * B23.0 trip-operations closeout: four pure engines, arriving with their tests and
   * nothing wired. The wiring is its own commit — schema, routers, authorization
   * inventory entries and tenant-scope coverage — and until it lands these are the
   * honest shape of "built, not reachable."
   */
  /*
   * server/_core/knowledge/ entered the census when `coreEngines` learned to
   * recurse. Six of its nine modules are reached — `promotionLedger`, `scopeGuard`
   * and `sourceGate` directly from routers, and three more through them. These
   * three are not, and each was checked rather than assumed: no production
   * importer, one test importer apiece.
   */
  "knowledge/evaluationState": "distinguishes the two silences for the knowledge evaluator; nothing downstream reads the distinction yet, which is what its own header says it was written to fix",
  "knowledge/perimeter": "the AI request perimeter and learning intake; assistantAskRouter gates through sourceGate, not through this, so the two-gate design is only half wired",
  "knowledge/repository": "the only way rows reach the knowledge corpus. Since Intelligence Engine Checkpoint 2 its caller is knowledge/ingestion, which an operator runs from scripts/knowledge-ingest.ts; no router reaches either, by design (see knowledge/ingestion)",
  /*
   * Intelligence Engine Checkpoint 1 (0197): the source catalogue and provenance model, landed as
   * one unit beneath the repository and deliberately wired to nothing. Checkpoint 1's brief was the
   * model, not a crawler — no collector is implemented and nothing may be fetched until a person has
   * assessed a source's licence — so a router over these would be a surface with no data behind it.
   * They leave this list when Checkpoint 2's ingestion job calls repository.recordSnapshot.
   */
  "knowledge/collectors": "Checkpoint 1 — the collector contract, RFC 9309 robots evaluation and the fail-closed fetch decision; every collector is a refusing stub until Checkpoint 2 builds and reviews one",
  "knowledge/industryTaxonomy": "Checkpoint 1 — the closed industry topic list and the A–E view over admission's authority levels; read by the catalogue and the repository, both unwired",
  "knowledge/provenance": "Checkpoint 1 — hashing, URL safety, retrieval classification, effective-date, jurisdiction, contradiction and tenant-scope rules; enforced by the repository, which nothing calls yet",
  "knowledge/sourceCatalogue": "Checkpoint 1 — six seed sources, all unassessed and therefore unfetchable; seeding waits for Checkpoint 2's ingestion job so no row claims a source is ready to read before its licence has been assessed",
  "knowledge/extraction": "Checkpoint 2 — the HTML text extractor and its fingerprint; read by knowledge/ingestion, which an operator runs from scripts/knowledge-ingest.ts rather than a router",
  "knowledge/ingestion": "Checkpoint 2 — one ingestion run per source, operator-run from scripts/knowledge-ingest.ts. Deliberately not mounted on a router or the worker: a crawl started by a web request, or on a timer before any source has a licence assessment, is not something to expose. It leaves this list when a controller-only schedule is approved",
  safetyBinder: "per-unit binder completeness and the office task queue; needs unitBinderSnapshots and safetyBinderRouter before anything reaches it",
  boundaryConfirmation: "SPINE item 1 — the one resolver of which tripStops timestamps a person stands behind, read from committed receipt manifests; pure. Its only importer is boundaryEvidence (the chain rule and the receipt reader over 0179 provenance); nothing in production calls the chain, because its caller is the stop-timing router (SPINE item 4) and siteBaseline has no router yet",
  boundaryEvidence: "SPINE item 1 — the chain rule over a stop's assistantCommitReceipts and the receipt reader over tripStops provenance (0179), the sibling repository's code unchanged; refuses a broken chain (edited after commit, another writer, broken seal, unreadable manifest) and reads the stop through orgScopeWhere(trips). Its caller is the stop-timing router, which is SPINE item 4 and does not exist yet",
  siteBaseline: "per-site median/MAD stop-duration baselines and the stop assessment; needs siteStopBaselines/siteStopAlerts and siteBaselineRouter before anything reaches it",
  tripBillingProjection: "turns a completed trip into ChargeLineSource[] for calculateChargeLines; belongs inside the existing billing path where evaluateBillingReadiness already runs, which is the wiring decision still open",
  tripPassportPackage: "assembles and staleness-checks the trip passport package; needs tripPassportPackages/tripPassportPackageItems and a decision on whether assembly runs on completion, on demand or in the worker",
};

/**
 * Every engine, named by its path under `_core` — `siteBaseline`, `knowledge/repository`.
 *
 * This used to be a flat `readdirSync`, which meant `server/_core/knowledge/` was
 * outside the census entirely: nine modules that could be neither reached nor
 * declared, three of them imported directly by routers and one whose own header
 * says it is "the only way rows reach the knowledge tables" while nothing calls
 * it. A guard against unwired engines that cannot see a directory reports health
 * about a subsystem it has never looked at.
 *
 * `.d.ts` is excluded: a declaration file is not an engine.
 */
function coreEngines(): string[] {
  const walk = (dir: string, prefix: string): string[] =>
    readdirSync(dir, { withFileTypes: true }).flatMap(e =>
      e.isDirectory() ? walk(join(dir, e.name), `${prefix}${e.name}/`)
        : e.name.endsWith(".ts") && !e.name.endsWith(".test.ts") && !e.name.endsWith(".d.ts")
          ? [`${prefix}${e.name.slice(0, -3)}`] : []);
  return walk("server/_core", "");
}

function productionSources(): Record<string, string> {
  const out: Record<string, string> = {};
  const walk = (dir: string) => {
    for (const entry of readdirSync(dir)) {
      const p = join(dir, entry);
      if (statSync(p).isDirectory()) { walk(p); continue; }
      if (!p.endsWith(".ts") || p.endsWith(".test.ts")) continue;
      out[p] = readFileSync(p, "utf8");
    }
  };
  walk("server");
  return out;
}

/**
 * Reached means reached from the application, following imports through.
 *
 * Two earlier versions of this were each wrong in one direction. Counting any
 * production importer let two engines cite each other and both look wired while
 * nothing used either. Requiring a direct importer outside the engine layer
 * called 53 engines unreached, including ones a router genuinely depends on
 * through one hop — `documentValidity` is used by `qualificationValidity`,
 * which routers call, and that is a real chain rather than a gap.
 *
 * So: walk the import graph from every production file outside `_core`, and an
 * engine is reached if that walk arrives at it.
 */
/** Comments removed first: a documented import is not an import. */
const stripComments = (body: string) =>
  body.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/.*$/gm, "");

/**
 * Every engine this file depends on, named the way `coreEngines` names them.
 *
 * Three things this has to catch that the first version did not:
 *
 *   - `await import("./_core/x")`. `db.ts` loads `externalSourceSeeds` that way,
 *     and the module was declared unwired with the reason "no application path
 *     reaches this engine" — a declaration the code contradicted, invisible
 *     because the regex only matched `from`.
 *   - nested paths. `./_core/knowledge/promotionLedger` matched nothing at all,
 *     so a router's direct import of it counted for nothing.
 *   - a comment. See `stripComments`.
 *
 * `fromDir` resolves a sibling import inside `_core` — `./sourceGate` from
 * `knowledge/repository.ts` is `knowledge/sourceGate`, not `sourceGate`.
 */
function importsOfBody(body: string, fromDir = ""): string[] {
  const text = stripComments(body);
  const out: string[] = [];
  for (const m of text.matchAll(/(?:from|import)\s*\(?\s*"(?:[./]*)_core\/([A-Za-z0-9_/]+)"/g)) out.push(m[1]);
  for (const m of text.matchAll(/(?:from|import)\s*\(?\s*"\.\/([A-Za-z0-9_/]+)"/g)) {
    out.push(fromDir ? `${fromDir}${m[1]}` : m[1]);
  }
  // `../documentValidity` from `analytics/metricSources.ts` is `documentValidity`. Without this an
  // engine reached only from a subdirectory reads as unreached — the blind spot `knowledge/` escaped
  // only because its modules import nothing but `../../db`. From a file directly in `_core`, `../x`
  // leaves `_core` and is not an engine, so it is skipped.
  if (fromDir) {
    const parent = fromDir.slice(0, -1).includes("/") ? fromDir.slice(0, fromDir.slice(0, -1).lastIndexOf("/") + 1) : "";
    for (const m of text.matchAll(/(?:from|import)\s*\(?\s*"\.\.\/([A-Za-z0-9_][A-Za-z0-9_/]*)"/g)) out.push(`${parent}${m[1]}`);
  }
  return out;
}

function reachableSet(srcs: Record<string, string>): Set<string> {
  const reached = new Set<string>();
  const queue: string[] = [];
  // P0-C: three entrypoints — the production server, the standalone worker, and the development
  // server, which is the only place the Vite module is reached from.
  const coreEntrypoints = new Set(["server/_core/index.ts", "server/_core/worker.ts", "server/_core/dev.ts"]);
  for (const [path, body] of Object.entries(srcs)) {
    if (path.includes("_core/") && !coreEntrypoints.has(path)) continue;
    if (coreEntrypoints.has(path)) reached.add(path.split("/").pop()!.replace(/\.ts$/, ""));
    for (const mod of importsOfBody(body)) queue.push(mod);
  }
  while (queue.length) {
    const mod = queue.pop()!;
    if (reached.has(mod)) continue;
    reached.add(mod);
    const body = srcs[`server/_core/${mod}.ts`];
    const dir = mod.includes("/") ? `${mod.slice(0, mod.lastIndexOf("/"))}/` : "";
    if (body) for (const next of importsOfBody(body, dir)) queue.push(next);
  }
  return reached;
}

describe("every engine is reached, or says why not", () => {
  const engines = coreEngines();
  const srcs = productionSources();
  const reached = reachableSet(srcs);
  const isReached = (mod: string) => reached.has(mod);

  it("has no engine that is unreached and undeclared", () => {
    const surprises = engines.filter(m => !isReached(m) && !(m in DECLARED_UNWIRED));
    // A new engine nobody wired is the moment to notice, not three
    // checkpoints later when somebody has rewritten its rule inline.
    expect(surprises).toEqual([]);
  });

  it("has no engine declared unwired that is actually wired", () => {
    const stale = Object.keys(DECLARED_UNWIRED).filter(m => isReached(m));
    // Leaving it listed after wiring it makes the list decorative.
    expect(stale).toEqual([]);
  });

  it("gives every declared engine a reason rather than a bare name", () => {
    for (const [mod, reason] of Object.entries(DECLARED_UNWIRED)) {
      expect(reason.length).toBeGreaterThan(10);
      expect(engines).toContain(mod);
    }
  });

  /*
   * A declaration promises future wiring. It is not evidence that the thing it
   * will wire into exists.
   *
   * `billing` is how that gap looked in practice: declared unwired with the
   * reason "reachability not yet established", and after the B23.0 merge its only
   * importer anywhere was `tripBillingProjection`, itself declared. Two modules
   * citing each other, both passing every check above, and the live invoicing
   * path a different stack entirely. The reachability walk cannot see this — both
   * are declared, so neither is ever a surprise — so it is checked separately.
   *
   * A cluster is a declared engine whose importers all exist and are all declared
   * too. Some are legitimate: a subsystem that lands as a unit imports itself
   * before anything imports it. The point is not that a cluster is a bug, it is
   * that a cluster is where this particular bug hides, so the set is pinned and
   * moving it is a deliberate act.
   */
  it("keeps mutual-unwired clusters visible", () => {
    // `importsOfBody` strips comments for both callers now: `voiceTranscription`'s
    // header shows its own import in an example, and a documented import is not one.
    const importers: Record<string, string[]> = {};
    for (const [path, body] of Object.entries(srcs)) {
      const rel = path.startsWith("server/_core/") ? path.slice("server/_core/".length, -3) : null;
      const mod = rel ?? path.split("/").pop()!.replace(/\.ts$/, "");
      const dir = rel && rel.includes("/") ? `${rel.slice(0, rel.lastIndexOf("/"))}/` : "";
      for (const dep of new Set(importsOfBody(body, dir))) {
        (importers[dep] ??= []).push(mod);
      }
    }

    const clusters = Object.keys(DECLARED_UNWIRED)
      .filter(mod => (importers[mod]?.length ?? 0) > 0)
      .filter(mod => importers[mod].every(imp => imp in DECLARED_UNWIRED))
      .sort();

    expect(clusters).toEqual([
      // The OSM loader cores, which arrived together at v23.21-v23.24 and are
      // built from scripts rather than a router. Legitimate.
      "osmImport",
      "osmTopology",
      // Declared before their consumers were, each waiting on the same wiring.
      "deviceManifest",
      "monitoringNotice",
      // eventEmitter left this cluster at 0237 — reached from marketplaceService.
      // SPINE item 1, landing as one chain before its router: boundaryEvidence holds the
      // chain rule and imports boundaryConfirmation, which imports siteBaseline's types.
      // Not the `billing` shape — nothing else in the tree answers "which boundaries does
      // a person stand behind", so there is no live second copy for this to be drifting
      // away from. Both leave the list when SPINE item 4 wires the stop-timing router.
      "boundaryConfirmation",
      "siteBaseline",
      // The one that prompted this check. `billing` leaves the list when the trip
      // projection is adapted onto rateResolution/linePricing, or when either is
      // wired for real — see docs/b23/HOOKS_AND_PERSISTENCE.md.
      "billing",
      // The AI Secretary model layer's internal cluster: these nine are imported
      // only by other modules in the same unwired subsystem, which is what a
      // whole subsystem held back by the SPINE moratorium looks like from here.
      // They leave this list together, when the layer is wired, or not at all.
      "ai/eval/goldenSet",
      "ai/eval/scoreCase",
      "ai/extraction/contract",
      "ai/extraction/formSchema",
      "ai/llm/config",
      "ai/llm/provider",
      "ai/tools/registry",
      "ai/validate/normalizers",
      "ai/validate/validator",
      // Six more of the same layer, visible once the census followed `../x` out of a `_core`
      // subdirectory (Analytics Checkpoint B): each is imported only by a sibling in another `ai/`
      // folder — `../injection/guard` from `ai/extraction/` — which the earlier walk could not see.
      // Same subsystem, same moratorium, same exit.
      "ai/context/contextPack",
      "ai/extraction/runExtraction",
      "ai/injection/guard",
      "ai/llm/openAiCompatibleProvider",
      "ai/proposal/bridge",
      "ai/validate/questions",
      // Intelligence Engine Checkpoint 1: the catalogue and provenance model beneath
      // knowledge/repository, which is itself declared. Nothing else in the tree answers
      // "which retrieval of which document is this text from", so there is no live second
      // copy to drift from. They leave together when Checkpoint 2's ingestion job calls in.
      "knowledge/collectors",
      "knowledge/industryTaxonomy",
      "knowledge/provenance",
      "knowledge/sourceCatalogue",
      // Checkpoint 2: the ingestion run imports the extractor and the repository, and nothing in
      // server/ imports the run — an operator starts it from scripts/knowledge-ingest.ts. So the
      // repository, unreached until now, joins its own subsystem's cluster rather than the census
      // pretending a script is a router.
      "knowledge/extraction",
      "knowledge/repository",
      // The G1 governance kernel's internal cluster: evaluate imports rules and decision,
      // adapters imports decision. They leave this list together at G2, when a governed
      // procedure builder imports evaluate and the whole kernel is reached from a router.
      "governance/decision",
      "governance/rules",
    ].sort());
  });

  it("keeps the count visible, so the gap cannot grow quietly", () => {
    const unwired = engines.filter(m => !isReached(m));
    // Moving this number is a deliberate act either way.
    expect(unwired).toHaveLength(82);   // G1 governance kernel: +4 — governance/{decision,rules,evaluate,adapters}, declared above, wired at G2;   // Analytics Checkpoint B (merged): no change;   // ELD adds none: eld/{hosEngine,hosProjection,reasonCodes,dutyDay,dutyDayStore} are reached through eld.*;   // RI-P2 on current main: -1 osmLoadPlan, deleted once osmLoad enforced every rule it did (the three the v23.29 fold had dropped restored first);   // merge of main: measured on the merged tree; this branch: Marketplace reaches eventEmitter (0237) and complianceDocumentValidity (0240), both already reached on main;   // Intelligence Engine Checkpoint 2: +2 knowledge/extraction and knowledge/ingestion, declared above; operator-run from scripts/knowledge-ingest.ts   // Intelligence Engine Checkpoint 1: +4 knowledge/* (collectors, industryTaxonomy, provenance, sourceCatalogue), declared above; unwired until Checkpoint 2 calls the repository   // v23.31: -1 eventEmitter — customerCommercialService builds its outbox rows with buildOutboxRow, so the event vocabulary is reached from a router;   // merge of main: 86 → 85 openShifts wired (SPINE item 2), then -11 below   // Canadian provider runtime: -11 — advisoryImpact, feedCollector, feedIngest, feedHttp, feedScheduler and the six transport/* adapters are now reached: geoRouter → transportFeedRuntime (geo.transportFeeds, read-only) and spatialRouter → routeDependencies (live advisories in the approval fingerprint). Reached is not running: nothing in production calls runTransportFeedTick, so no feed is collected  
    expect(engines.length).toBeGreaterThan(130);
  });
});
