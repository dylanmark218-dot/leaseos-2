/**
 * Driver Wallet fixtures in the shape `driverPortfolio.myWallet` returns (typed from the router, so
 * a renamed field fails here). One driver, a company baseline of three tickets.
 */
import type { CredentialReviewViewProps } from "../wallet/admin/CredentialReviewView";
import type { AuditPage, Binding, CredentialHistory, ExpiryDashboard, MyWallet, OperatorPortfolio, OperatorReadiness, QueueItem, WalletCardData } from "../wallet/walletTypes";

export const AT = new Date("2026-10-08T15:00:00Z");
const day = (n: number) => new Date(AT.getTime() + n * 86_400_000);

export function card(o: Partial<WalletCardData> = {}): WalletCardData {
  return {
    kind: "credential", code: "h2s_alive", label: "H2S Alive", category: "safety_ticket", state: "satisfied", satisfied: true,
    required: "mandatory", expiresAt: day(400), daysRemaining: 400, warningTier: null, verification: "verified", credentialId: 50_412,
    identifier: "H2S-99124411", reason: null, action: null, ...o,
  } as WalletCardData;
}

export function wallet(o: Partial<MyWallet> = {}): MyWallet {
  const validUntil = new Date(AT.getTime() + 24 * 3_600_000);
  return {
    operator: { operatorId: 7_301, name: "Dana Reyes" },
    status: "BASELINE MET", headline: "BASELINE MET", verdict: "eligible", scope: "company_baseline", grantsDispatch: false,
    notCovered: ["job, client, site and equipment requirements", "medical fitness", "hours of service", "vehicle and trailer readiness"],
    cards: [
      card(),
      card({ code: "first_aid_cpr", label: "First Aid / CPR", expiresAt: day(12), daysRemaining: 12, warningTier: 14, credentialId: 50_413, identifier: "FA-5521" }),
      card({ code: "driver_licence", label: "Driver licence", category: "licence", credentialId: 50_414, identifier: "AB-123456789" }),
      card({ code: "whmis", label: "WHMIS", required: "optional", credentialId: 50_415, identifier: null }),
    ],
    requirementsForSomeWork: [
      { bindingRef: "DRB-77", appliesTo: { subjectType: "customer", subjectCode: "Cenovus" }, kind: "credential", code: "csts", label: "CSO / CSTS", enforcement: "mandatory", state: "missing", satisfied: false, expiresAt: null, warningTier: null, reason: "CSO / CSTS is not on file", action: "Upload your CSO / CSTS certificate" },
    ],
    upcomingExpirations: [
      { operatorId: 7_301, name: "Dana Reyes", code: "first_aid_cpr", label: "First Aid / CPR", expiresAt: day(12), daysRemaining: 12, tier: 14, pendingRenewal: false, verification: "verified", credentialId: 50_413 },
    ],
    equipment: [],
    credentials: [],
    cache: {
      generatedAt: AT, validUntil, offlineAllowanceHours: 24, limitedBy: "offline_allowance", limitingCredential: null,
      staleRule: "shared/driverWallet.walletStatusAt: BASELINE MET and ACTION REQUIRED read STALE from validUntil; NOT READY stays NOT READY",
    },
    ...o,
  } as MyWallet;
}

export const notReady = (): MyWallet => wallet({
  status: "NOT READY", headline: "NOT READY", verdict: "blocked",
  cards: [card({ state: "expired", satisfied: false, expiresAt: day(-3), daysRemaining: -3, warningTier: "expired", reason: "H2S Alive expired 2026-10-05", action: "Upload the renewed certificate" }), card({ code: "tdg_certificate", label: "TDG", state: "missing", satisfied: false, verification: "none", credentialId: null, identifier: null, expiresAt: null, daysRemaining: null, reason: "TDG is not on file", action: "Upload your TDG certificate" })],
  upcomingExpirations: [], requirementsForSomeWork: [],
});

export const history = (): CredentialHistory => ({
  code: "h2s_alive", label: "H2S Alive",
  current: { credentialId: 50_412, code: "h2s_alive", docType: "h2s_alive", title: "H2S Alive 2026", identifier: "H2S-99124411", issuedAt: day(-330), expiresAt: day(400), verificationStatus: "verified", verifiedByUserId: 88_120, verifiedAt: day(-329), capturedAt: day(-330), hasDocument: true },
  history: [{ credentialId: 40_017, code: "h2s_alive", docType: "h2s_alive", title: "H2S Alive 2023", identifier: "H2S-11", issuedAt: day(-1400), expiresAt: day(-320), verificationStatus: "verified", verifiedByUserId: 88_120, verifiedAt: day(-1399), capturedAt: day(-1400), hasDocument: false, reason: "superseded" }],
} as CredentialHistory);

/* ---------------------------------------------------------------- */
/* Safety / HR / management                                          */
/* ---------------------------------------------------------------- */

export const queueItem = (o: Partial<QueueItem> = {}): QueueItem => ({
  operatorId: 7_301, operatorName: "Dana Reyes", credentialId: 50_420, code: "tdg_certificate", docType: "tdg_certificate", title: "TDG certificate", identifier: "TDG-7781",
  issuedAt: day(-2), expiresAt: day(1090), verificationStatus: "needs_review", verifiedByUserId: null, verifiedAt: null, capturedAt: day(-1), hasDocument: true, ...o,
} as QueueItem);

