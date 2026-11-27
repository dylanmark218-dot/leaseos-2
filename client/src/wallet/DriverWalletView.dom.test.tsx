/**
 * The Driver Wallet, rendered. What matters:
 *   - the status is the server's headline through walletStatusAt: a copy goes STALE at validUntil;
 *   - BASELINE MET never reads as a dispatch authorization, and says what it does not cover;
 *   - a saved copy says it is saved and when; no copy offline is an alert, never an empty wallet;
 *   - warnings come first, with what to do, and open the credential.
 */
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { DriverWalletView, type DriverWalletViewProps } from "./DriverWalletView";
import { CredentialDetailView } from "./CredentialDetailView";
import { AT, card, history, notReady, wallet } from "../test/walletFixtures";

afterEach(cleanup);

const props = (o: Partial<DriverWalletViewProps> = {}): DriverWalletViewProps => ({
  state: { kind: "loaded", source: { kind: "live", wallet: wallet() } }, now: AT, online: true, refreshing: false, onRefresh: () => {}, onOpenCredential: () => {}, ...o,
});
const status = () => screen.getByTestId("wallet-status");

describe("the status and what it does not mean", () => {
  it("shows BASELINE MET with the explicit 'not a dispatch authorization' and the uncovered checks", () => {
    render(<DriverWalletView {...props()} />);
    expect(status()).toHaveAttribute("data-status", "BASELINE MET");
    expect(within(status()).getByRole("heading", { name: /Baseline met/ })).toBeInTheDocument();
    const nd = screen.getByTestId("not-dispatch");
    expect(within(nd).getByRole("heading", { name: "This is not a dispatch authorization" })).toBeInTheDocument();
    for (const n of ["medical fitness", "hours of service", "job, client, site and equipment requirements"]) expect(within(nd).getByText(n)).toBeInTheDocument();
    expect(screen.queryByText(/ready for work|cleared to dispatch|may take/i)).toBeNull();
  });

  it("goes STALE at validUntil, live or saved — the same rule the server ran", () => {
    const w = wallet();
    const until = new Date(w.cache.validUntil);
    const { rerender } = render(<DriverWalletView {...props({ state: { kind: "loaded", source: { kind: "cached", wallet: w, savedAt: AT, reason: "offline" } }, now: new Date(until.getTime() - 1), online: false })} />);
    expect(status()).toHaveAttribute("data-status", "BASELINE MET");
    rerender(<DriverWalletView {...props({ state: { kind: "loaded", source: { kind: "cached", wallet: w, savedAt: AT, reason: "offline" } }, now: until, online: false })} />);
    expect(status()).toHaveAttribute("data-status", "STALE");
    expect(within(status()).getByText(/not an answer now/)).toBeInTheDocument();
    expect(screen.getByTestId("stale-note")).toBeInTheDocument();
  });

  it("on a stale copy, no card reads 'Current', and a ticket past its expiry reads expired", () => {
    const w = wallet();
    render(<DriverWalletView {...props({ state: { kind: "loaded", source: { kind: "cached", wallet: w, savedAt: AT, reason: "offline" } }, now: new Date(AT.getTime() + 13 * 86_400_000), online: false })} />);
    expect(status()).toHaveAttribute("data-status", "STALE");
    const tickets = screen.getByRole("list", { name: "Safety tickets" });
    expect(within(tickets).getByRole("button", { name: /^First Aid/ })).toHaveTextContent("expired");
    expect(within(tickets).getByRole("button", { name: /^H2S Alive/ })).toHaveTextContent("Current when saved");
    expect(screen.queryByText("Current")).toBeNull();
  });

  it("NOT READY stays NOT READY however much time passes", () => {
    render(<DriverWalletView {...props({ state: { kind: "loaded", source: { kind: "cached", wallet: notReady(), savedAt: AT, reason: "offline" } }, now: new Date(AT.getTime() + 30 * 86_400_000), online: false })} />);
    expect(status()).toHaveAttribute("data-status", "NOT READY");
  });

  it("labels a saved copy as saved, with when, and says why the live one is not shown", () => {
    render(<DriverWalletView {...props({ state: { kind: "loaded", source: { kind: "cached", wallet: wallet(), savedAt: new Date("2026-10-08T15:05:00Z"), reason: "read_failed" } } })} />);
    expect(screen.getByTestId("wallet-source")).toHaveTextContent("LeaseOS could not be reached. Showing the copy saved on this device at 2026-10-08 15:05 UTC");
  });

  it("offline with no saved copy is an alert, never an empty wallet", () => {
    render(<DriverWalletView {...props({ state: { kind: "failed", message: "offline", offline: true }, online: false })} />);
    expect(screen.getByRole("alert")).toHaveTextContent("offline and this device holds no saved wallet");
    expect(screen.queryByTestId("wallet-status")).toBeNull();
    expect(screen.getByRole("button", { name: /Offline/ })).toBeDisabled();
  });

  it("a login with no operator record is told so, and what to do", () => {
    render(<DriverWalletView {...props({ state: { kind: "no_operator", message: "No operator record is linked to your login" } })} />);
    expect(screen.getByTestId("no-operator")).toHaveTextContent(/Ask your office/);
  });
});

