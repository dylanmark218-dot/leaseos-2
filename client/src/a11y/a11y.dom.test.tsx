/**
 * P5.3 — the real axe WCAG A/AA rules against our real components, at three widths.
 * See axeHarness.ts for what a renderer-free environment can and cannot decide.
 */
import { cleanup, render } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { NEEDS_A_RENDERER, VIEWPORTS, describeRun, runAxe, setViewport } from "./axeHarness";
import { DisposalFinderView, type DisposalFinderViewProps } from "../pages/DisposalFinderView";
import { CommercialOfficeView, type CommercialOfficeViewProps } from "../pages/CommercialOfficeView";
import { MarketplaceView, type MarketplaceViewProps } from "../pages/MarketplaceView";
import { DispatchReadinessView, type DispatchReadinessViewProps } from "../dispatch/DispatchReadinessView";
import { DispatchJobDetailView, type DispatchJobDetailViewProps } from "../dispatch/DispatchJobDetailView";
import { FleetListView, type FleetListRow } from "../fleet/FleetListView";
import { FleetAssetDetailView, type Actions as FleetActions, type AssetDetail } from "../fleet/FleetAssetDetailView";
import { SourcedPanel } from "../showcase/SourcedPanel";
import { WidgetBoard } from "../widgets/WidgetBoard";
import { WidgetTileShell } from "../widgets/WidgetTileShell";
import { AddWidgetPicker } from "../widgets/AddWidgetPicker";
import { blocked, ok, unknown, type Provenance } from "../../../server/_core/widgetPayload";
import type { BoardTileView } from "../widgets/WidgetBoard";
import { listOfferable } from "../../../server/_core/widgetService";
import type { RoleActor } from "../../../server/_core/roleActor";
import { demonstration, fromQuery } from "../showcase/panelSource";
import { WorkCalendarView, type WorkCalendarViewProps } from "../pages/WorkCalendarView";
import { TrackingView } from "../tracking/TrackingView";
import { fixtureLoaded, fixtureStatus, fixtureTicket } from "../tracking/trackingFixtures";
import { ClientPortalView } from "../portal/client/ClientPortalView";
import { fixtureClient } from "../portal/client/clientFixtures";
import { SignInView } from "../session/SignInView";
import { WorkspaceChooserView } from "../session/WorkspaceChooserView";
import { AccessDeniedView } from "../session/AccessDeniedView";
import { PeopleAccessView, type PeopleAccessViewProps } from "../people/PeopleAccessView";
import { CustomersView, type CustomerProfile, type CustomersViewProps } from "../pages/CustomersView";
import { ContractView, type ContractDetail, type ContractViewProps } from "../pages/ContractView";
import { RateSheetView, type RateSheetDetail, type RateSheetViewProps } from "../pages/RateSheetView";
import { BillingDashboardView, type BillingDashboardViewProps, type Dashboard } from "../pages/BillingDashboardView";
import { BillingJobView, type BillingJobViewProps, type Workspace } from "../pages/BillingJobView";
import { InvoiceView, type InvoiceDetail, type InvoiceViewProps } from "../pages/InvoiceView";
import { ReceivablesView, type Receivables, type ReceivablesViewProps } from "../pages/ReceivablesView";
import { FileManagerView } from "../records/FileManagerView";
import { DriverWalletView } from "../wallet/DriverWalletView";
import { CredentialDetailView } from "../wallet/CredentialDetailView";
import { CredentialReviewView } from "../wallet/admin/CredentialReviewView";
import { EmployeePortfolioView } from "../wallet/admin/EmployeePortfolioView";
import { OperatorQualificationView } from "../dispatch/OperatorQualificationView";
import { AT as WALLET_AT, auditEvents, card as walletCard, history as walletHistory, notReady, operatorReadiness, portfolio as driverPortfolio, reviewProps, wallet as walletFixture } from "../test/walletFixtures";
import { counts as fileCounts, detail as fileDetail, fileManagerProps } from "../test/fileManagerFixtures";
import { BoardPanelView, type BoardPanelViewProps } from "../portal/panels/BoardPanelView";
import { presentOpenWork } from "../portal/boardModel";
import { HosLogbookView, type SchedulesOnRecord } from "../showcase/hos/HosLogbookView";
import { HOS_SCENARIOS, scenarioByKey, type HosScenarioKey } from "../showcase/hos/hosDemoLedger";
import { buildHosShowcase } from "../showcase/hos/hosShowcaseModel";
import { SourceProfilesView } from "../pages/SourceProfilesView";
import { sourceProfileProps } from "../test/sourceProfileFixtures";
import { DevDirectoryView } from "../devtools/DevDirectoryView";
import { devDirectoryProps, fixtureCoverage } from "../devtools/devDirectoryFixtures";
import { BackendCoverageView } from "../devtools/BackendCoverageView";
import { AgentGoalsPage } from "../desktop/AgentGoalsPage";
import type { HubTransport } from "../desktop/hubGoals";

/** Integration checkpoint 1 — the HOS showcase, on the real engine's answer for one demonstration scenario. */
const hos = (key: HosScenarioKey, schedules: SchedulesOnRecord = { kind: "loading" }) => (
  <HosLogbookView scenarios={HOS_SCENARIOS} selected={key} onSelect={() => {}} model={buildHosShowcase(scenarioByKey(key))} schedules={schedules} />
);

/** 0205/0206 — the Board, read in a cab: conversations with a queued message, and an open-work card. */
function board(o: Partial<BoardPanelViewProps> = {}): BoardPanelViewProps {
  const at = new Date("2026-10-20T14:00:00Z");
  const channels = [{ channelRef: "CH-D", type: "dispatch", name: "Dispatch — North", unacknowledged: 0 }, { channelRef: "CH-S", type: "safety", name: "Safety", unacknowledged: 1 }];
  return {
    online: false, durableQueue: false, tab: "dispatch", onTab: () => {},
    channels: { kind: "loaded", value: channels }, visibleChannels: channels.slice(0, 1), selectedChannel: "CH-D", onSelectChannel: () => {},
    messages: { kind: "loaded", value: [{ messageRef: "MSG-1", authorLabel: "User 7", mine: false, priority: "urgent", body: "Road closed at KM 42", deviceCreatedAt: at, serverReceivedAt: at, requiresAcknowledgement: true, acknowledgedByMe: false, pendingAcknowledgement: null }] },
    pendingMessages: [{ localId: "L-1", body: "Leaving the lease now", state: "queued", lastError: null, capturedAt: at }],
    onSend: () => {}, onAcknowledge: () => {},
    work: { kind: "loaded", value: [{ postRef: "OS-1", title: "Hydrovac operator", requiredRole: "driver", startsAt: new Date("2026-10-21T06:00:00Z"), place: "Hinton area", overtime: true, myResponse: "interested" }] },
    selectedPost: null, onSelectPost: () => {}, card: { kind: "none" }, myResponse: null, pendingResponse: null, onRespond: () => {},
    offerAnswer: { kind: "idle" }, onAnswerOffer: () => {}, queueSummary: { waiting: 1, refused: 0 }, onRetry: () => {},
    ...o,
  };
}
const boardCard = presentOpenWork(
  { postRef: "OS-1", title: "Hydrovac operator", status: "open", requiredRole: "driver", requiredQualifications: ["H2S", "First Aid"], requiredEquipmentClass: "hydrovac",
    location: "Hinton area", regionCode: "HINTON", startsAt: new Date("2026-10-21T06:00:00Z"), endsAt: new Date("2026-10-21T18:00:00Z"), estimatedHours: 12, overtime: true, priority: "callout" },
  { verdict: "unknown", reasons: [{ code: "qualification_unknown", detail: "No First Aid on record — unknown is not satisfied" }], availability: "available", interestExpressed: true, readinessNotEvaluated: ["route restrictions"] },
  { offerRef: "OFF-1", status: "offered", expiresAt: null },
);
import { AnalyticsDashboardView, type AnalyticsDashboardViewProps, type MetricAnswer } from "../analytics/AnalyticsDashboardView";
import { RenewalQueuePanel, SourceReviewPanel, SystemExceptionsPanel, VerificationQueuePanel } from "../pages/ComplianceOperationsView";
import { renewalRows, sourceRows, sweepRuns, verificationItems } from "../pages/complianceOpsFixtures";
import { CompliancePanel, PathwayPanel, StudyCentrePanel, TutorPanel, WalletPanel, type StudyCourse, type WalletData } from "../pages/TrainingWalletView";

afterEach(cleanup);

/* 0172 — training wallet / study centre fixtures. */
const a11yWallet: WalletData = {
  disclaimer: "Studied, demonstrated, held, expiring and arranged are five different answers.",
  studied: [{ ref: "A1", courseCode: "CLASS3", title: "Class 3 Preparation", status: "in_progress", note: "Study/preparation only — not a licence" }],
  demonstrated: [{ evaluationRef: "E1", competencyCode: "VAC-UNIT", status: "competent", observedAt: "2026-09-01" }],
  credentials: [
    { holdingRef: "H1", code: "H2S_ALIVE", displayName: "H2S Alive", issuer: "Provider", issuingJurisdiction: "CA", certificateNumber: "1", issuedAt: "2024-01-01", expiresAt: "2027-01-01", endorsements: [], restrictions: [], verificationState: "verified", verifiedAt: "2024-01-02", boundary: "external_provider", lifecycle: "actual_expiry", current: true, supersededByHoldingRef: null },
    { holdingRef: "H2", code: "DRIVER_LICENCE_CLASS_1", displayName: "Alberta Class 1", issuer: null, issuingJurisdiction: "CA-AB", certificateNumber: null, issuedAt: "2025-01-01", expiresAt: "2030-01-01", endorsements: ["Q"], restrictions: ["PROVINCIAL_RESTRICTION"], verificationState: "unverified", verifiedAt: null, boundary: "regulator_issued", lifecycle: "actual_expiry", current: false, supersededByHoldingRef: null },
  ],
  expiring: [{ code: "H2S_ALIVE", basis: "actual_expiry", legalExpiry: "2027-01-01", employerReviewAt: null, labels: ["Certificate expires 2027-01-01"], held: true, heldReason: "", canRequestTraining: true }],
  arranged: [{ handoffRef: "HO-1", code: "FIRST_AID", status: "BOOKED", worker: { label: "Booked", step: 3 }, appointmentAt: null, bookingReference: "BK", requestedAt: "2026-09-01" }],
};
const a11yCourse: StudyCourse = { courseCode: "AIRBRAKE-Q", title: "Air Brake Q Preparation", jurisdiction: "CA-AB", track: "commercial_driver", boundaryNotice: "Completion never creates a Q endorsement.", currentVersion: { ref: "AIRBRAKE-Q:2", number: 2 }, moduleCount: 5, bankSize: 25, mockQuestionCount: 25, enrolment: { assignmentRef: "ASG", status: "in_progress", onCurrentVersion: true, resumeModule: null }, sources: [{ sourceRef: "S", title: "Commercial Driver's Guide", edition: "Spring 2025", url: "https://open.alberta.ca/publications/commercial-drivers-guide", reviewStatus: "unreviewed" }] };
const a11yAttempt = { attemptRef: "ATT", kind: "PRACTICE" as const, notice: "Original practice questions.", questions: [{ questionCode: "Q1", domain: "supply", prompt: "What does the governor do?", options: ["Controls cut-in and cut-out", "Releases springs", "Warns", "Meters air"], sourceSection: "Ch. 3" }] };
const noop = () => {};

