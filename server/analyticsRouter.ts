/**
 * Analytics Checkpoint B — the API.
 *
 * Read-only. Five procedures over one registry:
 *
 *   analytics.catalog         every registered metric and whether the caller may see it
 *   analytics.metric          one metric's value, with its determination and what it could not place
 *   analytics.drilldown       the exact rows that value was computed from
 *   analytics.mine            the caller's own metrics, scoped to their own operator record
 *   analytics.mineDrilldown   the rows behind one of those
 *
 * Checkpoint D adds reports — titled, versioned lists of registered metrics (`reportRegistry.ts`):
 *
 *   analytics.report.catalog  every report, its metrics, and which of them this caller would be shown
 *   analytics.report.run      the report on screen: header, summary and every drill-down row
 *   analytics.report.export   the same as CSV or PDF, under the sensitive `analytics.export`
 *   analytics.report.history  the organization's run log, and "is this file one we produced?"
 *
 * A run and an export each write their `analyticsReportRuns` row (who, organization, range, filters,
 * versions, row count, what was withheld, SHA-256 of the exact bytes) BEFORE anything is returned; a
 * row that cannot be written means nothing is returned. The contents are never stored.
 *
 * Three gates, in order, all on the server:
 *
 *   1. the procedure's permission — `analytics.read`, or the universal `analytics.read_own`;
 *   2. the metric's own `requiredPermission`, the read permission of its source records, so no
 *      metric reveals more than the records behind it would;
 *   3. the organization — resolved from the caller's membership by `resolveActingScope`, never
 *      from input, and applied by the source table's existing scope rule. A filter naming a unit,
 *      operator or job outside the scope is "not found", never "forbidden" and never a quiet zero.
 *
 * The value and the drill-down run the same resolver with the same scope, range and filters, and
 * the value is aggregated from the rows (`metricContract.aggregate`), so they cannot disagree.
 * Every answer echoes the scope it was computed in, the exact instants and zone of its range, the
 * registry version and when it was computed, so a screen can say "as of" and repeat the question.
 */
import { TRPCError } from "@trpc/server";
import { randomBytes } from "node:crypto";
import { and, desc, eq, inArray } from "drizzle-orm";
import { z } from "zod";
import { analyticsReportRuns, users } from "../drizzle/schema";
import { AmbiguousOrganization, resolveActingScope, type ActingScope } from "./_core/actingScope";
import { aggregate, type DrillRow, type FilterKey, type MetricDefinition } from "./_core/analytics/metricContract";
import { METRICS, METRIC_REGISTRY_VERSION, metricById } from "./_core/analytics/metricRegistry";
import { resolverFor, type Db } from "./_core/analytics/metricSources";
import { RANGE_LABELS, RangeRefused, resolveRange, type ResolvedRange } from "./_core/analytics/ranges";
import { REPORTS, REPORT_REGISTRY_VERSION, reportByKey, type ReportDefinition } from "./_core/analytics/reportRegistry";
import { detailRowCount, reportCsv, reportPdf, type ReportRun, type ReportSection } from "./_core/analytics/reportRender";
import { sha256Hex } from "./_core/ticketPdf";
import { authorize } from "./_core/recordsAuthorization";
import { roleProcedure, router } from "./_core/trpc";
import { getDb, jobInScope, operatorForUserInScope, operatorInScope, unitInScope } from "./db";

const rangeInput = z.object({
  label: z.enum(RANGE_LABELS),
  from: z.coerce.date().optional(),
  to: z.coerce.date().optional(),
  zone: z.string().min(1).max(64).optional(),
}).strict();
const filtersInput = z.object({
  unitId: z.number().int().positive().optional(),
  operatorId: z.number().int().positive().optional(),
  jobId: z.number().int().positive().optional(),
}).strict();
const metricInput = z.object({
  metricId: z.string().min(1).max(80),
  range: rangeInput.default({ label: "today" }),
  filters: filtersInput.default({}),
}).strict();
const mineInput = z.object({
  metricIds: z.array(z.string().min(1).max(80)).max(40).optional(),
  range: rangeInput.default({ label: "today" }),
}).strict();
const mineDrillInput = z.object({ metricId: z.string().min(1).max(80), range: rangeInput.default({ label: "today" }) }).strict();

