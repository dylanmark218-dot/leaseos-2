/**
 * Exception Centre — the engine.
 *
 * People should not browse tables looking for problems. LeaseOS tells them:
 *
 *   CRITICAL   Unit 144 cannot dispatch — critical defect unresolved
 *   BILLING    Bill 48291 mismatched — billed 3 tires, authorized 2
 *   WORKFORCE  J. Smith's TDG expires in 14 days
 *   AI         3 proposed records await confirmation
 *
 * Two design decisions carry the whole thing.
 *
 * Exceptions are DERIVED, never stored. An expired credential IS an
 * exception until it is renewed; a mismatched bill IS an exception until it
 * is matched. There is no row to create when the problem appears and forget
 * to close when it goes away. Every exception is a pure function of the
 * current state of the record it points at, so the list is always right.
 * (Tasks and notifications — things assigned to someone — are the two
 * existing tables. This engine does not compete with them.)
 *
 * Every exception carries the permission needed to act on it, and the feed
 * a person sees is filtered to what they may act on. The exception centre is
 * not a place where a driver learns what the controller is worried about.
 */

import type { ComplianceVerdict } from "./complianceDocumentValidity";
import { authorize, type Permission, type RoleGrant } from "./recordsAuthorization";
import { describeFailure, type SweepFailure } from "./complianceOperations";

export type ExceptionCategory =
  | "critical" | "dispatch" | "billing" | "purchasing" | "workforce" | "fleet"
  | "finance" | "ai" | "sync" | "devices" | "calibration" | "insurance" | "compliance" | "integration";

export type ExceptionSeverity = "critical" | "high" | "medium" | "low";

export type DeepLink = { portal: string; route: string };

export type Exception = {
  /** Stable across evaluations for the same underlying record — the UI keys on it. */
  key: string;
  /**
   * 0172 — the organization the underlying record belongs to, when the source knows it. An
   * exception carrying one is shown only to callers acting for that organization
   * (`forTenant`). Sources that predate this leave it unset and are unaffected.
   */
  tenantId?: string;
  category: ExceptionCategory;
  severity: ExceptionSeverity;
  title: string;
  reason: string;
  subjectType: string;
  subjectId: number | string;
  /** The corrective action, not the record. */
  action: string;
  deepLink: DeepLink;
  requiredPermission: Permission;
  since: Date | null;
  dueAt: Date | null;
};

const SEVERITY_RANK: Record<ExceptionSeverity, number> = { critical: 0, high: 1, medium: 2, low: 3 };

/* ------------------------------------------------------------------ */
/* Source snapshots — what the service hands the engine                 */
/* ------------------------------------------------------------------ */

export type ExceptionSources = {
  now: Date;
  criticalDefects: { id: number; unitId: number; unitNumber: string | null; title: string; reportedAt: Date; status: string }[];
  roadsideOpen: { id: number; eventRef: string; unitNumber: string | null; eventType: string; occurredAt: Date; vendorAssigned: boolean }[];
  vendorBills: { id: number; billRef: string; vendorName: string | null; total: number; status: string; matchOutcome: string; receivedAt: Date; dueAt: Date | null }[];
  purchaseRequests: { id: number; authorizationRef: string; estimatedAmount: number; emergency: boolean; requestedAt: Date; expiresAt: Date | null; status: string }[];
  /**
   * SPINE item 2 — two different facts, kept apart.
   *
   * `credentialsAwaitingVerification`: rows nobody has checked yet, as the query selected them. A
   * work queue about ROWS — each needs a person — and not a verdict on anything.
   *
   * `credentialVerdicts`: one per owner and document type, the canonical verdict
   * (`complianceRequirementValidity`) over every row of that type the owner holds. Expiry
   * exceptions are raised from these alone. Raising them per row, as this used to, flagged a
   * superseded licence as expired while its renewal was in force.
   */
  credentialsAwaitingVerification: { id: number; ownerType: string; ownerId: number; ownerLabel: string | null; docType: string; title: string; expiresAt: Date | null }[];
  credentialVerdicts: { ownerType: string; ownerId: number; ownerLabel: string | null; docType: string; title: string; verdict: ComplianceVerdict }[];
  aiProposals: { proposalId: string; formKey: string; title: string; createdAt: Date; commitState: string }[];
  aiQuestions: { count: number; oldest: Date | null; askedToUserId: number | null }[];
  syncConflicts: { id: number; conflictRef: string; recordType: string; recordRef: string; material: boolean; detectedAt: Date }[];
  revokedDevicesWithQueue: { deviceRef: string; userId: number; queued: number; revokedAt: Date | null }[];
  /**
   * P4.2 (0163): open calibration sweeps. ONE exception per sweep, never one per affected
   * determination — a device with forty readings in its suspect window is one thing for a person
   * to look at, and forty rows in the Exception Centre would bury every other exception that day.
   */
  openCalibrationSweeps: { sweepRef: string; deviceRef: string | null; determinationsInQuestion: number; measurementsInQuestion: number; suspectFrom: Date; runAt: Date }[];
  measurementDevices: { deviceRef: string; deviceType: string; status: string; calibrationState: "current" | "due_soon" | "expired" | "failed" | "unknown"; daysRemaining: number | null }[];
  insurancePolicies: { policyRef: string; policyType: string; expiresAt: Date; status: string }[];
  carrierProfileReviews: { reviewRef: string; unmatchedExternalEvents: number; reviewedAt: Date | null; nextReviewDueAt: Date | null }[];
  /** v21.2 — advisory-mode assignments made without a check, or against a blocked/unknown one. */
  ungatedAssignments: { jobUnitId: number; jobId: number; unitId: number; operatorId: number | null; createdAt: Date; finding: string }[];
  /** v21.5 — the fuel line's findings. */
  statementsWithFindings: { statementRef: string; provider: string; unmatched: number; ambiguous: number; importedAt: Date }[];
  tanksOutOfTolerance: { tankRef: string; name: string; variancePct: number; varianceLitres: number; reason: string }[];
  /** s.6.7 inspector requests still open (0122): the fifteen-day clock, surfaced from five days out. */
  inspectorRequests: { requestRef: string; issuingAuthority: string; dueAt: Date; state: string; irrecoverable: boolean }[];
  /** 0131 security incidents: a required notification unsent, or personal information suspected with no privacy decision. */
  securityIncidents?: { incidentRef: string; title: string; severity: string; personalInformationSuspected: boolean; assessed: boolean; unsentNotifications: { recipientType: string; dueAt: Date | null }[] }[];
  periodsSoftClosed: { financialEntityId: number; period: string; reviewItems: number; since: Date }[];
  /**
   * 0172 — training wallet. Current verified holdings near their governing date (a legal expiry, or a
   * company-policy review date, labelled as such), uploads awaiting verification, and training
   * requests waiting on the office. `boundToDispatch` marks a code an active dispatch requirement names.
   */
  walletRenewals?: { tenantId: string; holdingRef: string; userId: number; code: string; displayName: string; targetAt: Date; targetKind: "legal_expiry" | "employer_review"; boundToDispatch: boolean }[];
  walletUnverified?: { tenantId: string; holdingRef: string; userId: number; code: string; recordedAt: Date }[];
  /**
   * 0187 — renewal-sweep failures. A SYSTEM failure: the sweep could not evaluate or notify. It says
   * nothing about whether the credential is valid, and is never presented as expiry or as unknown
   * qualification.
   */
  trainingSweepFailures?: { tenantId: string | null; runRef: string; failureKind: string; subjectRef: string | null; detail: string; at: Date }[];
  trainingHandoffs?: { tenantId: string; handoffRef: string; userId: number; code: string; status: string; requestedAt: Date; dueAt: Date | null }[];
  /** The disposal-facility directory's open items: sources that disagree, regulator evidence nobody reviewed, same-LSD duplicates nobody resolved. */
  facilityDirectory?: {
    conflicting: { facilityKey: string; name: string }[];
    unreviewedRegulatorEvidence: { facilityKey: string; name: string; count: number; oldestRetrievedAt: Date }[];
    duplicateGroups: { legalLocation: string; facilityKeys: string[] }[];
  };
  /** The Integration Hub's open items: dead letters needing a person, connectors failing or needing credentials, and conflicts pending manual resolution. */
  integrationHub?: {
    deadLetters: { deadLetterRef: string; kind: string; eventType: string | null; reason: string; deadLetteredAt: Date; connectorName: string | null }[];
    connectors: { connectorRef: string; name: string; healthState: string; lastError: string | null; critical: boolean; since: Date | null }[];
    conflicts: { conflictRef: string; entityType: string; entityRef: string; detectedAt: Date }[];
  };
};

