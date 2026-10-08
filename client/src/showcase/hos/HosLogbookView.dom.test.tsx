/**
 * Integration checkpoint 1 — the HOS showcase's important states, rendered from the real engine's answer.
 *
 * Every model here comes from `buildHosShowcase`, so what is asserted on screen is what `evaluateHos`
 * actually said about the demonstration ledger, not a fixture written to look like it.
 */
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { HosLogbookView, type SchedulesOnRecord } from "./HosLogbookView";
import { HOS_SCENARIOS, scenarioByKey, type HosScenarioKey } from "./hosDemoLedger";
import { buildHosShowcase } from "./hosShowcaseModel";

afterEach(cleanup);

function show(key: HosScenarioKey, schedules: SchedulesOnRecord = { kind: "loading" }, onSelect = vi.fn()) {
  const view = render(<HosLogbookView scenarios={HOS_SCENARIOS} selected={key} onSelect={onSelect} model={buildHosShowcase(scenarioByKey(key))} schedules={schedules} />);
  return { ...view, onSelect };
}
const panel = (title: string) => screen.getByTestId(`panel-${title.toLowerCase().replace(/[^a-z0-9]+/g, "-")}`);

describe("the HOS showcase says what it is", () => {
  it("labels every engine panel a demonstration and names the engine", () => {
    show("typical_day");
    for (const t of ["Logbook", "Determination", "Clocks", "Ledger and device chain", "Schedule the engine judged against"]) {
      expect(panel(t).getAttribute("data-panel-source"), t).toBe("demonstration");
    }
    expect(panel("Logbook").textContent).toContain("demonstration layout — the real HOS engine (evaluateHos) run in this browser");
    expect(screen.getByText(/Every event on this page is invented/)).toBeTruthy();
  });

  it("shows the server's schedules as records only when the server returned rows", () => {
    show("typical_day", { kind: "loaded", profiles: [{ profileKey: "AB_PROVINCIAL", label: "Alberta", verificationStatus: "unverified", limitCount: 8, verifiedLimits: 0 }], verified: 0, unverified: 1 });
    const p = panel("Schedules on record in this database");
    expect(p.getAttribute("data-panel-source")).toBe("records");
    expect(p.textContent).toContain("from records — hos.profileList, 1 row");
    expect(p.textContent).toContain("AB_PROVINCIAL — unverified, 0/8 figures verified");
    cleanup();
    show("typical_day", { kind: "loaded", profiles: [], verified: 0, unverified: 0 });
    expect(panel("Schedules on record in this database").getAttribute("data-panel-source")).toBe("demonstration");
    expect(panel("Schedules on record in this database").textContent).toContain("No schedules are seeded on this database");
  });

  it("reports a refused read as a refusal, with an alert, and claims no records", () => {
    show("typical_day", { kind: "refused", message: "Please login (10001)" });
    const p = panel("Schedules on record in this database");
    expect(p.getAttribute("data-panel-source")).toBe("demonstration");
    expect(p.textContent).toContain("hos.profileList was refused by the server (Please login (10001))");
    expect(within(p).getByRole("alert").textContent).toContain("Sign in with a role that holds hos.profileList");
  });
});

describe("a working day under an unverified schedule", () => {
  it("states the verdict as UNKNOWN and withholds every remaining figure", () => {
    show("typical_day");
    expect(screen.getByTestId("hos-verdict").textContent).toBe("UNKNOWN — no compliance answer");
    const d = panel("Determination");
    expect(d.textContent).toContain("AB_PROVINCIAL (unverified)");
    expect(d.textContent).toContain("Driving time remaining—");
    expect(d.textContent).toContain("HOS_LIMIT_UNVERIFIED");
    const judged = panel("Schedule the engine judged against");
    expect(judged.textContent).toContain("daily_drive_minutes — unverified, figure withheld");
    expect(judged.textContent).not.toMatch(/13 h/);
  });

  it("draws the four logbook rows from the projection, with each bar traced to its event", () => {
    const { container } = show("typical_day");
    for (const s of ["off_duty", "sleeper_berth", "driving", "on_duty"]) expect(screen.getByTestId(`logbook-row-${s}`)).toBeTruthy();
    const bars = Array.from(container.querySelectorAll("rect[data-event-ref]")).map(r => r.getAttribute("data-event-ref"));
    expect(bars).toEqual(expect.arrayContaining(["DEMO-HOS-E012", "DEMO-HOS-E013", "DEMO-HOS-E017"]));
    expect(screen.getByRole("img").getAttribute("aria-label")).toBe("Logbook grid: Off duty 6 h, Sleeper berth 0 min, Driving 8 h 30 min, On duty (not driving) 1 h 30 min");
    // Node reports its IANA version, so the test runtime names it; a browser that does not is told so, never "unknown".
    expect(panel("Clocks").textContent).toMatch(/America\/Edmonton, (IANA tz \w+|IANA tz version not reported by this runtime)\)/);
  });
});