type Filters = Partial<Record<FilterKey, number>>;

async function dbOrThrow(): Promise<Db> {
  const db = await getDb();
  if (!db) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: "Database unavailable" });
  return db;
}

/**
 * The scope, with where it came from. The gate has already decided in an organization
 * (`ctx.organization`); this resolves the same function again only to learn `derivedFrom`, and
 * refuses rather than answer if the two disagree — a membership that changed mid-request.
 */
async function scopeOf(db: Db, userId: number, gateOrganization: string | null): Promise<ActingScope> {
  try {
    const scope = await resolveActingScope(db, userId);
    if (gateOrganization !== null && scope.tenantId !== gateOrganization) {
      throw new TRPCError({ code: "CONFLICT", message: "Your organization changed while this was being answered; ask again" });
    }
    return scope;
  } catch (e) {
    if (e instanceof AmbiguousOrganization) {
      throw new TRPCError({ code: "PRECONDITION_FAILED", message: "You are an active member of more than one organization; analytics will not choose one for you" });
    }
    throw e;
  }
}

function metricOrThrow(metricId: string): MetricDefinition {
  const def = metricById(metricId);
  if (!def) throw new TRPCError({ code: "NOT_FOUND", message: `No metric "${metricId}" is registered` });
  return def;
}

function rangeOrThrow(req: z.infer<typeof rangeInput>, now: Date): ResolvedRange {
  try {
    return resolveRange(req, now);
  } catch (e) {
    if (e instanceof RangeRefused) throw new TRPCError({ code: "BAD_REQUEST", message: e.message });
    throw e;
  }
}

/** Gate 2: the metric's source permission, checked against the roles the gate already loaded. */
function assertMayRead(def: MetricDefinition, userId: number, roles: readonly string[], organization: string | null) {
  if (!authorize({ userId, roles, permission: def.requiredPermission, organization }).allowed) {
    throw new TRPCError({ code: "FORBIDDEN", message: `Metric ${def.id} requires ${def.requiredPermission}` });
  }
}

/** Gate 3 for filters: every named subject must be one the scope may see. */
async function assertFiltersInScope(def: MetricDefinition, filters: Filters, scope: ActingScope) {
  for (const key of Object.keys(filters) as FilterKey[]) {
    if (!def.filters.includes(key)) throw new TRPCError({ code: "BAD_REQUEST", message: `Metric ${def.id} does not accept a ${key} filter` });
  }
  await assertSubjectsInScope(filters, scope);
}

async function assertSubjectsInScope(filters: Filters, scope: ActingScope) {
  const s = { tenantId: scope.tenantId };
  if (filters.unitId !== undefined && !(await unitInScope(filters.unitId, s))) throw new TRPCError({ code: "NOT_FOUND", message: `Unit ${filters.unitId} not found` });
  if (filters.operatorId !== undefined && !(await operatorInScope(filters.operatorId, s))) throw new TRPCError({ code: "NOT_FOUND", message: `Operator ${filters.operatorId} not found` });
  if (filters.jobId !== undefined && !(await jobInScope(filters.jobId, s))) throw new TRPCError({ code: "NOT_FOUND", message: `Job ${filters.jobId} not found` });
}