/* ------------------------------------------------------------------ */
/* Derivation                                                           */
/* ------------------------------------------------------------------ */

const daysUntil = (d: Date | null, now: Date) => (d ? Math.floor((d.getTime() - now.getTime()) / 86_400_000) : null);

const DAY = 86_400_000;

export function deriveExceptions(s: ExceptionSources): Exception[] {
  const out: Exception[] = [];
  const now = s.now;

  for (const d of s.criticalDefects) {
    const unit = d.unitNumber ?? `#${d.unitId}`;
    out.push({
      key: `defect:${d.id}`, category: "critical", severity: "critical",
      title: `Unit ${unit} cannot dispatch`, reason: `Critical defect unresolved: ${d.title}`,
      subjectType: "unit", subjectId: d.unitId, action: "Open the defect; repair, test and obtain mechanic release",
      deepLink: { portal: "fleet_maintenance", route: `/defects/${d.id}` }, requiredPermission: "maintenance.read_defect",
      since: d.reportedAt, dueAt: null,
    });
  }

  for (const r of s.roadsideOpen) {
    out.push({
      key: `roadside:${r.id}`, category: "critical", severity: r.vendorAssigned ? "high" : "critical",
      title: `Roadside event ${r.eventRef}${r.unitNumber ? ` — Unit ${r.unitNumber}` : ""}`,
      reason: r.vendorAssigned ? `${r.eventType.replace(/_/g, " ")}; vendor assigned, repair in progress` : `${r.eventType.replace(/_/g, " ")}; no vendor assigned`,
      subjectType: "roadsideEvent", subjectId: r.id, action: r.vendorAssigned ? "Track repair and return-to-service" : "Assign an approved roadside vendor",
      deepLink: { portal: "dispatch_operations", route: `/roadside/${r.eventRef}` }, requiredPermission: "roadside.manage",
      since: r.occurredAt, dueAt: null,
    });
  }

  for (const b of s.vendorBills) {
    const attention: Record<string, { sev: ExceptionSeverity; reason: string; action: string }> = {
      mismatch: { sev: "high", reason: "Four-way match variances unresolved", action: "Resolve the variances before approval" },
      missing_receipt: { sev: "medium", reason: "No receipt or photo evidence attached", action: "Attach the receipt or vendor work order" },
      duplicate_suspected: { sev: "high", reason: "A bill with this vendor and invoice number may already exist", action: "Confirm this is not a duplicate" },
      needs_approval: { sev: "medium", reason: "Matched; awaiting coding approval", action: "Code and approve" },
      needs_coding: { sev: "low", reason: "Received; not yet coded", action: "Match and code" },
    };
    const a = attention[b.status];
    if (!a) continue;
    const overdue = daysUntil(b.dueAt, now);
    out.push({
      key: `bill:${b.id}`, category: "billing", severity: overdue !== null && overdue < 0 ? "high" : a.sev,
      title: `Bill ${b.billRef}${b.vendorName ? ` — ${b.vendorName}` : ""} $${b.total.toFixed(2)}`,
      reason: overdue !== null && overdue < 0 ? `${a.reason}; ${-overdue} day(s) past due` : a.reason,
      subjectType: "vendorBill", subjectId: b.id, action: a.action,
      deepLink: { portal: "finance_billing", route: `/ap/bills/${b.billRef}` }, requiredPermission: "vendor.bill.review",
      since: b.receivedAt, dueAt: b.dueAt,
    });
  }

  for (const p of s.purchaseRequests) {
    if (p.status !== "requested") continue;
    const expired = p.expiresAt && p.expiresAt <= now;
    out.push({
      key: `pa:${p.id}`, category: "purchasing", severity: p.emergency ? "critical" : "medium",
      title: `${p.emergency ? "Emergency purchase" : "Purchase"} ${p.authorizationRef} — $${p.estimatedAmount.toFixed(2)}`,
      reason: expired ? "Request expired unapproved" : p.emergency ? "Awaiting emergency approval — a unit may be disabled" : "Awaiting approval",
      subjectType: "purchaseAuthorization", subjectId: p.id, action: expired ? "Re-request or cancel" : "Approve, approve up to a limit, or reject",
      deepLink: { portal: "management", route: `/purchasing/${p.authorizationRef}` }, requiredPermission: "purchasing.approve",
      since: p.requestedAt, dueAt: p.expiresAt,
    });
  }

  // Credential exceptions are gated on the permission to VERIFY a credential —
  // the people who chase renewals — not on the broad permission to read a
  // passport, which every driver holds. A driver's own expiring documents reach
  // them through their passport and My Day, not through a company-wide list of
  // everyone else's.
  for (const c of s.credentialsAwaitingVerification) {
    const isWorker = c.ownerType === "operator" || c.ownerType === "user";
    const label = c.ownerLabel ?? `${c.ownerType} #${c.ownerId}`;
    out.push({
      key: `cred:${c.id}:review`, category: isWorker ? "workforce" : "fleet", severity: "low",
      title: `${label}: ${c.title} awaiting verification`, reason: "Recorded, not yet verified",
      subjectType: c.ownerType, subjectId: c.ownerId, action: "Verify or reject the document",
      deepLink: { portal: isWorker ? "hr_workforce" : "fleet_maintenance", route: `/credentials/${c.id}` }, requiredPermission: "compliance.credential.verify",
      since: null, dueAt: c.expiresAt,
    });
  }

  /*
   * The verdict, mapped. Nothing here reads a row's date or status:
   *
   *   expired, or unverified whose own claimed date passed → expired (high)
   *   expiring                                             → expiring (high inside a week, else medium)
   *   incomplete                                           → no expiry recorded (medium)
   *   not_yet_effective                                    → not yet in force (medium)
   *   in_force, rejected, none, unverified                 → nothing here (unverified is the queue above)
   */
  for (const c of s.credentialVerdicts) {
    const v = c.verdict;
    const isWorker = c.ownerType === "operator" || c.ownerType === "user";
    const label = c.ownerLabel ?? `${c.ownerType} #${c.ownerId}`;
    const ref = v.documentId ?? `${c.ownerType}-${c.ownerId}-${c.docType}`;
    const common: Pick<Exception, "category" | "subjectType" | "subjectId" | "deepLink" | "requiredPermission"> = {
      category: isWorker ? "workforce" : "fleet", subjectType: c.ownerType, subjectId: c.ownerId,
      deepLink: { portal: isWorker ? "hr_workforce" : "fleet_maintenance", route: `/credentials/${v.documentId ?? ""}` },
      requiredPermission: "compliance.credential.verify",
    };
    if (v.state === "expired" || (v.state === "unverified" && v.claimLapsed)) {
      const lapsedAt = v.state === "expired" ? v.expiresAt : v.claimedExpiresAt;
      out.push({
        ...common, key: `cred:${ref}:expired`, severity: "high",
        title: `${label}: ${c.title} expired`,
        reason: v.state === "expired" ? v.reason : `Its own date has passed, and it was never verified — ${v.reason}`,
        action: "Renew and record the new document", since: lapsedAt, dueAt: lapsedAt,
      });
    } else if (v.state === "expiring") {
      out.push({
        ...common, key: `cred:${ref}:expiring`, severity: v.daysRemaining !== null && v.daysRemaining <= 7 ? "high" : "medium",
        title: `${label}: ${c.title} expires in ${v.daysRemaining} day(s)`, reason: "Renewal window",
        action: "Schedule renewal", since: null, dueAt: v.expiresAt,
      });
    } else if (v.state === "incomplete") {
      out.push({
        ...common, key: `cred:${ref}:incomplete`, severity: "medium",
        title: `${label}: ${c.title} has no expiry recorded`, reason: v.reason,
        action: "Record the expiry from the document", since: null, dueAt: null,
      });
    } else if (v.state === "not_yet_effective") {
      out.push({
        ...common, key: `cred:${ref}:not_yet_effective`, severity: "medium",
        title: `${label}: ${c.title} is not yet in force`, reason: v.reason,
        action: "Confirm what is in force until it takes effect", since: null, dueAt: null,
      });
    }
  }

  for (const p of s.aiProposals) {
    if (p.commitState !== "awaiting_readback") continue;
    out.push({
      key: `proposal:${p.proposalId}`, category: "ai", severity: "low",
      title: `Proposed ${p.formKey.replace(/_/g, " ")}: ${p.title}`, reason: "AI-proposed record awaits confirmation",
      subjectType: "assistantProposal", subjectId: p.proposalId, action: "Review the read-back and confirm, edit or reject",
      deepLink: { portal: "office_administration", route: `/assistant/proposals/${p.proposalId}` }, requiredPermission: "assistant.review",
      since: p.createdAt, dueAt: null,
    });
  }
  for (const q of s.aiQuestions) {
    if (q.count === 0) continue;
    out.push({
      key: `questions:${q.askedToUserId ?? "unassigned"}`, category: "ai", severity: "low",
      title: `${q.count} unanswered question(s)`, reason: "Extraction needs a person's answer to proceed",
      subjectType: "assistantQuestion", subjectId: q.askedToUserId ?? 0, action: "Answer the queue",
      deepLink: { portal: "field_workforce", route: `/assistant/questions` }, requiredPermission: "assistant.review",
      since: q.oldest, dueAt: null,
    });
  }

  for (const c of s.syncConflicts) {
    out.push({
      key: `conflict:${c.id}`, category: "sync", severity: c.material ? "high" : "medium",
      title: `Sync conflict on ${c.recordType} ${c.recordRef}`, reason: c.material ? "Device and server changed a material field differently" : "Device and server changed the same field",
      subjectType: c.recordType, subjectId: c.recordRef, action: "Choose the device's version, the server's, or a merge — both are retained",
      deepLink: { portal: "office_administration", route: `/sync/conflicts/${c.conflictRef}` }, requiredPermission: "sync.resolve_conflict",
      since: c.detectedAt, dueAt: null,
    });
  }

  for (const d of s.revokedDevicesWithQueue) {
    out.push({
      key: `device:${d.deviceRef}`, category: "devices", severity: "high",
      title: `Revoked device ${d.deviceRef} has ${d.queued} unsynced package(s)`, reason: "Evidence captured on a revoked device will be refused on arrival",
      subjectType: "fieldDevice", subjectId: d.deviceRef, action: "Recapture the evidence on an enrolled device",
      deepLink: { portal: "safety_compliance", route: `/devices/${d.deviceRef}` }, requiredPermission: "device.manage",
      since: d.revokedAt, dueAt: null,
    });
  }

  /*
   * P4.2 — one parent case per sweep. The sweep already names the affected determinations; this is
   * the thing that puts a person in front of them. It says what is in question and does not say
   * what it costs: nothing here has looked at a price, and a case that guessed would send somebody
   * to argue with a customer about a number the system invented.
   */
  /*
   * No `?? []` here any more. The fallback existed because older test fixtures omitted the field —
   * defensive code carried in a production engine for a fixture's benefit, which is backwards: the
   * type has always required it, so the only thing the fallback could hide was a real caller
   * silently getting "no sweeps" instead of failing. The fixtures are complete now.
   */
  for (const sw of s.openCalibrationSweeps) {
    out.push({
      key: `calibration_sweep:${sw.sweepRef}`,
      category: "calibration",
      severity: sw.determinationsInQuestion > 0 ? "high" : "medium",
      title: `Calibration sweep ${sw.sweepRef} needs review`,
      reason: sw.determinationsInQuestion > 0
        ? `${sw.determinationsInQuestion} legal axle determination(s) and ${sw.measurementsInQuestion} other reading(s) were taken on ${sw.deviceRef ?? "this device"} during an interval we can no longer fully stand behind.`
        : `${sw.measurementsInQuestion} reading(s) were taken on ${sw.deviceRef ?? "this device"} during an interval we can no longer fully stand behind. None of them was relied on as a legal determination.`,
      subjectType: "calibration_sweep",
      subjectId: sw.sweepRef,
      action: "Review each affected determination and decide whether it had any consequence. Any credit or rebill follows the Commercial Office approval path.",
      deepLink: { portal: "compliance", route: `/calibration/sweeps/${sw.sweepRef}` },
      requiredPermission: "loadsense.calibration.sweep",
      since: sw.runAt,
      dueAt: null,
    });
  }

  for (const m of s.measurementDevices) {
    if (m.calibrationState === "current") continue;
    const sev: ExceptionSeverity = m.calibrationState === "failed" ? "critical" : m.calibrationState === "expired" ? "high" : m.calibrationState === "unknown" ? "medium" : "low";
    out.push({
      key: `calibration:${m.deviceRef}`, category: "calibration", severity: sev,
      title: `${m.deviceType.replace(/_/g, " ")} ${m.deviceRef}: calibration ${m.calibrationState.replace(/_/g, " ")}`,
      reason: m.calibrationState === "failed" ? "Found out of tolerance — billing on hold, weight cannot be certified; run the impact analysis" : m.calibrationState === "expired" ? "Billing measurements on hold until recalibrated" : m.daysRemaining !== null ? `Due in ${m.daysRemaining} day(s)` : "No calibration on record",
      subjectType: "measurementDevice", subjectId: m.deviceRef, action: m.calibrationState === "failed" ? "Run impact analysis; recalibrate; return to service" : "Recalibrate",
      deepLink: { portal: "fleet_maintenance", route: `/calibration/${m.deviceRef}` }, requiredPermission: "calibration.impact",
      since: null, dueAt: null,
    });
  }

  for (const p of s.insurancePolicies) {
    if (p.status === "cancelled" || p.status === "quoted") continue;
    const days = daysUntil(p.expiresAt, now)!;
    if (days > 90) continue;
    out.push({
      key: `policy:${p.policyRef}`, category: "insurance", severity: days < 0 ? "critical" : days <= 7 ? "high" : days <= 30 ? "medium" : "low",
      title: `${p.policyType.replace(/_/g, " ")} policy ${p.policyRef} ${days < 0 ? "expired" : `expires in ${days} day(s)`}`,
      reason: days < 0 ? "Coverage expired — every covered unit is not dispatchable" : days <= 14 ? "Binder or renewal certificate needed" : days <= 60 ? "Broker submission window" : "Renewal preparation",
      subjectType: "insurancePolicy", subjectId: p.policyRef, action: days < 0 ? "Bind renewal immediately" : "Work the renewal calendar",
      deepLink: { portal: "finance_billing", route: `/insurance/policies/${p.policyRef}` }, requiredPermission: "insurance.read_summary",
      since: null, dueAt: p.expiresAt,
    });
  }

  for (const r of s.carrierProfileReviews) {
    if (r.unmatchedExternalEvents > 0) {
      out.push({
        key: `profile:${r.reviewRef}`, category: "compliance", severity: "high",
        title: `${r.unmatchedExternalEvents} external compliance event(s) unmatched`, reason: "The regulator's profile shows events LeaseOS does not know about",
        subjectType: "carrierProfileReview", subjectId: r.reviewRef, action: "Investigate and reconcile each event",
        deepLink: { portal: "safety_compliance", route: `/carrier-profile/${r.reviewRef}` }, requiredPermission: "compliance.profile.review",
        since: r.reviewedAt, dueAt: null,
      });
    }
    if (r.nextReviewDueAt && r.nextReviewDueAt <= now) {
      out.push({
        key: `profile-due:${r.reviewRef}`, category: "compliance", severity: "medium",
        title: "Carrier Profile review overdue", reason: `Due ${r.nextReviewDueAt.toISOString().slice(0, 10)}`,
        subjectType: "carrierProfileReview", subjectId: r.reviewRef, action: "Obtain the current profile and record a review",
        deepLink: { portal: "safety_compliance", route: `/carrier-profile` }, requiredPermission: "compliance.profile.review",
        since: r.nextReviewDueAt, dueAt: r.nextReviewDueAt,
      });
    }
  }

  for (const st of s.statementsWithFindings) {
    if (st.unmatched + st.ambiguous === 0) continue;
    out.push({
      key: `statement:${st.statementRef}`, category: "finance", severity: st.unmatched > 0 ? "high" : "medium",
      title: `${st.provider} statement ${st.statementRef}: ${st.unmatched} purchase(s) without a receipt${st.ambiguous ? `, ${st.ambiguous} ambiguous` : ""}`,
      reason: "A card purchase nobody scanned, or a line that could be more than one receipt", subjectType: "fuelStatement", subjectId: st.statementRef,
      action: "Find and scan the receipts; resolve each line", deepLink: { portal: "finance_billing", route: `/fuel/statements/${st.statementRef}` }, requiredPermission: "fuel.statement.import",
      since: st.importedAt, dueAt: null,
    });
  }
  for (const t of s.tanksOutOfTolerance) {
    out.push({
      key: `tank:${t.tankRef}`, category: "finance", severity: "high",
      title: `Tank ${t.name}: ${t.varianceLitres} L (${t.variancePct}%) unexplained`, reason: t.reason, subjectType: "bulkFuelTank", subjectId: t.tankRef,
      action: "Explain the variance and record it — unrecorded fill, leak or theft", deepLink: { portal: "fleet_maintenance", route: `/fuel/tanks/${t.tankRef}` }, requiredPermission: "fuel.review",
      since: null, dueAt: null,
    });
  }
  for (const si of s.securityIncidents ?? []) {
    for (const n of si.unsentNotifications) {
      const overdue = n.dueAt ? n.dueAt.getTime() < now.getTime() : false;
      out.push({
        key: `security-notify:${si.incidentRef}:${n.recipientType}`, category: "compliance", severity: overdue || si.severity === "critical" ? "critical" : "high",
        title: `${si.incidentRef}: notification to ${n.recipientType} is required and unsent${overdue ? " — overdue" : ""}`,
        reason: `${si.title}. The privacy reviewer decided notification is required${n.dueAt ? `, due ${n.dueAt.toISOString().slice(0, 10)}` : " (no due date set)"}.`,
        subjectType: "security_incident", subjectId: si.incidentRef, action: "Send the notification and record it with its evidence",
        deepLink: { portal: "office", route: `/security/incidents/${si.incidentRef}` }, requiredPermission: "incident.review", since: null, dueAt: n.dueAt,
      });
    }
    if (si.personalInformationSuspected && !si.assessed) {
      out.push({
        key: `security-assess:${si.incidentRef}`, category: "compliance", severity: "high",
        title: `${si.incidentRef}: personal information suspected, no privacy decision`,
        reason: `${si.title}. A privacy breach assessment decides whether notification is required; nothing decides it automatically.`,
        subjectType: "security_incident", subjectId: si.incidentRef, action: "Complete the privacy breach assessment (uncertain is an answer; pending is not)",
        deepLink: { portal: "office", route: `/security/incidents/${si.incidentRef}` }, requiredPermission: "incident.review", since: null, dueAt: null,
      });
    }
  }

  /** The Integration Hub: a dead letter nobody requeued, a connector not currently healthy, or a conflict a contract held for review. */
  for (const d of s.integrationHub?.deadLetters ?? []) {
    out.push({
      key: `integration-dl:${d.deadLetterRef}`, category: "integration", severity: d.kind === "outbound_delivery" ? "high" : "medium",
      title: `${d.connectorName ?? "An integration"}: ${(d.eventType ?? d.kind).replace(/_/g, " ")} dead-lettered`,
      reason: `${d.reason.replace(/_/g, " ")} — accepted but could not be completed; it is not retried automatically`,
      subjectType: "integrationDeadLetter", subjectId: d.deadLetterRef, action: "Inspect it; requeue, retry now, or cancel with a reason",
      deepLink: { portal: "office_administration", route: `/integrations/dead-letters/${d.deadLetterRef}` }, requiredPermission: "integration.deadletter.manage",
      since: d.deadLetteredAt, dueAt: null,
    });
  }
  for (const c of s.integrationHub?.connectors ?? []) {
    out.push({
      key: `integration-connector:${c.connectorRef}`, category: "integration",
      severity: c.critical && (c.healthState === "failing" || c.healthState === "authentication_required") ? "high" : "medium",
      title: `${c.name}: ${c.healthState.replace(/_/g, " ")}`,
      reason: c.lastError ?? `Connector health is ${c.healthState.replace(/_/g, " ")}`,
      subjectType: "integrationConnector", subjectId: c.connectorRef,
      action: c.healthState === "authentication_required" ? "Rotate or reissue the connector's credential" : "Investigate and restore the connector",
      deepLink: { portal: "office_administration", route: `/integrations/${c.connectorRef}` }, requiredPermission: "integration.connector.manage",
      since: c.since, dueAt: null,
    });
  }
  for (const c of s.integrationHub?.conflicts ?? []) {
    out.push({
      key: `integration-conflict:${c.conflictRef}`, category: "integration", severity: "medium",
      title: `Integration conflict on ${c.entityType} ${c.entityRef}`, reason: "Two sources disagree and the contract holds it for manual review",
      subjectType: "integrationConflict", subjectId: c.conflictRef, action: "Choose the source's value, LeaseOS's, or a custom resolution",
      deepLink: { portal: "office_administration", route: `/integrations/conflicts/${c.conflictRef}` }, requiredPermission: "integration.conflict.resolve",
      since: c.detectedAt, dueAt: null,
    });
  }

  for (const f of s.facilityDirectory?.conflicting ?? []) {
    out.push({
      key: `facility-conflict:${f.facilityKey}`, category: "dispatch", severity: "high",
      title: `${f.name}: sources disagree on whether it operates`,
      reason: "Two evidence rows conflict (one says closed, another names an operator). The compatibility engine fails closed on it, so no load can be dispatched there until a person resolves the conflict.",
      subjectType: "facility", subjectId: f.facilityKey, action: "Review the conflicting evidence, set the lifecycle, retire or link the record",
      deepLink: { portal: "office", route: `/disposal-finder?facility=${encodeURIComponent(f.facilityKey)}` }, requiredPermission: "facility.directory.review", since: null, dueAt: null,
    });
  }
  for (const f of s.facilityDirectory?.unreviewedRegulatorEvidence ?? []) {
    out.push({
      key: `facility-evidence:${f.facilityKey}`, category: "dispatch", severity: "medium",
      title: `${f.name}: ${f.count} regulator evidence row${f.count === 1 ? "" : "s"} unreviewed`,
      reason: `Regulator-sourced coordinates or acceptance sit as leads since ${f.oldestRetrievedAt.toISOString().slice(0, 10)}. Until a second person reviews them, the site has no directions link and no verified acceptance.`,
      subjectType: "facility", subjectId: f.facilityKey, action: "Review the evidence; verify coordinates if the claim is a coordinate",
      deepLink: { portal: "office", route: `/disposal-finder?facility=${encodeURIComponent(f.facilityKey)}` }, requiredPermission: "facility.directory.review", since: f.oldestRetrievedAt, dueAt: null,
    });
  }
  for (const g of s.facilityDirectory?.duplicateGroups ?? []) {
    out.push({
      key: `facility-duplicate:${g.legalLocation}`, category: "compliance", severity: "low",
      title: `${g.facilityKeys.length} facility records share ${g.legalLocation}`,
      reason: `Probably one site under different operator names or eras (${g.facilityKeys.join(", ")}). Nothing is merged automatically.`,
      subjectType: "facility", subjectId: g.facilityKeys[0]!, action: "Decide which record is current; link the others as former names",
      deepLink: { portal: "office", route: `/disposal-finder?facility=${encodeURIComponent(g.facilityKeys[0]!)}` }, requiredPermission: "facility.directory.review", since: null, dueAt: null,
    });
  }

  for (const r of s.inspectorRequests) {
    const daysLeft = Math.floor((r.dueAt.getTime() - now.getTime()) / DAY);
    if (daysLeft > 5) continue;                       // five days out and closer; overdue is negative
    const overdue = daysLeft < 0;
    out.push({
      key: `inspector:${r.requestRef}`, category: "compliance", severity: overdue ? "critical" : "high",
      title: overdue ? `Inspector request ${r.requestRef} is ${-daysLeft} day(s) overdue` : `Inspector request ${r.requestRef} due in ${daysLeft} day(s)`,
      reason: `${r.issuingAuthority} requested training records under TDG s.6.7; the response is due ${r.dueAt.toISOString().slice(0, 10)}${r.irrecoverable ? " and part of the evidence is irrecoverable" : ""}`,
      subjectType: "inspector_request", subjectId: r.requestRef,
      action: r.state === "incomplete" ? "Assemble what can be produced and state what cannot" : "Assemble and produce the package",
      deepLink: { portal: "training_academy", route: `/academy/inspector-requests/${r.requestRef}` }, requiredPermission: "academy.certificate.issue",
      since: null, dueAt: r.dueAt,
    });
  }
  for (const p of s.periodsSoftClosed) {
    out.push({
      key: `period:${p.financialEntityId}:${p.period}`, category: "finance", severity: "medium",
      title: `Period ${p.period} soft-closed with ${p.reviewItems} review item(s)`, reason: "Under review; not yet closed", subjectType: "period", subjectId: p.period,
      action: "Clear the review items and close, or reopen", deepLink: { portal: "finance_billing", route: `/periods/${p.period}` }, requiredPermission: "period.close",
      since: p.since, dueAt: null,
    });
  }

  // 0172 — training wallet. Derived from the holdings; nothing stored here.
  for (const w of s.walletRenewals ?? []) {
    const days = Math.floor((w.targetAt.getTime() - now.getTime()) / DAY);
    if (days > 30) continue;
    const legal = w.targetKind === "legal_expiry";
    const past = days < 0;
    out.push({
      key: `wallet:${w.holdingRef}:${w.targetKind}`, tenantId: w.tenantId, category: "workforce", severity: past ? (legal ? "high" : "medium") : days <= 7 ? "high" : "medium",
      title: legal ? (past ? `${w.displayName} expired — employee ${w.userId}` : `${w.displayName} expires in ${days} day(s) — employee ${w.userId}`)
        : `Company policy review ${past ? "overdue" : `due in ${days} day(s)`}: ${w.displayName} — employee ${w.userId}`,
      reason: legal ? `Verified certificate expires ${w.targetAt.toISOString().slice(0, 10)}` : `Company-policy review date ${w.targetAt.toISOString().slice(0, 10)} — not a legal expiry`,
      subjectType: "wallet_holding", subjectId: w.holdingRef, action: legal ? "Arrange renewal / request training" : "Schedule the company review",
      deepLink: { portal: "training_academy", route: `/training/compliance?user=${w.userId}&code=${w.code}` }, requiredPermission: "training.wallet.manage",
      since: null, dueAt: w.targetAt,
    });
    // Operationally relevant: a dispatch requirement names this code and it is within two weeks or gone.
    if (legal && w.boundToDispatch && days <= 14) {
      out.push({
        key: `wallet-dispatch:${w.holdingRef}`, tenantId: w.tenantId, category: "dispatch", severity: past ? "high" : "medium",
        title: `${w.displayName} ${past ? "expired" : `expires in ${days} day(s)`} — employee ${w.userId} is bound to dispatch requirements that need it`,
        reason: "Only work requiring this credential is affected; other work is not grounded", subjectType: "wallet_holding", subjectId: w.holdingRef,
        action: "Plan assignments around it or confirm a verified renewal", deepLink: { portal: "dispatch_operations", route: `/readiness?user=${w.userId}` },
        requiredPermission: "dispatch.evaluate", since: null, dueAt: w.targetAt,
      });
    }
  }
  // 0187 — the renewal machinery failed. SYSTEM FAILURE: it says nothing about the credential.
  for (const f of s.trainingSweepFailures ?? []) {
    out.push({
      key: `sweep-failure:${f.runRef}:${f.failureKind}:${f.subjectRef ?? "-"}`, ...(f.tenantId ? { tenantId: f.tenantId } : {}), category: "workforce", severity: "high",
      title: `SYSTEM FAILURE — renewal sweep: ${f.failureKind.replaceAll("_", " ").toLowerCase()}`,
      reason: describeFailure({ kind: f.failureKind as SweepFailure["kind"], tenantId: f.tenantId, subjectRef: f.subjectRef, detail: f.detail }),
      subjectType: "scheduled_job_run", subjectId: f.runRef, action: "Investigate the failed step; the next scheduled run retries it",
      deepLink: { portal: "training_academy", route: `/training/compliance?run=${f.runRef}` }, requiredPermission: "training.wallet.manage", since: f.at, dueAt: null,
    });
  }
  for (const u of s.walletUnverified ?? []) {
    out.push({
      key: `wallet:${u.holdingRef}:verify`, tenantId: u.tenantId, category: "workforce", severity: "low",
      title: `${u.code} uploaded — verification required (employee ${u.userId})`, reason: "An uploaded certificate is not a verified credential and satisfies nothing until checked",
      subjectType: "wallet_holding", subjectId: u.holdingRef, action: "Verify against the document or issuer, or reject",
      deepLink: { portal: "training_academy", route: `/training/compliance?holding=${u.holdingRef}` }, requiredPermission: "training.wallet.verify", since: u.recordedAt, dueAt: null,
    });
  }
  for (const h of s.trainingHandoffs ?? []) {
    if (!["REQUESTED", "ADMIN_REVIEW", "DOCUMENT_UPLOADED_UNVERIFIED", "UNKNOWN"].includes(h.status)) continue;
    out.push({
      key: `handoff:${h.handoffRef}`, tenantId: h.tenantId, category: "workforce", severity: h.dueAt && h.dueAt.getTime() - now.getTime() < 14 * DAY ? "high" : "medium",
      title: `Training request ${h.code} — employee ${h.userId} (${h.status.replaceAll("_", " ").toLowerCase()})`, reason: "External training LeaseOS cannot issue; the office arranges it",
      subjectType: "training_handoff", subjectId: h.handoffRef, action: h.status === "DOCUMENT_UPLOADED_UNVERIFIED" ? "Verify the uploaded certificate" : "Select a provider and book",
      deepLink: { portal: "training_academy", route: `/training/requests/${h.handoffRef}` }, requiredPermission: "training.handoff.manage", since: h.requestedAt, dueAt: h.dueAt,
    });
  }

  for (const a of s.ungatedAssignments) {
    out.push({
      key: `ungated:${a.jobUnitId}`, category: "dispatch", severity: a.finding.includes("blocked") ? "high" : "medium",
      title: `Job ${a.jobId}, Unit ${a.unitId}: ${a.finding}`, reason: "Enforcement is advisory — this would have been refused if enforced",
      subjectType: "job", subjectId: a.jobId, action: "Evaluate readiness now; resolve or override what it names",
      deepLink: { portal: "dispatch_operations", route: `/jobs/${a.jobId}` }, requiredPermission: "dispatch.evaluate",
      since: a.createdAt, dueAt: null,
    });
  }

  return sortExceptions(dedupe(out));
}

