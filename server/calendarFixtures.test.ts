/**
 * Calendar-fixture early warning.
 *
 * Twice in one session a test broke because the real clock passed a date a
 * fixture had frozen: promotionLedger.db.test compared a fixture "tomorrow"
 * against the database's now(); workforce.test hired someone on 2026-09-14
 * and two onboarding tasks went overdue when the 17th arrived. Neither file
 * looked risky; both were.
 *
 * A static scan cannot see a router's `new Date()` from a test file, so this
 * is not a zero rule. It is a tripwire: for every test file that both holds a
 * date the calendar will pass within the window AND makes a genuine clock
 * read, a reviewer has either recorded that the date never meets the clock
 * (`clock_independent`, with the reason) or has not — and an unreviewed file
 * fails this test three weeks before its nearest date arrives, so the fix
 * lands before the break does. Reviewed verdicts are checked too: a file
 * whose recorded dates have changed is back to unreviewed.
 */
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const WINDOW_DAYS = 60;
const FAIL_WITHIN_DAYS = 21;

/** Reviewed files: the dates seen at review and why the clock never meets them. Re-review when the dates change. */
const REVIEWED: Record<string, { dates: string[]; verdict: "clock_independent"; reason: string }> = {
  "server/_core/calibrationEvidence.test.ts": { dates: ["2026-09-20", "2026-10-01", "2026-12-01"], verdict: "clock_independent", reason: "both are compared only against fixed dates — 2026-10-01 against a reading at a fixed AT, 2026-09-20 against the finding's own performedAt. The two tests in this file that DO read the real clock pass it to deriveExceptions and involve neither date" },
  "server/_core/evidenceVault.test.ts": { dates: ["2026-09-20", "2026-09-21", "2027-01-01", "2030-01-01", "2036-09-06", "2036-09-07", "2040-01-01"], verdict: "clock_independent", reason: "every evaluation receives an explicit `now` (2027-01-01, 2030-01-01, 2036-09-07, 2040-01-01) or an explicit retain-until (2036-09-06); the only real read stamps amendedAt" },
  "server/communications.test.ts": { dates: ["2026-09-18", "2026-09-25"], verdict: "clock_independent", reason: "effectiveTo and planForPath `at` are both explicit; Date.now() only mints keys" },
  // Re-recorded 2026-09-21 with the file unchanged: 2026-11-20 (an invoice dueAt at line 123)
  // came into range as the 60-day window advanced, and a date entering is precisely what this
  // list exists to have somebody look at. It was checked against the same reason, which holds —
  // it is aged against fixed dates, and the file's only real clock reads mint a key and stamp a
  // role grant. 2026-09-20 is kept though it is now past: `dates` below is built from future
  // in-window dates only, so a departed date is already a non-event and dropping it from the
  // record would only lose the evidence that it was certified while it still mattered.
  "server/cash.test.ts": { dates: ["2026-09-25", "2026-09-28", "2026-09-30", "2026-10-02", "2026-10-10", "2026-10-20", "2026-11-20", "2026-12-01"], verdict: "clock_independent", reason: "statement periods and END are fixed ranges compared with each other, not with now" },
  "server/auditPackage.test.ts": { dates: ["2026-09-30"], verdict: "clock_independent", reason: "periodFrom/periodTo bound the package; nothing compares them with now" },
  "server/bulkFuel.test.ts": { dates: ["2026-09-30"], verdict: "clock_independent", reason: "statement period and anomaly window are fixed ranges" },
  "server/purchasingAp.test.ts": { dates: ["2026-09-30", "2026-10-02", "2026-10-08"], verdict: "clock_independent", reason: "fourWayMatch compares dates with each other, not with now" },
  "server/workforce.test.ts": { dates: ["2026-09-30", "2026-11-01", "2026-12-01", "2029-08-31", "2029-09-14"], verdict: "clock_independent", reason: "offboardingClose receives an explicit `now`; 2026-11-01/12-01 are a pure probationDecision's explicit dates; 2029-08-31/09-14 are credential expiries derived from explicit completion dates. The hire start date is clock-relative (the earlier break) and, since CI-0.2, so is the probation extension (it was 2027-01-15, which START + 90 overtook on 2026-10-10)" },
  "server/commercialProjects.test.ts": { dates: ["2026-10-01"], verdict: "clock_independent", reason: "quoteAcceptanceDecision compares validUntil with an explicit `at: NOW`" },
  "server/commsDispatch.test.ts": { dates: ["2026-10-01"], verdict: "clock_independent", reason: "effectiveTo-before-effectiveFrom refusal; the dates are compared with each other" },
  "server/fieldroute.test.ts": { dates: ["2026-10-01"], verdict: "clock_independent", reason: "the document is created with expiresAt; only its creation is asserted" },
  "server/gst.test.ts": { dates: ["2026-10-01"], verdict: "clock_independent", reason: "period-bound arithmetic (2026-Q3 ends 1 October); no comparison with now" },
  "server/ifta.test.ts": { dates: ["2026-10-01"], verdict: "clock_independent", reason: "quarter-bound arithmetic; no comparison with now" },
  // Reviewed 2026-10-01 as the date entered the three-week band: `asOf` is a fixed fiscal-year instant compared
  // with a fixed acquisition date (2026-03-01) and a fixed year end (10-31); the file's real clock reads mint keys,
  // date role grants, and date two registrations that are refused before any date is compared.
  "server/qualificationStore.test.ts": { dates: ["2026-10-01", "2026-11-10"], verdict: "clock_independent", reason: "the expired holding is evaluated against the shift's explicit STARTS, not now" },
  // capitalAssets — reviewed 2026-09-24 (c2d0005), when 2026-10-15 came into the window as the clock advanced.
  // All three are explicit parameters: 2026-10-31 is the fiscalYearEnd handed to
  // buildSchedule and asserted as a string, 2026-10-15 is an explicit `asOf`, and
  // 2026-10-20 is an explicit `disposedAt`. Each is compared with the others and
  // with the fixed fiscal year, never with now. The file's real clock reads mint a
  // key and stamp grantedAt/acquiredAt, and take part in none of those comparisons.
  // CI-0.1 (2026-09-24). The first review this list has been given with a proof rather than a reading:
  // the file's own "CI-0.1" tests run the fixture year under five system clocks (2026-09-24 through
  // 2030-09-24) and require identical answers, and were checked to fail on a planted clock dependency.
  "server/capitalAssets.test.ts": { dates: ["2026-10-15", "2026-10-16", "2026-10-20", "2026-10-21", "2026-10-31", "2026-11-15", "2030-09-24"], verdict: "clock_independent", reason: "one fiscal year ending 2026-10-31: the schedule gets an explicit asOf (10-15), disposal is compared only with acquisition (10-20), periods lock by a recorded close not the calendar, the twin's real-clock asOf matters only with recorded distance (none here), and the CCA seed rates have no end date. 10-16, 10-21, 11-15 and 2030-09-24 are the proof's own system clocks. Real clock reads: keys, role grants, two refusal-path acquiredAt values" },
  // CI-0.2 (2026-10-01). Five files, every future fixture date in each recorded (not only those inside the
  // window today), so no entry goes stale as the window advances. Proved by a run, not a reading:
  // scripts/clock-sweep.sh (FRESH=1) ran them under eight clocks (2026-09-24 … 2030-09-24, past every date
  // below) with the JavaScript clock AND the database's NOW() moved together — 151/151 across these and the
  // second group's files at every clock, compliancePassport separately 37/37 with workforce through 2030.
  // The same sweep fails a planted JavaScript-clock and a planted database-clock dependency at 2026-11-11.
  "server/commercialPortal.test.ts": { dates: ["2026-10-30", "2026-12-31", "2027-01-01"], verdict: "clock_independent", reason: "dueAt 2026-10-30 is the explicit `at` (2026-09-15) plus 45-day terms; PO validity (to 2026-12-31, from 2027-01-01) is judged at that explicit `at`. Real clock reads: keys, a role grant" },
  "server/crewForecast.test.ts": { dates: ["2026-11-01", "2026-12-01", "2027-12-01"], verdict: "clock_independent", reason: "ticket expiries (2026-11-01, 2027-12-01) are compared with the forecast window's explicit FROM (2026-12-01), never with now. Real clock reads: role grants, verifiedAt stamps" },
  "server/openShiftsApi.test.ts": { dates: ["2026-11-01", "2026-11-09", "2026-11-10", "2026-11-11", "2027-01-01"], verdict: "clock_independent", reason: "eligibility judges licence expiry (2026-11-01, 2027-01-01) and approved leave (11-09…11-11) against the posted shift's explicit STARTS 2026-11-10; nothing refuses a shift or leave for being in the past. Real clock reads: role grants" },
  "server/qualificationReads.db.test.ts": { dates: ["2026-11-10", "2027-01-01", "2028-01-01"], verdict: "clock_independent", reason: "verdicts are taken at the explicit AT/T 2026-11-10; 2027-01-01 and 2028-01-01 are expiries compared with it. Test 21 is clock-relative (Date.now() + 5 days, calendar from now) and moves with the clock" },
  "server/timeOffApi.test.ts": { dates: ["2026-11-02", "2026-11-04"], verdict: "clock_independent", reason: "FROM/TO bound both the request and the scheduling window the test reads back; neither is compared with now. Real clock reads: role grants" },
  // CI-0.2, second group: the 2026-12-01 cohort. cash.test.ts would have failed the gate on 2026-10-02 (12-01 entering
  // the window with 10-10 eight days out). Same sweep, every file run on a fresh database per clock (FRESH=1;
  // compliancePassport is not idempotent against a reused one). The sweep found two fixtures that DID meet the clock,
  // both now clock-relative: workforce's probation extension (would have broken 2026-10-10) and compliancePassport's
  // two 2028-04-21 credential expiries (2028-03-22, before this tripwire could have warned).
  "server/compliancePassport.test.ts": { dates: ["2026-12-01", "2027-06-04"], verdict: "clock_independent", reason: "nextReviewDueAt 2026-12-01 is the explicit profileObtainedAt 2026-09-01 plus a quarter; 2027-06-04 is nextRenewalDue's arithmetic on an explicit lastObtainedAt. The credential expiries the passport and medical eligibility judge against now are clock-relative since CI-0.2" },
  "server/fieldDevice.test.ts": { dates: ["2026-12-01"], verdict: "clock_independent", reason: "a deviceRetainUntil compared by planStoragePressure with the explicit NOW 2026-09-10. Real clock reads sign and queue packages and take part in no date comparison" },
  "server/portalHardening.test.ts": { dates: ["2026-12-01"], verdict: "clock_independent", reason: "tokenExpiresAt in the idRow fixture, judged by credentialCheck at the explicit NOW 2026-09-10. Real clock reads: TOTP codes, role grants" },
  "server/commercialSetup.test.ts": { dates: ["2026-12-15", "2027-01-01", "2027-01-15", "2027-02-01"], verdict: "clock_independent", reason: "rate effectivity (2027-01-01) is resolved at explicit `at` values (2026-12-15, 2027-01-15, 2027-02-01), pure and through the router. Real clock reads: role grants" },
  "server/commercialLifecycle.test.ts": { dates: ["2026-12-31", "2027-01-01", "2027-01-15"], verdict: "clock_independent", reason: "contract and rate-window decisions compare explicit dates only; the file's one genuine new Date() stamps a snapshot and is not compared with effectiveTo or effectiveFrom" },
  "server/tenantScopeProjectFinance.db.test.ts": { dates: ["2026-12-31"], verdict: "clock_independent", reason: "the date ranges accompany calls for another tenant's financial entity; ownership rejection prevents the range affecting returned data, and real clock reads stamp records or are supplied to refused foreign-record calls" },
  // Reviewed 2026-12-15, the day 2027-01-01 entered the three-week band (17 days out).
  // Each date below is an argument to a pure function or to an API call whose evaluation
  // instant is another explicit date. None is compared with the wall clock. Real clock
  // reads in these files mint keys, stamp role grants, or stamp verifiedAt / SQL NOW()
  // on rows the assertions do not age against these dates.
  "server/calendarProjectionApi.test.ts": { dates: ["2027-02-01", "2030-01-01"], verdict: "clock_independent", reason: "FROM 2027-02-01 is the window passed to calendar.mine / forScheduling / exceptions; severityOf is called with now: that same window, and the 2030-01-01 licence is an explicit expiry on a shift inside it. Real clock reads: role grants, verifiedAt, SQL NOW() for createdAt/capturedAt/joinedAt" },
  "server/commPackage.test.ts": { dates: ["2027-01-01"], verdict: "clock_independent", reason: "licenceExpiresAt is judged by planCommunications against the explicit `at` 2026-09-11 (commRoute compares licenceExpiresAt with ctx.at). Real clock reads: role grants; Date.now() only mints keys" },
  "server/fleetShop.test.ts": { dates: ["2027-01-01"], verdict: "clock_independent", reason: "coverageUntil is passed to claimEligibility with the explicit `at` 2026-09-10; the unverified-policy case never reaches the date. Real clock reads: role grants and an installedAt stamp that is not compared with coverageUntil" },
  "server/promotionLedger.db.test.ts": { dates: ["2027-01-01", "2027-03-01", "2027-06-01"], verdict: "clock_independent", reason: "validateEvidence, statusFor, promote and pendingFutureRules all receive the explicit NOW 2026-09-13; 2027-01-01 is a verifiedAt / effective range judged against that NOW, and 2027-03-01 / 2027-06-01 are effectiveFrom values on the same clock. The believedOn read is already clock-relative (Date.now() + 1 day)" },
  "server/readinessApi.test.ts": { dates: ["2027-01-01", "2027-03-01", "2027-03-02", "2027-03-03", "2028-01-01"], verdict: "clock_independent", reason: "readiness.forShift evaluates licence and ticket expiry at the posted shift's startsAt (2027-03-02), and leave is requested for 2027-03-01…03 against that same shift; 2027-01-01 and 2028-01-01 are expiries compared with the shift, which is why a 2027-01-01 ticket is already not_ready. Real clock reads: role grants and verifiedAt" },
  "server/requirementRegistry.db.test.ts": { dates: ["2027-01-01"], verdict: "clock_independent", reason: "governingRevisions is called at the explicit T 2026-04-01; the API cases that do read the clock use Date.now() plus a fixed offset and do not use this date" },
  "server/ruleLedger.db.test.ts": { dates: ["2027-01-01", "2030-01-01"], verdict: "clock_independent", reason: "lifecycleOf judges effectiveFrom 2027-01-01 at the explicit `at` 2026-09-24; the migration fixture stores 2027-01-01 as effectiveUntil and compares believedOn answers at explicit instants (including 2030-01-01), filtering on recorded status rather than the wall clock. Real clock reads: now() / days() on the live-ledger cases, which do not use these literals" },
  "server/structures.test.ts": { dates: ["2027-01-01", "2027-03-01"], verdict: "clock_independent", reason: "effectiveFrom is judged by structureAttributes and applicableRestrictions at explicit instants (2026-09-10, 2026-04-15), never with now. Real clock reads: keys and role grants" },
};

