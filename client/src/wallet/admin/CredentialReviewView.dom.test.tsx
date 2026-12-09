/**
 * Safety / HR / management review, rendered. What matters: a decision carries what the reviewer
 * read off the certificate; a refused read is "not permitted", never an empty list; the server's
 * refusal is shown in its words; nothing is edited in place; private records are counted, not shown.
 */
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { CredentialReviewView } from "./CredentialReviewView";
import { EmployeePortfolioView } from "./EmployeePortfolioView";
import { OperatorQualificationView } from "../../dispatch/OperatorQualificationView";
import { auditEvents, operatorReadiness, portfolio, reviewProps } from "../../test/walletFixtures";

afterEach(cleanup);


describe("the verification queue", () => {
  it("verifies with the expiry read off the certificate and a note", () => {
    const onDecide = vi.fn();
    render(<CredentialReviewView {...reviewProps({ onDecide })} />);
    fireEvent.click(screen.getByRole("button", { name: /Dana Reyes — TDG certificate/ }));
    const form = screen.getByRole("form", { name: "Decide TDG certificate" });
    fireEvent.change(within(form).getByLabelText("Expiry on the certificate"), { target: { value: "2029-09-30" } });
    fireEvent.change(within(form).getByLabelText(/Note/), { target: { value: "checked the card" } });
    fireEvent.click(within(form).getByRole("button", { name: "Verify" }));
    expect(onDecide).toHaveBeenCalledWith({ credentialId: 50_420, outcome: "verified", note: "checked the card", expiresAt: new Date("2029-09-30T00:00:00Z") });
  });

  it("rejects without inventing a corrected date when the reviewer left it as uploaded", () => {
    const onDecide = vi.fn();
    render(<CredentialReviewView {...reviewProps({ onDecide })} />);
    fireEvent.click(screen.getByRole("button", { name: /Sam Ortiz — WHMIS/ }));
    fireEvent.click(screen.getByRole("button", { name: "Reject" }));
    expect(onDecide).toHaveBeenCalledWith({ credentialId: 50_421, outcome: "rejected", note: null, expiresAt: null });
  });

  it("Enter in a field submits nothing: only the Verify or Reject button decides", () => {
    const onDecide = vi.fn();
    render(<CredentialReviewView {...reviewProps({ onDecide })} />);
    fireEvent.click(screen.getByRole("button", { name: /Sam Ortiz — WHMIS/ }));
    const form = screen.getByRole("form", { name: "Decide WHMIS" });
    fireEvent.change(within(form).getByLabelText("Expiry on the certificate"), { target: { value: "2029-01-31" } });
    fireEvent.submit(form);
    expect(onDecide).not.toHaveBeenCalled();
    expect(within(form).getAllByRole("button").every(b => b.getAttribute("type") === "button")).toBe(true);
  });

  it("shows the server's refusal in its words", () => {
    render(<CredentialReviewView {...reviewProps({ notice: { tone: "error", text: "The person who recorded or submitted the credential may not verify it" } })} />);
    expect(screen.getByRole("alert")).toHaveTextContent("may not verify it");
  });

  it("a refused read is 'not permitted', and an empty queue says so", () => {
    const { rerender } = render(<CredentialReviewView {...reviewProps({ queue: { kind: "unauthorized" } })} />);
    expect(screen.getByTestId("not-permitted")).toBeInTheDocument();
    rerender(<CredentialReviewView {...reviewProps({ queue: { kind: "loaded", data: [] } })} />);
    expect(screen.getByTestId("queue-empty")).toBeInTheDocument();
  });
});

describe("the expiry dashboard", () => {
  it("summarizes, lists soonest first, opens a driver, and passes filter changes", () => {
    const onOpen = vi.fn(), onFilters = vi.fn();
    render(<CredentialReviewView {...reviewProps({ tab: "expiry", onOpenOperator: onOpen, onExpiryFilters: onFilters })} />);
    expect(screen.getByLabelText("Expiry summary")).toHaveTextContent("Expired1");
    const rows = screen.getAllByRole("row").slice(1);
    expect(rows[0]).toHaveTextContent("Sam Ortiz");
    expect(rows[1]).toHaveTextContent("Renewal awaiting verification");
    fireEvent.click(within(rows[0]!).getByRole("button", { name: "Sam Ortiz" }));
    expect(onOpen).toHaveBeenCalledWith(7_302);
    fireEvent.change(screen.getByLabelText("Within"), { target: { value: "expired" } });
    expect(onFilters).toHaveBeenCalledWith({ within: "expired" });
  });
});

