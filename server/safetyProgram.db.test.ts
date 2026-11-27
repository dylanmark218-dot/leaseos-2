/**
 * 0228 — the Safety & Compliance Program Builder, wired.
 *
 * What these prove against a real database: the library seeds idempotently and
 * unverified; a policy's code is minted by the server; a version cannot be
 * approved by its preparer or edited after approval; an acknowledgement walks
 * read → understood → questions → sign and binds to the version hash, and a
 * new version resets it; the training matrix sees that; a corrective action's
 * verifier is not its completer; a recorded reference is not verified by its
 * recorder; another organization sees nothing; the ledger chain verifies.
 *
 * Every organization, person and policy here is a fixture.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import mysql from "mysql2/promise";
import { appRouter } from "./routers";

const DB_URL = process.env.DATABASE_URL;
const d = DB_URL ? describe : describe.skip;
let pool: mysql.Pool;
let seq = 228_000_000 + Math.floor(Math.random() * 50_000);   // its own band (0228); 190M is widgetsBoard's
const rnd = () => Math.random().toString(36).slice(2, 9).toUpperCase();

beforeAll(async () => { if (!DB_URL) return; pool = mysql.createPool({ uri: DB_URL, connectionLimit: 2 }); });
afterAll(async () => { await pool?.end(); });

const callerFor = (userId: number) => appRouter.createCaller({ req: {} as never, res: {} as never, user: { id: userId, role: "user" } as never });

async function org() {
  const orgRef = `ORG-${rnd()}`;
  await pool.execute("INSERT INTO organizations (orgRef, name, status) VALUES (?,?,'active')", [orgRef, `o ${orgRef}`]);
  return orgRef;
}
async function personIn(orgRef: string, role: string, workerType = "EMPLOYEE_DRIVER") {
  const userId = seq++;
  await pool.execute("INSERT INTO organizationMemberships (membershipRef, orgRef, userId, membershipType, status, effectiveFrom, createdByUserId) VALUES (?,?,?,'employee','active','2020-01-01',1)", [`MEM-${rnd()}`, orgRef, userId]);
  await pool.execute("INSERT INTO userRoleAssignments (userId, role, scopeType, grantedByUserId, grantedAt) VALUES (?,?,'global',1,NOW())", [userId, role]);
  await pool.execute("INSERT INTO organizationWorkers (workerRef, orgRef, userId, workerType, status, effectiveFrom, createdByUserId) VALUES (?,?,?,?,'active','2020-01-01',1)", [`WRK-${rnd()}`, orgRef, userId, workerType]);
  return userId;
}
/** A person in the platform (single-tenant) scope: a role and no organization membership. */
async function platformPerson(role: string) {
  const userId = seq++;
  await pool.execute("INSERT INTO userRoleAssignments (userId, role, scopeType, grantedByUserId, grantedAt) VALUES (?,?,'global',1,NOW())", [userId, role]);
  return userId;
}
/** A LeaseOS platform administrator (#61, F1.3): `users.role = "admin"` on the users row — no domain role, no membership. */
async function platformAdmin() {
  const userId = seq++;
  await pool.execute("INSERT INTO users (id, openId, role) VALUES (?,?,'admin')", [userId, `sp-admin-${userId}-${rnd()}`]);
  return userId;
}
const code = async (fn: () => Promise<unknown>) => { try { await fn(); return "ok"; } catch (e) { return (e as { code?: string }).code ?? "error"; } };
const message = async (fn: () => Promise<unknown>) => { try { await fn(); return ""; } catch (e) { return (e as { message?: string }).message ?? ""; } };