/** Analytics Checkpoint C — one tile per state a reader can meet, and the drill-down open. */
const ANALYTICS_NOW = new Date("2026-09-24T15:00:00Z");
const metricAnswer = (o: Partial<MetricAnswer> = {}): MetricAnswer => ({
  metricId: "maintenance.defects.open", value: 2, determination: "computed", unknowns: [], basis: 2,
  breakdown: { critical: 1, advisory: 1 }, range: null, computedAt: new Date(ANALYTICS_NOW.getTime() - 30_000), freshnessSeconds: 120, ...o,
});
const analyticsProps = (o: Partial<AnalyticsDashboardViewProps> = {}): AnalyticsDashboardViewProps => ({
  mode: "organization", onMode: () => {}, failure: null, loading: false, hiddenCount: 2, emptyReason: null,
  scope: { derivedFrom: "membership" }, range: "today", onRange: () => {}, zone: "America/Edmonton", now: ANALYTICS_NOW,
  onRefresh: () => {}, refreshing: false, drill: null, onDrill: () => {},
  cards: [
    { id: "maintenance.defects.open", name: "Open defects", family: "maintenance", description: "Defects not yet resolved.", formula: "Count of open defects.", unit: "count", unavailable: null, state: { kind: "loaded", answer: metricAnswer() } },
    { id: "ops.trips.completed", name: "Trips completed", family: "operations", description: "Trips completed in the range.", formula: "Count of completed trips.", unit: "count", unavailable: null,
      state: { kind: "failed", message: "network unreachable", last: metricAnswer({ metricId: "ops.trips.completed", value: 4, determination: "partial", breakdown: null, unknowns: [{ reason: "Trips marked complete with no completedAt", count: 1 }], range: { from: new Date("2026-09-24T06:00:00Z"), to: new Date("2026-09-25T06:00:00Z") } }) } },
    { id: "maintenance.work_orders.overdue", name: "Overdue work orders", family: "maintenance", description: "Work orders past due.", formula: "Not computed.", unit: "count", unavailable: { determination: "not_derivable", reason: "Work orders carry no due date" }, state: { kind: "loading" } },
  ],
  ...o,
});

const finder = (): DisposalFinderViewProps => ({
  lsd: "07-18-053-18 W5M", onLsdChange: () => {}, wasteCode: "", onWasteCodeChange: () => {}, wasteCodes: ["produced_water"], onFind: () => {}, finding: false,
  result: { outcome: "located", origin: { latitude: 53.5, longitude: -116.6, basis: "theoretical", descriptor: "07-18-053-18 W5M", note: "theoretical centroid" }, facilities: [{ facilityKey: "a", name: "Edson TRD", municipality: "Edson", province: "AB", facilityType: "trd", distanceKm: 1.4, coordinatePrecision: "approximate_site", routable: false, phone: "780-723-1912", dispatchPhone: null, afterHoursPhone: null, websiteUrl: null, commercialAccess: "commercial_preapproval_required", lifecycle: "operating", legalLocation: "07-18-053-18 W5M" }], note: "call ahead" },
  selectedKey: "a", onSelect: () => {},
  view: { facility: { name: "Edson TRD", coordinatePrecision: "approximate_site", routable: false, commercialAccess: "commercial_preapproval_required", lifecycle: "operating", legalLocation: "07-18-053-18 W5M", physicalAddress: null, regulatorRef: "WM 078", preapprovalRequired: null, manifestRequired: null, normAccepted: null, sourAccepted: null, twentyFourHourCallout: null }, contact: { phone: "780-723-1912", dispatchPhone: null, afterHoursPhone: null, email: null, websiteUrl: null, gateInstructions: null }, links: { call: "tel:7807231912", googleDirections: null, appleDirections: null, website: null }, warnings: ["Coordinates are not a verified entrance"], hoursToday: { state: "unknown", note: "No hours on file" }, currentWait: { state: "unknown", note: "No wait report" }, callAhead: { state: "none_valid", note: "No valid call-ahead" }, accepts: [] },
  viewLoading: false, onCallAhead: () => {}, callAheadBusy: false, onWaitReport: () => {}, waitBusy: false,
});

const office = (tab: CommercialOfficeViewProps["tab"]): CommercialOfficeViewProps => ({
  tab, onTab: () => {}, orgQuery: "", onOrgQuery: () => {},
  organizations: [{ orgRef: "ORG-1", name: "Fixture Energy", status: "active", roles: [{ roleKey: "client", commercialNumber: "CLI-000001" }] }],
  roleTypes: [{ roleKey: "client", label: "Client" }], onCreateOrganization: () => {}, creating: false, onAssignRole: () => {},
  candidateType: "vendor", onCandidateType: () => {}, candidates: [{ recordType: "vendor", recordId: 7, capturedName: "Big Iron", orgRef: "ORG-2", organizationName: "Big Iron", evidence: "exact_name_match", applied: false }], unlinkedCount: 1, onLink: () => {},
  docFilter: { documentType: "", recordType: "", recordRef: "", includeSuperseded: false }, onDocFilter: () => {},
  documents: [{ documentRef: "DOC-1", documentType: "invoice", title: "Invoice", version: 1, status: "current", contentHash: "a".repeat(64), counterpartyOrgRef: null, issuedAt: null, retentionClass: null }],
  selectedDoc: null, onSelectDoc: () => {},
  statements: [{ statementRef: "FST-1", facilityOrgRef: "ORG-9", periodStart: "2026-08-01", periodEnd: "2026-08-31", lineCount: 3, matchedCount: 1, varianceCount: 1, unmatchedCount: 0, ambiguousCount: 1, status: "open", openLines: 2 }],
  selectedStatement: "FST-1", onSelectStatement: () => {},
  lines: [{ lineNo: 2, facilityTicketNumber: null, matchOutcome: "ambiguous", resolution: null, variances: null, candidateTicketIds: [11, 12], quantity: 8, amountCents: 120000 }],
  onResolveLine: () => {}, resolving: false,
  entityId: "7", onEntityId: () => {}, period: { from: "2026-09-01", to: "2026-09-30" }, onPeriod: () => {},
  arAging: { organizations: [{ orgRef: "ORG-1", label: "Fixture Energy", buckets: {}, totalOutstandingCents: 350000 }], unlinked: [] },
  apAging: { organizations: [], unlinked: [] },
  glReadiness: { state: "BLOCKED", blockers: [{ reason: "revenue:disposal has no GL account" }] },
  profitability: { dimension: "job", derivable: "yes", rows: [{ key: "JOB-1", label: "JOB-1", marginCents: 120000 }] },
  profitDimension: "job", onProfitDimension: () => {},
});

/**
 * The dispatcher's readiness panel. Two states, because a blocked panel and a failed one are
 * different screens: the blocked one is a list of reasons, the failed one is an alert with a
 * retry and no verdict at all.
 */
const readinessPanel = (
  state: DispatchReadinessViewProps["state"],
  capabilities: DispatchReadinessViewProps["capabilities"] = null,
  capabilityVerdict: DispatchReadinessViewProps["capabilityVerdict"] = null,
): DispatchReadinessViewProps => ({
  jobId: 41, subject: { operatorId: 7, unitId: 12, trailerId: null }, state,
  capabilities, capabilityVerdict, onRefresh: () => {}, refreshing: false,
});
/** The P8.1 picture as the server sends it, with all five states on one screen. */
const readinessCapabilities: DispatchReadinessViewProps["capabilities"] = [
  { capability: "mechanic release", status: "BLOCKED", detail: "Open critical defect on this unit" },
  { capability: "unit inspection", status: "PASS" },
  { capability: "operator qualification", status: "REVIEW", detail: "Medical review due in 9 days" },
  { capability: "enforcement orders", status: "UNKNOWN", detail: "Inspection result not established" },
  { capability: "route restrictions", status: "NOT_EVALUATED", reason: "not_applicable" },
];
const readinessBlocked: DispatchReadinessViewProps["state"] = {
  kind: "loaded",
  result: {
    verdict: "blocked",
    explanation: "Two conditions must be corrected before this unit can be dispatched.",
    blockers: [
      { code: "critical_defect", label: "Open critical defect on this unit", severity: "blocking", subject: "truck", overridable: false },
      { code: "route_unapproved", label: "Route approval outstanding", severity: "review", subject: "route", overridable: true, overrideAuthority: "dispatcher" },
    ],
    contributions: [{ engine: "enforcement", finding: "Enforcement: blocked — 1 active order(s)" }],
  },
};

/**
 * The dispatch detail screen: a posting with one filled slot and one nobody is on — the shape that
 * exercises both the controls and the states that say less. A required slot left open is the case
 * the screen could not represent before the canonical slot model, so it belongs in the a11y sweep.
 */
const jobDetail = (o: Partial<DispatchJobDetailViewProps> = {}): DispatchJobDetailViewProps => ({
  jobId: 41,
  job: { kind: "loaded", job: {
    id: 41, jobCode: "WH-2291", type: "water_haul", mode: "transport", customer: "Northgate Energy",
    location: "04-12-052-09W5", status: "dispatched", progress: 0, eta: "14:30",
    vehicleText: "the blue vac", driverText: "Dana",
  } },
  slots: {
    kind: "loaded",
    rows: [
      { roleId: 900, postingId: 60, roleCode: "PRIMARY_UNIT", roleLabel: "Primary unit",
        displayName: "Primary unit", required: true, status: "assigned",
        operatorId: 77, operatorName: "J. Mercer", unitId: 512, unitName: "HV-0031",
        trailerId: 640, trailerName: "TR-640",
        requiredEquipmentClass: "vac_truck", requiredTrailerClass: null, lastEventId: 4100 },
      { roleId: 901, postingId: 60, roleCode: "SUPPORT_UNIT", roleLabel: "Support unit",
        displayName: "Support unit", required: true, status: "open",
        operatorId: null, operatorName: null, unitId: null, unitName: null,
        trailerId: null, trailerName: null,
        requiredEquipmentClass: null, requiredTrailerClass: null, lastEventId: null },
    ],
    staffing: { state: "partially_staffed", filled: 1, requiredTotal: 2,
      unfilledRoles: ["Support unit"],
      message: "1 of 2 required roles filled. Outstanding: Support unit." },
    planningState: "partially_staffed",
    history: [
      { id: 4100, roleId: 900, eventType: "assignment_created",
        fromOperatorId: null, fromUnitId: null, toOperatorId: 77, toUnitId: 512,
        reason: null, actorUserId: 3, occurredAt: new Date("2026-09-21T13:00:00Z") },
    ],
  },
  namesResolved: true,
  operatorChoices: [{ id: 77, label: "J. Mercer" }, { id: 78, label: "R. Okonkwo" }],
  unitChoices: [{ id: 512, label: "HV-0031" }, { id: 513, label: "HV-0032" }],
  mutation: { kind: "idle" },
  canAssign: true,
  readiness: <DispatchReadinessView {...readinessPanel(readinessBlocked)} as="panel" />,
  onAssign: () => {}, onUnassign: () => {},
  onRefresh: () => {}, refreshing: false, ...o,
});

const A11Y_NOW = new Date("2026-09-12T14:00:00Z");
const a11yProv: Provenance = { source: "measured", verification: "verified", exact: true, observedAt: A11Y_NOW };
const a11yTiles: BoardTileView[] = [
  { instanceRef: "a", widgetKey: "myDay", title: "My Day", variant: "list", payload: ok({ rows: [{ id: "1", primary: "3 stops" }] }, a11yProv), position: 0, spanColumns: 2, spanRows: 1, variants: ["list"] } as never,
  { instanceRef: "b", widgetKey: "exceptions", title: "Exception Centre", variant: "kpi", payload: { state: "not_permitted", permission: "surface.exceptions.read" }, position: 1, spanColumns: 1, spanRows: 1, variants: ["kpi"] } as never,
  { instanceRef: "c", widgetKey: "unitReadiness", title: "Unit Readiness", variant: "status", payload: blocked([{ code: "X", detail: "Annual inspection expired 2026-08-14" }]), position: 2, spanColumns: 1, spanRows: 1, variants: ["status"] } as never,
  { instanceRef: "d", widgetKey: "search", title: "Search", variant: "form", payload: unknown("no verified axle limit loaded"), position: 3 } as never,
];
const A11Y_DRIVER: RoleActor = { roles: ["driver"], permissions: [] } as never;