function dedupe(xs: Exception[]): Exception[] {
  const seen = new Set<string>();
  return xs.filter(x => (seen.has(x.key) ? false : (seen.add(x.key), true)));
}

export function sortExceptions(xs: Exception[]): Exception[] {
  return [...xs].sort((a, b) =>
    SEVERITY_RANK[a.severity] - SEVERITY_RANK[b.severity] ||
    (a.dueAt?.getTime() ?? Infinity) - (b.dueAt?.getTime() ?? Infinity) ||
    (a.since?.getTime() ?? 0) - (b.since?.getTime() ?? 0)
  );
}

/* ------------------------------------------------------------------ */
/* Permission gate                                                      */
/* ------------------------------------------------------------------ */

/**
 * Only what the caller may act on. An exception with a permission the caller
 * does not hold is not "shown greyed out" — it is not shown. The centre is a
 * to-do list, not a window into other people's worries.
 */
export function visibleTo(args: { exceptions: readonly Exception[]; userId: number; grants: readonly RoleGrant[] }): Exception[] {
  const cache = new Map<Permission, boolean>();
  const may = (p: Permission) => {
    if (!cache.has(p)) cache.set(p, authorize({ userId: args.userId, grants: args.grants, permission: p }).allowed);
    return cache.get(p)!;
  };
  return args.exceptions.filter(x => may(x.requiredPermission));
}

