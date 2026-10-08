/**
 * Analytics Checkpoint D — turning a report run into the bytes an export hands back.
 *
 * Pure: the same run renders to the same bytes, so the SHA-256 recorded in `analyticsReportRuns` is a
 * fingerprint a person can check a file against later. Nothing here computes a value — every number
 * came out of `metricContract.aggregate` over the rows printed beneath it.
 *
 * CSV: three blocks separated by a blank line — the header (who, when, organization, range, filters,
 * versions), the summary (one line per metric, including the ones withheld from this caller and why),
 * and the detail (every drill-down row, each naming the authoritative record it points at). CRLF, as
 * RFC 4180 has it. A text cell that a spreadsheet would run as a formula is prefixed with `'`.
 *
 * PDF: the same three blocks as lines, through `ticketPdf.renderPdf` (the tree's one PDF writer).
 */
import { renderPdf } from "../ticketPdf";
import type { Determination, DrillRow, FilterKey, MetricUnit, Unknown } from "./metricContract";

export type ReportHeader = {
  runRef: string;
  reportKey: string;
  title: string;
  definitionVersion: string;
  reportRegistryVersion: string;
  metricRegistryVersion: string;
  generatedAt: Date;
  generatedBy: { userId: number; name: string | null };
  organization: { tenantId: string; derivedFrom: "membership" | "single_tenant_fallback" };
  range: { label: string; from: Date; to: Date; zone: string };
  filters: Partial<Record<FilterKey, number>>;
};

export type ReportSection =
  | {
      metricId: string; name: string; status: "evaluated";
      unit: MetricUnit; temporal: "range" | "current"; formula: string;
      value: number | null; determination: Determination; basis: number; unknowns: Unknown[];
      rows: DrillRow[]; truncated: boolean;
    }
  /** The caller lacks the metric's source permission. Listed, never silently dropped. */
  | { metricId: string; name: string; status: "withheld"; requiredPermission: string }
  /** The report was filtered by something this metric cannot be filtered by; an unfiltered value would mislead. */
  | { metricId: string; name: string; status: "filter_not_accepted"; reason: string };

export type ReportRun = { header: ReportHeader; sections: ReportSection[] };

export function detailRowCount(sections: readonly ReportSection[]): number {
  return sections.reduce((n, s) => n + (s.status === "evaluated" ? s.rows.length : 0), 0);
}

const NUMERIC = /^-?\d+(\.\d+)?$/;