const PERSON = {
  userId: 123, displayName: "Dylan Hutchings", membershipStatus: "active" as const, membershipType: "employee",
  roles: ["driver"], workspaces: ["field_workforce"], defaultWorkspace: "field_workforce",
  effectiveFrom: "2026-01-04T00:00:00Z", effectiveTo: null, live: true,
};
const peopleProps = (over: Partial<PeopleAccessViewProps> = {}): PeopleAccessViewProps => ({
  organizationName: "ABC Transport",
  people: [PERSON, { ...PERSON, userId: 456, displayName: "Former Person", membershipStatus: "ended" as const, roles: [], workspaces: [], live: false, effectiveTo: "2026-08-01T00:00:00Z" }],
  invitations: [
    { invitationRef: "INV-1", emailHint: "new@example.test", displayNameHint: "R. Cardinal", roles: ["driver"], view: "pending" as const, expiresAt: "2027-10-01T00:00:00Z", invitedAt: "2026-01-02T00:00:00Z" },
    { invitationRef: "INV-2", emailHint: "old@example.test", displayNameHint: null, roles: ["office"], view: "expired" as const, expiresAt: "2026-01-01T00:00:00Z", invitedAt: "2026-08-01T00:00:00Z" },
  ],
  needsResolution: [{ legacyGrantId: 88, userId: 123, displayName: "Dylan Hutchings", role: "mechanic", grantedAt: "2025-03-02T00:00:00Z" }],
  roleCatalogue: [
    { role: "driver", description: "Field jobs, trips and field paperwork.", workspaces: [{ key: "field_workforce", label: "Field Workforce" }] },
    { role: "mechanic", description: "Maintenance work and work orders.", workspaces: [{ key: "fleet_maintenance", label: "Fleet Maintenance" }] },
  ],
  ...over,
});

/* v23.31 — the commercial screens: customers, one contract, one rate sheet, in the states a person meets. */
const a11yHistory = [{ id: 1, eventType: "customer_created", fromStatus: null, toStatus: "active", reason: null, actorUserId: 3, actorRole: "office", occurredAt: "2026-06-01T12:00:00Z", changesJson: '{"name":{"from":null,"to":"Bighorn Energy"}}' }];
const a11yProfile = (o: Partial<CustomerProfile> = {}): CustomerProfile => ({
  accountRef: "CUST-1", customerNumber: "CN-2026-000007", name: "Bighorn Energy", legalName: "Bighorn Energy Ltd.", tradeName: null, customerType: "producer_operator", status: "active", holdReason: null, province: "AB", archivedAt: null, paymentTermsDays: 45,
  taxStatus: "taxable", gstNumber: "123456789RT0001", defaultCurrency: "CAD", creditLimitCents: 25_000_000, requiresPurchaseOrder: true, requiresAfe: false, requiredReferenceKinds: ["cost_centre"], billingFrequency: "per_job", notes: null,
  billingAddress: { line1: "1 Main St", city: "Calgary", province: "AB", postalCode: "T2P 1A1" }, physicalAddress: null, country: "CA", rowVersion: 2, archiveReason: null, createdAt: "2026-06-01", updatedAt: "2026-06-02",
  contacts: [{ contactRef: "CT-1", displayName: "Kyle", title: "Company man", company: "Consultants Inc", phone: "403-555-0100", mobile: null, email: null, status: "active", roles: [{ roleKey: "site_contact", isPrimary: true, status: "active" }] }],
  contracts: [{ contractRef: "CTR-1", contractNumber: "MSA-2026-014", title: "Master service agreement", status: "active", effectiveFrom: "2026-06-01", effectiveTo: null, version: 1 }],
  rateSheets: [{ rateSheetRef: "RSH-1", name: "2026 hydrovac", sheetNumber: "RSHT-2026-000001", status: "active", currentVersion: { versionRef: "RSV-1", version: 1, effectiveFrom: "2026-06-01", effectiveTo: null }, pending: 0 }],
  purchaseOrders: [{ poRef: "PO-1", poNumber: "PO-4471", afeNumber: null, authorizedCents: 5_000_000, validFrom: "2026-06-01", validTo: null, status: "open" }],
  jobs: [{ snapshotRef: "JCS-1", jobId: 42, capturedAt: "2026-06-15", contractRef: "CTR-1", rateSheetVersionRef: "RSV-1", poNumber: "PO-4471", job: { jobCode: "JOB-2026-000042", status: "dispatched", type: "Hydrovac", location: "LSD 4-12" } }],
  ...o,
});
const customers = (o: Partial<CustomersViewProps> = {}): CustomersViewProps => ({
  offline: false, filter: { q: "", status: "", customerType: "", includeArchived: false }, onFilter: () => {},
  list: { kind: "loaded", data: [{ accountRef: "CUST-1", customerNumber: "CN-2026-000007", name: "Bighorn Energy", legalName: null, customerType: "producer_operator", status: "active", holdReason: null, province: "AB", archivedAt: null, paymentTermsDays: 45 }] },
  selected: "CUST-1", onSelect: () => {}, profile: { kind: "loaded", data: a11yProfile() }, tab: "overview", onTab: () => {},
  history: { kind: "loaded", data: a11yHistory }, documents: { kind: "loaded", data: [] }, canWrite: true, canArchive: true,
  onCreate: () => {}, creating: false, financialEntityId: "12", onFinancialEntityId: () => {}, onHold: () => {}, onArchive: () => {}, onReactivate: () => {}, onContactCreate: () => {},
  onOpenContract: () => {}, onOpenRateSheet: () => {}, onOpenJob: () => {}, ...o,
});
const a11yContract = (o: Partial<ContractDetail> = {}): ContractDetail => ({
  contractRef: "CTR-1", contractNumber: "MSA-2026-014", title: "Master service agreement", contractType: "msa", status: "active", version: 1, effectiveFrom: "2026-06-01", effectiveTo: "2027-05-31", poRequirement: "required", requiredReferenceKinds: [], customerReferences: { msa: "MSA-2026-014" },
  paymentTermsDays: 30, billingInstructions: "Attach the signed ticket", notes: null, renewalKind: "manual", renewalNoticeDays: 60, usedOperationallyAt: "2026-06-15", rowVersion: 3,
  submittedByUserId: 3, submittedAt: "2026-06-01", approvedByUserId: 4, approvedAt: "2026-06-02", approvalNote: "signed copy in the vault", suspensionReason: null, terminationReason: null,
  customer: { accountRef: "CUST-1", name: "Bighorn Energy", customerNumber: "CN-2026-000007" }, terms: null,
  rateSheets: [{ rateSheetRef: "RSH-1", name: "2026 hydrovac", sheetNumber: "RSHT-2026-000001", status: "active" }], documents: [{ documentRef: "DOC-1", documentType: "msa", title: "Signed MSA", version: 1, status: "current", registeredAt: "2026-06-01" }],
  jobs: [{ snapshotRef: "JCS-1", jobId: 42, status: "current", capturedAt: "2026-06-15", job: { jobCode: "JOB-2026-000042", status: "dispatched" } }], lineage: [], history: a11yHistory, renewal: { state: "in_term", daysRemaining: 240, noticeDue: "2027-04-01" }, ...o,
});
const contractProps = (o: Partial<ContractViewProps> = {}): ContractViewProps => ({ offline: false, contract: { kind: "loaded", data: a11yContract() }, canWrite: true, canApprove: true, canGovern: true, busy: false, onSubmit: () => {}, onDecide: () => {}, onStatus: () => {}, onSupersede: () => {}, onOpenCustomer: () => {}, onOpenRateSheet: () => {}, onOpenContract: () => {}, onOpenJob: () => {}, ...o });
const a11ySheet = (o: Partial<RateSheetDetail> = {}): RateSheetDetail => ({
  rateSheetRef: "RSH-1", name: "2026 hydrovac", sheetNumber: "RSHT-2026-000001", currency: "CAD", status: "active", notes: null, confidential: true, currentVersion: "RSV-1",
  customer: { accountRef: "CUST-1", name: "Bighorn Energy", customerNumber: "CN-2026-000007" }, contract: { contractRef: "CTR-1", contractNumber: "MSA-2026-014", title: "MSA", status: "active" },
  versions: [
    { versionRef: "RSV-2", version: 2, status: "draft", effectiveFrom: "2026-07-01", effectiveTo: null, contentHash: null, notes: null, submittedByUserId: null, approvedByUserId: null, approvedAt: null, rejectionReason: null, usedOperationallyAt: null, rowVersion: 1, jobs: [], lines: [{ definitionRef: "CHG-3", lineNo: 1, serviceCode: "hydrovac_hour", lineKind: "hourly_equipment", label: "Hydrovac truck", pricingMethod: "per_unit", unit: "hour", measurementBasis: "any", conditionKey: null, applicability: [], approvalStatus: "proposed", version: 1, sourceClause: null, effectiveFrom: "2026-07-01", effectiveTo: null, rateMillis: 215_000, flatCents: null, basisPoints: null, multiplierMillis: null, minimumQuantityMillis: 4000, minimumChargeCents: null, billingIncrementMillis: 250, roundingMode: "nearest", currency: "CAD" }] },
    { versionRef: "RSV-1", version: 1, status: "approved", effectiveFrom: "2026-06-01", effectiveTo: null, contentHash: "a".repeat(64), notes: null, submittedByUserId: 3, approvedByUserId: 4, approvedAt: "2026-06-02", rejectionReason: null, usedOperationallyAt: "2026-06-15", rowVersion: 3, jobs: [{ snapshotRef: "JCS-1", jobId: 42, status: "current", capturedAt: "2026-06-15", job: { jobCode: "JOB-2026-000042" } }], lines: [
      { definitionRef: "CHG-1", lineNo: 1, serviceCode: "hydrovac_hour", lineKind: "hourly_equipment", label: "Hydrovac truck", pricingMethod: "per_unit", unit: "hour", measurementBasis: "any", conditionKey: null, applicability: [], approvalStatus: "approved", version: 1, sourceClause: "§4.1", effectiveFrom: "2026-06-01", effectiveTo: null, rateMillis: 185_000, flatCents: null, basisPoints: null, multiplierMillis: null, minimumQuantityMillis: 4000, minimumChargeCents: null, billingIncrementMillis: 250, roundingMode: "nearest", currency: "CAD" },
      { definitionRef: "CHG-2", lineNo: 2, serviceCode: "hydrovac_hour", lineKind: "night_shift", label: "Night shift", pricingMethod: "per_unit", unit: "hour", measurementBasis: "any", conditionKey: null, applicability: [{ kind: "shift", op: "eq", value: "night" }], approvalStatus: "approved", version: 1, sourceClause: null, effectiveFrom: "2026-06-01", effectiveTo: null, rateMillis: 215_000, flatCents: null, basisPoints: null, multiplierMillis: null, minimumQuantityMillis: null, minimumChargeCents: null, billingIncrementMillis: null, roundingMode: "nearest", currency: "CAD" },
    ] },
  ],
  documents: [], history: a11yHistory, ...o,
});
const withheld = (): RateSheetDetail => { const s = a11ySheet({ confidential: false }); return { ...s, versions: s.versions.map(v => ({ ...v, lines: v.lines.map(({ rateMillis: _r, flatCents: _f, basisPoints: _b, multiplierMillis: _m, minimumQuantityMillis: _q, minimumChargeCents: _c, billingIncrementMillis: _i, roundingMode: _o, currency: _cu, ...rest }) => rest) })) }; };
const sheetProps = (o: Partial<RateSheetViewProps> = {}): RateSheetViewProps => ({ offline: false, sheet: { kind: "loaded", data: a11ySheet() }, selectedVersion: null, onSelectVersion: () => {}, canPropose: true, canApprove: true, busy: false, onVersionCreate: () => {}, onLineAdd: () => {}, onLineRemove: () => {}, onSubmit: () => {}, onDecide: () => {}, onOpenCustomer: () => {}, onOpenContract: () => {}, onOpenJob: () => {}, ...o });