type Evaluation = {
  metricId: string;
  name: string;
  family: MetricDefinition["family"];
  /** The definition travels with the answer, so a screen or an assistant can say how it was counted without a second call. */
  description: string;
  formula: string;
  unit: MetricDefinition["unit"];
  temporal: MetricDefinition["temporal"];
  registryVersion: string;
  scope: { tenantId: string; derivedFrom: ActingScope["derivedFrom"] };
  range: ResolvedRange | null;
  asOf: Date;
  filters: Filters;
  value: number | null;
  determination: ReturnType<typeof aggregate>["determination"];
  unknowns: ReturnType<typeof aggregate>["unknowns"];
  basis: number;
  breakdown: Record<string, number> | null;
  computedAt: Date;
  freshnessSeconds: number;
  /** The call that returns this answer's rows: the same metric, the resolved instants (not the label), and the same filters. */
  drilldown:
    | { procedure: "analytics.drilldown"; input: { metricId: string; range: { label: "custom"; from: Date; to: Date; zone: string }; filters: Filters } }
    | { procedure: "analytics.mineDrilldown"; input: { metricId: string; range: { label: "custom"; from: Date; to: Date; zone: string } } };
};

/** Resolve once, aggregate once. The value and the rows come out of the same call. */
async function evaluate(db: Db, def: MetricDefinition, scope: ActingScope, range: ResolvedRange, filters: Filters, now: Date, self: boolean): Promise<{ evaluation: Evaluation; rows: DrillRow[]; truncated: boolean }> {
  const resolver = resolverFor(def.id);
  const answer = def.unavailable || !resolver
    ? { rows: [] as DrillRow[], unknowns: [], truncated: false }
    : await resolver(db, { scope: { tenantId: scope.tenantId }, from: range.from, to: range.to, now, filters });
  const agg = aggregate(def, answer);
  const rangeEcho = { label: range.label, from: range.from, to: range.to, zone: range.zone };
  return {
    evaluation: {
      metricId: def.id, name: def.name, family: def.family, description: def.description, formula: def.formula, unit: def.unit, temporal: def.temporal,
      registryVersion: METRIC_REGISTRY_VERSION,
      scope: { tenantId: scope.tenantId, derivedFrom: scope.derivedFrom },
      range: def.temporal === "range" ? range : null,
      asOf: now,
      filters,
      value: agg.value, determination: agg.determination, unknowns: agg.unknowns, basis: agg.basis, breakdown: agg.breakdown,
      computedAt: now,
      freshnessSeconds: def.freshnessSeconds,
      drilldown: self
        ? { procedure: "analytics.mineDrilldown", input: { metricId: def.id, range: { ...rangeEcho, label: "custom" as const } } }
        : { procedure: "analytics.drilldown", input: { metricId: def.id, range: { ...rangeEcho, label: "custom" as const }, filters } },
    },
    rows: answer.rows,
    truncated: answer.truncated,
  };
}

/**
 * The caller's own operator record, through the one lookup the tree allows (`operatorForUserInScope`,
 * held to that by operatorIdentityGuard). It is scoped to the organization, so a record the
 * organization does not own reads as no record here — said in words, never as a row of zeros —
 * and two records are refused rather than guessed between, which would put somebody else's hours
 * on this person's screen.
 */
async function ownOperator(userId: number, scope: ActingScope): Promise<{ operatorId: number } | { reason: string }> {
  const r = await operatorForUserInScope(userId, { tenantId: scope.tenantId });
  if (r.kind === "none") return { reason: "No operator record in your organization is linked to your login" };
  if (r.kind === "ambiguous") return { reason: "More than one operator record is linked to your login; analytics will not pick one" };
  return { operatorId: r.operatorId };
}

const definitionView = (def: MetricDefinition) => ({
  id: def.id, name: def.name, family: def.family, description: def.description, formula: def.formula,
  sources: def.sources, unit: def.unit, aggregation: def.aggregation, temporal: def.temporal, filters: def.filters,
  requiredPermission: def.requiredPermission, selfScoped: def.selfScoped, breakdownBy: def.breakdownBy ?? null,
  freshnessSeconds: def.freshnessSeconds, incompleteness: def.incompleteness,
  availability: def.unavailable ? def.unavailable : { determination: "resolvable" as const, reason: null },
});