/** One CSV cell. Text a spreadsheet would evaluate (=, +, -, @, tab, CR) is neutralised with a leading `'`. */
export function csvCell(v: string | number | boolean | Date | null | undefined): string {
  if (v === null || v === undefined) return "";
  let s = v instanceof Date ? v.toISOString() : String(v);
  if (typeof v === "string" && /^[=+\-@\t\r]/.test(s) && !NUMERIC.test(s)) s = `'${s}`;
  return /[",\r\n]/.test(s) || s !== s.trim() ? `"${s.replace(/"/g, '""')}"` : s;
}

const line = (cells: readonly (string | number | boolean | Date | null | undefined)[]) => cells.map(csvCell).join(",");

export const filtersText = (f: ReportHeader["filters"]) =>
  (Object.keys(f) as FilterKey[]).sort().map(k => `${k}=${f[k]}`).join("; ") || "none";

const unknownsText = (u: readonly Unknown[]) => u.map(x => `${x.reason} (${x.count})`).join("; ");

const fieldsText = (fields: DrillRow["fields"]) =>
  Object.keys(fields).sort().map(k => `${k}=${fields[k] === null ? "" : String(fields[k])}`).join("; ");

function headerPairs(h: ReportHeader): [string, string | number | Date][] {
  return [
    ["report", h.title],
    ["report_key", h.reportKey],
    ["run_ref", h.runRef],
    ["definition_version", h.definitionVersion],
    ["report_registry_version", h.reportRegistryVersion],
    ["metric_registry_version", h.metricRegistryVersion],
    ["generated_at", h.generatedAt],
    ["generated_by_user_id", h.generatedBy.userId],
    ["generated_by", h.generatedBy.name ?? ""],
    ["organization", h.organization.tenantId],
    ["organization_resolved_from", h.organization.derivedFrom],
    ["range_label", h.range.label],
    ["range_from", h.range.from],
    ["range_to", h.range.to],
    ["zone", h.range.zone],
    ["filters", filtersText(h.filters)],
  ];
}

function summaryCells(s: ReportSection): (string | number | boolean | null)[] {
  if (s.status === "withheld") return [s.metricId, s.name, "withheld", null, null, null, null, null, `requires ${s.requiredPermission}`, null, null];
  if (s.status === "filter_not_accepted") return [s.metricId, s.name, "filter_not_accepted", null, null, null, null, null, s.reason, null, null];
  return [s.metricId, s.name, "evaluated", s.value, s.unit, s.determination, s.basis, s.temporal, unknownsText(s.unknowns), s.truncated, s.formula];
}

export function reportCsv(run: ReportRun): string {
  const out: string[] = [line(["field", "value"]), ...headerPairs(run.header).map(p => line(p)), ""];
  out.push(line(["metric_id", "metric", "status", "value", "unit", "determination", "basis", "temporal", "unknowns", "truncated", "formula"]));
  for (const s of run.sections) out.push(line(summaryCells(s)));
  out.push("", line(["metric_id", "row_key", "record_table", "record_id", "record_ref", "label", "at", "fields"]));
  for (const s of run.sections) {
    if (s.status !== "evaluated") continue;
    for (const r of s.rows) out.push(line([s.metricId, r.key, r.record.table, r.record.id, r.record.ref, r.label, r.at, fieldsText(r.fields)]));
  }
  return out.join("\r\n") + "\r\n";
}

const WRAP = 95;

function wrap(text: string, indent = ""): string[] {
  const out: string[] = [];
  let rest = text;
  while (rest.length > WRAP) {
    const cut = rest.lastIndexOf(" ", WRAP);
    const at = cut > WRAP / 2 ? cut : WRAP;
    out.push(rest.slice(0, at));
    rest = indent + rest.slice(at).trimStart();
  }
  out.push(rest);
  return out;
}

export function reportPdfLines(run: ReportRun): string[] {
  const iso = (d: Date | null) => (d ? d.toISOString() : "-");
  const lines: string[] = [];
  for (const [k, v] of headerPairs(run.header)) lines.push(...wrap(`${k.padEnd(28)}${v instanceof Date ? v.toISOString() : String(v)}`, " ".repeat(28)));
  lines.push("", "SUMMARY");
  for (const s of run.sections) {
    if (s.status === "withheld") lines.push(...wrap(`${s.name} [${s.metricId}]: withheld - requires ${s.requiredPermission}`, "    "));
    else if (s.status === "filter_not_accepted") lines.push(...wrap(`${s.name} [${s.metricId}]: not shown - ${s.reason}`, "    "));
    else {
      const value = s.value === null ? "no value" : `${s.value} ${s.unit}`;
      lines.push(...wrap(`${s.name} [${s.metricId}]: ${value} (${s.determination}; over ${s.basis} record(s)${s.truncated ? "; truncated" : ""})`, "    "));
      for (const u of s.unknowns) lines.push(...wrap(`    not placed: ${u.reason} (${u.count})`, "      "));
    }
  }
  lines.push("", "DETAIL");
  for (const s of run.sections) {
    if (s.status !== "evaluated") continue;
    lines.push("", `${s.name} [${s.metricId}] - ${s.rows.length} row(s)`);
    if (s.rows.length === 0) lines.push("    (no qualifying records)");
    for (const r of s.rows) {
      lines.push(...wrap(`  ${r.label} | ${iso(r.at)} | ${r.record.table}#${r.record.id}${r.record.ref ? ` ${r.record.ref}` : ""}`, "      "));
      const f = fieldsText(r.fields);
      if (f) lines.push(...wrap(`      ${f}`, "      "));
    }
  }
  return lines;
}

export function reportPdf(run: ReportRun): Buffer {
  return renderPdf(`${run.header.title} - ${run.header.runRef}`, reportPdfLines(run));
}