d("0228 — Safety & Compliance Program Builder", () => {
  it("runs the program from library to ledger for one organization, and keeps another organization out", async () => {
    const orgRef = await org();
    const safety = await personIn(orgRef, "safety", "SAFETY_COMPLIANCE");
    const manager = await personIn(orgRef, "management", "OFFICE_ADMIN");
    const driver = await personIn(orgRef, "driver");
    const auditor = await personIn(orgRef, "auditor", "OFFICE_ADMIN");
    const outsider = await personIn(await org(), "management", "OFFICE_ADMIN");
    const S = callerFor(safety), M = callerFor(manager), D = callerFor(driver), A = callerFor(auditor), X = callerFor(outsider);
    const PA = callerFor(await platformAdmin()), PB = callerFor(await platformAdmin());   // the shared library's writers

    // The library is platform-wide and outlives a test run: put the foundation templates back to skeletons so
    // this run proves the skeleton → draft → reviewed transitions itself rather than inheriting them.
    await pool.execute("UPDATE policyTemplates SET contentStatus = 'skeleton', contentHash = '' WHERE moduleKey IN ('company_foundation', 'ohs', 'nsc_trucking', 'oilfield_industrial') AND orgRef IS NULL");

    // --- library: seeded from code, idempotent, unverified
    const first = await PA.safetyProgram.syncCatalog();
    expect(first.modulesUpserted).toBe(14);
    expect(first.templateCount).toBeGreaterThan(250);
    const second = await PA.safetyProgram.syncCatalog();
    expect(second.templatesInserted).toBe(0); expect(second.referencesInserted).toBe(0);
    const catalog = await A.safetyProgram.catalog();
    expect(catalog.seeded).toBe(true);
    expect(catalog.templates.length).toBe(first.templateCount);
    expect(catalog.references.every(r => r.verificationStatus !== "verified" || r.referenceKey.length > 0)).toBe(true);
    const tpl = await A.safetyProgram.templateDetail({ templateKey: "company_foundation.health_and_safety_policy" });
    expect(tpl.contentStatus).toBe("skeleton"); expect(tpl.regulatoryBasis).toBe("not_inferred_from_template");
    expect(tpl.references.map(r => r.referenceKey)).toContain("ab.ohs_act.health_safety_program");

    // --- the driver may not manage the library or write policy; the auditor may read and not write
    expect(await code(() => D.safetyProgram.syncCatalog())).toBe("FORBIDDEN");
    expect(await message(() => S.safetyProgram.syncCatalog())).toMatch(/PLATFORM_AUTHORITY_REQUIRED/);   // an organization's safety lead does not write the shared library
    expect(await code(() => D.safetyProgram.policyCreate({ templateKey: "company_foundation.health_and_safety_policy" }))).toBe("FORBIDDEN");
    expect(await code(() => A.safetyProgram.policyCreate({ templateKey: "company_foundation.health_and_safety_policy" }))).toBe("FORBIDDEN");

    // --- content pack: skeleton → draft, idempotent, reviewed never overwritten
    const c1 = await PA.safetyProgram.syncContent();
    expect(c1.packs.map(p => [p.packRef, p.drafted, p.revised, p.unchanged, p.skippedReviewed.length, p.missingTemplates.length])).toEqual([
      ["ab_commercial_oilfield_v1.company_foundation", 19, 0, 0, 0, 0],
      ["ab_commercial_oilfield_v1.ohs", 39, 0, 0, 0, 0],
      ["ab_commercial_oilfield_v1.nsc_trucking", 41, 0, 0, 0, 0],
      ["ab_commercial_oilfield_v1.oilfield_industrial", 36, 0, 0, 0, 0],
    ]);
    const onlyOhs = await PA.safetyProgram.syncContent({ packRef: "ab_commercial_oilfield_v1.ohs" });
    expect(onlyOhs.packs.map(p => [p.packRef, p.unchanged])).toEqual([["ab_commercial_oilfield_v1.ohs", 39]]);   // one category at a time
    const c2 = await PA.safetyProgram.syncContent();
    expect(c2.packs.map(p => p.unchanged)).toEqual([19, 39, 41, 36]);
    expect(await code(() => PA.safetyProgram.syncContent({ packRef: "no.such.pack" }))).toBe("NOT_FOUND");
    expect(await code(() => D.safetyProgram.syncContent())).toBe("FORBIDDEN");
    expect(await message(() => S.safetyProgram.syncContent())).toMatch(/PLATFORM_AUTHORITY_REQUIRED/);
    const drafted = await A.safetyProgram.templateDetail({ templateKey: "company_foundation.health_and_safety_policy" });
    expect(drafted.contentStatus).toBe("draft");
    expect(drafted.sections.find(x => x.heading === "Policy statement")!.body).toMatch(/\{\{company\.name\}\} will provide a healthy and safe workplace/);
    await pool.execute("UPDATE policyTemplates SET contentStatus = 'reviewed' WHERE templateKey = 'company_foundation.quality_policy'");   // a person reviewed it
    const c3 = await PA.safetyProgram.syncContent();
    expect(c3.packs[0]!.skippedReviewed).toEqual(["company_foundation.quality_policy"]);
    await PA.safetyProgram.syncCatalog();   // the catalog sync never resets a drafted or reviewed template to a skeleton
    expect((await A.safetyProgram.templateDetail({ templateKey: "company_foundation.health_and_safety_policy" })).contentStatus).toBe("draft");

    // --- program: obligations and assembly
    const profile = { jurisdictions: ["CA-AB"], workforceSize: 24, nscCarrier: true, federalCarrier: false, oilfield: true, hydrovac: true, groundDisturbance: false, dangerousGoods: true, workingAlone: true };
    const ob = await S.safetyProgram.obligations({ profile });
    expect(ob.obligations.find(o => o.key === "nsc_programs")!.applies).toBe(true);
    expect(ob.recommendedPacks.map(p => p.packKey)).toEqual(expect.arrayContaining(["core", "ab_ohs", "ab_nsc", "oilfield", "hydrovac", "ground_disturbance"]));
    expect(await code(() => S.safetyProgram.assemble())).toBe("BAD_REQUEST");   // nothing set up yet
    const prog = await S.safetyProgram.programSet({ name: "ABC Vac Ltd. safety management system", profile, packKeys: ["ab_ohs", "ab_nsc", "oilfield", "hydrovac", "ground_disturbance"], activate: true });
    expect(prog.packKeys[0]).toBe("core");
    expect(prog.templateCount).toBeGreaterThan(100);
    const asm = await A.safetyProgram.assemble();
    expect(asm.coverage).toEqual({ templates: prog.templateCount, policiesCreated: 0, policiesApproved: 0 });
    expect(asm.outline.some(m => m.moduleKey === "ground_disturbance")).toBe(true);
    expect((await X.safetyProgram.programGet()).program).toBeNull();

    // --- policy: code minted by the server, sequence per prefix and kind
    const p1 = await S.safetyProgram.policyCreate({ templateKey: "company_foundation.health_and_safety_policy" });
    expect(p1.policyCode).toBe("HSE-POL-001");
    expect(p1.sections.map(s => s.heading)).toContain("Policy statement");
    const p2 = await S.safetyProgram.policyCreate({ templateKey: "company_foundation.stop_work_authority" });
    expect(p2.policyCode).toBe("HSE-POL-002");
    const p3 = await S.safetyProgram.policyCreate({ templateKey: "ohs.field_level_hazard_assessment_flha" });
    expect(p3.policyCode).toBe("OHS-FRM-001");
    expect(await code(() => X.safetyProgram.policyDetail({ policyRef: p1.policyRef }))).toBe("NOT_FOUND");   // another organization: not found, never forbidden
    expect((await A.safetyProgram.assemble()).coverage.policiesCreated).toBe(3);

    // --- a first draft rendered from the template, with the company's own name and officers
    const effective = new Date(Date.now() + 7 * 86_400_000);   // clock-relative: the rendered date is whatever was passed, never compared with now
    const fromTpl = await S.safetyProgram.versionDraftFromTemplate({ policyRef: p2.policyRef, president: "D. Mark", effectiveFrom: effective });
    expect(fromTpl.templateContentStatus).toBe("draft");
    expect(fromTpl.unresolvedMergeFields).toEqual([]);   // this template names no safety manager; the president was supplied
    const purpose = fromTpl.sections.find(x => x.heading === "Purpose")!.body;
    expect(purpose).toMatch(/working for ABC Vac Ltd\. safety management system/); expect(purpose).not.toMatch(/\{\{company\.name\}\}/);
    expect(fromTpl.sections.find(x => x.heading === "Revision history")!.body).toContain(`| 1.0 | ${effective.toISOString().slice(0, 10)} |`);
    expect(await code(() => S.safetyProgram.versionDraftFromTemplate({ policyRef: p2.policyRef }))).toBe("BAD_REQUEST");   // one open draft
    await S.safetyProgram.versionWithdraw({ versionRef: fromTpl.versionRef, reason: "fixture: keep POL-002 without an approved version" });
    const p4 = await S.safetyProgram.policyCreate({ templateKey: "company_foundation.management_commitment_statement" });
    expect(p4.policyCode).toBe("HSE-STM-001");
    const commit = await S.safetyProgram.versionDraftFromTemplate({ policyRef: p4.policyRef, president: "D. Mark" });
    expect(commit.unresolvedMergeFields).toEqual(["company.safetyManager"]);   // not supplied, so not invented: it stays visible in the text
    expect(commit.sections.find(x => x.heading === "Commitment")!.body).toMatch(/\{\{company\.safetyManager\}\} is the designated safety authority/);
    const p5 = await S.safetyProgram.policyCreate({ templateKey: "ground_disturbance.hand_exposure_zone" });   // ground disturbance has no content pack yet
    expect(p5.policyCode).toBe("GD-PRC-001");
    const skel = await S.safetyProgram.versionDraftFromTemplate({ policyRef: p5.policyRef });   // a skeleton template drafts as headings
    const flha = await S.safetyProgram.versionDraftFromTemplate({ policyRef: p3.policyRef });   // the FLHA form now has content
    expect(flha.templateContentStatus).toBe("draft"); expect(flha.unresolvedMergeFields).toEqual([]);
    expect(flha.sections[0]!.body).toMatch(/^ABC Vac Ltd\. safety management system — OHS-FRM-001 v1\.0\. Field Level Hazard Assessment/);
    expect(skel.templateContentStatus).toBe("skeleton"); expect(skel.sections.every(x => x.body === "")).toBe(true); expect(skel.unresolvedMergeFields).toEqual([]);
    const blank = await S.safetyProgram.policyCreate({ moduleKey: "ohs", documentKind: "policy", title: "Blank policy" });
    expect(await code(() => S.safetyProgram.versionDraftFromTemplate({ policyRef: blank.policyRef }))).toBe("BAD_REQUEST");   // no template

    // --- version: prepared by safety, approvable only by someone else, immutable after
    const sections = p1.sections.map(s => ({ heading: s.heading, body: s.heading === "Policy statement" ? "ABC Vac Ltd. is committed to the health and safety of every worker." : "" }));
    const v1 = await S.safetyProgram.versionDraft({ policyRef: p1.policyRef, sections, bodyMarkdown: "" });
    expect(v1.versionLabel).toBe("1.0");
    expect(await code(() => S.safetyProgram.versionDraft({ policyRef: p1.policyRef, sections, bodyMarkdown: "" }))).toBe("BAD_REQUEST");   // one open draft at a time
    expect(await message(() => S.safetyProgram.versionApprove({ versionRef: v1.versionRef }))).toMatch(/prepared a version cannot approve/);
    expect(await code(() => D.safetyProgram.versionApprove({ versionRef: v1.versionRef }))).toBe("FORBIDDEN");
    const approved = await M.safetyProgram.versionApprove({ versionRef: v1.versionRef, approvalNote: "Reviewed against the Alberta OHS Act" });
    expect(approved.supersededVersionId).toBeNull();
    expect(approved.nextReviewDueAt.getTime()).toBeGreaterThan(Date.now());
    expect(await message(() => S.safetyProgram.versionEdit({ versionRef: v1.versionRef, sections, bodyMarkdown: "changed" }))).toMatch(/immutable/);
    const detail = await A.safetyProgram.policyDetail({ policyRef: p1.policyRef });
    expect(detail.policy.status).toBe("active"); expect(detail.versions[0]!.state).toBe("approved");
    expect(detail.versions[0]!.approvedByUserId).toBe(manager); expect(detail.versions[0]!.preparedByUserId).toBe(safety);
    expect((await A.safetyProgram.assemble()).coverage.policiesApproved).toBe(1);

    // --- acknowledgement: self-scoped, stepwise, bound to the version hash
    const mine = await D.safetyProgram.myPolicies();
    expect(mine.map(m => m.policyCode)).toEqual(["HSE-POL-001"]);   // POL-002 has no approved version; the FLHA form needs no acknowledgement
    expect(mine[0]!.nextStep).toBe("read");
    expect(await message(() => D.safetyProgram.acknowledge({ policyRef: p1.policyRef, step: "sign" }))).toMatch(/Read, understood and questions/);
    await D.safetyProgram.acknowledge({ policyRef: p1.policyRef, step: "read" });
    expect(await code(() => D.safetyProgram.acknowledge({ policyRef: p1.policyRef, step: "questions" }))).toBe("FORBIDDEN");
    await D.safetyProgram.acknowledge({ policyRef: p1.policyRef, step: "understood" });
    await D.safetyProgram.acknowledge({ policyRef: p1.policyRef, step: "questions", questionsNote: "Asked about contractor coverage; answered by the safety manager" });
    const signed = await D.safetyProgram.acknowledge({ policyRef: p1.policyRef, step: "sign" });
    expect(signed.signatureHash).toMatch(/^[a-f0-9]{64}$/);
    expect(signed.versionHash).toBe(detail.versions[0]!.versionHash);
    expect((await D.safetyProgram.myPolicies())[0]!.nextStep).toBe("done");
    const status = await S.safetyProgram.acknowledgementStatus({ policyRef: p1.policyRef });
    expect(status.workforce).toBe(4);
    expect(status.signed.map(s => s.userId)).toEqual([driver]);
    expect(status.outstanding.map(o => o.userId).sort()).toEqual([safety, manager, auditor].sort());
    expect(await code(() => S.safetyProgram.acknowledge({ policyRef: p2.policyRef, step: "read" }))).toBe("FORBIDDEN");   // no approved version

    // --- training matrix: the signature counts until the policy moves on
    const req = await S.safetyProgram.trainingRequirementUpsert({ positionCode: "EMPLOYEE_DRIVER", requirementKind: "policy_acknowledgement", policyRef: p1.policyRef, title: "Acknowledge the H&S policy" });
    await S.safetyProgram.trainingRequirementUpsert({ positionCode: "EMPLOYEE_DRIVER", requirementKind: "external_certificate", qualificationCode: "H2S", title: "H2S Alive", renewalMonths: 36 });
    expect(await code(() => S.safetyProgram.trainingRequirementUpsert({ positionCode: "EMPLOYEE_DRIVER", requirementKind: "external_certificate", title: "no code" }))).toBe("BAD_REQUEST");
    const run1 = await S.safetyProgram.trainingMatrixCompute();
    expect(run1.workers).toBe(4);
    expect(run1.summary).toMatchObject({ total: 2, compliant: 1, missing: 1 });   // only the driver holds EMPLOYEE_DRIVER; H2S is missing
    const m1 = await A.safetyProgram.trainingMatrix({ userId: driver });
    expect(m1.rows.find(r => r.requirementRef === req.requirementRef)).toMatchObject({ status: "compliant", evidenceKind: "policy_acknowledgement" });

    const v2 = await S.safetyProgram.versionDraft({ policyRef: p1.policyRef, sections, bodyMarkdown: "Revision: adds subcontractors.", changeSummary: "Extends scope to subcontractors" });
    await M.safetyProgram.versionApprove({ versionRef: v2.versionRef });
    const after = await A.safetyProgram.policyDetail({ policyRef: p1.policyRef });
    expect(after.versions.map(v => v.state)).toEqual(["superseded", "approved"]);
    expect(after.versions[1]!.previousVersionHash).toBe(after.versions[0]!.versionHash);
    expect((await D.safetyProgram.myPolicies())[0]!.nextStep).toBe("read");   // the new version needs its own signature
    const run2 = await S.safetyProgram.trainingMatrixCompute();
    expect(run2.summary.missing).toBe(2);
    expect((await A.safetyProgram.trainingMatrix()).computationRef).toBe(run2.computationRef);   // the earlier run is history, not current
    // A verified H2S holding reaches the matrix through the canonical qualification adapter, never a direct read.
    await pool.execute("INSERT INTO workerQualifications (holdingRef, tenantId, userId, code, issuedAt, expiresAt, verificationState, verifiedByUserId, verifiedAt, recordedByUserId, recordedAt) VALUES (?,?,?,'H2S',NOW(),DATE_ADD(NOW(), INTERVAL 900 DAY),'verified',?,NOW(),?,NOW())", [`WQ-${rnd()}`, orgRef, driver, safety, safety]);
    const run3 = await S.safetyProgram.trainingMatrixCompute();
    expect(run3.summary).toMatchObject({ total: 2, compliant: 1, missing: 1 });
    expect((await A.safetyProgram.trainingMatrix({ userId: driver })).rows.find(r => r.status === "compliant")).toMatchObject({ evidenceKind: "worker_qualification" });

    // --- reviews, overlays, corrective actions
    const rv = await S.safetyProgram.reviewSchedule({ policyRef: p1.policyRef, reviewType: "post_incident" });
    const done = await M.safetyProgram.reviewComplete({ reviewRef: rv.reviewRef, outcome: "revision_required", findings: "Add a section on client site rules" });
    expect(done.correctiveActionRef).toMatch(/^CA-/);
    await S.safetyProgram.overlaySet({ clientName: "Suncor", policyRef: p1.policyRef, title: "Suncor site rules overlay", requirements: [{ requirement: "Site-specific orientation before first entry" }] });
    expect((await A.safetyProgram.overlayList({ clientName: "Suncor" })).length).toBe(1);
    const ca = await S.safetyProgram.correctiveActionOpen({ sourceType: "cor_gap", title: "Record a drill", description: "No emergency drill in 12 months", assignedToUserId: safety, dueAt: new Date(Date.now() - 86_400_000) });
    const list = await A.safetyProgram.correctiveActionList({ overdueOnly: true });
    expect(list.map(a => a.actionRef)).toContain(ca.actionRef);
    expect(await code(() => S.safetyProgram.correctiveActionVerify({ actionRef: ca.actionRef, verificationNote: "not yet done" }))).toBe("FORBIDDEN");   // not completed
    expect(await code(() => S.safetyProgram.correctiveActionProgress({ actionRef: ca.actionRef, transition: "complete" }))).toBe("BAD_REQUEST");   // no note
    await S.safetyProgram.correctiveActionProgress({ actionRef: ca.actionRef, transition: "complete", note: "Drill held 2026-09-20 with muster count" });
    expect(await message(() => S.safetyProgram.correctiveActionVerify({ actionRef: ca.actionRef, verificationNote: "looks fine" }))).toMatch(/completed an action cannot verify/);
    await M.safetyProgram.correctiveActionVerify({ actionRef: ca.actionRef, verificationNote: "Muster sheet on file" });

    // --- references: shared by every organization, so written and verified only with platform authority (F1.3); recorder never verifies
    const rk = `ab.test_${rnd().toLowerCase()}`;
    expect(await message(() => S.safetyProgram.referenceUpsert({ referenceKey: rk, jurisdiction: "CA-AB", authority: "Alberta", instrument: "Test instrument", title: "Test reference" }))).toMatch(/PLATFORM_AUTHORITY_REQUIRED/);
    await PA.safetyProgram.referenceUpsert({ referenceKey: rk, jurisdiction: "CA-AB", authority: "Alberta", instrument: "Test instrument", title: "Test reference" });
    expect(await code(() => M.safetyProgram.referenceVerify({ referenceKey: rk, verificationNote: "an organization verifying for everyone" }))).toBe("FORBIDDEN");
    expect(await message(() => PA.safetyProgram.referenceVerify({ referenceKey: rk, verificationNote: "checked" }))).toMatch(/recorded a reference cannot verify/);
    expect((await PB.safetyProgram.referenceVerify({ referenceKey: rk, verificationNote: "Checked against the consolidated instrument" })).verificationStatus).toBe("verified");
    await PA.safetyProgram.referenceUpsert({ referenceKey: rk, jurisdiction: "CA-AB", authority: "Alberta", instrument: "Test instrument (amended)", title: "Test reference" });
    expect((await A.safetyProgram.referenceList({ jurisdiction: "CA-AB" })).find(r => r.referenceKey === rk)!.verificationStatus).toBe("unverified");   // an edited citation is unverified again

    // --- readiness and package
    const cor = await A.safetyProgram.corReadiness();
    expect(cor.elements.map(e => e.key)).toContain("document_control");
    expect(cor.elements.find(e => e.key === "document_control")!.reasons.join(" ")).toMatch(/not yet verified/);
    expect(cor.elements.find(e => e.key === "training")!.status).toBe("gap");
    const pkg = await A.safetyProgram.vendorPackageManifest();
    expect(pkg.complete).toBe(false);
    expect(pkg.missing).toContain("COR / SECOR");
    expect(pkg.sections.find(s => s.key === "safety_manual")!.present).toBe(true);

    // --- the ledger
    const ev = await A.safetyProgram.events({ subjectType: "policy", subjectRef: p1.policyRef, verifyChain: true });
    expect(ev.events.map(e => e.eventType)).toContain("policy.created");
    expect(ev.chain).toMatchObject({ intact: true, brokenAt: null });
    expect((await X.safetyProgram.events({ subjectType: "policy", subjectRef: p1.policyRef })).events).toEqual([]);
  }, 120_000);

  it("refuses every identifier from another organization, keeps platform work out of an organization's view, and keeps one chain under concurrency", async () => {
    const orgA = await org(), orgB = await org();
    const safety = await personIn(orgA, "safety", "SAFETY_COMPLIANCE");
    const driver = await personIn(orgA, "driver");
    const outsider = await personIn(orgB, "management", "OFFICE_ADMIN");
    const otherWorker = await personIn(orgB, "driver");
    const S = callerFor(safety), X = callerFor(outsider);
    const PS = callerFor(await platformPerson("safety")), PM = callerFor(await platformPerson("management"));
    await callerFor(await platformAdmin()).safetyProgram.syncCatalog();

    // Fixtures that belong to organization B.
    const [entA] = await pool.execute<mysql.ResultSetHeader>("INSERT INTO financialEntities (orgRef, entityRef, legalName, taxpayerType, jurisdiction, status) VALUES (?,?,?,'corporation','CA-AB','active')", [orgA, `ENT-${rnd()}`, "A Vac Ltd."]);
    const [entB] = await pool.execute<mysql.ResultSetHeader>("INSERT INTO financialEntities (orgRef, entityRef, legalName, taxpayerType, jurisdiction, status) VALUES (?,?,?,'corporation','CA-AB','active')", [orgB, `ENT-${rnd()}`, "B Haul Inc."]);
    const [custB] = await pool.execute<mysql.ResultSetHeader>("INSERT INTO customerAccounts (orgRef, accountRef, financialEntityId, name) VALUES (?,?,?,?)", [orgB, `CA-${rnd()}`, entB.insertId, "B's client"]);
    const [evB] = await pool.execute<mysql.ResultSetHeader>("INSERT INTO evidenceRecords (title, category, capturedAt, capturedBy) VALUES ('B evidence','other',NOW(),?)", [otherWorker]);
    const overlayB = (await X.safetyProgram.overlaySet({ clientName: "B client", title: "B overlay", requirements: [{ requirement: "B rule" }] })).overlayRef;

    const profile = { jurisdictions: ["CA-AB"], workforceSize: 3, nscCarrier: false, federalCarrier: false, oilfield: false, hydrovac: false, groundDisturbance: false, dangerousGoods: false, workingAlone: false };
    // financialEntityId: another organization's entity is not found; the caller's own is accepted.
    expect(await code(() => S.safetyProgram.programSet({ name: "A program", financialEntityId: entB.insertId, profile, packKeys: ["ab_ohs"] }))).toBe("NOT_FOUND");
    expect((await S.safetyProgram.programSet({ name: "A program", financialEntityId: entA.insertId, profile, packKeys: ["ab_ohs"] })).programRef).toMatch(/^SPRG-/);
    // user ids: owner, assignee and named matrix workers must be the caller's own people.
    expect(await code(() => S.safetyProgram.policyCreate({ templateKey: "company_foundation.health_and_safety_policy", ownerUserId: otherWorker }))).toBe("NOT_FOUND");
    const pol = await S.safetyProgram.policyCreate({ templateKey: "company_foundation.health_and_safety_policy", ownerUserId: driver });
    expect(await code(() => S.safetyProgram.correctiveActionOpen({ sourceType: "other", title: "cross assign", description: "assign across", assignedToUserId: otherWorker, dueAt: new Date(Date.now() + 86_400_000) }))).toBe("NOT_FOUND");
    expect(await code(() => S.safetyProgram.trainingMatrixCompute({ workers: [{ userId: otherWorker, positionCode: "EMPLOYEE_DRIVER" }] }))).toBe("NOT_FOUND");
    // customer account, evidence and overlay references: B's are not found from A.
    expect(await code(() => S.safetyProgram.overlaySet({ clientName: "Client X", title: "Overlay X", customerAccountId: custB.insertId, requirements: [{ requirement: "Rule R" }] }))).toBe("NOT_FOUND");
    expect(await code(() => S.safetyProgram.overlaySet({ clientName: "Client X", title: "Overlay X", sourceEvidenceRecordId: evB.insertId, requirements: [{ requirement: "Rule R" }] }))).toBe("NOT_FOUND");
    expect(await code(() => S.safetyProgram.versionDraft({ policyRef: pol.policyRef, sections: [{ heading: "Purpose", body: "x" }], bodyMarkdown: "", clientOverlayRefs: [overlayB] }))).toBe("NOT_FOUND");
    expect(await code(() => S.safetyProgram.trainingRequirementUpsert({ positionCode: "EMPLOYEE_DRIVER", requirementKind: "client_orientation", qualificationCode: "B_ORIENT", title: "Orientation", overlayRef: overlayB }))).toBe("NOT_FOUND");
    const own = await S.safetyProgram.correctiveActionOpen({ sourceType: "other", title: "own action", description: "own", assignedToUserId: driver, dueAt: new Date(Date.now() + 86_400_000) });
    expect(await code(() => S.safetyProgram.correctiveActionProgress({ actionRef: own.actionRef, transition: "complete", note: "done", evidenceRecordId: evB.insertId }))).toBe("NOT_FOUND");
    // B never sees A's records.
    expect(await code(() => X.safetyProgram.policyDetail({ policyRef: pol.policyRef }))).toBe("NOT_FOUND");
    expect(await code(() => X.safetyProgram.correctiveActionProgress({ actionRef: own.actionRef, transition: "start" }))).toBe("NOT_FOUND");

    // Platform events (the catalog sync above) are the platform scope's, not an organization's.
    expect((await S.safetyProgram.events({ subjectType: "catalog" })).events).toEqual([]);
    expect((await PS.safetyProgram.events({ subjectType: "catalog" })).events.length).toBeGreaterThan(0);

    // The single tenant's workforce is people with no organization: neither A's nor B's appear in it.
    const pp = await PS.safetyProgram.policyCreate({ templateKey: "company_foundation.stop_work_authority" });
    const pv = await PS.safetyProgram.versionDraftFromTemplate({ policyRef: pp.policyRef });
    await PM.safetyProgram.versionApprove({ versionRef: pv.versionRef });
    const st = await PS.safetyProgram.acknowledgementStatus({ policyRef: pp.policyRef });
    const listed = new Set([...st.signed.map(x => x.userId), ...st.outstanding.map(x => x.userId)]);
    for (const u of [safety, driver, outsider, otherWorker]) expect(listed.has(u), `user ${u} is in an organization`).toBe(false);

    // Concurrent writers extend the chain instead of forking it.
    await Promise.all(Array.from({ length: 6 }, (_, i) => S.safetyProgram.correctiveActionOpen({ sourceType: "other", title: `concurrent ${i}`, description: "concurrent", assignedToUserId: driver, dueAt: new Date(Date.now() + 86_400_000) })));
    expect((await S.safetyProgram.events({ verifyChain: true, limit: 1 })).chain).toMatchObject({ intact: true, brokenAt: null });
    const [[dupes]] = await pool.execute<mysql.RowDataPacket[]>("SELECT COUNT(*) AS n FROM (SELECT previousHash FROM safetyProgramEvents WHERE previousHash IS NOT NULL GROUP BY previousHash HAVING COUNT(*) > 1) d");
    expect(Number(dupes!.n)).toBe(0);
  }, 120_000);

  it("writes the shared library only with platform authority (#61, F1.3), and every organization still reads it", async () => {
    const orgA = await org(), orgB = await org();
    const driverA = await personIn(orgA, "driver");                                   // an ordinary company user
    const adminA = await personIn(orgA, "management", "OFFICE_ADMIN");                // a company administrator: manage + verify, no platform authority
    const auditorA = await personIn(orgA, "auditor", "OFFICE_ADMIN");
    const adminB = await personIn(orgB, "management", "OFFICE_ADMIN");                // another tenant's administrator
    const unaffiliated = await platformPerson("management");                         // the single tenant's manager: no membership is not platform authority
    const pa = await platformAdmin(), pb = await platformAdmin();
    const memberAdmin = await personIn(orgA, "driver");                               // a platform admin who also belongs to an organization
    await pool.execute("INSERT INTO users (id, openId, role) VALUES (?,?,'admin')", [memberAdmin, `sp-admin-${memberAdmin}-${rnd()}`]);
    const PA = callerFor(pa), PB = callerFor(pb);
    const claimsAdmin = appRouter.createCaller({ req: {} as never, res: {} as never, user: { id: adminA, role: "admin" } as never });   // a session's claim is not authority
    const rk = `pa.test_${rnd().toLowerCase()}`;
    const cite = (title: string) => ({ referenceKey: rk, jurisdiction: "CA-AB", authority: "FIXTURE AUTHORITY", instrument: "FIXTURE INSTRUMENT — not a real regulation", title });
    const rows = async () => (await pool.execute<mysql.RowDataPacket[]>("SELECT title, verificationStatus, recordedByUserId, verifiedByUserId FROM regulatoryReferences WHERE referenceKey = ?", [rk]))[0];

    // Refused, every one of them, for every library write — before and after the reference exists.
    const refused: [string, ReturnType<typeof callerFor>][] = [["ordinary user", callerFor(driverA)], ["company administrator", callerFor(adminA)], ["another tenant", callerFor(adminB)], ["unaffiliated manager", callerFor(unaffiliated)], ["session claiming admin", claimsAdmin]];
    for (const [who, c] of refused) {
      expect(await message(() => c.safetyProgram.referenceUpsert(cite("not theirs to write"))), who).toMatch(/PLATFORM_AUTHORITY_REQUIRED/);
      expect(await message(() => c.safetyProgram.syncCatalog()), who).toMatch(/PLATFORM_AUTHORITY_REQUIRED/);
      expect(await message(() => c.safetyProgram.syncContent({ packRef: "ab_commercial_oilfield_v1.ohs" })), who).toMatch(/PLATFORM_AUTHORITY_REQUIRED/);
    }
    expect(await rows()).toEqual([]);

    // Platform authority creates, then updates; an edited citation is unverified again.
    expect(await PA.safetyProgram.referenceUpsert(cite("Platform reference"))).toEqual({ referenceKey: rk, verificationStatus: "unverified" });
    expect(await rows()).toMatchObject([{ title: "Platform reference", verificationStatus: "unverified", recordedByUserId: pa }]);
    for (const [who, c] of refused) {
      expect(await message(() => c.safetyProgram.referenceVerify({ referenceKey: rk, verificationNote: "an organization verifying for everyone" })), who).toMatch(/PLATFORM_AUTHORITY_REQUIRED/);
    }
    // Verification: another platform administrator; the recorder never verifies its own.
    expect(await message(() => PA.safetyProgram.referenceVerify({ referenceKey: rk, verificationNote: "checked" }))).toMatch(/recorded a reference cannot verify/);
    expect((await PB.safetyProgram.referenceVerify({ referenceKey: rk, verificationNote: "Checked against the fixture instrument" })).verificationStatus).toBe("verified");
    expect(await rows()).toMatchObject([{ verificationStatus: "verified", verifiedByUserId: pb }]);
    // users.role decides, not membership: a platform admin who belongs to an organization still has platform authority.
    await callerFor(memberAdmin).safetyProgram.referenceUpsert(cite("Platform reference (amended)"));
    expect(await rows()).toMatchObject([{ title: "Platform reference (amended)", verificationStatus: "unverified", recordedByUserId: memberAdmin }]);
    expect(await message(() => callerFor(adminA).safetyProgram.referenceUpsert(cite("rewritten by a tenant")))).toMatch(/PLATFORM_AUTHORITY_REQUIRED/);
    expect(await rows()).toMatchObject([{ title: "Platform reference (amended)" }]);

    // Every organization reads the shared catalog, unchanged by who may write it.
    for (const reader of [adminA, auditorA, adminB]) {
      expect((await callerFor(reader).safetyProgram.referenceList({ jurisdiction: "CA-AB" })).find(r => r.referenceKey === rk)?.title).toBe("Platform reference (amended)");
    }
    expect((await callerFor(auditorA).safetyProgram.catalog()).seeded).toBe(true);

    // Authority is read from the users row on every call: a demoted administrator is refused at once.
    await pool.execute("UPDATE users SET role = 'user' WHERE id = ?", [pb]);
    expect(await message(() => PB.safetyProgram.referenceVerify({ referenceKey: rk, verificationNote: "after demotion" }))).toMatch(/PLATFORM_AUTHORITY_REQUIRED/);
    // Every refusal is on the authorization trail, as platform authority.
    const [[denied]] = await pool.execute<mysql.RowDataPacket[]>("SELECT COUNT(*) AS n FROM authorizationDecisions WHERE actorUserId = ? AND procedureName = 'safetyProgram.referenceUpsert' AND permission = 'platform.authority' AND outcome = 'denied_permission'", [adminA]);
    expect(Number(denied!.n)).toBeGreaterThanOrEqual(2);
  }, 120_000);

  it("holds each scope to its own training requirements: the single tenant's never reach an organization, nor one organization's another", async () => {
    const orgA = await org(), orgB = await org();
    const safetyA = callerFor(await personIn(orgA, "safety", "SAFETY_COMPLIANCE")), driverA = await personIn(orgA, "driver");
    const safetyB = callerFor(await personIn(orgB, "safety", "SAFETY_COMPLIANCE"));
    const single = callerFor(await platformPerson("safety"));                          // the historical single tenant (scopeKey "platform")
    const position = `POS_${rnd()}`;
    const requirement = (title: string) => ({ positionCode: position, requirementKind: "company_training" as const, qualificationCode: `Q_${rnd()}`, title, enforcement: "block" as const });
    const listed = async (c: ReturnType<typeof callerFor>) => (await c.safetyProgram.trainingRequirementList({ positionCode: position })).map(r => r.title).sort();

    const st = await single.safetyProgram.trainingRequirementUpsert(requirement("single tenant's own requirement"));
    const a = await safetyA.safetyProgram.trainingRequirementUpsert(requirement("A's own requirement"));
    expect(await listed(single)).toEqual(["single tenant's own requirement"]);
    expect(await listed(safetyA)).toEqual(["A's own requirement"]);
    expect(await listed(safetyB)).toEqual([]);

    // A's matrix for this position is computed from A's requirement alone — the single tenant's is never enforced on A.
    await safetyA.safetyProgram.trainingMatrixCompute({ workers: [{ userId: driverA, positionCode: position }] });
    const refs = (await safetyA.safetyProgram.trainingMatrix({ userId: driverA })).rows.map(r => r.requirementRef);
    expect(refs).toContain(a.requirementRef);
    expect(refs).not.toContain(st.requirementRef);
    // …and the single tenant cannot edit A's, nor A the single tenant's.
    expect(await code(() => single.safetyProgram.trainingRequirementUpsert({ ...requirement("rewritten"), requirementRef: a.requirementRef }))).toBe("NOT_FOUND");
    expect(await code(() => safetyA.safetyProgram.trainingRequirementUpsert({ ...requirement("rewritten"), requirementRef: st.requirementRef }))).toBe("NOT_FOUND");
  }, 120_000);
});
