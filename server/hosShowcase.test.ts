/**
 * Integration checkpoint 1 — `/showcase/hos`: the real HOS engine over a demonstration ledger.
 *
 * Three things are held here, beside the screen's own states (`HosLogbookView.dom.test.tsx`):
 *
 *   it IS the real engine — the showcase imports `evaluateHos` and `assessDeviceChain` and restates no
 *     rule, so what it shows is what `eld.hosStatus` would say about the same rows;
 *   it CANNOT become a record — the page holds no mutation, its one server read is a role-authorized
 *     procedure, its files import no database, and its invented rows are refused by the ledger's own
 *     contract, so not even a mistake could append them to `eldEvents`;
 *   it CLAIMS nothing the engine did not — every figure stays withheld under the unverified seeds, and
 *     the grid's arithmetic agrees with the engine's own duty-day clocks.
 */
import { readFileSync, readdirSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { HOS_SCENARIOS, DEMO_HOS_OPERATOR_ID, demoHash, scenarioByKey } from "../client/src/showcase/hos/hosDemoLedger";
import { buildHosShowcase, formatMinutes, logbookGrid } from "../client/src/showcase/hos/hosShowcaseModel";
import { evaluateHos } from "./_core/eld/hosEngine";
import { prepareEldBatch } from "./_core/eld/ledger";
import { ALL_HOS_PROFILE_SEEDS } from "./_core/hosRuleSeeds";
import { OPERATIONAL_PROCEDURE_PERMISSIONS, authorize } from "./_core/recordsAuthorization";

const DIR = "client/src/showcase/hos";
const sources = readdirSync(DIR).filter(f => /\.tsx?$/.test(f) && !/\.test\.tsx?$/.test(f)).map(f => ({ f, src: readFileSync(`${DIR}/${f}`, "utf8") }));

describe("the showcase runs the real engine", () => {
  it("imports evaluateHos and assessDeviceChain, and defines no HOS rule of its own", () => {
    const model = readFileSync(`${DIR}/hosShowcaseModel.ts`, "utf8");
    expect(model).toContain('import { evaluateHos, type HosEngineResult } from "../../../../server/_core/eld/hosEngine"');
    expect(model).toContain('import { assessDeviceChain, type ChainAssessment } from "@shared/eld/chain"');
    expect(model).toContain('import { ALL_HOS_PROFILE_SEEDS } from "../../../../server/_core/hosRuleSeeds"');
    for (const { f, src } of sources) {
      // The clock engine's own entry points belong to the engine; a copy of any of them would be a second HOS.
      expect(src, f).not.toMatch(/function\s+(computeClocks|determine|selectProfile|projectDutyEntries|activeEvents|dutyDayWindow|dutyDayClocks)\b/);
      expect(src, f).not.toMatch(/_minutes["']?\s*:\s*\d/);   // no limit figure written into the showcase
    }
  });

  it("gives the same answer as calling the engine directly with the same rows", () => {
    for (const s of HOS_SCENARIOS) {
      const m = buildHosShowcase(s);
      const direct = evaluateHos({
        operatorId: DEMO_HOS_OPERATOR_ID, events: s.events, dutyDay: s.dutyDay, context: { ...s.context, at: s.at },
        profiles: ALL_HOS_PROFILE_SEEDS, chainGaps: m.chainGaps.map(g => ({ fromAt: g.fromAt, toAt: g.toAt })), at: s.at,
      });
      expect(JSON.stringify(m.result), s.key).toBe(JSON.stringify(direct));
      expect(JSON.stringify(buildHosShowcase(s)), `${s.key} is deterministic`).toBe(JSON.stringify(m));
    }
  });

  it("puts each scenario's engine state on screen", () => {
    const codes = (k: Parameters<typeof scenarioByKey>[0]) => buildHosShowcase(scenarioByKey(k)).result.reasonCodes;
    expect(codes("typical_day")).toEqual(expect.arrayContaining(["HOS_LIMIT_UNVERIFIED", "HOS_OPEN_STATUS", "HOS_MECHANICS_DEFAULTED"]));
    expect(codes("correction")).toContain("HOS_CORRECTION_APPLIED");
    expect(codes("personal_conveyance")).toContain("HOS_SPECIAL_CATEGORY_UNMAPPED");
    expect(codes("chain_gap")).toContain("HOS_DATA_GAP");
    expect(codes("schedule_unknown")).toContain("HOS_PROFILE_UNKNOWN");
    expect(codes("no_designation")).toContain("HOS_TIMEZONE_UNKNOWN");
    expect(codes("no_record")).toContain("HOS_NO_DUTY_RECORD");
    // Only the scenario built for a state carries it.
    expect(codes("typical_day")).not.toEqual(expect.arrayContaining(["HOS_CORRECTION_APPLIED"]));
    expect(codes("typical_day")).not.toContain("HOS_DATA_GAP");

    const correction = buildHosShowcase(scenarioByKey("correction"));
    expect(correction.result.projection.supersededEventRefs).toEqual(["DEMO-HOS-E014"]);
    expect(correction.result.projection.entryEventRefs).not.toContain("DEMO-HOS-E014");
    const gap = buildHosShowcase(scenarioByKey("chain_gap"));
    expect(gap.chain.gaps).toEqual([{ from: 13, to: 14 }]);
    expect(gap.chainGaps[0]!.fromAt).toEqual(new Date("2026-10-06T06:00:00-06:00"));
    expect(gap.chainGaps[0]!.toAt).toEqual(new Date("2026-10-06T14:00:00-06:00"));
  });
});

describe("the showcase claims nothing the engine did not", () => {
  it("never states a remaining figure or a verdict other than UNKNOWN under the seeds as shipped", () => {
    expect(ALL_HOS_PROFILE_SEEDS.every(p => p.verificationStatus === "unverified")).toBe(true);
    for (const s of HOS_SCENARIOS) {
      const r = buildHosShowcase(s).result;
      expect(r.verdict, s.key).toBe("unknown");
      expect(r.remaining, s.key).toEqual({ drivingMinutes: null, onDutyMinutes: null, shiftWindowMinutes: null, cycleMinutes: null, basisRuleIds: [] });
      expect(r.violations, s.key).toEqual([]);
    }
  });

  it("draws the grid to the engine's own duty-day clocks, minute for minute", () => {
    for (const s of HOS_SCENARIOS.filter(x => x.dutyDay)) {
      const { result, grid } = buildHosShowcase(s);
      const day = result.dutyDay!;
      expect(grid.basis, s.key).toBe("designated");
      expect(grid.totals.driving, s.key).toBe(day.drivingMinutes);
      expect(grid.totals.driving + grid.totals.on_duty, s.key).toBe(day.onDutyMinutes);
      expect(grid.totals.off_duty, s.key).toBe(day.offDutyMinutes);
      expect(grid.totals.sleeper_berth, s.key).toBe(day.sleeperMinutes);
      expect(grid.nowMinute, s.key).toBe(grid.segments.reduce((a, x) => a + x.endMinute - x.startMinute, 0) + day.unrecordedMinutes);
    }
  });

  it("falls back to the 24 hours before the moment asked, in UTC, when no day is designated", () => {
    const s = scenarioByKey("no_designation");
    const { grid, result } = buildHosShowcase(s);
    expect(result.dutyDay).toBeNull();
    expect(grid).toMatchObject({ basis: "rolling", timezone: null, lengthMinutes: 1440, nowMinute: 1440 });
    expect(grid.to).toEqual(s.at);
    expect(grid.totals.driving).toBe(result.clocks.dailyDriveMinutes);
    expect(logbookGrid(result, s.at)).toEqual(grid);
  });

  it("formats minutes as counted, and a withheld figure as a dash", () => {
    expect([formatMinutes(510), formatMinutes(360), formatMinutes(45), formatMinutes(0), formatMinutes(null)]).toEqual(["8 h 30 min", "6 h", "45 min", "0 min", "—"]);
  });
});

describe("the showcase cannot become a record", () => {
  it("holds no mutation and makes exactly one server read, hos.profileList", () => {
    for (const { f, src } of sources) expect(src, f).not.toMatch(/useMutation|\.mutate(Async)?\(|fetch\(|XMLHttpRequest|localStorage|indexedDB/);
    const calls = sources.flatMap(({ src }) => Array.from(src.matchAll(/trpc\.([a-zA-Z.]+)\.use(Query|Mutation)/g)).map(m => `${m[1]}.${m[2]}`));
    expect(calls).toEqual(["hos.profileList.Query"]);
  });

  it("reads through a procedure the server authorizes, which refuses an anonymous caller", () => {
    expect(readFileSync("server/hosRouter.ts", "utf8")).toMatch(/profileList: roleProcedure\("hos\.profileList"\)\.query\(/);
    expect((OPERATIONAL_PROCEDURE_PERMISSIONS as Record<string, string>)["hos.profileList"]).toBe("hos.read");
    expect(authorize({ userId: null, permission: "hos.read" })).toMatchObject({ allowed: false, outcome: "denied_unauthenticated" });
  });

  it("imports no database, schema, server router or network module", () => {
    for (const { f, src } of sources) {
      const imports = Array.from(src.matchAll(/from\s+"([^"]+)"/g)).map(m => m[1]!);
      for (const i of imports) {
        expect(i, `${f} imports ${i}`).not.toMatch(/drizzle|mysql|\/db$|Router$|Store$|eldLedgerStore|dutyDayStore|hosScope|node:/);
      }
    }
  });

  it("invents rows the ledger's own contract refuses, so none could be appended to eldEvents", () => {
    for (const s of HOS_SCENARIOS) {
      for (const e of s.events) {
        expect(e.eventRef, s.key).toMatch(/^DEMO-HOS-E\d{3}$/);
        expect(e.operatorId).toBe(DEMO_HOS_OPERATOR_ID);
      }
    }
    const sample = scenarioByKey("typical_day").events.slice(0, 3).map(e => ({
      eventRef: e.eventRef, deviceSequence: e.deviceSequence, eventType: e.eventType, dutyStatus: e.dutyStatus, recordOrigin: "driver",
      eventAtMs: e.eventAt.getTime(), previousEventHash: e.previousEventHash,
    }));
    const prepared = prepareEldBatch("DEMO-HOS-DEVICE", sample);
    expect(prepared.ok).toBe(false);
    if (!prepared.ok) expect(prepared.problems.every(p => p.code === "schema_invalid")).toBe(true);
    expect(demoHash(1)).toBe(`${"0".repeat(63)}1`);   // a counter, visibly not a digest
  });
});
