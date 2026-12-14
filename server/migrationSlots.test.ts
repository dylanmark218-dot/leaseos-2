/**
 * B23.1A — the migration slot guard, and proof that it catches a NEW collision.
 *
 * B23.1 added a guard that read the real tree. That checks today's state but
 * says nothing about whether the guard would notice tomorrow's mistake — and a
 * guard nobody can test is a guard nobody trusts. The logic now lives in
 * `_core/migrationSlots.ts` as a pure function, so this file can hand it a
 * synthetic tree containing exactly the mistake we are trying to prevent.
 *
 * Why this matters at all: `apply-migrations.sh` applies `drizzle/*.sql` in
 * `sort` order and `_journal.json` has been dead since 0018, so the filename is
 * the whole registry. Two files in one slot let a merge reorder dependent DDL
 * with every other gate still passing.
 */
import { readdirSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  auditMigrationSlots,
  describeFinding,
  headSlot,
  KNOWN_DUPLICATE_SLOTS,
  RESERVED_SLOTS,
} from "./_core/migrationSlots";

const files = readdirSync("drizzle").filter(f => f.endsWith(".sql")).sort();

describe("the real tree", () => {
  it("has no collision, malformed name or reserved-slot occupant beyond the one inherited", () => {
    const findings = auditMigrationSlots(files);
    expect(findings.map(describeFinding)).toEqual([]);
  });

  it("still carries the inherited 0157 duplicate, so the allowlist is not stale", () => {
    // If somebody ever does reconcile 0157, this fails and the allowlist entry
    // should be deleted with it. An allowlist that outlives its debt is how the
    // next collision gets waved through.
    const dupes = files.filter(f => f.startsWith("0157_"));
    expect(dupes).toHaveLength(2);
    expect(Object.keys(KNOWN_DUPLICATE_SLOTS)).toEqual(["0157"]);
  });

  it("numbers each checkpoint above every slot in use in any lineage of this repository", () => {
    // 0169 — the slot the B23.0 report suggested — is occupied by two different
    // migrations in other lineages (`0169_defect_resolution` in three,
    // `0169_print_audit` in a fourth). 0170 was the first free everywhere.
    expect(files).toContain("0207_organization_scoped_role_grants.sql");   // renumbered from 0170 on merging main, which took 0170
    // Since then main has carried one 0169 of its own (the reconciled defect-resolution migration);
    // what this checkpoint promised is that it added none.
    expect(files.filter(f => f.startsWith("0169_"))).toEqual(["0169_defect_resolution.sql"]);
    // B23.2: 0175. By the time this checkpoint allocated, `origin/main` had
    // reached 0174 and 0170 itself had become a three-way collision across
    // lineages (dispatch_role_types and driver_portfolio_events took it too).
    // head+1 on this branch would have collided three times over.
    expect(files).toContain("0208_organization_invitations.sql");   // renumbered from 0175 on merging main, which took 0175
    // Main has since taken 0209 (0209_operating_zone_scope, P0-A2.1), above this checkpoint's two; the
    // ledger applies by name, so 0207/0208 still run on a database that already has 0209.
    // The driver portfolio (#16) then took 0210–0212, yielding 0202–0204 to Live Assist, which merged first.
    // SA1 (Sign & Attest) holds 0214–0216 on this branch, below v23.31's 0217–0219, which were renumbered
    // around them; both lineages apply by name.
    // v23.31 took 0217–0219 (Customer, Contract and Rate Management): 0210–0216 are claimed by open
    // branches, so head+1 would have collided; the register records the scan.
    expect(files).toContain("0219_job_commercial_context.sql");
    // The ELD event ledger took 0220, its fourth number for the same file (0170 → 0179 → 0187 → 0220):
    // every lower slot above main's head was held by some open branch when it was claimed, and the
    // register records each scan.
    expect(files).toContain("0220_eld_event_ledger.sql");
    // Mechanic Portal CP2 took 0221–0222 (defect lifecycle and its guards): 0220 is claimed by
    // `claude/eld-compliance-intelligence-ramlrd`, so head+1 would have collided; the register records the scan.
    expect(files).toContain("0222_defect_lifecycle_guards.sql");
    // ELD checkpoint 2c took 0224 (duty-day designations): 0223 is held by
    // `claude/integration-hub-subsystem-6nzrkw`, so head+1 would have collided; the register records the scan.
    expect(files).toContain("0224_eld_duty_day_designations.sql");
    // Payroll P1 took 0226 (compensation agreements): 0220–0225 are claimed by open branches (ELD, integration
    // hub, CI stabilization), so head+1 would have collided twice; drafted as 0224 and moved before it was applied.
    expect(files).toContain("0226_payroll_compensation_agreements.sql");
    // Payroll P2 took 0227 (pay schedules): 0223–0225 are still claimed by open branches, below main's 0226.
    expect(files).toContain("0227_payroll_pay_schedules.sql");
    // The Safety & Compliance Program Builder took 0228. It was drafted as 0182 when that was free everywhere;
    // on merging main, document control had claimed 0182 and main's head was 0227, so it moved to 0228,
    // the first slot free on main and on all 131 remote branches at the scan.
    expect(files).toContain("0228_safety_program_builder.sql");
    expect(files.filter(f => f.startsWith("0182_"))).toEqual([]);
    // Payroll P3 was drafted as 0228 and moved to 0234 on merging main: the Safety Program Builder took 0228 on main,
    // integration hub holds 0229–0232 and three open branches hold 0233. No environment had applied it.
    expect(files).toContain("0234_payroll_time_candidates_exceptions.sql");
    expect(files.filter(f => f.startsWith("0228_payroll"))).toEqual([]);
    // Payroll P4 took 0235 (employee expenses and reimbursements): scanned immediately before it was written. Main
    // then reserved 0234–0235 for payroll P4 and went on above them (0236–0241); the ledger applies by name.
    expect(files).toContain("0235_payroll_expense_reimbursements.sql");
    // The Integration Hub took 0220–0223 (connectors/contracts, sync, dead letters, conflicts + the nullable
    // connector links); renumbered 2026-10-03 to 0229–0232 when main took 0221/0222 and 0226/0227 and other
    // branches held 0220 and 0228 (0228 is now #99's, on main).
    expect(files).toContain("0232_integration_hub_conflicts_and_links.sql");
    // The approved external source registry took 0233. Drafted as 0228 when that was free, it moved before any
    // environment applied it when the pre-commit scan found 0228 claimed by payroll P3 and 0229–0232 by the
    // integration hub; main has since taken 0228 itself (the program builder, #99). 0233 was still free on main
    // and on all 133 remote branches at the rescan before rebasing onto it, and stays below main's 0236,
    // whose author counted it among the claimed slots; the ledger applies by name.
    expect(files).toContain("0233_external_source_registry.sql");
    // Driver Portfolio security hardening took 0236 (compliance document recorder). Drafted as 0229; on
    // merging main, 0229 was claimed by the integration hub and 0230–0235 by other open branches, so it
    // moved to 0236, the first slot free on main and on all 144 remote branches at the scan.
    expect(files).toContain("0236_compliance_document_recorder.sql");
    // The marketplace (#109) took 0237–0240. Drafted as 0189–0192; main took 0189, 0191 and 0192 first, so it
    // moved to 0233–0236; main then took 0236 (above) with 0233–0235 claimed by other open branches, so it
    // moved again, unchanged, to 0237–0240, the first contiguous slots free on main and every remote ref.
    expect(files.filter(f => f.includes("_marketplace_"))).toEqual([
      "0237_marketplace_bid_award.sql", "0238_marketplace_contracts.sql", "0239_marketplace_social_layer.sql", "0240_marketplace_verified_readiness.sql",
    ]);
    // The Safety Program Builder's follow-up, the event-chain uniqueness guard, took 0241. Drafted as 0233, then 0236, then 0237;
    // other branches claimed each before it merged (0233: the external source registry above, which merged it, and
    // billing-invoicing-ar; 0234–0235: payroll P4; 0236: marketplace-main-reconcile and the driver portfolio hardening
    // above, which merged it; 0237–0240: fleet-equipment-portfolio-design and the marketplace branches), so it
    // moved above them. It is a new file because the ledger refuses an edited 0228.
    expect(files).toContain("0241_safety_program_event_chain_unique.sql");
    expect(files).not.toContain("0233_safety_program_event_chain_unique.sql");
    expect(files).not.toContain("0236_safety_program_event_chain_unique.sql");
    expect(files).not.toContain("0237_safety_program_event_chain_unique.sql");
    // The Client Services Portal (tracking links, document releases, open-ticket billing) took 0245.
    // Drafted as 0175 when that was the first number free everywhere; by the time this branch merged
    // main, main itself had taken 0175 for sessionFamilies (S1-A). A scan of main and all 150 other
    // remote branches at merge time found the highest number held anywhere to be 0244
    // (document-control-g-disposal), so it moved to 0245, the first slot free everywhere.
    expect(files).toContain("0245_client_services_portal.sql");
    expect(files.filter(f => f.startsWith("0175_") && f !== "0175_session_families.sql")).toEqual([]);
    // v23.32 Billing, Invoicing & AR took 0247. Drafted as 0228, committed as 0233, moved to 0245 on merging main
    // (251f758); main then took 0245 itself (the Client Services Portal above) and open branches hold 0242–0246, so on
    // merging main (8964e96) it moved, unchanged, to 0247, the first slot free on main and on all 158 remote refs.
    expect(files).toContain("0247_billing_invoicing_ar.sql");
    expect(files.filter(f => /^02(33|45)_billing_invoicing_ar\.sql$/.test(f))).toEqual([]);
    // Integration Checkpoint 2 (the client → site → tank/source profile) took 0250–0251. Drafted as 0247–0248 against
    // main 74bd88d (head 0245); before it merged, main took 0247 (billing, above) and open branches held 0248
    // (axle-rule-entry-t3) and 0249 (leaseos-platform-architecture), so on merging main (92890fd) it moved, unchanged
    // apart from the header, to 0250–0251, the first contiguous slots free on main and on all 318 remote refs.
    expect(files.filter(f => /_source_profile(s|_guards)\.sql$/.test(f))).toEqual(["0250_source_profiles.sql", "0251_source_profile_guards.sql"]);
    // S2-FLEET-A: 0213 (0213_runtime_instances), claimed when main's head was 0209 and 0210–0212 were held
    // by the driver-portfolio branch; 0214–0245 landed on main afterwards, so 0213 sits below the head and
    // applies by name like 0207/0208 and 0214–0216 do. It asserts only what it owns — never that a neighbouring
    // slot is empty: 0210–0212 were the driver portfolio's claim and landed with #16.
    expect(files).toContain("0213_runtime_instances.sql");
    expect(files.filter(f => f.startsWith("0213_"))).toEqual(["0213_runtime_instances.sql"]);
    // Document Control G (manual) holds 0244, the disposal record's verification columns: claimed when main's head was
    // 0241 and 0242–0243 were the fleet branches'; the Client Services Portal then moved to 0245 because this branch held
    // 0244, so 0244 sits below the head and applies by name. It asserts only what it owns.
    expect(files).toContain("0244_disposal_ticket_verification.sql");
    expect(files.filter(f => f.startsWith("0244_"))).toEqual(["0244_disposal_ticket_verification.sql"]);
    // The Fleet & Equipment Portfolio asset core holds 0242–0243 (asset identity and its guards). Drafted as 0220, it
    // moved to 0221 when the ELD branch took 0220, to 0237 when main took 0221–0222 (CP2), and to 0242 when the
    // marketplace took 0237–0240 and the safety program follow-up 0241. Below main's head; applies by name. It
    // asserts only what it owns.
    expect(files.filter(f => /^024[23]_/.test(f))).toEqual(["0242_fleet_asset_identity.sql", "0243_fleet_component_guards.sql"]);
    // AIL-1A's assistant tenancy (written as 0185, then 0210, 0245, 0247 and 0249) and AIL-1B's organization knowledge
    // (written as 0214, then 0246, 0248 and 0250) took 0252 and 0253 on merging main 1e68233 on 2026-10-08. By then main
    // held 0247 (billing) and 0250-0251 (source profiles, above); open branches held 0247 (governance receipts, work
    // calendar), 0248 (T3's rule proposals) and 0249 (platform architecture). A scan of every branch and PR head found
    // nothing at or above 0252. The register records the scans.
    expect(files.filter(f => f.endsWith("_assistant_proposal_tenancy.sql"))).toEqual(["0252_assistant_proposal_tenancy.sql"]);
    expect(files.filter(f => f.endsWith("_organization_knowledge_entries.sql"))).toEqual(["0253_organization_knowledge_entries.sql"]);
    // The work calendar, the task board and the reminder engine took 0257. Drafted as 0170, moved to 0247 on merging
    // main 8964e96 (main had taken 0170; open branches held 0246); main then took 0247 itself (billing, above). On
    // merging main again its head was 0253 and open branches held 0254 (records file manager); the pre-push re-scans
    // then found 0255 (analytics report runs) and 0256 (marketplace conversations) claimed while the merge was being
    // gated, so it moved to 0257, the first slot free on main and on every remote ref. The register records the scans.
    expect(files.filter(f => f.endsWith("_work_calendar_tasks_reminders.sql"))).toEqual(["0257_work_calendar_tasks_reminders.sql"]);
    expect(files.filter(f => /^025[456]_/.test(f))).toEqual([]);
    expect(headSlot(files)).toBe("0257");
  });

  it("keeps the reserved slots empty", () => {
    for (const slot of RESERVED_SLOTS) {
      expect(files.filter(f => f.startsWith(`${slot}_`)), slot).toEqual([]);
    }
  });
});

