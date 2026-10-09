import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { BackendCoverageView, percent } from "./BackendCoverageView";
import { fixtureCoverage } from "./devDirectoryFixtures";

afterEach(cleanup);

describe("BackendCoverageView", () => {
  it("reports real-screen coverage and keeps showcase-only calls out of it", () => {
    render(<BackendCoverageView coverage={fixtureCoverage} error={null} />);
    expect(screen.getByTestId("coverage-screen").textContent).toBe("5 of 20 · 25%");
    expect(screen.getByTestId("coverage-showcase").textContent).toBe("3");
    expect(screen.getByText("Showcase only — not counted as built")).toBeInTheDocument();
  });

  it("shows each router's state, with undecided as its own state and not a guess", () => {
    render(<BackendCoverageView coverage={fixtureCoverage} error={null} />);
    const table = within(screen.getByTestId("coverage-table"));
    expect(table.getByText("fieldRoute").closest("tr")!.textContent).toContain("undecided");
    expect(table.getByText("closeout").closest("tr")!.textContent).toContain("needs screen");
    expect(table.getByText("sync").closest("tr")!.textContent).toContain("headless by design");
    expect(table.getByText("billing").closest("tr")!.textContent).toContain("has a screen");
  });

  it("filters routers by state", () => {
    render(<BackendCoverageView coverage={fixtureCoverage} error={null} />);
    fireEvent.click(screen.getByRole("button", { name: "undecided 1" }));
    const rows = within(screen.getByTestId("coverage-table")).getAllByRole("row");
    expect(rows).toHaveLength(2);
    expect(rows[1]!.textContent).toContain("fieldRoute");
  });

  it("says plainly when the report did not load", () => {
    render(<BackendCoverageView coverage={null} error="/__dev/api/coverage answered 403" />);
    expect(screen.getByRole("alert").textContent).toContain("answered 403");
  });

  it("rounds a percentage and never divides by zero", () => {
    expect(percent(222, 1126)).toBe("20%");
    expect(percent(0, 0)).toBe("0%");
  });
});