describe("requirements", () => {
  it("binds a company-wide requirement with '*' as its subject", () => {
    const onCreate = vi.fn();
    render(<CredentialReviewView {...reviewProps({ tab: "requirements", onCreate })} />);
    const form = screen.getByRole("form", { name: "Bind a requirement" });
    fireEvent.change(within(form).getByLabelText("Code"), { target: { value: "whmis" } });
    fireEvent.click(within(form).getByRole("button", { name: "Bind" }));
    expect(onCreate).toHaveBeenCalledWith({ subjectType: "company", subjectCode: "*", requirementKind: "credential", requirementCode: "whmis", enforcement: "mandatory" });
  });

  it("changes enforcement as a successor, and retires only with a reason", () => {
    const onChange = vi.fn(), onRetire = vi.fn();
    render(<CredentialReviewView {...reviewProps({ tab: "requirements", onChangeEnforcement: onChange, onRetire })} />);
    fireEvent.click(screen.getByRole("button", { name: /Make informational\s*— H2S Alive/ }));
    expect(onChange).toHaveBeenCalledWith("DRB-1001", "informational");
    fireEvent.click(screen.getByRole("button", { name: /Retire…\s*H2S Alive/ }));
    const retire = screen.getByRole("button", { name: "Retire" });
    expect(retire).toBeDisabled();
    fireEvent.change(screen.getByLabelText("Why it is retired"), { target: { value: "contract ended" } });
    fireEvent.click(retire);
    expect(onRetire).toHaveBeenCalledWith("DRB-1001", "contract ended");
    expect(screen.queryByRole("button", { name: /^Edit/ })).toBeNull();
  });
});

describe("one driver's portfolio", () => {
  it("shows the baseline, history and audit, and counts private records without showing them", () => {
    render(<EmployeePortfolioView portfolio={{ kind: "loaded", data: portfolio() }} audit={{ kind: "loaded", data: auditEvents() }} onAuditMore={null} onBack={() => {}} />);
    expect(screen.getByRole("heading", { level: 1, name: "Dana Reyes" })).toBeInTheDocument();
    expect(screen.getByTestId("private-withheld")).toHaveTextContent("1 private record is withheld");
    expect(screen.getByRole("list", { name: "Company baseline" })).toHaveTextContent("TDG");
    expect(screen.getByRole("list", { name: "H2S Alive history" })).toHaveTextContent("Replaced");
    expect(screen.getByRole("list", { name: "Audit trail" })).toHaveTextContent("public share check");
    expect(document.body.textContent).not.toMatch(/medical_fitness/);
  });

  it("another organization's driver is a failure, not an empty portfolio", () => {
    render(<EmployeePortfolioView portfolio={{ kind: "failed", message: "Operator not found" }} audit={{ kind: "loading" }} onAuditMore={null} onBack={() => {}} />);
    expect(screen.getByRole("alert")).toHaveTextContent("Operator not found");
  });
});

describe("the dispatcher's qualification panel", () => {
  it("shows dispatch readiness's own verdict as ticks and crosses, with no certificate numbers", () => {
    render(<OperatorQualificationView operatorName="Dana Reyes" state={{ kind: "loaded", data: operatorReadiness() }} onRefresh={() => {}} refreshing={false} />);
    expect(screen.getByTestId("qualification-verdict")).toHaveAttribute("data-verdict", "blocked");
    const list = screen.getByRole("list", { name: "Driver requirements for this job" });
    expect(list).toHaveTextContent("CSO / CSTS× CSO / CSTS is not on file");
    expect(screen.getByRole("list", { name: "Operator findings" })).toHaveTextContent("no override");
    expect(screen.getByTestId("qualification-panel").textContent).not.toMatch(/H2S-\d|TDG-\d/);
  });

  it("a failed check is a failure, never a clear driver; no driver is said plainly", () => {
    const { rerender } = render(<OperatorQualificationView operatorName={null} state={{ kind: "failed", message: "Database unavailable" }} onRefresh={() => {}} refreshing={false} />);
    expect(screen.getByRole("alert")).toHaveTextContent("not a driver who is clear");
    rerender(<OperatorQualificationView operatorName={null} state={{ kind: "no_subject" }} onRefresh={() => {}} refreshing={false} />);
    expect(screen.getByText("No driver is assigned to this job yet.")).toBeInTheDocument();
  });
});