/** 0172 — drop exceptions that name another organization's records. Untagged ones pass unchanged. */
export function forTenant(xs: readonly Exception[], tenantId: string): Exception[] {
  return xs.filter(x => x.tenantId === undefined || x.tenantId === tenantId);
}

export function summarize(xs: readonly Exception[]): { total: number; bySeverity: Record<ExceptionSeverity, number>; byCategory: Partial<Record<ExceptionCategory, number>>; headline: string } {
  const bySeverity: Record<ExceptionSeverity, number> = { critical: 0, high: 0, medium: 0, low: 0 };
  const byCategory: Partial<Record<ExceptionCategory, number>> = {};
  for (const x of xs) { bySeverity[x.severity]++; byCategory[x.category] = (byCategory[x.category] ?? 0) + 1; }
  const headline = xs.length === 0 ? "Nothing needs your attention" : bySeverity.critical > 0 ? `${bySeverity.critical} critical` : bySeverity.high > 0 ? `${bySeverity.high} high priority` : `${xs.length} item(s)`;
  return { total: xs.length, bySeverity, byCategory, headline };
}

/**
 * P8.2 — a policy configuration error is an exception, not a silent MANUAL.
 *
 * When two rows at the same scope disagree, the resolver refuses to pick one: a tie broken by date
 * or row order makes the effective mode depend on the database rather than on a decision. But
 * refusing is only half the job — a refusal nobody sees becomes a capability that quietly fails
 * closed forever, and "why is this always manual?" is a hard question to answer from behaviour.
 * So the conflict surfaces here, named, with the versions that disagree and the fix.
 */
