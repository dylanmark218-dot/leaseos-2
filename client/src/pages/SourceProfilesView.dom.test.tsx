import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { SourceProfilesView } from "./SourceProfilesView";
import { fact, profileDetail, sourceProfileProps } from "../test/sourceProfileFixtures";

afterEach(() => { cleanup(); sessionStorage.clear(); });
const row = (key: string) => screen.getByTestId(`known-${key}`);
const recordForm = () => within(screen.getByRole("region", { name: "Record a fact" }));
/** Every word on the record form, in its text or its attributes, that would say a document was filed. */
const filingWords = () => screen.getByRole("region", { name: "Record a fact" }).innerHTML.match(/\bfil(?:ed|es|ing)\b/gi);

describe("SourceProfilesView — what is known is never blended", () => {
  it("says what LeaseOS does not decide, in words, before anything else", () => {
    render(<SourceProfilesView {...sourceProfileProps()} />);
    const notice = screen.getByTestId("truth-notice").textContent!;
    expect(notice).toMatch(/machine reading is a suggestion, never a fact/);
    expect(notice).toMatch(/does not determine placards or disposal authorization/);
  });

  it("shows each key's standing in words and a mark, with who said it and the document behind it", () => {
    render(<SourceProfilesView {...sourceProfileProps()} />);
    expect(within(row("un_number")).getByTestId("state-verified").textContent).toMatch(/Verified/);
    expect(row("un_number").textContent).toContain("UN1267");
    expect(row("un_number").textContent).toContain("Evidence #301 · SDS §14 · Rev 4 · revised 2026-02-01");
    expect(row("un_number").textContent).toContain("Client-supplied: Pat Field");
    expect(row("un_number").textContent).toMatch(/user 9, 2026-10-02/);
    expect(within(row("sds_document")).getByTestId("state-verified_expired").textContent).toBe("!Verified — document expired");
    expect(within(row("material_name")).getByTestId("state-client_supplied").textContent).toMatch(/Client-supplied — not verified/);
    expect(row("material_name").textContent).toContain("Not verified");
    expect(within(row("waste_stream_code")).getByTestId("state-staff_recorded")).toBeTruthy();
    expect(row("waste_stream_code").textContent).toContain("oily water emulsion");   // the code in words, never the identifier
    expect(within(row("dg_class")).getByTestId("state-machine_suggested").textContent).toMatch(/Machine suggestion — not a fact/);
    expect(row("dg_class").textContent).toContain("Machine suggestion: ocr:sds-v1 (high confidence)");
    expect(within(row("packing_group")).getByTestId("state-conflict")).toBeTruthy();
    expect(row("packing_group").textContent).toContain("I vs III");
    expect(within(row("tdg_status")).getByTestId("state-not_supplied")).toBeTruthy();
  });

  it("shows the value when several open claims agree, speaking through the strongest of them", () => {
    const client = fact({ factRef: "SPF-A", factKey: "material_name", value: "Produced water" });
    const machine = fact({ factRef: "SPF-B", factKey: "material_name", value: "Produced water", sourceKind: "machine_extracted", suppliedByContactId: null, extractorRef: "ocr:sds-v1", confidence: "medium", evidenceRecordId: 301 });
    const d = profileDetail();
    render(<SourceProfilesView {...sourceProfileProps({ profile: { kind: "loaded", data: { ...d, resolved: d.resolved.map(k => (k.factKey === "material_name" ? { factKey: k.factKey, state: "client_supplied" as const, current: null, open: [machine, client] } : k)) } } })} />);
    expect(row("material_name").textContent).toContain("Produced water");
    expect(row("material_name").textContent).toContain("Client-supplied: Pat Field (and 1 more in agreement)");
  });

  it("shows the dates and section of a fact that has no document, rather than only 'No document'", () => {
    const f = fact({ factRef: "SPF-M", factKey: "material_name", value: "Brine", evidenceSection: "work order line 3", effectiveFrom: "2026-01-01", expiresOn: "2026-06-30", verificationStatus: "verified", reviewedByUserId: 9, reviewedAt: "2026-02-01T00:00:00Z", reviewNote: "read on the work order" });
    const d = profileDetail();
    render(<SourceProfilesView {...sourceProfileProps({ profile: { kind: "loaded", data: { ...d, resolved: d.resolved.map(k => (k.factKey === "material_name" ? { factKey: k.factKey, state: "verified_expired" as const, current: f, open: [] } : k)) } } })} />);
    expect(row("material_name").textContent).toContain("No document · work order line 3 · from 2026-01-01 · expires 2026-06-30");
  });

  it("names a supplier who is no longer an active contact", () => {
    const f = fact({ factRef: "SPF-X", factKey: "tdg_status", value: "regulated", suppliedByContactId: 77, evidenceRecordId: 301 });
    const d = profileDetail();
    render(<SourceProfilesView {...sourceProfileProps({ profile: { kind: "loaded", data: { ...d, suppliers: [...d.suppliers, { id: 77, displayName: "Lee Former", status: "inactive" }], resolved: d.resolved.map(k => (k.factKey === "tdg_status" ? { factKey: k.factKey, state: "client_supplied" as const, current: null, open: [f] } : k)) } } })} />);
    expect(row("tdg_status").textContent).toContain("Client-supplied: Lee Former");
    expect(row("tdg_status").textContent).toContain("Regulated dangerous goods");
  });

  it("labels a machine suggestion as one in the review queue, and an unreviewed claim that was corrected as such in the history", () => {
    render(<SourceProfilesView {...sourceProfileProps()} />);
    expect(screen.getByTestId("open-SPF-CLS").textContent).toContain("Suggestion — not a fact");
    expect(screen.getByTestId("open-SPF-MAT").textContent).toContain("Awaiting review");
    expect(screen.getByTestId("open-SPF-PG2").textContent).toContain("corrects SPF-PG3");
    expect(screen.getByTestId("open-SPF-PG3")).toBeTruthy();   // a correction leaves what it corrects open until it is verified
    expect(screen.queryByTestId("open-SPF-UN0")).toBeNull();   // superseded when its correction was verified: history, not a claim
    expect(screen.getByTestId("history-SPF-UN0").textContent).toContain("Superseded — not reviewed · corrected by SPF-UN");
    expect(screen.getByTestId("history-SPF-UN0").textContent).not.toContain("Awaiting review");
    expect(screen.getByTestId("history-SPF-UN").textContent).toContain("reviewed by user 9: UN1267 in SDS rev 4 §14 matches");
  });
});