/* ---- 0242: the Fleet portfolio's screens ---- */
const fleetFilters = { status: null, lifecycle: null, assetClass: null, q: "" };
const fleetRow = (o: Partial<FleetListRow>): FleetListRow => ({
  unitId: 1, unitNumber: "27", assetClass: "power_unit", assetType: "hydrovac", make: "Kenworth", model: "T880", modelYear: 2021, plate: "ABC 123",
  lifecycleStatus: "active", status: "available", activeHolds: 0, openCriticalDefects: 0, assignedOperatorName: null, ...o,
});
const fleetRows: FleetListRow[] = [fleetRow({ unitId: 1, unitNumber: "A1" }), fleetRow({ unitId: 2, unitNumber: "B2", status: "out_of_service", activeHolds: 1, assignedOperatorName: "D. Reid" }), fleetRow({ unitId: 3, unitNumber: "C3", status: "indeterminate", assetClass: null, assetType: null })];
const fleetDetail: AssetDetail = {
  identity: { unitId: 7, unitNumber: "27", assetClass: "power_unit", assetType: "hydrovac", assetSubtype: null, vehicleType: "hydrovac", vin: "1XK", serialNumber: null, plate: "ABC 123", plateJurisdiction: "AB", make: "Kenworth", model: "T880", modelYear: 2021, manufacturer: null, ownershipType: "owned", acquiredAt: null, homeTerminal: "Red Deer", assignedBranchRef: null, assignedDivision: null, regulatoryClass: null, companyAssetNumber: null, notes: null },
  lifecycle: { status: "active", changedAt: null, reason: null, retiredAt: null },
  state: { status: "out_of_service", reasons: [{ code: "hold_safety", status: "out_of_service", category: "safety", label: "Steering box leaking", source: { table: "unitHolds", ref: "HOLD-1" }, since: "2026-09-25T00:00:00Z", liftedBy: "fleet.holdRelease" }], restrictions: ["Yard moves only"], since: "2026-09-25T00:00:00Z", notEvaluated: [{ domain: "documents_and_insurance", reason: "decided at dispatch" }] },
  driverNotice: "Out of service — do not operate: Steering box leaking",
  readiness: { verdict: "blocked", findings: [{ code: "unit_hold_safety", label: "Unit 27 — safety hold", severity: "blocking", subject: "truck", overrideClass: "NEVER_OVERRIDABLE" }], notEvaluated: [{ axis: "operator", reason: "no driver" }, { axis: "job", reason: "no job" }, { axis: "route", reason: "no route" }] },
  assignment: { operatorName: "D. Reid", jobCode: "JOB-1" },
  holds: [{ holdRef: "HOLD-1", holdType: "safety", dispatchEffect: "out_of_service", reason: "Steering box leaking", status: "active", placedAt: "2026-09-25T00:00:00Z", placedByRole: "safety", sourceKind: "manual" }],
  components: [{ componentRef: "CMP-1", direction: "attached", otherUnitId: 9, otherUnitNumber: "VAC-9", relationship: "mounted", removable: false, installedAt: "2026-09-01T00:00:00Z", removedAt: null, criticalDefectOpen: true }],
  meters: [{ meterType: "odometer_km", trust: "trusted", current: { value: 100500, recordedAt: "2026-09-04T00:00:00Z", source: "trip" } }],
  documents: [{ id: 1, docType: "cvip_certificate", title: "CVIP 2026", identifier: "C-1", issuedAt: null, expiresAt: "2027-01-01T00:00:00Z", verificationStatus: "verified", validity: "in_force" }],
  insurance: { status: "coverage_verified", reason: "Policy P-1 in force" },
  defects: [{ id: 3, title: "Blower bearing seized", severity: "critical", status: "open", reportedAt: "2026-09-20T00:00:00Z" }], workOrders: [], inspections: [],
  events: [{ eventRef: "FPE-1", eventType: "hold_placed", subjectType: "hold", subjectRef: "HOLD-1", detail: "safety (manual): Steering box leaking", actorUserId: 5, actorRole: "safety", occurredAt: "2026-09-25T00:00:00Z" }],
};
const fleetActions = (o: Partial<FleetActions> = {}): FleetActions => ({ forbidden: {}, placeHold: () => {}, releaseHold: () => {}, setLifecycle: () => {}, detachComponent: () => {}, busy: null, lastError: null, ...o });
// v23.32 — billing, invoicing and receivables, in the states a person meets them.
const a11yDashboard = (): Dashboard => ({ asOf: "2026-10-01", counts: { needs_attention: 1, ready: 1, draft: 1, awaiting_approval: 0, issued: 1, overdue: 1, disputed: 0, paid: 0 }, buckets: {
  needs_attention: [{ jobId: 7, jobCode: "JOB-7", customer: "Bighorn Energy", state: "awaiting_signatures", holdActive: true, blockers: [{ code: "signature_missing", message: "Field ticket FT-1: Ticket is not signed" }], attention: 1, updatedAt: "2026-09-30" }],
  ready: [{ jobId: 8, jobCode: "JOB-8", customer: "Bighorn Energy", state: "ready", holdActive: false, blockers: [], attention: 0, updatedAt: "2026-09-30" }],
  draft: [{ invoiceNumber: "INV-2026-000004", origin: "billing_charges", status: "draft", customer: "Bighorn Energy", currency: "CAD", totalCents: 101_750, issuedAt: null, dueAt: null, createdAt: "2026-09-30", receivable: { outstandingCents: 101_750, arStatus: "open", daysOverdue: 0 } }],
  awaiting_approval: [], issued: [{ invoiceNumber: "INV-2026-000001", origin: "field_ticket", status: "sent", customer: "Acme", currency: "CAD", totalCents: 50_000, issuedAt: "2026-09-01", dueAt: "2026-10-31", createdAt: "2026-09-01", receivable: { outstandingCents: 20_000, arStatus: "partially_paid", daysOverdue: 0 } }],
  overdue: [{ invoiceNumber: "INV-2026-000002", origin: "billing_charges", status: "sent", customer: "Acme", currency: "CAD", totalCents: 74_000, issuedAt: "2026-08-01", dueAt: "2026-08-31", createdAt: "2026-08-01", receivable: { outstandingCents: 74_000, arStatus: "overdue", daysOverdue: 31 } }], disputed: [], paid: [],
} });
const dashboardProps = (o: Partial<BillingDashboardViewProps> = {}): BillingDashboardViewProps => ({ offline: false, dashboard: { kind: "loaded", data: a11yDashboard() }, bucket: "needs_attention", onBucket: () => {}, filter: { q: "", accountRef: "" }, onFilter: () => {}, onOpenJob: () => {}, onOpenInvoice: () => {}, onOpenReceivables: () => {}, ...o });
const a11yWorkspace = (o: Partial<Workspace> = {}): Workspace => ({
  job: { id: 7, jobCode: "JOB-7", status: "complete", customer: "Bighorn Energy", location: "LSD 4-12" },
  workspace: { workspaceRef: "BWS-1", state: "approved_for_invoicing", rowVersion: 4, holdActive: false, holdReason: null, reviewSubmittedByUserId: 11, reviewSubmittedAt: "2026-09-30", reviewDecidedByUserId: 12, reviewNote: "checked" },
  readiness: { ready: true, blockers: [], warnings: [{ code: "credit_hold", severity: "warning", message: "Bighorn is on hold — this invoice may be issued" }], suggestedState: "ready", billableCents: 120_250, remainingCents: 120_250 },
  commercial: { snapshotRef: "JCS-1", customer: "Bighorn Energy", billTo: "Bighorn Energy", contract: "MSA-1", rateSheetVersion: "RSV-1", currency: "CAD", paymentTermsDays: 30, purchaseOrder: "4500123" },
  charges: [
    { chargeRef: "CHG-1", status: "ready", sourceKind: "field_ticket_line", sourceRef: "FT-1#1", serviceCode: "hydrovac_hour", lineKind: "hourly_equipment", description: "Hydrovac excavation 5.5 h", quantityMillis: 5_500, unit: "hour", measurementSource: "clock", definitionRef: "RD-1", definitionVersion: 1, scopeLevel: "customer_rate_card", pricingMethod: "per_unit", rateMillis: 185_000, billableQuantityMillis: 5_500, pricedAmountCents: 101_750, amountCents: 101_750, currency: "CAD", pricingOutcome: "priced", formula: "billableQuantity(5.5 hour) × rate($185.000/hour)", reasons: ["Priced against snapshot JCS-1"], holdReason: null, billedQuantityMillis: 0, billedAmountCents: 0, remainingQuantityMillis: 5_500, remainingAmountCents: 101_750, overrideStatus: "none", overrideAmountCents: null, overrideReason: null, commercialSnapshotRef: "JCS-1", rateSheetVersionRef: "RSV-1", contractRef: "CON-1" },
    { chargeRef: "CHG-2", status: "held", sourceKind: "field_ticket_line", sourceRef: "FT-1#2", serviceCode: "steam_hour", lineKind: null, description: "Steam 2 h", quantityMillis: 2_000, unit: "hour", measurementSource: "clock", definitionRef: null, definitionVersion: null, scopeLevel: null, pricingMethod: null, rateMillis: null, billableQuantityMillis: null, pricedAmountCents: null, amountCents: null, currency: "CAD", pricingOutcome: "unknown_rate", formula: "none", reasons: ["No approved definition for steam_hour"], holdReason: "Pricing unknown rate", billedQuantityMillis: 0, billedAmountCents: 0, remainingQuantityMillis: 0, remainingAmountCents: 0, overrideStatus: "pending", overrideAmountCents: 18_500, overrideReason: "agreed by email", commercialSnapshotRef: "JCS-1", rateSheetVersionRef: "RSV-1", contractRef: "CON-1" },
  ],
  invoices: [{ invoiceNumber: "INV-2026-000004", status: "draft", totalCents: 101_750, currency: "CAD", createdAt: "2026-09-30" }],
  history: [{ id: 1, eventType: "review_approved", fromStatus: "under_review", toStatus: "approved_for_invoicing", reason: "checked", actorUserId: 12, actorRole: "management", occurredAt: "2026-09-30" }],
  ...o,
});
const jobProps = (o: Partial<BillingJobViewProps> = {}): BillingJobViewProps => ({ offline: false, workspace: { kind: "loaded", data: a11yWorkspace() }, busy: false, can: { prepare: true, review: true, approve: true, override: true, approveOverride: true, hold: true, draft: true }, onPrepare: () => {}, onRecalculate: () => {}, onSubmitReview: () => {}, onDecideReview: () => {}, onHold: () => {}, onOverrideRequest: () => {}, onOverrideDecide: () => {}, onManualDecide: () => {}, onDraft: () => {}, onOpenInvoice: () => {}, ...o });
const a11yInvoice = (status = "sent"): InvoiceDetail => ({
  invoice: { invoiceNumber: "INV-2026-000004", origin: "billing_charges", status, rowVersion: 3, customer: "Bighorn Energy", currency: "CAD", subtotalCents: 101_750, taxCents: 5_088, totalCents: 106_838, taxCode: "GST-CA-AB", taxRateBps: 500, taxJurisdiction: "CA-AB", purchaseOrder: "4500123", afeNumber: null, paymentTermsDays: 30, issuedAt: "2026-09-30", dueAt: "2026-10-30", submittedByUserId: 11, approvedByUserId: 12, voidReason: null },
  receivable: { originalCents: 106_838, paidCents: 50_000, creditedCents: 9_250, adjustedCents: 2_500, outstandingCents: 50_088, daysOverdue: 0, arStatus: "partially_paid", bucket: "current" },
  lines: [{ lineNo: 1, description: "Hydrovac excavation 5.5 h", quantityMillis: 5_500, unit: "hour", rateMillis: 185_000, amountCents: 101_750, taxCode: "GST-CA-AB", taxRateBps: 500, taxCents: 5_088, released: false, provenance: { chargeRef: "CHG-1", commercialSnapshotRef: "JCS-1" } }],
  jobs: [{ jobId: 7, jobCode: "JOB-7" }],
  allocations: [{ allocationRef: "ALC-1", amountCents: 50_000, allocatedAt: "2026-10-01", paymentRef: "PAY-1", method: "eft", reversed: false, reversesAllocationId: null, reason: null }],
  credits: [{ creditRef: "CR-2026-000001", amountCents: 9_250, status: "approved", reason: "Half an hour of standby", requestedByUserId: 11 }],
  adjustments: [{ adjustmentRef: "ADJ-1", amountCents: 2_500, status: "requested", reasonCode: "late_fee", reason: "Per terms", requestedByUserId: 11 }],
  disputes: [{ caseNumber: "DSC-1", status: "raised", disputedAmountCents: 18_500, reasonStated: "One hour contested", invoiceLineRef: "INV-2026-000004#1", raisedAt: "2026-10-01" }],
  snapshot: { payloadHash: "a".repeat(64), capturedAt: "2026-09-30" },
  supportingDocuments: { fieldTickets: [{ ticketNumber: "FT-1", status: "closed", signatureStatus: "accepted" }], ticketDocuments: [], disposalTickets: [], commercialSnapshots: [{ snapshotRef: "JCS-1", payloadHash: "b".repeat(64) }] },
  history: [], export: { status: "failed", externalId: null, lastError: "QBO timeout", attempts: 1 },
});
const invoiceProps = (o: Partial<InvoiceViewProps> = {}): InvoiceViewProps => ({ offline: false, invoice: { kind: "loaded", data: a11yInvoice() }, busy: false, onAction: () => {}, onOpenJob: () => {}, ...o });
const a11yReceivables = (): Receivables => ({ asOf: "2026-10-01", totals: { current: 50_088, d1_30: 74_000, d31_60: 0, d61_90: 0, d90_plus: 0, disputed: 0, total: 124_088 }, unappliedCents: 48_250,
  invoices: [{ invoiceNumber: "INV-2026-000002", customer: "Acme", currency: "CAD", totalCents: 74_000, dueAt: "2026-09-01", status: "sent", receivable: { outstandingCents: 74_000, daysOverdue: 30, arStatus: "overdue", bucket: "d1_30" } }],
  unapplied: [{ paymentRef: "PAY-1", customer: "Bighorn Energy", receivedAt: "2026-10-01", amountCents: 150_000, currency: "CAD", method: "eft", reference: "EFT 7781", unappliedCents: 48_250 }] });