export const expiryDashboard = (): ExpiryDashboard => ({
  summary: { expired: 1, within7: 1, within14: 2, within30: 2, within60: 2, within90: 3 },
  alerts: [
    { operatorId: 7_302, name: "Sam Ortiz", code: "h2s_alive", label: "H2S Alive", expiresAt: day(-3), daysRemaining: -3, tier: "expired", pendingRenewal: false, verification: "verified", credentialId: 50_430, readinessImpact: "mandatory" },
    { operatorId: 7_301, name: "Dana Reyes", code: "first_aid_cpr", label: "First Aid / CPR", expiresAt: day(12), daysRemaining: 12, tier: 14, pendingRenewal: true, verification: "verified", credentialId: 50_413, readinessImpact: "informational" },
  ],
  nextCursor: null,
} as ExpiryDashboard);

export const binding = (o: Partial<Binding> = {}): Binding => ({
  bindingRef: "DRB-1001", supersedesBindingRef: null, subjectType: "company", subjectCode: "*", requirementKind: "credential", requirementCode: "h2s_alive", label: "H2S Alive",
  enforcement: "mandatory", effectiveAt: null, expiresAt: null, active: true, createdByUserId: 88_120, createdAt: day(-90), retiredByUserId: null, retiredAt: null, ...o,
} as Binding);

export const portfolio = (o: Partial<OperatorPortfolio> = {}): OperatorPortfolio => ({
  operator: { operatorId: 7_301, name: "Dana Reyes", licenceClass: "1" },
  credentials: [{ code: "h2s_alive", label: "H2S Alive", current: history().current, history: history().history }],
  unrecognisedCredentials: [], privateCredentialsWithheld: 1, equipment: [{ equipmentType: "tri_drive_vac_truck", status: "authorized", expiresAt: null, authorizedAt: day(-200) }],
  companyBaseline: [
    { kind: "credential", code: "h2s_alive", label: "H2S Alive", enforcement: "mandatory", sources: ["company"], state: "satisfied", satisfied: true, expiresAt: day(400), daysRemaining: 400, warningTier: null, pendingRenewal: false, credentialId: 50_412, detail: "H2S Alive is current", action: null },
    { kind: "credential", code: "tdg_certificate", label: "TDG", enforcement: "mandatory", sources: ["company"], state: "unverified", satisfied: false, expiresAt: null, daysRemaining: null, warningTier: null, pendingRenewal: true, credentialId: null, detail: "TDG is awaiting verification", action: "Verify the uploaded TDG" },
  ],
  expiryWarnings: [], recentEvents: [], ...o,
} as OperatorPortfolio);

export const auditEvents = (): AuditPage["events"] => [
  { eventRef: "DPE-9", eventType: "credential_verified", credentialId: 50_412, actorUserId: 88_120, detail: "H2S Alive verified via driverPortfolio.credentialVerify", occurredAt: day(-329) },
  { eventRef: "DPE-8", eventType: "share_verified", credentialId: 50_412, actorUserId: null, detail: "Share DCS-1 redeemed: satisfied", occurredAt: day(-10) },
] as AuditPage["events"];

export const operatorReadiness = (o: Partial<OperatorReadiness> = {}): OperatorReadiness => ({
  operatorId: 7_301, verdict: "blocked", explanation: "A mandatory credential is missing", evaluatedAt: AT,
  licence: { ok: true, reason: null },
  requirements: [
    { label: "H2S Alive", ok: true, mandatory: true, state: "satisfied", reason: null, expiresOn: null },
    { label: "CSO / CSTS", ok: false, mandatory: true, state: "missing", reason: "CSO / CSTS is not on file", expiresOn: null },
  ],
  operatorFindings: [{ code: "driver_credential_csts_missing", label: "CSO / CSTS not on file", severity: "blocking", overridable: false }],
  ...o,
} as OperatorReadiness);

export const reviewProps = (o: Partial<CredentialReviewViewProps> = {}): CredentialReviewViewProps => ({
  tab: "queue", onTab: () => {}, notice: null, onOpenOperator: () => {},
  queue: { kind: "loaded", data: [queueItem(), queueItem({ credentialId: 50_421, operatorId: 7_302, operatorName: "Sam Ortiz", title: "WHMIS", code: "whmis" })] },
  deciding: false, onDecide: () => {},
  expiry: { kind: "loaded", data: expiryDashboard() }, expiryFilters: { within: 90 }, onExpiryFilters: () => {}, onExpiryMore: null,
  requirements: { kind: "loaded", data: [binding(), binding({ bindingRef: "DRB-1002", subjectType: "customer", subjectCode: "Cenovus", requirementCode: "csts", label: "CSO / CSTS", enforcement: "informational" })] },
  includeRetired: false, onIncludeRetired: () => {}, saving: false, onCreate: () => {}, onChangeEnforcement: () => {}, onRetire: () => {},
  ...o,
});