describe("SourceProfilesView — a review is a second person's, with a note", () => {
  it("enables Verify and Reject only once the note says what was checked, and sends it trimmed", () => {
    const onReview = vi.fn();
    render(<SourceProfilesView {...sourceProfileProps({ onReview })} />);
    const item = screen.getByTestId("open-SPF-MAT");
    const verify = within(item).getByRole("button", { name: "Verify" });
    expect(verify).toHaveProperty("disabled", true);
    fireEvent.change(within(item).getByLabelText(/Review note for Material/), { target: { value: "  read on the work order  " } });
    expect(verify).toHaveProperty("disabled", false);
    fireEvent.click(verify);
    expect(onReview).toHaveBeenCalledWith("SPF-MAT", "verified", "read on the work order");
    fireEvent.click(within(item).getByRole("button", { name: "Reject" }));
    expect(onReview).toHaveBeenLastCalledWith("SPF-MAT", "rejected", "read on the work order");
  });

  it("does not offer to verify a regulatory fact that has no document, and says why; it can still be rejected", () => {
    render(<SourceProfilesView {...sourceProfileProps()} />);
    const item = screen.getByTestId("open-SPF-PG2");   // a client's packing group, phoned in, no document
    expect(screen.getByTestId("needs-document-SPF-PG2").textContent).toMatch(/verified against a document/);
    fireEvent.change(within(item).getByLabelText(/Review note for Packing group/), { target: { value: "no SDS behind a phone call" } });
    expect(within(item).getByRole("button", { name: "Verify" })).toHaveProperty("disabled", true);
    expect(within(item).getByRole("button", { name: "Reject" })).toHaveProperty("disabled", false);
    expect(screen.queryByTestId("needs-document-SPF-CLS")).toBeNull();   // the machine reading names its document
  });

  it("tells a role without the verify permission what is waiting, and offers it no button", () => {
    render(<SourceProfilesView {...sourceProfileProps({ canVerify: false })} />);
    expect(screen.getByTestId("verify-not-held").textContent).toMatch(/second person's act/);
    expect(screen.queryByRole("button", { name: "Verify" })).toBeNull();
    expect(screen.getByTestId("open-SPF-CLS")).toBeTruthy();
  });

  it("says when nothing is waiting", () => {
    render(<SourceProfilesView {...sourceProfileProps({ profile: { kind: "loaded", data: profileDetail({ resolved: profileDetail().resolved.map(k => ({ ...k, open: [] })) }) } })} />);
    expect(screen.getByTestId("nothing-open")).toBeTruthy();
  });
});

describe("SourceProfilesView — recording, capturing and adding", () => {
  it("records a client-supplied fact with the contact and the document, says it stays unverified, and clears the form once saved", () => {
    const onRecord = vi.fn((_ref: string, _input: unknown, done: () => void) => done());
    render(<SourceProfilesView {...sourceProfileProps({ onRecord })} />);
    const record = recordForm();
    fireEvent.change(record.getByLabelText("Fact"), { target: { value: "un_number" } });
    fireEvent.change(record.getByLabelText("Value"), { target: { value: " 1267 " } });
    fireEvent.change(record.getByLabelText("Client contact"), { target: { value: "41" } });
    fireEvent.change(record.getByLabelText("Document (evidence record)"), { target: { value: "30x1" } });
    fireEvent.change(record.getByLabelText("Where in the document"), { target: { value: "§14" } });
    fireEvent.click(record.getByRole("button", { name: "Record — unverified until reviewed" }));
    expect(onRecord).toHaveBeenCalledWith("SRC-TANK3", expect.objectContaining({ factKey: "un_number", value: "1267", sourceKind: "client_supplied", suppliedByContactId: 41, evidenceRecordId: 301, evidenceSection: "§14", supersedesFactRef: "" }), expect.any(Function));
    expect((record.getByLabelText("Fact") as HTMLSelectElement).value).toBe("material_name");
    expect((record.getByLabelText("Value") as HTMLInputElement).value).toBe("");
  });

  it("never sends a correction the form no longer offers", () => {
    const onRecord = vi.fn();
    render(<SourceProfilesView {...sourceProfileProps({ onRecord })} />);
    const record = recordForm();
    fireEvent.change(record.getByLabelText("Fact"), { target: { value: "packing_group" } });
    expect(Array.from((record.getByLabelText("Corrects an open claim") as HTMLSelectElement).options).map(o => o.value)).toEqual(["", "SPF-PG2", "SPF-PG3"]);
    fireEvent.change(record.getByLabelText("Corrects an open claim"), { target: { value: "SPF-PG2" } });
    fireEvent.change(record.getByLabelText("Fact"), { target: { value: "un_number" } });
    expect((record.getByLabelText("Corrects an open claim") as HTMLSelectElement).value).toBe("");
    fireEvent.change(record.getByLabelText("Value"), { target: { value: "UN1267" } });
    fireEvent.click(record.getByRole("button", { name: "Record — unverified until reviewed" }));
    expect(onRecord).toHaveBeenCalledWith("SRC-TANK3", expect.objectContaining({ factKey: "un_number", supersedesFactRef: "" }), expect.any(Function));
  });

  it("drops a chosen correction once that claim is no longer open, even with the same fact still chosen", () => {
    const onRecord = vi.fn();
    const { rerender } = render(<SourceProfilesView {...sourceProfileProps({ onRecord })} />);
    fireEvent.change(recordForm().getByLabelText("Fact"), { target: { value: "packing_group" } });
    fireEvent.change(recordForm().getByLabelText("Corrects an open claim"), { target: { value: "SPF-PG2" } });
    // Someone else reviews SPF-PG2 meanwhile: the refreshed profile no longer holds it open.
    const d = profileDetail();
    rerender(<SourceProfilesView {...sourceProfileProps({ onRecord, profile: { kind: "loaded", data: { ...d, resolved: d.resolved.map(k => (k.factKey === "packing_group" ? { ...k, state: "machine_suggested" as const, open: k.open.filter(f => f.factRef !== "SPF-PG2") } : k)) } } })} />);
    fireEvent.change(recordForm().getByLabelText("Value"), { target: { value: "II" } });
    fireEvent.click(recordForm().getByRole("button", { name: "Record — unverified until reviewed" }));
    expect(onRecord).toHaveBeenCalledWith("SRC-TANK3", expect.objectContaining({ factKey: "packing_group", supersedesFactRef: "" }), expect.any(Function));
  });

  it("offers waste streams and TDG status as choices in words, never as codes to type", () => {
    const onRecord = vi.fn();
    render(<SourceProfilesView {...sourceProfileProps({ onRecord })} />);
    const record = recordForm();
    fireEvent.change(record.getByLabelText("Fact"), { target: { value: "waste_stream_code" } });
    const waste = record.getByLabelText("Value") as HTMLSelectElement;
    expect(waste.tagName).toBe("SELECT");
    expect(Array.from(waste.options).map(o => o.textContent)).toContain("produced water");
    fireEvent.change(waste, { target: { value: "produced_water" } });
    fireEvent.click(record.getByRole("button", { name: "Record — unverified until reviewed" }));
    expect(onRecord).toHaveBeenLastCalledWith("SRC-TANK3", expect.objectContaining({ factKey: "waste_stream_code", value: "produced_water" }), expect.any(Function));
    fireEvent.change(record.getByLabelText("Fact"), { target: { value: "tdg_status" } });
    expect(Array.from((record.getByLabelText("Value") as HTMLSelectElement).options).map(o => o.textContent)).toEqual(["choose", "Regulated dangerous goods", "Not regulated as dangerous goods"]);
  });

  it("asks a machine reading for its extractor and confidence, and a client statement for who said it", () => {
    render(<SourceProfilesView {...sourceProfileProps()} />);
    const record = recordForm();
    expect(record.getByLabelText("Client contact")).toBeTruthy();
    expect(record.queryByLabelText("Extractor")).toBeNull();
    fireEvent.change(record.getByLabelText("Who said it"), { target: { value: "machine_extracted" } });
    expect(record.getByLabelText("Extractor")).toBeTruthy();
    expect(record.getByLabelText("Its confidence")).toBeTruthy();
    expect(record.queryByLabelText("Client contact")).toBeNull();
  });

  it("captures a document through Quick Capture and opens no file picker of its own (SPINE item 3)", () => {
    const onCapture = vi.fn();
    const { container } = render(<SourceProfilesView {...sourceProfileProps({ onCapture })} />);
    expect(container.querySelector('input[type="file"]')).toBeNull();
    fireEvent.click(recordForm().getByRole("button", { name: "Capture a document" }));
    expect(onCapture).toHaveBeenCalledTimes(1);
    // Without a runtime the hand-off opens the evidence surface, and the screen says so rather than promising a filing.
    expect(screen.getByTestId("capture-note").textContent).toBe("Opens the evidence surface; what you have typed here is kept. Link the fact to the evidence record that holds the document, by its number.");
    expect(filingWords()).toBeNull();
    // The evidence-record number stays the fact's link to the document.
    expect(recordForm().getByLabelText("Document (evidence record)")).toBeTruthy();
  });

  it("keeps what was typed across the hand-off, and only for the source it was typed for", () => {
    const onCapture = vi.fn();
    const { unmount } = render(<SourceProfilesView {...sourceProfileProps({ onCapture })} />);
    fireEvent.change(recordForm().getByLabelText("Fact"), { target: { value: "proper_shipping_name" } });
    fireEvent.change(recordForm().getByLabelText("Value"), { target: { value: "PETROLEUM CRUDE OIL" } });
    fireEvent.click(recordForm().getByRole("button", { name: "Capture a document" }));
    unmount();   // the fallback leaves the page
    render(<SourceProfilesView {...sourceProfileProps()} />);
    expect((recordForm().getByLabelText("Fact") as HTMLSelectElement).value).toBe("proper_shipping_name");
    expect((recordForm().getByLabelText("Value") as HTMLInputElement).value).toBe("PETROLEUM CRUDE OIL");
    cleanup();
    render(<SourceProfilesView {...sourceProfileProps({ selected: "SRC-OTHER", profile: { kind: "loaded", data: profileDetail({ profileRef: "SRC-OTHER" }) } })} />);
    expect((recordForm().getByLabelText("Value") as HTMLInputElement).value).toBe("");
  });

  it("keeps a draft for the person who typed it only: another person signed in on the device starts empty", () => {
    const { unmount } = render(<SourceProfilesView {...sourceProfileProps({ draftOwner: 7 })} />);
    fireEvent.change(recordForm().getByLabelText("Value"), { target: { value: "PETROLEUM CRUDE OIL" } });
    fireEvent.click(recordForm().getByRole("button", { name: "Capture a document" }));
    unmount();
    // Someone else on the same tab: a fact is recorded in the name of whoever presses Record, so it is not theirs to see.
    const other = render(<SourceProfilesView {...sourceProfileProps({ draftOwner: 8 })} />);
    expect((recordForm().getByLabelText("Value") as HTMLInputElement).value).toBe("");
    other.unmount();
    // Nobody known yet: nothing is restored, and capturing keeps nothing.
    const nobody = render(<SourceProfilesView {...sourceProfileProps({ draftOwner: null })} />);
    expect((recordForm().getByLabelText("Value") as HTMLInputElement).value).toBe("");
    fireEvent.change(recordForm().getByLabelText("Value"), { target: { value: "UNOWNED" } });
    fireEvent.click(recordForm().getByRole("button", { name: "Capture a document" }));
    nobody.unmount();
    expect(Object.keys(sessionStorage).filter(k => k.startsWith("leaseos.sourceProfiles.recordDraft."))).toEqual(["leaseos.sourceProfiles.recordDraft.7.SRC-TANK3"]);
    // The person who typed it gets it back.
    render(<SourceProfilesView {...sourceProfileProps({ draftOwner: 7 })} />);
    expect((recordForm().getByLabelText("Value") as HTMLInputElement).value).toBe("PETROLEUM CRUDE OIL");
  });

  it("clears what one person typed when another signs in while the page stays open", () => {
    const { rerender } = render(<SourceProfilesView {...sourceProfileProps({ draftOwner: 7 })} />);
    fireEvent.change(recordForm().getByLabelText("Value"), { target: { value: "typed by user 7" } });
    rerender(<SourceProfilesView {...sourceProfileProps({ draftOwner: 8 })} />);
    expect((recordForm().getByLabelText("Value") as HTMLInputElement).value).toBe("");
  });

  it("does not offer to verify a revision before the day it takes effect, and says when it can be", () => {
    const f = fact({ factRef: "SPF-FUT", factKey: "sds_document", value: "SDS rev 5", sourceKind: "staff_recorded", suppliedByContactId: null, evidenceRecordId: 305, effectiveFrom: "2099-01-01" });
    const d = profileDetail();
    render(<SourceProfilesView {...sourceProfileProps({ profile: { kind: "loaded", data: { ...d, resolved: d.resolved.map(k => (k.factKey === "sds_document" ? { ...k, state: "conflict" as const, open: [f] } : k)) } } })} />);
    const item = screen.getByTestId("open-SPF-FUT");
    expect(screen.getByTestId("not-yet-effective-SPF-FUT").textContent).toMatch(/takes effect on 2099-01-01/);
    fireEvent.change(within(item).getByLabelText(/Review note for Safety data sheet/), { target: { value: "rev 5 read in full" } });
    expect(within(item).getByRole("button", { name: "Verify" })).toHaveProperty("disabled", true);
    expect(within(item).getByRole("button", { name: "Reject" })).toHaveProperty("disabled", false);
  });

  it("adds a source only with a customer, a site and a name, and takes a site number when the site is not listed", () => {
    const onCreate = vi.fn();
    render(<SourceProfilesView {...sourceProfileProps({ onCreate, selected: null })} />);
    const add = within(screen.getByRole("region", { name: "Add a source" }));
    const button = add.getByRole("button", { name: "Add source" });
    expect(button).toHaveProperty("disabled", true);
    fireEvent.change(add.getByLabelText("Customer"), { target: { value: "CUST-1" } });
    fireEvent.change(add.getByLabelText("Site"), { target: { value: "12" } });
    fireEvent.change(add.getByLabelText("Name"), { target: { value: "Tank 4" } });
    fireEvent.click(button);
    expect(onCreate).toHaveBeenCalledWith({ accountRef: "CUST-1", siteKind: "location", siteId: 12, sourceKind: "tank", label: "Tank 4", clientIdentifier: "" });
    fireEvent.click(add.getByLabelText(/Facility/));
    expect(Array.from((add.getByLabelText("Site") as HTMLSelectElement).options).map(o => o.textContent)).toEqual(["choose a site", "Battery 7"]);
    fireEvent.change(add.getByLabelText(/site's number/), { target: { value: "f4207" } });
    fireEvent.click(button);
    expect(onCreate).toHaveBeenLastCalledWith(expect.objectContaining({ siteKind: "facility", siteId: 4207 }));
  });

  it("tells a writer who cannot read the customer list why it cannot add a source, instead of an empty form", () => {
    render(<SourceProfilesView {...sourceProfileProps({ canChooseCustomer: false, customers: [], selected: null })} />);
    expect(screen.getByTestId("add-needs-customer-read").textContent).toMatch(/customer list, which your role does not read/);
    expect(within(screen.getByRole("region", { name: "Add a source" })).queryByRole("button", { name: "Add source" })).toBeNull();
  });

  it("offers no form to a role that cannot write", () => {
    render(<SourceProfilesView {...sourceProfileProps({ canWrite: false })} />);
    expect(screen.queryByRole("region", { name: "Add a source" })).toBeNull();
    expect(screen.queryByRole("region", { name: "Record a fact" })).toBeNull();
  });

  it("narrows the list to any customer that owns a source — archived ones too — and says when the list is not everything", () => {
    const onCustomerFilter = vi.fn();
    render(<SourceProfilesView {...sourceProfileProps({ onCustomerFilter, truncated: true, customers: [] })} />);
    expect(screen.getByTestId("list-truncated").textContent).toMatch(/there are more/);
    const filter = within(screen.getByRole("region", { name: "Sources" })).getByLabelText("Customer") as HTMLSelectElement;
    expect(Array.from(filter.options).map(o => o.textContent)).toEqual(["all customers", "Northline Energy", "Zeta Energy (archived)"]);
    fireEvent.change(filter, { target: { value: "CUST-9" } });
    expect(onCustomerFilter).toHaveBeenCalledWith("CUST-9");
  });

  it("keeps a half-filled new source when another source is chosen, and resets only that source's pane", () => {
    const { rerender } = render(<SourceProfilesView {...sourceProfileProps()} />);
    const add = () => within(screen.getByRole("region", { name: "Add a source" }));
    fireEvent.change(add().getByLabelText("Name"), { target: { value: "Tank 9" } });
    fireEvent.change(recordForm().getByLabelText("Value"), { target: { value: "half typed" } });
    rerender(<SourceProfilesView {...sourceProfileProps({ selected: "SRC-OTHER", profile: { kind: "loaded", data: profileDetail({ profileRef: "SRC-OTHER" }) } })} />);
    expect((add().getByLabelText("Name") as HTMLInputElement).value).toBe("Tank 9");
    expect((recordForm().getByLabelText("Value") as HTMLInputElement).value).toBe("");
  });
});

describe("SourceProfilesView — every state renders, never a blank", () => {
  it("renders loading, empty, refused and failed lists, and the nothing-selected note", () => {
    const { rerender } = render(<SourceProfilesView {...sourceProfileProps({ list: { kind: "loading" }, selected: null })} />);
    expect(screen.getByTestId("commercial-loading")).toBeTruthy();
    expect(screen.getByTestId("nothing-selected")).toBeTruthy();
    rerender(<SourceProfilesView {...sourceProfileProps({ list: { kind: "empty", note: "No source is recorded yet." }, selected: null })} />);
    expect(screen.getByTestId("empty").textContent).toBe("No source is recorded yet.");
    rerender(<SourceProfilesView {...sourceProfileProps({ list: { kind: "unauthorized" }, profile: { kind: "unauthorized" } })} />);
    expect(screen.getAllByTestId("not-permitted")).toHaveLength(2);
    rerender(<SourceProfilesView {...sourceProfileProps({ list: { kind: "failed", message: "network down" }, selected: null })} />);
    expect(screen.getByRole("alert").textContent).toMatch(/network down.*not a record that is empty/);
  });

  it("says when it is offline and holds every write; capture waits for a connection unless a runtime will keep it", () => {
    const onCapture = vi.fn();
    const { rerender } = render(<SourceProfilesView {...sourceProfileProps({ offline: true, onCapture })} />);
    expect(recordForm().getByRole("button", { name: "Capture a document" })).toHaveProperty("disabled", true);
    expect(screen.getByTestId("capture-note").textContent).toBe("Capturing needs a connection here; this device has no capture runtime to keep it offline.");
    expect(filingWords()).toBeNull();
    rerender(<SourceProfilesView {...sourceProfileProps({ offline: true, onCapture, captureRuntime: true })} />);
    expect(screen.getByTestId("offline")).toBeTruthy();
    // A runtime keeps the capture; the screen still does not say the document has become evidence. The whole note, so nothing is added to it.
    expect(screen.getByTestId("capture-note").textContent).toBe("Quick Capture keeps it on this device. A document that belongs to no job or unit is not yet filed as evidence by capture, so link the fact to the evidence record that holds the document.");
    expect(filingWords()).toEqual(["filed"]);   // only the note's "not yet filed"
    const record = recordForm();
    fireEvent.change(record.getByLabelText("Value"), { target: { value: "Produced water" } });
    expect(record.getByRole("button", { name: "Record — unverified until reviewed" })).toHaveProperty("disabled", true);
    fireEvent.click(record.getByRole("button", { name: "Capture a document" }));
    expect(onCapture).toHaveBeenCalledTimes(1);
    const item = screen.getByTestId("open-SPF-MAT");
    fireEvent.change(within(item).getByLabelText(/Review note for Material/), { target: { value: "read on the work order" } });
    expect(within(item).getByRole("button", { name: "Verify" })).toHaveProperty("disabled", true);
  });
});