describe("the guard catches what it exists to catch", () => {
  it("fails a NEW duplicate, even one next to the tolerated old one", () => {
    const withNewCollision = [...files, "0175_something_else_entirely.sql"];
    const findings = auditMigrationSlots(withNewCollision);
    expect(findings).toHaveLength(1);
    expect(findings[0]).toMatchObject({ kind: "duplicate_slot", slot: "0175" });
    expect(describeFinding(findings[0]!)).toContain("allocate the next free slot");
  });

  it("does not let the 0157 baseline mask a collision in another slot", () => {
    // The specific failure an allowlist invites: "duplicates are known about",
    // applied to a slot nobody reviewed.
    const findings = auditMigrationSlots([
      "0157_seal_verification_unavailable.sql",
      "0157_signature_device_attestation.sql",
      "0042_one.sql",
      "0042_two.sql",
    ]);
    expect(findings.map(f => (f.kind === "duplicate_slot" ? f.slot : f.kind))).toEqual(["0042"]);
  });

  it("fails a filename the runner cannot order", () => {
    const findings = auditMigrationSlots([
      "171_missing_a_digit.sql",
      "0172-dashes-not-underscores.sql",
      "0173_Capitals.sql",
      "whatever.sql",
    ]);
    expect(findings).toHaveLength(4);
    expect(findings.every(f => f.kind === "malformed_name")).toBe(true);
    expect(describeFinding(findings[0]!)).toContain("exactly four digits");
  });

  it("fails an occupied reserved slot", () => {
    const findings = auditMigrationSlots(["0016_spatial_something.sql"]);
    expect(findings).toEqual([
      { kind: "reserved_slot", slot: "0016", file: "0016_spatial_something.sql" },
    ]);
  });

  it("accepts a correctly allocated next migration", () => {
    // The slot after the real head, whatever it is today — so this case does not need moving each checkpoint.
    const next = String(Number(headSlot(files)) + 1).padStart(4, "0");
    expect(auditMigrationSlots([...files, `${next}_the_next_one.sql`])).toEqual([]);
    expect(headSlot([...files, `${next}_the_next_one.sql`])).toBe(next);
  });

  it("gives every tolerated duplicate a reason that says something", () => {
    for (const [slot, reason] of Object.entries(KNOWN_DUPLICATE_SLOTS)) {
      expect(reason.length, slot).toBeGreaterThan(40);
    }
  });
});