function testFiles(dir: string, out: string[] = []): string[] {
  for (const e of readdirSync(dir)) {
    const p = join(dir, e);
    if (statSync(p).isDirectory()) { if (!/node_modules|dist/.test(e)) testFiles(p, out); }
    else if (/\.test\.tsx?$/.test(e) && !p.endsWith("calendarFixtures.test.ts")) out.push(p);
  }
  return out;
}
const genuineClockReads = (src: string) =>
  (src.match(/new Date\(\)/g) ?? []).length +
  Array.from(src.matchAll(/Date\.now\(\)/g)).filter(m => !src.slice(m.index! + 10, m.index! + 23).startsWith(".toString(36)")).length;

const DAY = 86_400_000;
const dayOf = (iso: string) => new Date(`${iso}T00:00:00Z`).getTime();

describe("fixture dates the calendar is about to pass", () => {
  const today = Math.floor(Date.now() / DAY) * DAY;
  const exposures: Record<string, string[]> = {};
  for (const f of [...testFiles("server"), ...testFiles("client/src")]) {
    const src = readFileSync(f, "utf8");
    if (!genuineClockReads(src)) continue;
    const dates = new Set<string>();
    for (const m of src.matchAll(/["'](\d{4}-\d{2}-\d{2})/g)) {
      const t = dayOf(m[1]!);
      if (Number.isNaN(t)) continue;
      if (t > today && t <= today + WINDOW_DAYS * DAY) dates.add(m[1]!);
    }
    if (dates.size) exposures[f] = Array.from(dates).sort();
  }

  it("every file with a near-future fixture and a real clock read is reviewed, or has more than three weeks left", () => {
    const failing: string[] = [];
    for (const [f, dates] of Object.entries(exposures)) {
      const r = REVIEWED[f];
      // Only dates that are future AND in-window reach `dates`, so a recorded date
      // going past is already a non-event and cannot fail a file. The one thing
      // that can is a date ARRIVING in range, which is the review this list is for.
      const unreviewed = r ? dates.filter(d => !r.dates.includes(d)) : dates;
      if (unreviewed.length === 0) continue;
      const nearest = Math.min(...dates.map(dayOf));
      const daysLeft = Math.round((nearest - today) / DAY);
      // Name the dates nobody has certified. Saying only "dates changed" sent a
      // reader looking for an edit to a file that had not been touched.
      if (daysLeft <= FAIL_WITHIN_DAYS) failing.push(`${f}: ${dates.join(", ")} (${daysLeft} day(s) until the first) — ${r ? `not yet reviewed: ${unreviewed.join(", ")}` : "unreviewed"}`);
    }
    expect(failing, "A test fixture date is about to be passed by the real clock in a file that also reads the clock. Review it: make the fixture clock-relative, or record it in REVIEWED with the reason the clock never meets it.").toEqual([]);
  });

  it("names what is coming, so the next review is not a surprise", () => {
    // Informational: printed in the run, never a failure on its own.
    const upcoming = Object.entries(exposures).filter(([f]) => !REVIEWED[f]).map(([f, d]) => `${f} → ${d[0]}`);
    // eslint-disable-next-line no-console
    if (upcoming.length) console.info(`[calendar-fixtures] ${upcoming.length} unreviewed file(s) with a fixture date inside ${WINDOW_DAYS} days:\n  ${upcoming.join("\n  ")}`);
    expect(Array.isArray(upcoming)).toBe(true);
  });
});
