import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { DevDirectoryView, accessSummary, isOpenable, matches } from "./DevDirectoryView";
import { devDirectoryProps, fixtureRoutes } from "./devDirectoryFixtures";

afterEach(cleanup);

const route = (key: string) => fixtureRoutes.find(r => r.key === key)!;

describe("the directory list", () => {
  it("lists every route with its preview label and access summary, and counts them", () => {
    render(<DevDirectoryView {...devDirectoryProps()} />);
    expect(screen.getByTestId("route-count").textContent).toBe(`${fixtureRoutes.length} of ${fixtureRoutes.length} routes`);
    const billing = screen.getByRole("button", { name: /\/billing\s*Billing dashboard/ });
    expect(billing.textContent).toContain("needs sign-in");
    expect(billing.textContent).toContain("1 gated · 1 ungated (publicProcedure) · 1 unknown · 1 not in router");
    expect(billing.textContent).toContain("2 tests");
  });

  it("filters by search text and by module, and says plainly when nothing matches", () => {
    const { rerender } = render(<DevDirectoryView {...devDirectoryProps({ query: "fleetworkspace" })} />);
    expect(screen.getByTestId("route-count").textContent).toBe(`1 of ${fixtureRoutes.length} routes`);
    rerender(<DevDirectoryView {...devDirectoryProps({ module: "External portals" })} />);
    expect(within(screen.getByTestId("route-list")).getAllByRole("button")).toHaveLength(1);
    rerender(<DevDirectoryView {...devDirectoryProps({ query: "no such screen" })} />);
    expect(screen.getByTestId("empty-state").textContent).toContain("No route matches");
  });

  it("hands search and selection to its owner", () => {
    const onQuery = vi.fn(), onSelect = vi.fn();
    render(<DevDirectoryView {...devDirectoryProps({ onQuery, onSelect })} />);
    fireEvent.change(screen.getByLabelText("Search routes"), { target: { value: "bill" } });
    expect(onQuery).toHaveBeenCalledWith("bill");
    fireEvent.click(screen.getByRole("button", { name: /\/customer/ }));
    expect(onSelect).toHaveBeenCalledWith("/customer");
  });
});

describe("what ships in production", () => {
  it("calls out a showcase route as demonstration data that ships in production, in the list and the details", () => {
    render(<DevDirectoryView {...devDirectoryProps({ selectedKey: "/showcase/fleet" })} />);
    expect(screen.getByRole("button", { name: /\/showcase\/fleet/ }).textContent).toContain("demo · ships in production");
    expect(within(screen.getByTestId("route-details")).getByText("demo · ships in production")).toBeInTheDocument();
  });
  it("marks the development-only route as such, and an ordinary route as shipping", () => {
    const { rerender } = render(<DevDirectoryView {...devDirectoryProps({ selectedKey: "/dev" })} />);
    expect(within(screen.getByTestId("route-details")).getByText("dev build only")).toBeInTheDocument();
    rerender(<DevDirectoryView {...devDirectoryProps({ selectedKey: "/billing" })} />);
    expect(within(screen.getByTestId("route-details")).getByText("ships in production")).toBeInTheDocument();
  });
});

describe("the details panel", () => {
  it("shows each call's access as resolved, wrapped, unknown or not in the router — with the reason, never a guess", () => {
    render(<DevDirectoryView {...devDirectoryProps({ selectedKey: "/billing" })} />);
    const calls = within(screen.getByTestId("call-list"));
    expect(calls.getByText(/gated: roleProcedure inside moneyScoped\(…\) \(server\/billingRouter\.ts:40\)/)).toBeInTheDocument();
    expect(calls.getByText(/ungated: publicProcedure/)).toBeInTheDocument();
    expect(calls.getByText(/unknown: the static walk from appRouter did not reach this path/)).toBeInTheDocument();
    expect(calls.getByText(/not in router: the app router has no procedure at billing.gone/)).toBeInTheDocument();
    expect(screen.getByTestId("test-command").textContent).toBe("pnpm exec vitest run client/src/a11y/a11y.dom.test.tsx server/billingBoundary.test.ts");
  });

  it("links a concrete path and explains a parameterised one instead of inventing a value", () => {
    const { rerender } = render(<DevDirectoryView {...devDirectoryProps({ selectedKey: "/billing" })} />);
    expect(screen.getByRole("link", { name: "Open http://localhost:3000/billing" })).toHaveAttribute("href", "/billing");
    rerender(<DevDirectoryView {...devDirectoryProps({ selectedKey: "/billing/jobs/:jobId" })} />);
    expect(screen.queryByRole("link", { name: /Open/ })).not.toBeInTheDocument();
    expect(screen.getByText(/Needs a parameter value to open/)).toBeInTheDocument();
  });
});

describe("what the page says about itself", () => {
  it("names local as the only known environment and lists the not-implemented modules", () => {
    render(<DevDirectoryView {...devDirectoryProps()} />);
    const envs = screen.getByRole("region", { name: "Environments" });
    expect(envs.textContent).toContain("http://localhost:3000");
    expect(envs.textContent).toContain("Staging");
    expect(envs.textContent).toContain("LEASEOS_PUBLIC_URL is not set");
    const missing = within(screen.getByTestId("not-implemented"));
    expect(missing.getByText("Field Mobile")).toBeInTheDocument();
    expect(missing.getByText("LISO S audit")).toBeInTheDocument();
    expect(missing.getAllByText("not implemented")).toHaveLength(2);
  });

  it("shows configuration as present or missing, and nothing else", () => {
    render(<DevDirectoryView {...devDirectoryProps()} />);
    const table = within(screen.getByTestId("env-table"));
    expect(table.getByText("JWT_SECRET").closest("tr")!.textContent).toContain("present");
    expect(table.getByText("OAUTH_SERVER_URL").closest("tr")!.textContent).toContain("missing");
  });

  it("turns a failed load into the steps that fix it, with a retry", () => {
    const onReload = vi.fn();
    render(<DevDirectoryView {...devDirectoryProps({ report: null, env: null, error: "/__dev/api/routes answered 403", envError: "/__dev/api/env answered 403", onReload })} />);
    const alert = screen.getAllByRole("alert")[0]!;
    expect(alert.textContent).toContain("answered 403");
    expect(alert.textContent).toContain("pnpm dev");
    expect(alert.textContent).toContain("localhost");
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    expect(onReload).toHaveBeenCalled();
  });
});

describe("the pure helpers", () => {
  it("opens only paths a browser can open as written", () => {
    expect(isOpenable("/billing")).toBe(true);
    expect(isOpenable("/billing/jobs/:jobId")).toBe(false);
    expect(isOpenable("/portal/:portal/*?")).toBe(false);
    expect(isOpenable(null)).toBe(false);
  });
  it("summarises a redirect and an empty screen without claiming access", () => {
    expect(accessSummary(route("/files"))).toBe("redirect");
    expect(accessSummary(route("/customer"))).toBe("no calls found");
  });
  it("matches search against path, title, module and component names", () => {
    expect(matches(route("/showcase/fleet"), "FleetWorkspace", "all")).toBe(true);
    expect(matches(route("/showcase/fleet"), "", "Developer")).toBe(false);
  });
});