const receivablesProps = (o: Partial<ReceivablesViewProps> = {}): ReceivablesViewProps => ({ offline: false, receivables: { kind: "loaded", data: a11yReceivables() }, balance: { kind: "loaded", data: { account: { accountRef: "CUST-1", name: "Bighorn Energy", status: "on_hold", currency: "CAD", paymentTermsDays: 30 }, outstandingCents: 124_088, overdueCents: 74_000, unappliedCents: 48_250, netOwingCents: 75_838, disputes: [], recentPayments: [{ paymentRef: "PAY-1", receivedAt: "2026-10-01", amountCents: 150_000, currency: "CAD", method: "eft", status: "partially_applied" }] } }, busy: false, can: { record: true, apply: true }, onRecord: () => {}, onAllocate: () => {}, onBalance: () => {}, onOpenInvoice: () => {}, ...o });

/** P10.5 — the Marketplace at every tab, as a bidder and as the client. */
const marketplace = (tab: MarketplaceViewProps["tab"], role: "bidder" | "client" = "bidder"): MarketplaceViewProps => {
  const posting = { postingRef: "MKT-1", title: "Produced water haul", workType: "FLUID_HAULING", operatingArea: "Fox Creek", pickupLocation: "Fox Creek, AB", destination: "Disposal XYZ", unitsRequired: 4, equipmentType: "Tri-drive vac", requestedStart: "2026-10-24T07:00:00Z", biddingClosesAt: "2026-10-22T18:00:00Z", state: (role === "client" ? "bidding_closed" : "bidding") as "bidding" | "bidding_closed", visibility: "sealed" as const, distribution: "invite_only" as const, biddingWindow: { open: true as const, closesAt: "2026-10-22T18:00:00Z", remainingMs: 3_600_000 }, isClient: role === "client", version: 1, clientOrgRef: "ORG-CLIENT" };
  const readiness = { verdict: "blocked" as const, dependencyFingerprint: "MR-" + "a".repeat(64), checks: [{ check: "organization", result: "PASS" as const, blocking: false, detail: "Active." }, { check: "insurance", result: "BLOCK" as const, blocking: true, detail: "Policy limit below the minimum." }, { check: "equipment", result: "WARN" as const, blocking: false, detail: "3 of 4." }, { check: "worker_qualifications", result: "UNKNOWN" as const, blocking: true, detail: "No linked worker." }], notEvaluated: [{ capability: "hos", decidedBy: "dispatch gate at assignment" }] };
  const myBid = { bidRef: "BID-1", posting: { postingRef: "MKT-1", title: "Produced water haul", state: "bidding" as const }, state: "draft" as const, version: 1, revisions: [{ revisionNumber: 1, submittedAt: "2026-10-01T12:00:00Z", summary: "CA$21,000.00 fixed", comparableTotalCents: 2_100_000, readinessVerdict: "submittable" }], currentReadiness: readiness, readinessChangedSinceSubmission: true };
  return {
    tab, onTab: () => {}, busy: false,
    postings: [posting, { ...posting, postingRef: "MKT-2", title: "Gravel haul", state: "awarded" as const, isClient: true }], selectedRef: "MKT-1", onSelect: () => {},
    detail: { ...posting, description: "600 m³ produced water.", requirements: { workerQualificationCodes: ["H2S_ALIVE", "TDG_ROAD"], organizationDocTypes: ["wcb_clearance"], tdgRequired: true, insurance: { coverageType: "general_liability", minimumLimitCents: 500_000_000, additionalInsuredRequired: false }, equipmentClasses: ["TRI_DRIVE_VAC"], jurisdiction: "CA-AB", clientSpecific: ["Site orientation"] }, liveBidCount: 2, openBidRange: null, award: role === "client" ? { awardRef: "AWD-1", contractorOrgRef: "ORG-PRAIRIE", state: "awarded", comparableTotalCents: 1_940_000, currency: "CAD", rationale: "Four units on the date." } : null, invitations: [] },
    clarifications: [{ clarificationRef: "CLQ-1", kind: "question" as const, status: (role === "client" ? "open" : "published") as "open" | "published", askerOrgRef: role === "client" ? "ORG-PRAIRIE" : null, question: "Is disposal included?", answer: role === "client" ? null : "Billed separately.", mine: false }, { clarificationRef: "CLQ-2", kind: "question" as const, status: "answered" as const, askerOrgRef: "ORG-ABC", question: "Tri-drive mandatory?", answer: "Yes.", mine: false }],
    onAsk: () => {}, onAnswer: () => {}, onPublishClarification: () => {}, onNotice: () => {},
    onPublish: () => {}, onOpenBidding: () => {}, onCloseBidding: () => {}, onCancel: () => {},
    clientBids: role === "client" ? [{ bidRef: "BID-A", bidderOrgRef: "ORG-PRAIRIE", state: "submitted" as const, revisionCount: 2, pricing: { visible: true as const, summary: "CA$19,400.00 fixed", comparableTotalCents: 1_940_000 }, submissionReadiness: { eligibility: "eligible" as const, checks: [{ check: "insurance", result: "PASS" as const }], blockerCount: 0, warningCount: 0 }, currentReadiness: { eligibility: "not_currently_eligible" as const, checks: [{ check: "insurance", result: "BLOCK" as const }], blockerCount: 1, warningCount: 0 }, readinessChangedSinceSubmission: true, unitsOffered: 4 }, { bidRef: "BID-B", bidderOrgRef: "ORG-ABC", state: "shortlisted" as const, revisionCount: 1, pricing: { visible: false as const, reason: "sealed" }, submissionReadiness: null, currentReadiness: { eligibility: "eligible_with_warnings" as const, checks: [{ check: "equipment", result: "WARN" as const }], blockerCount: 0, warningCount: 1 }, readinessChangedSinceSubmission: false, unitsOffered: 3 }] : [],
    onShortlist: () => {}, onAward: () => {}, onIssueContract: () => {}, onNewPosting: () => {},
    readiness: role === "bidder" ? readiness : null, myBidOnSelected: role === "bidder" ? myBid : null, onSaveDraft: () => {}, onSubmit: () => {}, onWithdraw: () => {},
    myBids: [myBid, { ...myBid, bidRef: "BID-9", state: "rejected" as const }],
    contracts: [{ contractRef: "CON-1", postingTitle: null, clientOrgRef: "ORG-CLIENT", contractorOrgRef: "ORG-ME", isClient: role === "client", isContractor: role === "bidder", state: "issued" as const, jobCode: "JOB-X", chainNumber: "JOB-X-C01", dispatchPostingNumber: null }, { contractRef: "CON-2", postingTitle: null, clientOrgRef: "ORG-CLIENT", contractorOrgRef: "ORG-ME", isClient: false, isContractor: true, state: "dispatched" as const, jobCode: "JOB-Y", chainNumber: "JOB-Y-C01", dispatchPostingNumber: "POST-1" }],
    onDispatch: () => {},
  };
};

/** The work calendar, the board and the reminders, one tab each. A projected entry and a redacted one are both on the calendar, because both are states a reader must be able to tell apart. */
const A11Y_TZ = "America/Edmonton";
const workProps = (tab: WorkCalendarViewProps["tab"]): WorkCalendarViewProps => ({
  tab, onTab: () => {}, timezone: A11Y_TZ, now: A11Y_NOW, online: true, dataUnavailable: false, offlineStatus: { dueNow: 1, pendingReplay: 0 },
  mode: "agenda", onMode: () => {}, from: A11Y_NOW, onShift: () => {}, view: "my", onView: () => {}, calendarLoading: false,
  agenda: [{ key: "2026-09-12", label: "Sat, Sep 12", entries: [
    { eventKey: "a", title: "Tailgate", detail: "Yard, 07:00", at: "2026-09-12T13:00:00Z", endsAt: null, allDay: false, layer: "compliance", severity: "informational", state: "confirmed", basis: "record", deepLink: "/calendarEvent/CAL-1", source: { sourceType: "calendarEvent", sourceRef: "CAL-1" }, time: "07:00" },
    { eventKey: "b", title: "Shift elapsed: about 45 min remaining", detail: "Projected from the clock", at: "2026-09-12T23:00:00Z", endsAt: null, allDay: false, layer: "compliance", severity: "due", state: "projected", basis: "projection", deepLink: "/hosDetermination/H-1", source: { sourceType: "hosDetermination", sourceRef: "H-1" }, time: "17:00" },
    { eventKey: "c", title: "Unavailable", detail: null, at: "2026-09-12T19:00:00Z", endsAt: "2026-09-12T21:00:00Z", allDay: false, layer: "personal", severity: "informational", state: "confirmed", basis: "record", deepLink: "/calendarEvent/CAL-2", source: { sourceType: "calendarEvent", sourceRef: "CAL-2" }, redacted: true, time: "13:00" },
  ] }],
  week: [], actionable: [], selectedEntry: null, onSelectEntry: () => {}, onCreateEvent: async () => {}, creatingEvent: false,
  lanes: [{ key: "todo", label: "To do", tasks: [{ taskRef: "TSK-1", kind: "company", status: "todo", assignmentState: "assigned", title: "Post-trip inspection, unit 147", priority: "high", dueAt: "2026-09-12T19:30:00Z", overdue: false, deepLink: "/work/tasks/TSK-1" }] }, { key: "in_progress", label: "In progress", tasks: [] }],
  taskDetail: { taskRef: "TSK-1", title: "Post-trip inspection, unit 147", description: null, status: "todo", kind: "company", priority: "high", dueLine: "Due in 6 h (13:30)", checklist: [{ itemRef: "TCI-1", label: "Brakes", done: false }], actions: ["accept", "decline"], dependencies: [], reminders: [] },
  onOpenTask: () => {}, onCloseTask: () => {}, onTaskAction: () => {}, actingTask: false, onCreateTask: async () => {}, creatingTask: false, onTickChecklist: () => {},
  reminders: [{ reminderRef: "RMD-1", title: "Bring respirator", level: "alarm", state: "fired", fireAt: "2026-09-12T12:00:00Z", requiresAcknowledgement: false, snoozeCount: 0, when: "Sat, Sep 12 06:00", actions: ["acknowledge", "snooze", "cancel"] }],
  onReminderAction: () => {}, actingReminder: false, onCreateReminder: async () => {}, creatingReminder: false,
});