/* ------------------------------------------------------------------ reports (Checkpoint D) */

const reportInput = z.object({
  reportKey: z.string().min(1).max(80),
  range: rangeInput.default({ label: "today" }),
  filters: filtersInput.default({}),
}).strict();
const exportInput = z.object({
  reportKey: z.string().min(1).max(80),
  range: rangeInput.default({ label: "today" }),
  filters: filtersInput.default({}),
  format: z.enum(["csv", "pdf"]),
}).strict();
const historyInput = z.object({
  limit: z.number().int().min(1).max(100).default(50),
  reportKey: z.string().min(1).max(80).optional(),
  /** "Is this file one we produced?" — the SHA-256 of the file as it was handed out. */
  contentHash: z.string().regex(/^[0-9a-f]{64}$/).optional(),
}).strict().default({ limit: 50 });

/** A PDF of more detail rows than this is refused, never cut short: narrow the range or filters, or take the CSV. */
export const REPORT_PDF_ROW_CAP = 2_000;

function reportOrThrow(key: string): ReportDefinition {
  const r = reportByKey(key);
  if (!r) throw new TRPCError({ code: "NOT_FOUND", message: `No report "${key}" is registered` });
  if (r.unavailable) throw new TRPCError({ code: "PRECONDITION_FAILED", message: `${r.title} is not available: ${r.unavailable.reason}` });
  return r;
}

type Caller = { userId: number; name: string | null; roles: readonly string[]; organization: string | null };

/**
 * Every metric of the report through the same `evaluate` the dashboard uses. A metric the caller may
 * not read is listed as withheld with the permission it needs; a metric the report's filters do not
 * apply to is listed as such rather than shown unfiltered under a filtered header.
 */
async function buildReport(db: Db, report: ReportDefinition, caller: Caller, input: z.infer<typeof reportInput>): Promise<{ run: ReportRun; scope: ActingScope }> {
  const now = new Date();
  const range = rangeOrThrow(input.range, now);
  const scope = await scopeOf(db, caller.userId, caller.organization);
  const filters: Filters = input.filters;
  await assertSubjectsInScope(filters, scope);
  const sections: ReportSection[] = [];
  for (const metricId of report.metricIds) {
    const def = metricOrThrow(metricId);
    if (!authorize({ userId: caller.userId, roles: caller.roles, permission: def.requiredPermission, organization: caller.organization }).allowed) {
      sections.push({ metricId, name: def.name, status: "withheld", requiredPermission: def.requiredPermission });
      continue;
    }
    const refused = (Object.keys(filters) as FilterKey[]).filter(k => !def.filters.includes(k));
    if (refused.length > 0) {
      sections.push({ metricId, name: def.name, status: "filter_not_accepted", reason: `${def.name} cannot be filtered by ${refused.join(", ")}` });
      continue;
    }
    const { evaluation: e, rows, truncated } = await evaluate(db, def, scope, range, filters, now, false);
    sections.push({ metricId, name: def.name, status: "evaluated", unit: e.unit, temporal: e.temporal, formula: e.formula, value: e.value, determination: e.determination, basis: e.basis, unknowns: e.unknowns, rows, truncated });
  }
  return {
    scope,
    run: {
      header: {
        runRef: `ARR-${randomBytes(9).toString("hex")}`,
        reportKey: report.key, title: report.title, definitionVersion: report.version,
        reportRegistryVersion: REPORT_REGISTRY_VERSION, metricRegistryVersion: METRIC_REGISTRY_VERSION,
        generatedAt: now,
        generatedBy: { userId: caller.userId, name: caller.name },
        organization: { tenantId: scope.tenantId, derivedFrom: scope.derivedFrom },
        range: { label: range.label, from: range.from, to: range.to, zone: range.zone },
        filters,
      },
      sections,
    },
  };
}