describe("the states each scenario exists to show", () => {
  it("leaves a superseded event out of the log and shows what retracted it", () => {
    const { container } = show("correction");
    const rows = Array.from(panel("Ledger and device chain").querySelectorAll("tbody tr")).map(r => r.textContent ?? "");
    expect(rows.find(r => r.includes("DEMO-HOS-E014"))).toMatch(/superseded$/);
    expect(rows.find(r => r.includes("DEMO-HOS-E015"))).toContain("retracts DEMO-HOS-E014");
    expect(container.querySelector('rect[data-event-ref="DEMO-HOS-E014"]')).toBeNull();
    expect(panel("Determination").textContent).toContain("HOS_CORRECTION_APPLIED");
  });

  it("reports personal conveyance beside the log, counted as nothing", () => {
    show("personal_conveyance");
    expect(panel("Logbook").textContent).toContain("Reported beside the log, not counted as any status: personal conveyance");
    expect(panel("Determination").textContent).toContain("HOS_SPECIAL_CATEGORY_UNMAPPED");
  });

  it("reports a device chain gap and never fills it", () => {
    show("chain_gap");
    expect(panel("Ledger and device chain").textContent).toContain("missing sequence 13–14, reported and not filled");
    expect(panel("Ledger and device chain").textContent).toContain("predecessor missing");
    expect(panel("Determination").textContent).toContain("HOS_DATA_GAP");
  });

  it("names the rung the schedule selector could not establish", () => {
    show("schedule_unknown");
    const d = panel("Determination");
    expect(d.textContent).toContain("none selected — unknown");
    expect(d.textContent).toContain("the carrier's operating authority (federal or provincial) is not established");
    expect(panel("Schedule the engine judged against").textContent).toContain("No schedule was selected");
  });

  it("assumes no duty day when none is designated", () => {
    show("no_designation");
    expect(panel("Logbook").textContent).toContain("No duty day is designated: the 24 hours before");
    expect(panel("Clocks").textContent).toContain("No duty day is designated for this operator, so no day is assumed");
    expect(panel("Determination").textContent).toContain("HOS_TIMEZONE_UNKNOWN");
  });

  it("invents nothing for an empty ledger", () => {
    const { container } = show("no_record");
    expect(container.querySelectorAll("rect[data-event-ref]")).toHaveLength(0);
    expect(panel("Ledger and device chain").textContent).toContain("The ledger holds nothing for this operator in the window");
    expect(panel("Determination").textContent).toContain("no hours-of-service determination is made");
    expect(panel("Determination").textContent).toContain("Current statusnone on record");
  });
});

describe("the only controls choose a scenario", () => {
  it("marks the selected scenario and reports a choice without doing anything else", () => {
    const { onSelect } = show("typical_day");
    const nav = screen.getByRole("navigation", { name: "Demonstration scenarios" });
    const buttons = within(nav).getAllByRole("button");
    expect(buttons).toHaveLength(HOS_SCENARIOS.length);
    expect(buttons.filter(b => b.getAttribute("aria-pressed") === "true").map(b => b.textContent)).toEqual(["A working day, schedule not yet verified"]);
    fireEvent.click(within(nav).getByRole("button", { name: "Two device events never arrived" }));
    expect(onSelect).toHaveBeenCalledWith("chain_gap");
  });

  it("has no form, input or button outside the scenario list", () => {
    const { container } = show("typical_day", { kind: "refused", message: "x" });
    expect(container.querySelectorAll("form, input, select, textarea")).toHaveLength(0);
    expect(container.querySelectorAll("button")).toHaveLength(HOS_SCENARIOS.length);
  });
});