function agentGoalsStore() {
  return { get: () => null, set: () => {}, remove: () => {} };
}

/** The desktop goals screen. The hub is mocked so the rules see the screen, not a network call. */
function agentGoalsTransport(state: "ready" | "down"): HubTransport {
  return async url => {
    if (state === "down") throw new TypeError("Failed to fetch");
    if (url.endsWith("/api/version")) {
      return { status: 200, text: JSON.stringify({ api_version: 1, goals: { list: "GET /api/goals" } }) };
    }
    return {
      status: 200,
      text: JSON.stringify({ goals: [{ id: "cd".repeat(16), goal: "Find the startup command", status: "running", summary: "Working", steps_used: 1, max_steps: 6 }] }),
    };
  };
}

const surfaces = [
  { name: "work — calendar", render: () => render(<WorkCalendarView {...workProps("calendar")} />) },
  { name: "work — tasks", render: () => render(<WorkCalendarView {...workProps("tasks")} />) },
  { name: "work — reminders", render: () => render(<WorkCalendarView {...workProps("reminders")} />) },
  { name: "customers — overview", render: () => render(<CustomersView {...customers()} />) },
  { name: "customers — contacts, with the add form", render: () => render(<CustomersView {...customers({ tab: "contacts" })} />) },
  { name: "customers — contracts and rate sheets", render: () => render(<CustomersView {...customers({ tab: "rate_sheets" })} />) },
  { name: "customers — jobs", render: () => render(<CustomersView {...customers({ tab: "jobs" })} />) },
  { name: "customers — billing settings and governance", render: () => render(<CustomersView {...customers({ tab: "billing" })} />) },
  { name: "customers — audit history", render: () => render(<CustomersView {...customers({ tab: "history" })} />) },
  { name: "customers — on hold, offline", render: () => render(<CustomersView {...customers({ offline: true, profile: { kind: "loaded", data: a11yProfile({ status: "on_hold", holdReason: "90 days overdue" }) } })} />) },
  { name: "customers — archived", render: () => render(<CustomersView {...customers({ tab: "billing", profile: { kind: "loaded", data: a11yProfile({ status: "inactive", archivedAt: "2026-08-01", archiveReason: "ceased trading" }) } })} />) },
  { name: "customers — empty list, nothing selected", render: () => render(<CustomersView {...customers({ selected: null, list: { kind: "empty", note: "No customer matches." } })} />) },
  { name: "customers — read refused", render: () => render(<CustomersView {...customers({ list: { kind: "unauthorized" }, profile: { kind: "unauthorized" } })} />) },
  { name: "customers — read failed", render: () => render(<CustomersView {...customers({ list: { kind: "failed", message: "Database unavailable" }, profile: { kind: "loading" } })} />) },
  { name: "source profiles — every standing, a reviewer with the forms", render: () => render(<SourceProfilesView {...sourceProfileProps()} />) },
  { name: "source profiles — read-only, verification not held", render: () => render(<SourceProfilesView {...sourceProfileProps({ canWrite: false, canVerify: false })} />) },
  { name: "source profiles — empty list, nothing selected, offline", render: () => render(<SourceProfilesView {...sourceProfileProps({ offline: true, selected: null, list: { kind: "empty", note: "No source is recorded yet." } })} />) },
  { name: "source profiles — read refused", render: () => render(<SourceProfilesView {...sourceProfileProps({ list: { kind: "unauthorized" }, profile: { kind: "unauthorized" }, canWrite: false })} />) },
  { name: "source profiles — a writer who cannot read the customer list, a truncated list", render: () => render(<SourceProfilesView {...sourceProfileProps({ canChooseCustomer: false, customers: [], truncated: true })} />) },
  { name: "contract — active, frozen by a job", render: () => render(<ContractView {...contractProps()} />) },
  { name: "contract — awaiting approval", render: () => render(<ContractView {...contractProps({ contract: { kind: "loaded", data: a11yContract({ status: "pending_approval", usedOperationallyAt: null, approvedAt: null, approvedByUserId: null, documents: [], jobs: [], rateSheets: [] }) } })} />) },
  { name: "contract — suspended", render: () => render(<ContractView {...contractProps({ contract: { kind: "loaded", data: a11yContract({ status: "suspended", suspensionReason: "insurance lapsed" }) } })} />) },
  { name: "contract — read failed", render: () => render(<ContractView {...contractProps({ contract: { kind: "failed", message: "Database unavailable" } })} />) },
  { name: "rate sheet — a draft version with the line form", render: () => render(<RateSheetView {...sheetProps({ selectedVersion: "RSV-2" })} />) },
  { name: "rate sheet — the approved version, frozen by a job", render: () => render(<RateSheetView {...sheetProps({ selectedVersion: "RSV-1" })} />) },
  { name: "rate sheet — prices withheld", render: () => render(<RateSheetView {...sheetProps({ sheet: { kind: "loaded", data: withheld() }, canPropose: false, canApprove: false })} />) },
  { name: "rate sheet — loading, offline", render: () => render(<RateSheetView {...sheetProps({ offline: true, sheet: { kind: "loading" } })} />) },
  { name: "billing dashboard — needs attention", render: () => render(<BillingDashboardView {...dashboardProps()} />) },
  { name: "billing dashboard — overdue", render: () => render(<BillingDashboardView {...dashboardProps({ bucket: "overdue" })} />) },
  { name: "billing dashboard — refused by the server", render: () => render(<BillingDashboardView {...dashboardProps({ dashboard: { kind: "unauthorized" } })} />) },
  { name: "billing job — approved, a held charge with a pending override", render: () => render(<BillingJobView {...jobProps()} />) },
  { name: "billing job — blocked, no basis, read-only", render: () => render(<BillingJobView {...jobProps({ workspace: { kind: "loaded", data: a11yWorkspace({ commercial: null, charges: [], invoices: [], workspace: null, readiness: { ready: false, blockers: [{ code: "commercial_snapshot_missing", severity: "blocker", message: "The job's commercial basis has not been snapshotted" }], warnings: [], suggestedState: "awaiting_commercial", billableCents: 0, remainingCents: 0 } }) }, can: { prepare: false, review: false, approve: false, override: false, approveOverride: false, hold: false, draft: false } })} />) },
  { name: "billing job — loading, offline", render: () => render(<BillingJobView {...jobProps({ offline: true, workspace: { kind: "loading" } })} />) },
  { name: "invoice — issued, part paid, credited, adjusted, disputed", render: () => render(<InvoiceView {...invoiceProps()} />) },
  { name: "invoice — in review", render: () => render(<InvoiceView {...invoiceProps({ invoice: { kind: "loaded", data: a11yInvoice("in_review") } })} />) },
  { name: "invoice — draft with undetermined tax", render: () => render(<InvoiceView {...invoiceProps({ invoice: { kind: "loaded", data: { ...a11yInvoice("draft"), invoice: { ...a11yInvoice("draft").invoice, taxCode: "UNDETERMINED", taxRateBps: 0 } } } })} />) },
  { name: "invoice — read failed", render: () => render(<InvoiceView {...invoiceProps({ invoice: { kind: "failed", message: "Invoice INV-9 not found" } })} />) },
  { name: "receivables — aging, unapplied cash, a balance on hold", render: () => render(<ReceivablesView {...receivablesProps()} />) },
  { name: "receivables — refused, no forms", render: () => render(<ReceivablesView {...receivablesProps({ receivables: { kind: "unauthorized" }, balance: null, can: { record: false, apply: false } })} />) },
  { name: "disposal finder", render: () => render(<DisposalFinderView {...finder()} />) },
  { name: "dispatch readiness — blocked", render: () => render(<DispatchReadinessView {...readinessPanel(readinessBlocked)} />) },
  { name: "dispatch readiness — query failed", render: () => render(<DispatchReadinessView {...readinessPanel({ kind: "failed", message: "Database unavailable" })} />) },
  { name: "dispatch readiness — capability picture", render: () => render(<DispatchReadinessView {...readinessPanel(readinessBlocked, readinessCapabilities, { status: "BLOCKED", explanation: "1 capability blocked; 1 was not evaluated.", missingRequired: [] })} />) },
  { name: "dispatch readiness — scheduling strip", render: () => render(<DispatchReadinessView {...readinessPanel(readinessBlocked)} scheduling={{ kind: "loaded", assessment: { verdict: "NOT_FEASIBLE", summary: "Dylan and Unit 147 are available from 06:00Z, but the remaining hours of service mean the projected job cannot finish before the duty window ends at 10:00Z.", availableFrom: "2026-09-12T06:00:00Z", dutyWindowEndsAt: "2026-09-12T10:00:00Z", window: { from: "2026-09-12T06:00:00Z", to: "2026-09-12T18:00:00Z" }, basis: "window as asked", findings: [{ engine: "calendar", state: "ok", line: "Rostered and free from 06:00Z.", ref: null, deepLink: null }, { engine: "hos", state: "block", line: "The remaining hours of service mean the projected job cannot finish before the duty window ends.", ref: "hos.status:7@2026-09-12T06:00:00.000Z", deepLink: "/hos-verification" }] } }} />) },
  { name: "dispatch readiness — scheduling failed", render: () => render(<DispatchReadinessView {...readinessPanel(readinessBlocked)} scheduling={{ kind: "failed", message: "Requires work.scheduling" }} />) },
  { name: "dispatch detail — a filled slot and an open one", render: () => render(<DispatchJobDetailView {...jobDetail()} />) },
  // 0242 — the Fleet portfolio: the list in three states, the detail with a held unit and a refused control.
  { name: "fleet list — held, unestablished and operational units", render: () => render(<FleetListView state={{ kind: "loaded", rows: fleetRows, total: 3, cap: 100 }} filters={fleetFilters} onFilter={() => {}} onOpen={() => {}} />) },
  { name: "fleet list — empty answer", render: () => render(<FleetListView state={{ kind: "loaded", rows: [], total: 0, cap: 100 }} filters={fleetFilters} onFilter={() => {}} onOpen={() => {}} />) },
  { name: "fleet list — read failed", render: () => render(<FleetListView state={{ kind: "failed", message: "Database unavailable" }} filters={fleetFilters} onFilter={() => {}} onOpen={() => {}} />) },
  { name: "fleet asset — out of service, controls offered", render: () => render(<FleetAssetDetailView state={{ kind: "loaded", detail: fleetDetail }} actions={fleetActions()} />) },
  { name: "fleet asset — a refused control, with the reason", render: () => render(<FleetAssetDetailView state={{ kind: "loaded", detail: fleetDetail }} actions={fleetActions({ forbidden: { placeHold: "FORBIDDEN: fleet.hold.place", setLifecycle: "FORBIDDEN: fleet.lifecycle.set" }, lastError: "Hold HOLD-1 was released by someone else a moment ago" })} />) },
  { name: "fleet asset — equipment tab", render: () => render(<FleetAssetDetailView state={{ kind: "loaded", detail: fleetDetail }} actions={fleetActions()} initialTab="Equipment" />) },
  { name: "fleet asset — read failed", render: () => render(<FleetAssetDetailView state={{ kind: "failed", message: "Unit 99 not found" }} actions={fleetActions()} />) },
  { name: "dispatch detail — job with no posting", render: () => render(<DispatchJobDetailView {...jobDetail({ slots: { kind: "no_posting" } })} />) },
  // A refused write is an alert a screen reader must reach; it is the state most likely to be
  // styled into a corner and never announced.
  { name: "dispatch detail — a refused write", render: () => render(<DispatchJobDetailView {...jobDetail({ mutation: { kind: "conflict", roleId: 900, message: "This slot changed since you loaded it." } })} />) },
  { name: "dispatch detail — read-only dispatcher", render: () => render(<DispatchJobDetailView {...jobDetail({ canAssign: false })} />) },
  { name: "dispatch detail — job outside the readable window", render: () => render(<DispatchJobDetailView {...jobDetail({ job: { kind: "outside_window" } })} />) },
  { name: "commercial office — organizations", render: () => render(<CommercialOfficeView {...office("organizations")} />) },
  { name: "commercial office — documents", render: () => render(<CommercialOfficeView {...office("documents")} />) },
  { name: "commercial office — disposal", render: () => render(<CommercialOfficeView {...office("disposal")} />) },
  { name: "commercial office — month close", render: () => render(<CommercialOfficeView {...office("month_close")} />) },
  { name: "marketplace — board as a bidder", render: () => render(<MarketplaceView {...marketplace("board")} />) },
  { name: "marketplace — board as the client", render: () => render(<MarketplaceView {...marketplace("board", "client")} />) },
  { name: "marketplace — my bids", render: () => render(<MarketplaceView {...marketplace("bids")} />) },
  { name: "marketplace — invitations", render: () => render(<MarketplaceView {...marketplace("invitations")} />) },
  { name: "marketplace — awards", render: () => render(<MarketplaceView {...marketplace("awards")} />) },
  { name: "marketplace — contracts", render: () => render(<MarketplaceView {...marketplace("contracts")} />) },
  { name: "marketplace — completed", render: () => render(<MarketplaceView {...marketplace("completed")} />) },
  { name: "showcase panel — records", render: () => render(<SourcedPanel title="Saved decisions" source={fromQuery("x.list", [{ id: 1 }])}><p>body</p></SourcedPanel>) },
  { name: "widget board", render: () => render(<WidgetBoard name="Yard mornings" seeded={false} deviceClass="desktop" tiles={a11yTiles} />) },
  { name: "widget tile — blocked", render: () => render(<WidgetTileShell title="Unit Readiness" variant="status" payload={blocked([{ code: "A", detail: "Annual inspection expired" }])} />) },
  { name: "widget tile — unknown", render: () => render(<WidgetTileShell title="Hours Remaining" variant="kpi" payload={unknown("no verified duty record loaded")} />) },
  { name: "add-widget picker", render: () => render(<AddWidgetPicker offers={listOfferable(A11Y_DRIVER)} alreadyAdded={[]} onAdd={() => {}} />) },
  { name: "showcase panel — demonstration", render: () => render(<SourcedPanel title="Route alternatives" source={demonstration("no routing engine result is read on this page")}><p>body</p></SourcedPanel>) },
  // 0245 — the customer's tracking page, read on a phone at a lease and on a desktop in an office.
  // The stale-position and refused states are run separately: the alert and the emphasis only exist there.
  { name: "tracking — job in progress", render: () => render(<TrackingView state={fixtureLoaded()} />) },
  { name: "tracking — stale position, live ended", render: () => render(<TrackingView state={fixtureLoaded({ status: fixtureStatus({ live: { available: false, reason: "live tracking ended 24 h after completion", until: null }, location: { mode: "live", position: { latitude: 53.12, longitude: -116.65, precision: "approximate" }, recordedAt: null, ageMinutes: 60, stale: true, note: "stale" } }) })} />) },
  { name: "tracking — finalized and invoiced ticket", render: () => render(<TrackingView state={fixtureLoaded({ tickets: [fixtureTicket({ status: "INVOICED", finalized: { totalCents: 101_750, at: "2026-09-24T14:00:00Z", label: "Finalized ticket total, before taxes" }, invoiced: { invoiceNumber: "INV-2026-000009", status: "sent", subtotalCents: 101_750, taxCents: 5_088, totalCents: 106_838 }, actions: { acknowledge: false, approve: false, dispute: false, comment: false, sign: false } })] })} />) },
  { name: "tracking — nothing released, no loads", render: () => render(<TrackingView state={fixtureLoaded({ loads: { total: 0, completed: 0, active: 0, items: [] }, documents: [], tickets: null })} />) },
  { name: "tracking — refused", render: () => render(<TrackingView state={{ kind: "refused", message: "This tracking link has been revoked" }} />) },
  { name: "tracking — loading", render: () => render(<TrackingView state={{ kind: "loading" }} />) },
  { name: "tracking — download failed", render: () => render(<TrackingView state={fixtureLoaded()} error="Stored document does not match its recorded hash — not served" />) },
  // 0245 — the client services portal, every section: read in a field office and on a phone at a lease.
  { name: "client portal — dashboard", render: () => render(<ClientPortalView {...fixtureClient()} />) },
  { name: "client portal — active jobs", render: () => render(<ClientPortalView {...fixtureClient({ section: "active" })} />) },
  { name: "client portal — job tracking", render: () => render(<ClientPortalView {...fixtureClient({ section: "tracking" })} />) },
  { name: "client portal — loads", render: () => render(<ClientPortalView {...fixtureClient({ section: "loads" })} />) },
  { name: "client portal — documents", render: () => render(<ClientPortalView {...fixtureClient({ section: "documents" })} />) },
  { name: "client portal — invoices", render: () => render(<ClientPortalView {...fixtureClient({ section: "invoices" })} />) },
  { name: "client portal — open billing", render: () => render(<ClientPortalView {...fixtureClient({ section: "billing" })} />) },
  { name: "client portal — contacts", render: () => render(<ClientPortalView {...fixtureClient({ section: "contacts" })} />) },
  { name: "client portal — error and empty", render: () => render(<ClientPortalView {...fixtureClient({ section: "documents", documents: [], error: "Database unavailable", loading: true })} />) },
  // v23.31 — the screens a person meets before anything else. A driver signs in
  // on a phone in a cab and a mechanic on a shop tablet with wet hands, so these
  // are the last surfaces in the product that may fail a contrast or a name-role
  // rule.
  { name: "sign in", render: () => render(<SignInView methods={[{ key: "leaseos", label: "Sign in to LeaseOS", detail: "LeaseOS uses your organization's single sign-on.", onSelect: () => {} }]} notice="Your session has ended. Sign in to continue." />) },
  { name: "sign in — refused", render: () => render(<SignInView methods={[{ key: "leaseos", label: "Sign in to LeaseOS", detail: "single sign-on", onSelect: () => {} }]} error="Sign-in could not be completed. Try again." intendedLabel="the page you were opening (/portal/field_workforce)" />) },
  { name: "workspace chooser", render: () => render(<WorkspaceChooserView displayName="Dana Reyes" workspaces={[{ key: "field_workforce", label: "Field", description: "Driver operations, jobs, routes and paperwork" }, { key: "fleet_maintenance", label: "Mechanic", description: "Work orders, repairs and vehicle maintenance" }]} activeWorkspace="field_workforce" onSelectWorkspace={() => {}} onSignOut={() => {}} />) },
  { name: "organization chooser", render: () => render(<WorkspaceChooserView organizations={[{ orgRef: "ORG-A", name: "ABC Transport", membershipType: "employee" }, { orgRef: "ORG-B", name: "Northern Hauling", membershipType: "contractor" }]} activeOrgRef={null} workspaces={[]} onSelectWorkspace={() => {}} onSelectOrganization={() => {}} />) },
  { name: "access denied — no workspace", render: () => render(<AccessDeniedView kind="no_workspace" onSignOut={() => {}} />) },
  { name: "access denied — workspace not open", render: () => render(<AccessDeniedView kind="workspace_not_open" onGoToWorkspace={() => {}} workspaceLabel="Field" onSignOut={() => {}} />) },

  // B23.2 — People & Access. An administrative screen, and a manager may reach
  // it from a phone in a yard, so all four sections and the person detail go
  // through the rules rather than only the one that happens to render first.
  { name: "people & access — active", render: () => render(<PeopleAccessView {...peopleProps()} />) },
  { name: "people & access — invitations", render: () => render(<PeopleAccessView {...peopleProps({ section: "invitations", issuedLink: { invitationRef: "INV-1", token: "tok" } })} />) },
  { name: "people & access — needs resolution", render: () => render(<PeopleAccessView {...peopleProps({ section: "resolution" })} />) },
  { name: "people & access — former", render: () => render(<PeopleAccessView {...peopleProps({ section: "former" })} />) },
  { name: "people & access — person detail", render: () => render(<PeopleAccessView {...peopleProps({ selected: { person: PERSON, workspaceOptions: [{ key: "field_workforce", label: "Field Workforce" }] } })} />) },
  { name: "people & access — refusal", render: () => render(<PeopleAccessView {...peopleProps({ error: "This is the last management access in ABC Transport." })} />) },

  // 0205/0206 — the Board, read in a cab: three states, the alert regions included.
  { name: "board — offline conversation with a queued message and a bulletin to acknowledge", render: () => render(<BoardPanelView {...board()} />) },
  { name: "board — a write the device refused and conversations that failed to load", render: () => render(<BoardPanelView {...board({ online: true, writeNotice: "Not signed in to an organization on this device — nothing was kept", channels: { kind: "failed", message: "Network down" }, visibleChannels: [] })} />) },
  { name: "board — open-work card with an offer", render: () => render(<BoardPanelView {...board({ online: true, tab: "open_work", selectedPost: "OS-1", card: { kind: "loaded", value: boardCard }, pendingResponse: { response: "interested", state: "queued", lastError: null } })} />) },
  // The Records & File Manager: folders, list and inspector together, then the states that only
  // exist when something is refused or missing — an alert must be reachable in each.
  { name: "records — list and inspector", render: () => render(<FileManagerView {...fileManagerProps()} />) },
  { name: "records — nothing selected, empty folder", render: () => render(<FileManagerView {...fileManagerProps({ folder: "billing", selectedId: null, detail: { kind: "none" }, list: { kind: "loaded", rows: [], counts: fileCounts, truncated: true, reach: { categories: [], own: true, canVerify: false } } })} />) },
  { name: "records — integrity failure and withheld history", render: () => render(<FileManagerView {...fileManagerProps({ notice: { tone: "error", text: "File storage is not reachable from this server" }, detail: { kind: "loaded", detail: fileDetail({ lifecycle: "integrity_failed", accessHistory: null, legalHold: { active: true, holds: [{ holdNumber: "LH-2201", matterRef: "MAT-221", status: "active", placedAt: new Date("2026-09-12T00:00:00Z"), releasedAt: null }] } }) } })} />) },
  // Integration checkpoint 1 — the HOS/ELD logbook showcase: a full day with the server's schedules, a correction
  // with the read refused (the alert), a device chain gap, and an empty ledger with no designated day.
  { name: "HOS showcase — working day, schedules on record", render: () => render(hos("typical_day", { kind: "loaded", profiles: [{ profileKey: "AB_PROVINCIAL", label: "Alberta", verificationStatus: "unverified", limitCount: 8, verifiedLimits: 0 }], verified: 0, unverified: 1 })) },
  { name: "HOS showcase — correction, schedules refused", render: () => render(hos("correction", { kind: "refused", message: "UNAUTHORIZED" })) },
  { name: "HOS showcase — device chain gap", render: () => render(hos("chain_gap")) },
  { name: "HOS showcase — nothing on the ledger", render: () => render(hos("no_record", { kind: "loaded", profiles: [], verified: 0, unverified: 0 })) },
  { name: "records — list failed, record refused", render: () => render(<FileManagerView {...fileManagerProps({ list: { kind: "failed", message: "Database unavailable" }, detail: { kind: "failed", message: "Record 1 not found" } })} />) },
  // Analytics Checkpoint C — a manager reads this on a phone in a yard as often as at a desk.
  { name: "analytics — organization tiles", render: () => render(<AnalyticsDashboardView {...analyticsProps()} />) },
  { name: "analytics — drill-down open", render: () => render(<AnalyticsDashboardView {...analyticsProps({ drill: { metricId: "maintenance.defects.open", name: "Open defects", unit: "count", state: { kind: "loaded", answer: metricAnswer(), truncated: false, rows: [{ key: "defect:1", record: { table: "maintenanceDefects", id: 1, ref: null }, label: "Brake chamber leak", at: new Date("2026-09-20T14:00:00Z"), fields: { unitId: 7, severity: "critical", status: "open" } }] } } })} />) },
  { name: "analytics — a driver's own numbers, none linked", render: () => render(<AnalyticsDashboardView {...analyticsProps({ mode: "mine", onMode: null, cards: [], hiddenCount: 0, emptyReason: "No operator record is linked to your login" })} />) },
  { name: "analytics — could not be read", render: () => render(<AnalyticsDashboardView {...analyticsProps({ failure: "Database unavailable" })} />) },
  // Driver Portfolio / Credential Wallet — read on a phone in a cab, often with no signal, so the
  // live, saved, stale and not-ready states each go through the rules; then the Safety screens and
  // the dispatcher's restricted panel.
  { name: "wallet — baseline met, live", render: () => render(<DriverWalletView state={{ kind: "loaded", source: { kind: "live", wallet: walletFixture() } }} now={WALLET_AT} online refreshing={false} onRefresh={() => {}} onOpenCredential={() => {}} />) },
  { name: "wallet — saved copy gone stale, offline", render: () => render(<DriverWalletView state={{ kind: "loaded", source: { kind: "cached", wallet: walletFixture(), savedAt: WALLET_AT, reason: "offline" } }} now={new Date(WALLET_AT.getTime() + 2 * 86_400_000)} online={false} refreshing={false} onRefresh={() => {}} onOpenCredential={() => {}} />) },
  { name: "wallet — not ready, with warnings", render: () => render(<DriverWalletView state={{ kind: "loaded", source: { kind: "live", wallet: notReady() } }} now={WALLET_AT} online refreshing={false} onRefresh={() => {}} onOpenCredential={() => {}} />) },
  { name: "wallet — offline with no saved copy", render: () => render(<DriverWalletView state={{ kind: "failed", message: "offline", offline: true }} now={WALLET_AT} online={false} refreshing={false} onRefresh={() => {}} onOpenCredential={() => {}} />) },
  { name: "wallet — one credential with its history", render: () => render(<CredentialDetailView code="h2s_alive" card={walletCard()} cardIsCached={false} stale={false} history={{ kind: "loaded", data: walletHistory() }} onBack={() => {}} />) },
  { name: "wallet — one credential, offline", render: () => render(<CredentialDetailView code="h2s_alive" card={walletCard({ identifier: "••••4411" })} cardIsCached stale={false} history={{ kind: "offline" }} onBack={() => {}} />) },
  { name: "credential review — verification queue", render: () => render(<CredentialReviewView {...reviewProps()} />) },
  { name: "credential review — expiry dashboard", render: () => render(<CredentialReviewView {...reviewProps({ tab: "expiry", onExpiryMore: () => {} })} />) },
  { name: "credential review — requirements, with a refusal", render: () => render(<CredentialReviewView {...reviewProps({ tab: "requirements", notice: { tone: "error", text: "A requirement must end after it starts" } })} />) },
  { name: "credential review — not permitted", render: () => render(<CredentialReviewView {...reviewProps({ queue: { kind: "unauthorized" } })} />) },
  { name: "driver portfolio — Safety's view", render: () => render(<EmployeePortfolioView portfolio={{ kind: "loaded", data: driverPortfolio() }} audit={{ kind: "loaded", data: auditEvents() }} onAuditMore={() => {}} onBack={() => {}} />) },
  { name: "dispatch — driver qualifications, blocked", render: () => render(<OperatorQualificationView operatorName="Dana Reyes" state={{ kind: "loaded", data: operatorReadiness() }} onRefresh={() => {}} refreshing={false} />) },
  { name: "dispatch — driver qualifications, check failed", render: () => render(<OperatorQualificationView operatorName={null} state={{ kind: "failed", message: "Database unavailable" }} onRefresh={() => {}} refreshing={false} />) },
  // Developer Directory (`/dev`, development builds only) — list with a route open, filtered to nothing, and failed to load.
  { name: "developer directory — route details open", render: () => render(<DevDirectoryView {...devDirectoryProps({ selectedKey: "/billing" })} />) },
  { name: "developer directory — nothing matches", render: () => render(<DevDirectoryView {...devDirectoryProps({ query: "no such screen" })} />) },
  { name: "developer directory — could not be read", render: () => render(<DevDirectoryView {...devDirectoryProps({ report: null, env: null, error: "/__dev/api/routes answered 403", envError: "/__dev/api/env answered 403" })} />) },
  { name: "developer directory — backend coverage", render: () => render(<BackendCoverageView coverage={fixtureCoverage} error={null} />) },
  { name: "training wallet", render: () => render(<WalletPanel wallet={a11yWallet} policies={[{ qualificationCode: "FIRST_AID", displayName: "First Aid", boundary: "external_provider", lifecycle: "actual_expiry" }]} onRequestTraining={noop} requesting={false} onUpload={noop} uploading={false} onHandoffDone={noop} />) },
  { name: "driver study centre — courses", render: () => render(<StudyCentrePanel courses={[a11yCourse]} onEnroll={noop} onOpen={noop} onOpenLessons={noop} attempt={null} feedback={{}} onAnswer={noop} answers={{}} onSubmit={noop} result={null} onBookmark={noop} />) },
  { name: "driver study centre — practice feedback", render: () => render(<StudyCentrePanel courses={[a11yCourse]} onEnroll={noop} onOpen={noop} onOpenLessons={noop} attempt={a11yAttempt} feedback={{ Q1: { correct: true, correctPresentedIndex: 0, explanation: "The governor controls cut-in and cut-out.", source: { title: "Commercial Driver's Guide", section: "Ch. 3", edition: "Spring 2025", url: null, reviewStatus: "unreviewed" }, studyThisTopic: null } }} onAnswer={noop} answers={{ Q1: 0 }} onSubmit={noop} result={null} onBookmark={noop} />) },
  { name: "study tutor — unknown", render: () => render(<TutorPanel onAsk={noop} asking={false} answer={{ status: "UNKNOWN_REFER_TO_AUTHORITY", lines: ["UNKNOWN — refer to authority."], citations: [], referTo: [{ sourceRef: "S", title: "Class 1 Learning Pathway", url: "https://www.alberta.ca/class-1-learning-pathway" }], practice: [], notice: "Refer to the authority." }} />) },
  { name: "career pathway", render: () => render(<PathwayPanel pathways={[{ code: "P", title: "Swamper to driver", disclaimer: "A development view only.", steps: [{ code: "A", title: "Study", state: "complete", detail: "Done" }, { code: "B", title: "Eligibility", state: "UNKNOWN_VERIFY_WITH_AUTHORITY", detail: "Verify with authority" }] }]} />) },
  { name: "training compliance", render: () => render(<CompliancePanel dashboard={{ headlines: ["1 person's H2S_ALIVE expires within 30 days."], people: 3, views: { expiringSoon: [1] } }} queue={[{ handoffRef: "HO", status: "REQUESTED", employee: { userId: 1, name: "Sam" }, credential: { code: "H2S_ALIVE", displayName: "H2S Alive" }, currentExpiry: null, reason: null, latestVerified: null, requiredBy: null, dispatchImpact: null, requestedAt: "2026-09-01", providerOptions: { official: [{ sourceRef: "S", title: "ESC providers", sourceUrl: "https://www.energysafetycanada.com/course/10490" }], company: [] } }]} onMark={noop} onSweep={noop} sweeping={false} sweepResult={null} />) },
  /* 0187 — Compliance Operations queues. */
  { name: "renewal queue", render: () => render(<RenewalQueuePanel rows={renewalRows} notice="Company notification policy — these thresholds are when people are told, not when anything expires." />) },
  { name: "verification queue", render: () => render(<VerificationQueuePanel items={verificationItems} onVerify={noop} onReject={noop} onRequestCorrection={noop} busy={false} />) },
  { name: "source review", render: () => render(<SourceReviewPanel sources={sourceRows} onAct={noop} busy={false} />) },
  { name: "system exceptions", render: () => render(<SystemExceptionsPanel runs={sweepRuns} exceptions={[{ key: "k", title: "SYSTEM FAILURE — renewal sweep", reason: "Says nothing about the credential." }]} notice="A failed run says nothing about any credential." />) },
  // Desktop only. The hub is mocked, the same way the screen's own jsdom suite mocks it.
  { name: "agent goals — hub not running", render: () => render(<AgentGoalsPage shell="tauri" transport={agentGoalsTransport("down")} storage={agentGoalsStore()} env={{}} pollMs={60_000} />) },
  { name: "agent goals — a running goal", render: () => render(<AgentGoalsPage shell="tauri" transport={agentGoalsTransport("ready")} storage={agentGoalsStore()} env={{}} pollMs={60_000} />) },
];