export function automationPolicyExceptions(
  conflicts: readonly { capability: string; scope: string; scopeId: string | null; modes: readonly string[]; policyVersionIds: readonly string[] }[],
): Exception[] {
  return conflicts.map(c => ({
    key: `automation_policy_conflict:${c.capability}:${c.scope}:${c.scopeId ?? "-"}`,
    category: "ai" as const,
    // High, not critical: nothing unsafe is happening — the capability fails closed meanwhile —
    // but a configuration nobody can resolve will not fix itself.
    severity: "high" as const,
    title: `Automation policy conflict — ${c.capability}`,
    reason: `${c.policyVersionIds.length} policies at the same ${c.scope} scope${c.scopeId ? ` (${c.scopeId})` : ""} ask for different modes: ${c.modes.join(", ")}. The resolver will not choose between them, so ${c.capability} is not evaluated until one is superseded. Versions: ${c.policyVersionIds.join(", ")}.`,
    subjectType: "capability",
    subjectId: c.capability,
    action: `Supersede all but one of the ${c.scope} policies for ${c.capability}.`,
    deepLink: { portal: "office_administration", route: `/automation-policy?capability=${encodeURIComponent(c.capability)}` },
    requiredPermission: "automation.policy.manage" as Permission,
    since: null,
    dueAt: null,
  }));
}