/**
 * The run log row, written before the caller sees anything. Fails closed: if the row cannot be
 * written, the content is not returned.
 */
async function recordRun(db: Db, run: ReportRun, exportType: "screen" | "csv" | "pdf", bytes: Buffer): Promise<string> {
  const h = run.header;
  const contentHash = sha256Hex(bytes);
  const withheld = run.sections.filter(s => s.status === "withheld").map(s => ({ metricId: s.metricId, requiredPermission: s.status === "withheld" ? s.requiredPermission : null }));
  try {
    await db.insert(analyticsReportRuns).values({
      runRef: h.runRef, orgRef: h.organization.tenantId, scopeDerivedFrom: h.organization.derivedFrom,
      generatedByUserId: h.generatedBy.userId, generatedAt: h.generatedAt,
      reportKey: h.reportKey, definitionVersion: h.definitionVersion, registryVersion: h.metricRegistryVersion,
      rangeLabel: h.range.label, rangeFrom: h.range.from, rangeTo: h.range.to, zone: h.range.zone,
      filtersJson: JSON.stringify(h.filters), exportType,
      rowCount: detailRowCount(run.sections),
      withheldJson: withheld.length > 0 ? JSON.stringify(withheld) : null,
      contentHash, byteLength: bytes.length, storageKey: null,
    });
  } catch (cause) {
    throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: "The report run could not be recorded, so nothing was returned", cause });
  }
  return contentHash;
}

const reportView = (r: ReportDefinition, caller: Caller) => ({
  key: r.key, title: r.title, version: r.version, description: r.description,
  availability: r.unavailable ? { available: false as const, reason: r.unavailable.reason } : { available: true as const, reason: null },
  metrics: r.metricIds.map(id => {
    const def = metricOrThrow(id);
    return { id, name: def.name, requiredPermission: def.requiredPermission, permitted: authorize({ userId: caller.userId, roles: caller.roles, permission: def.requiredPermission, organization: caller.organization }).allowed, filters: def.filters };
  }),
});