describe("WCAG A/AA, the rules a renderer-free environment can decide", () => {
  for (const v of VIEWPORTS) {
    for (const s of surfaces) {
      it(`${s.name} at ${v.name} (${v.width}px) has no violation`, async () => {
        setViewport(v);
        const { container } = s.render();
        const run = await runAxe(container);
        expect(run.violations, describeRun(run)).toEqual([]);
      }, 30_000);
    }
  }

  it("catches a real violation, so a green suite means the rules ran and not that they were inert", async () => {
    setViewport(VIEWPORTS[0]);
    const { container } = render(
      <div>
        <img src="x.png" />
        <input type="text" />
        <a href="#x" />
      </div>,
    );
    const run = await runAxe(container);
    const ids = run.violations.map(v => v.id);
    expect(ids, describeRun(run)).toEqual(expect.arrayContaining(["image-alt"]));
    expect(ids.length).toBeGreaterThanOrEqual(2);   // the unlabelled input and the empty link are found too
  }, 30_000);

  it("actually applies the rule set — a suite that checked nothing is not a pass", async () => {
    setViewport(VIEWPORTS[2]);
    const { container } = render(<CommercialOfficeView {...office("month_close")} />);
    const run = await runAxe(container);
    // A small fragment can legitimately match no rule; a full screen cannot. This is where the floor belongs.
    expect(run.passes, describeRun(run)).toBeGreaterThanOrEqual(5);
  }, 30_000);

  it("says plainly which rules it did not evaluate, so a green run is not read as accessible", async () => {
    setViewport(VIEWPORTS[0]);
    const { container } = render(<SourcedPanel title="Any" source={demonstration("a panel to run the rules against")}><p>body</p></SourcedPanel>);
    const run = await runAxe(container);
    expect(run.notEvaluated).toEqual(NEEDS_A_RENDERER);
    expect(describeRun(run)).toContain("need a renderer and were not evaluated");
    expect(NEEDS_A_RENDERER).toContain("color-contrast");   // contrast is the one people assume is covered
    expect(NEEDS_A_RENDERER).toContain("target-size");
  });
});
