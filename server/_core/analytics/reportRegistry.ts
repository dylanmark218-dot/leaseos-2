/**
 * Analytics Checkpoint D — the report registry.
 *
 * Pure data, like the metric registry. A report is a titled, versioned list of registered metric ids;
 * it has no formula of its own. Its summary is each metric's value and its detail is each metric's
 * drill-down rows, both from the same evaluation the dashboard uses, so a report can never say a
 * number the dashboard would not and every summary line drills down to exactly the rows under it.
 *
 * Changing which metrics a report holds changes what the report means: `version` moves with it, and
 * the run log (`analyticsReportRuns`) records the version every run was produced under.
 * `server/_core/analytics/reportRegistry.test.ts` pins the versions against the metric lists.
 *
 * Reports the survey lists (§7.10) whose metrics do not exist yet are registered `unavailable` with
 * the reason, so the catalog says why they are absent instead of leaving them out.
 */
export const REPORT_REGISTRY_VERSION = "d.1";

export type ReportDefinition = {
  key: string;
  title: string;
  /** Bumped whenever `metricIds` changes. */
  version: string;
  description: string;
  /** Registered metric ids, in the order the report lists them. */
  metricIds: readonly string[];
  unavailable?: { reason: string };
};

export const REPORTS: readonly ReportDefinition[] = [
  {
    key: "daily_operations",
    title: "Daily Operations",
    version: "1",
    description: "What moved, what was inspected and what was reported over the range: trips, jobs, drivers and units in motion, inspections, defects, incidents and near misses.",
    metricIds: [
      "ops.trips.in_progress", "ops.trips.completed", "ops.jobs.with_trip_in_progress", "ops.drivers.on_trip", "ops.units.on_trip",
      "fleet.inspections.completed", "fleet.inspections.failed", "maintenance.defects.reported",
      "safety.incidents.reported", "safety.near_misses.reported",
    ],
  },
  {
    key: "fleet_status",
    title: "Fleet Status",
    version: "1",
    description: "The registered fleet, units on a trip, open work and open critical defects. Downtime hours and utilization are listed with the owner decision they wait on.",
    metricIds: [
      "fleet.units.registered", "ops.units.on_trip", "maintenance.work_orders.open", "maintenance.defects.critical_open",
      "maintenance.downtime.hours", "fleet.utilization",
    ],
  },
  {
    key: "maintenance",
    title: "Maintenance",
    version: "1",
    description: "Defects open and reported, work orders open and past due, repair hours, and the scheduled/unscheduled split.",
    metricIds: [
      "maintenance.defects.open", "maintenance.defects.critical_open", "maintenance.defects.reported",
      "maintenance.work_orders.open", "maintenance.work_orders.overdue", "maintenance.work_orders.repair_hours_avg",
      "maintenance.downtime.scheduled_split", "maintenance.downtime.hours",
    ],
  },
  {
    key: "compliance_exceptions",
    title: "Compliance Exceptions",
    version: "1",
    description: "Expired, expiring and unverified documents, and readiness checks that were blocked or could not be determined.",
    metricIds: [
      "compliance.documents.expired", "compliance.documents.expiring", "compliance.documents.unverified",
      "compliance.readiness.checks_blocked", "compliance.readiness.checks_unknown",
    ],
  },
  {
    key: "certification_expiry",
    title: "Certification Expiry",
    version: "1",
    description: "Documents past their expiry, within the notice window, or uploaded and not yet verified, per subject and type.",
    metricIds: ["compliance.documents.expired", "compliance.documents.expiring", "compliance.documents.unverified"],
  },
  {
    key: "safety_compliance",
    title: "Safety Compliance",
    version: "1",
    description: "Incidents and near misses reported, corrective actions outstanding, and failed inspections. Counts only; no person is ranked.",
    metricIds: ["safety.incidents.reported", "safety.near_misses.reported", "safety.corrective_actions.outstanding", "fleet.inspections.failed"],
  },
  {
    key: "hos_elapsed",
    title: "HOS Elapsed & Limit Position",
    version: "1",
    description: "Driving and on-duty minutes elapsed in the current cycle, and where each driver stands against the limits, as the HOS clock states it.",
    metricIds: ["hos.driving_minutes_elapsed", "hos.on_duty_minutes_elapsed", "hos.limit_position"],
  },
  {
    key: "workforce_hours",
    title: "Workforce Hours",
    version: "1",
    description: "On-duty minutes elapsed and overtime, from the records each is computed from.",
    metricIds: ["hos.on_duty_minutes_elapsed", "workforce.overtime"],
  },
  /* -------------------------------------------- registered so the catalog says why they are absent */
  ...([
    ["maintenance_cost", "Maintenance Cost"],
    ["fuel_expense", "Fuel & Expense"],
    ["billing_readiness", "Billing Readiness"],
    ["customer_activity", "Customer Activity"],
  ] as const).map(([key, title]) => ({
    key, title, version: "0", metricIds: [] as string[],
    description: `${title}: financial figures in actual, estimated, unallocated and missing buckets.`,
    unavailable: { reason: "Its financial metrics are not registered yet (Analytics Checkpoint D2, over the v23.32 billing and receivables records)" },
  })),
  ...([
    ["job_performance", "Job Performance"],
    ["load_report", "Load Report"],
    ["disposal_report", "Disposal Report"],
  ] as const).map(([key, title]) => ({
    key, title, version: "0", metricIds: [] as string[],
    description: `${title}: per-job, per-load and per-disposal figures.`,
    unavailable: { reason: "Its job, load and disposal metrics are not registered yet; they follow the financial metrics" },
  })),
];

export function reportByKey(key: string): ReportDefinition | undefined {
  return REPORTS.find(r => r.key === key);
}