const reportRouter = router({
  /** Every report, the metrics it holds and which of them this caller would be shown. No values. */
  catalog: roleProcedure("analytics.report.catalog").query(({ ctx }) => {
    const caller: Caller = { userId: ctx.user.id, name: ctx.user.name ?? null, roles: ctx.roles, organization: ctx.organization };
    return { reportRegistryVersion: REPORT_REGISTRY_VERSION, metricRegistryVersion: METRIC_REGISTRY_VERSION, reports: REPORTS.map(r => reportView(r, caller)) };
  }),

  /**
   * The report on screen. A mutation, because it writes its run row: a screen refetching in the
   * background must not log runs nobody asked for. `contentHash` is the SHA-256 of the CSV rendering
   * of exactly what is returned.
   */
  run: roleProcedure("analytics.report.run").input(reportInput).mutation(async ({ ctx, input }) => {
    const report = reportOrThrow(input.reportKey);
    const db = await dbOrThrow();
    const { run } = await buildReport(db, report, { userId: ctx.user.id, name: ctx.user.name ?? null, roles: ctx.roles, organization: ctx.organization }, input);
    const contentHash = await recordRun(db, run, "screen", Buffer.from(reportCsv(run), "utf8"));
    const h = run.header;
    const drillRange = { label: "custom" as const, from: h.range.from, to: h.range.to, zone: h.range.zone };
    return {
      header: h,
      contentHash,
      rowCount: detailRowCount(run.sections),
      sections: run.sections.map(s => s.status === "evaluated"
        ? { ...s, drilldown: { procedure: "analytics.drilldown" as const, input: { metricId: s.metricId, range: drillRange, filters: h.filters } } }
        : s),
    };
  }),

  /**
   * The report as a file. Sensitive (`analytics.export`, fail-closed audit at the gate) and logged in
   * `analyticsReportRuns` with the hash of the exact bytes before they are returned.
   */
  export: roleProcedure("analytics.report.export").input(exportInput).mutation(async ({ ctx, input }) => {
    const report = reportOrThrow(input.reportKey);
    const db = await dbOrThrow();
    const { run } = await buildReport(db, report, { userId: ctx.user.id, name: ctx.user.name ?? null, roles: ctx.roles, organization: ctx.organization }, input);
    const rowCount = detailRowCount(run.sections);
    if (input.format === "pdf" && rowCount > REPORT_PDF_ROW_CAP) {
      throw new TRPCError({ code: "BAD_REQUEST", message: `This report has ${rowCount} detail rows; a PDF holds at most ${REPORT_PDF_ROW_CAP}. Narrow the range or filters, or export CSV.` });
    }
    const bytes = input.format === "csv" ? Buffer.from(reportCsv(run), "utf8") : reportPdf(run);
    const contentHash = await recordRun(db, run, input.format, bytes);
    const stamp = run.header.generatedAt.toISOString().replace(/[-:]/g, "").replace(/\.\d+Z$/, "Z");
    return {
      runRef: run.header.runRef,
      format: input.format,
      filename: `${report.key}-${stamp}-${run.header.runRef}.${input.format}`,
      contentType: input.format === "csv" ? "text/csv; charset=utf-8" : "application/pdf",
      encoding: input.format === "csv" ? ("utf8" as const) : ("base64" as const),
      content: input.format === "csv" ? bytes.toString("utf8") : bytes.toString("base64"),
      contentHash,
      byteLength: bytes.length,
      rowCount,
    };
  }),

  /**
   * The organization's run log, newest first. With `contentHash`, it answers whether a file someone
   * presents is one this organization produced, and who produced it, when, and over what.
   */
  history: roleProcedure("analytics.report.history").input(historyInput).query(async ({ ctx, input }) => {
    const db = await dbOrThrow();
    const scope = await scopeOf(db, ctx.user.id, ctx.organization);
    const where = and(
      eq(analyticsReportRuns.orgRef, scope.tenantId),
      input.reportKey ? eq(analyticsReportRuns.reportKey, input.reportKey) : undefined,
      input.contentHash ? eq(analyticsReportRuns.contentHash, input.contentHash) : undefined,
    );
    const rows = await db.select().from(analyticsReportRuns).where(where).orderBy(desc(analyticsReportRuns.generatedAt), desc(analyticsReportRuns.id)).limit(input.limit);
    const userIds = Array.from(new Set(rows.map(r => r.generatedByUserId)));
    const names = new Map((userIds.length ? await db.select({ id: users.id, name: users.name }).from(users).where(inArray(users.id, userIds)) : []).map(u => [u.id, u.name]));
    return {
      scope: { tenantId: scope.tenantId, derivedFrom: scope.derivedFrom },
      runs: rows.map(r => ({
        runRef: r.runRef, reportKey: r.reportKey, title: reportByKey(r.reportKey)?.title ?? r.reportKey,
        definitionVersion: r.definitionVersion, registryVersion: r.registryVersion,
        generatedAt: r.generatedAt, generatedBy: { userId: r.generatedByUserId, name: names.get(r.generatedByUserId) ?? null },
        scopeDerivedFrom: r.scopeDerivedFrom,
        range: { label: r.rangeLabel, from: r.rangeFrom, to: r.rangeTo, zone: r.zone },
        filters: JSON.parse(r.filtersJson) as Filters,
        exportType: r.exportType, rowCount: r.rowCount,
        withheld: r.withheldJson ? (JSON.parse(r.withheldJson) as { metricId: string; requiredPermission: string }[]) : [],
        contentHash: r.contentHash, byteLength: r.byteLength,
      })),
    };
  }),
});