/* ------------------------------------------------------------------ */
/* 0187 — tenancy of every source, stated rather than inferred         */
/* ------------------------------------------------------------------ */

/**
 * How each Exception Centre source is bounded to an organization. `loadExceptionSources(scope)` applies
 * the rule named here in the query itself; `exceptionSourceTenancy.test.ts` fails if a source is added
 * to `ExceptionSources` without an entry. Absence of an organization column is never read as "global":
 * a source is global only when it says so here, with the reason.
 */
export type SourceTenancy =
  | { kind: "org_scoped"; via: string }
  | { kind: "user_scoped"; via: string }
  | { kind: "global_reference"; reason: string };

export const EXCEPTION_SOURCE_TENANCY: Record<Exclude<keyof ExceptionSources, "now">, SourceTenancy> = {
  criticalDefects: { kind: "org_scoped", via: "maintenanceDefects.unitId → coreRecordOwnership(unit)" },
  roadsideOpen: { kind: "org_scoped", via: "roadsideServiceEvents.unitId → coreRecordOwnership(unit)" },
  vendorBills: { kind: "org_scoped", via: "vendorBills.financialEntityId → financialEntities.orgRef" },
  purchaseRequests: { kind: "org_scoped", via: "purchaseAuthorizations.financialEntityId → financialEntities.orgRef" },
  credentialsAwaitingVerification: { kind: "org_scoped", via: "complianceDocuments filtered by credentialOwner before projection" },
  credentialVerdicts: { kind: "org_scoped", via: "document histories for the scoped credential owners, evaluated by complianceRequirementValidity" },
  integrationHub: { kind: "org_scoped", via: "dead letters, connectors and conflicts filtered by the acting orgRef" },
  aiProposals: { kind: "org_scoped", via: "assistantProposals job → trip → unit ownership; none of those: single tenant only" },
  aiQuestions: { kind: "user_scoped", via: "assistantQuestions.askedToUserId is a member of the organization" },
  syncConflicts: { kind: "org_scoped", via: "syncConflicts.fieldDeviceId → fieldDevices.orgRef" },
  revokedDevicesWithQueue: { kind: "org_scoped", via: "fieldDevices.orgRef" },
  measurementDevices: { kind: "org_scoped", via: "measurementDevices.financialEntityId → financialEntities.orgRef" },
  openCalibrationSweeps: { kind: "org_scoped", via: "calibrationSweeps → measurementDevices.financialEntityId" },
  insurancePolicies: { kind: "org_scoped", via: "insurancePolicies.financialEntityId → financialEntities.orgRef" },
  carrierProfileReviews: { kind: "org_scoped", via: "carrierProfileReviews.financialEntityId → financialEntities.orgRef (before the limit)" },
  ungatedAssignments: { kind: "org_scoped", via: "jobUnits.jobId → jobs.orgRef" },
  statementsWithFindings: { kind: "org_scoped", via: "fuelStatements.financialEntityId → financialEntities.orgRef" },
  tanksOutOfTolerance: { kind: "org_scoped", via: "bulkFuelTanks.financialEntityId → financialEntities.orgRef" },
  periodsSoftClosed: { kind: "org_scoped", via: "periodCloses.financialEntityId → financialEntities.orgRef" },
  inspectorRequests: { kind: "user_scoped", via: "academyInspectorRequests.subjectUserId is a member of the organization" },
  securityIncidents: { kind: "org_scoped", via: "securityIncidents.orgRef" },
  facilityDirectory: { kind: "global_reference", reason: "the disposal-facility directory is shared regulatory reference data (AER/OGL licences); it names facilities, not any company's employees, jobs or money, and is gated by facility.directory.review" },
  walletRenewals: { kind: "org_scoped", via: "workerQualifications.tenantId; Academy certificates by the holder's membership" },
  walletUnverified: { kind: "org_scoped", via: "workerQualifications.tenantId" },
  trainingHandoffs: { kind: "org_scoped", via: "externalTrainingHandoffs.tenantId" },
  trainingSweepFailures: { kind: "org_scoped", via: "tenant feeds include only failures with an explicit matching tenant ID; tenantless aggregate diagnostics and scheduled-run history are platform-only" },
};