describe("warnings and credentials", () => {
  it("lists what needs the driver first, with the action, and opens the credential", () => {
    const onOpen = vi.fn();
    render(<DriverWalletView {...props({ state: { kind: "loaded", source: { kind: "live", wallet: notReady() } }, onOpenCredential: onOpen })} />);
    const list = screen.getByRole("list", { name: "Warnings" });
    const items = within(list).getAllByRole("listitem");
    expect(items[0]).toHaveTextContent("H2S Alive: expired");
    expect(items[0]).toHaveTextContent("What to do: Upload the renewed certificate");
    expect(items[1]).toHaveTextContent("TDG: not on file");
    fireEvent.click(within(items[1]!).getByRole("button", { name: /View details/ }));
    expect(onOpen).toHaveBeenCalledWith("tdg_certificate");
  });

  it("an expiry inside the warning window and a requirement for some work both show, without changing the baseline", () => {
    render(<DriverWalletView {...props()} />);
    expect(screen.getByRole("list", { name: "Warnings" })).toHaveTextContent("First Aid / CPR expires in 12 days");
    expect(screen.getByRole("list", { name: "Warnings" })).toHaveTextContent("CSO / CSTS: needed for customer Cenovus");
    expect(screen.getByRole("list", { name: "Requirements for some work" })).toHaveTextContent("CSO / CSTS");
    expect(status()).toHaveAttribute("data-status", "BASELINE MET");
  });

  it("groups credentials by kind, licence first, and opens one", () => {
    const onOpen = vi.fn();
    render(<DriverWalletView {...props({ onOpenCredential: onOpen })} />);
    const headings = screen.getAllByRole("heading", { level: 3 }).map(h => h.textContent);
    expect(headings).toEqual(["Licence", "Safety tickets"]);
    fireEvent.click(screen.getByRole("button", { name: /^H2S Alive/ }));
    expect(onOpen).toHaveBeenCalledWith("h2s_alive");
  });
});

describe("one credential", () => {
  it("shows the card and every copy on record with why it is not in force", () => {
    render(<CredentialDetailView code="h2s_alive" card={card()} cardIsCached={false} stale={false} history={{ kind: "loaded", data: history() }} onBack={() => {}} />);
    expect(screen.getByRole("heading", { level: 1, name: "H2S Alive" })).toBeInTheDocument();
    const copies = within(screen.getByRole("list", { name: "Copies on record" })).getAllByRole("listitem");
    expect(copies[0]).toHaveTextContent("In force");
    expect(copies[1]).toHaveTextContent("Replaced by a newer verified copy");
  });

  it("on a stale copy, a card that was current says so, not 'Current'", () => {
    render(<CredentialDetailView code="h2s_alive" card={card()} cardIsCached stale history={{ kind: "offline" }} onBack={() => {}} />);
    expect(screen.getByTestId("credential-card")).toHaveTextContent("Current when saved");
    expect(screen.getByTestId("credential-card")).not.toHaveTextContent(/\bCurrent$/);
  });

  it("offline, shows the saved card and says the full record is not on this device", () => {
    render(<CredentialDetailView code="h2s_alive" card={card({ identifier: "••••4411" })} cardIsCached stale={false} history={{ kind: "offline" }} onBack={() => {}} />);
    expect(screen.getByTestId("credential-card")).toHaveTextContent("From the copy saved on this device");
    expect(screen.getByTestId("history-offline")).toBeInTheDocument();
  });
});