export const analyticsRouter = router({
  /** Every registered metric, its formula and sources, and whether this caller may read it. No values. */
  catalog: roleProcedure("analytics.catalog").query(({ ctx }) => ({
    registryVersion: METRIC_REGISTRY_VERSION,
    metrics: METRICS.map(def => ({ ...definitionView(def), permitted: authorize({ userId: ctx.user.id, roles: ctx.roles, permission: def.requiredPermission, organization: ctx.organization }).allowed })),
  })),

  /** One metric's value in the caller's organization. */
  metric: roleProcedure("analytics.metric").input(metricInput).query(async ({ ctx, input }) => {
    const def = metricOrThrow(input.metricId);
    assertMayRead(def, ctx.user.id, ctx.roles, ctx.organization);
    const now = new Date();
    const range = rangeOrThrow(input.range, now);
    const db = await dbOrThrow();
    const scope = await scopeOf(db, ctx.user.id, ctx.organization);
    await assertFiltersInScope(def, input.filters, scope);
    return (await evaluate(db, def, scope, range, input.filters, now, false)).evaluation;
  }),

  /** The rows behind a metric. Same resolver, same scope, same range, same filters as `metric`. */
  drilldown: roleProcedure("analytics.drilldown").input(metricInput).query(async ({ ctx, input }) => {
    const def = metricOrThrow(input.metricId);
    assertMayRead(def, ctx.user.id, ctx.roles, ctx.organization);
    const now = new Date();
    const range = rangeOrThrow(input.range, now);
    const db = await dbOrThrow();
    const scope = await scopeOf(db, ctx.user.id, ctx.organization);
    await assertFiltersInScope(def, input.filters, scope);
    const { evaluation, rows, truncated } = await evaluate(db, def, scope, range, input.filters, now, false);
    return { ...evaluation, rows, truncated };
  }),

  /**
   * The caller's own numbers. Self-scoped in code: the operator is resolved from `ctx.user.id`,
   * nothing in the input can name another one, and only metrics marked `selfScoped` are offered.
   * Organization scope still applies on top, so an own record owned by another organization is
   * not read through this door either.
   */
  mine: roleProcedure("analytics.mine").input(mineInput).query(async ({ ctx, input }) => {
    const now = new Date();
    const range = rangeOrThrow(input.range, now);
    const wanted = input.metricIds ?? METRICS.filter(m => m.selfScoped).map(m => m.id);
    const defs = wanted.map(metricOrThrow);
    const notSelf = defs.find(d => !d.selfScoped);
    if (notSelf) throw new TRPCError({ code: "BAD_REQUEST", message: `Metric ${notSelf.id} is not available as your own` });
    const db = await dbOrThrow();
    const scope = await scopeOf(db, ctx.user.id, ctx.organization);
    const own = await ownOperator(ctx.user.id, scope);
    if ("reason" in own) {
      return { operatorId: null, reason: own.reason, metrics: [] };
    }
    const metrics = [];
    for (const def of defs) metrics.push((await evaluate(db, def, scope, range, { operatorId: own.operatorId }, now, true)).evaluation);
    return { operatorId: own.operatorId, reason: null, metrics };
  }),

  /** The rows behind one of the caller's own metrics. */
  mineDrilldown: roleProcedure("analytics.mineDrilldown").input(mineDrillInput).query(async ({ ctx, input }) => {
    const def = metricOrThrow(input.metricId);
    if (!def.selfScoped) throw new TRPCError({ code: "BAD_REQUEST", message: `Metric ${def.id} is not available as your own` });
    const now = new Date();
    const range = rangeOrThrow(input.range, now);
    const db = await dbOrThrow();
    const scope = await scopeOf(db, ctx.user.id, ctx.organization);
    const own = await ownOperator(ctx.user.id, scope);
    if ("reason" in own) throw new TRPCError({ code: "NOT_FOUND", message: own.reason });
    const { evaluation, rows, truncated } = await evaluate(db, def, scope, range, { operatorId: own.operatorId }, now, true);
    return { ...evaluation, rows, truncated };
  }),

  report: reportRouter,
});
