/**
 * Sign & Attest SA3 — the placement editor and the staff review, rendered.
 *
 * The editor: a dragged box and a typed box land as the same page fractions; a released layout is shown
 * and never edited. The review: a finalized revision offers no edit, says so in words, and shows a
 * verification run's outcome — including a failed one — without offering to repair it.
 */
// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { boxFromDrag, FieldPlacementEditor, nextFieldKey, placementProblems, type PlacedField } from "./FieldPlacementEditor";
import { AttestRevisionReview, type AttestReviewData } from "./AttestRevisionReview";

afterEach(cleanup);

const pointer = (el: Element, type: "pointerdown" | "pointermove" | "pointerup", x: number, y: number) => {
  const Ctor = (globalThis as { PointerEvent?: typeof PointerEvent }).PointerEvent;
  const init = { bubbles: true, cancelable: true, pointerId: 1, pointerType: "mouse", clientX: x, clientY: y, button: 0 };
  fireEvent(el, Ctor ? new Ctor(type, init) : Object.assign(new MouseEvent(type, init), { pointerId: 1, pointerType: "mouse" }));
};

/** Holds the editor's list the way a page would; rendered through `harness()` so the a11y census counts only real screens. */
function Harness(props: { initial?: PlacedField[]; readOnly?: boolean; onChange?: (f: PlacedField[]) => void }) {
  const [fields, setFields] = useState<PlacedField[]>(props.initial ?? []);
  return <FieldPlacementEditor title="Disposal ticket — signatures" pages={[{ page: 1, imageUrl: null, widthPt: 600, heightPt: 800 }]} fields={fields} signerRoles={["consultant", "driver"]} readOnly={props.readOnly} readOnlyReason="This layout is released; publish a new version to change it." displayWidthPx={600}
    onChange={f => { setFields(f); props.onChange?.(f); }} />;
}

const harness = (props: Parameters<typeof Harness>[0]) => <Harness {...props} />;

describe("placing fields", () => {
  it("turns a drag on the page into page fractions, names the field, and says so", () => {
    const onChange = vi.fn();
    render(harness({ onChange: onChange }));
    const surface = screen.getByTestId("placement-surface");   // 600 × 800 canvas, unscaled under jsdom
    pointer(surface, "pointerdown", 60, 640);
    pointer(surface, "pointermove", 200, 680);
    pointer(surface, "pointerup", 270, 696);
    const placed = onChange.mock.calls.at(-1)![0] as PlacedField[];
    expect(placed).toEqual([{ fieldKey: "signature_1", fieldType: "signature", page: 1, xFrac: 0.1, yFrac: 0.8, widthFrac: 0.35, heightFrac: 0.07, signerRole: "consultant", required: true }]);
    expect(screen.getByTestId("placement-notice")).toHaveTextContent("Signature placed on page 1 as signature_1.");
    expect(screen.getByTestId("placed-signature_1")).toHaveTextContent("10%, 80% · 35×7%");
    expect(screen.getByTestId("placement-ready")).toBeInTheDocument();
  });

  it("places the same box from typed percentages, for a keyboard or a screen reader", () => {
    const onChange = vi.fn();
    render(harness({ onChange: onChange }));
    fireEvent.change(screen.getByLabelText("Type"), { target: { value: "initials" } });
    fireEvent.change(screen.getByLabelText("Signed by"), { target: { value: "driver" } });
    fireEvent.change(screen.getByLabelText("From left %"), { target: { value: "82" } });
    fireEvent.change(screen.getByLabelText("From top %"), { target: { value: "26" } });
    fireEvent.change(screen.getByLabelText("Width %"), { target: { value: "10" } });
    fireEvent.change(screen.getByLabelText("Height %"), { target: { value: "4" } });
    fireEvent.click(screen.getByRole("button", { name: "Place field" }));
    expect((onChange.mock.calls.at(-1)![0] as PlacedField[])[0]).toEqual({ fieldKey: "initials_1", fieldType: "initials", page: 1, xFrac: 0.82, yFrac: 0.26, widthFrac: 0.1, heightFrac: 0.04, signerRole: "driver", required: true });
    // A box off the page is refused in words, and nothing is placed.
    fireEvent.change(screen.getByLabelText("From left %"), { target: { value: "95" } });
    fireEvent.click(screen.getByRole("button", { name: "Place field" }));
    expect(screen.getByTestId("placement-notice")).toHaveTextContent(/must lie on the page/);
    expect(onChange).toHaveBeenCalledTimes(1);
  });

  it("refuses a stray tap, toggles required, removes a field, and lists what blocks saving", () => {
    render(harness({ initial: [{ fieldKey: "signature_1", fieldType: "signature", page: 1, xFrac: 0.1, yFrac: 0.8, widthFrac: 0.35, heightFrac: 0.07, signerRole: "consultant", required: true }] }));
    const surface = screen.getByTestId("placement-surface");
    pointer(surface, "pointerdown", 100, 100); pointer(surface, "pointerup", 102, 101);
    expect(screen.getByTestId("placement-notice")).toHaveTextContent(/too small/);
    fireEvent.click(screen.getByLabelText("signature_1 required"));
    expect(screen.getByLabelText("signature_1 required")).not.toBeChecked();
    fireEvent.click(screen.getByRole("button", { name: "Remove signature_1" }));
    expect(screen.getByTestId("placement-problems")).toHaveTextContent("No field is placed yet.");
  });

  it("shows a released layout and offers no way to change it", () => {
    render(harness({ readOnly: true, initial: [{ fieldKey: "signature_1", fieldType: "signature", page: 1, xFrac: 0.1, yFrac: 0.8, widthFrac: 0.35, heightFrac: 0.07, signerRole: "consultant", required: true }] }));
    expect(screen.getByTestId("placement-readonly")).toHaveTextContent(/released/);
    expect(screen.queryByRole("button", { name: "Place field" })).toBeNull();
    expect(screen.getByRole("button", { name: "Remove signature_1" })).toBeDisabled();
    expect(screen.getByLabelText("signature_1 required")).toBeDisabled();
    pointer(screen.getByTestId("placement-surface"), "pointerdown", 10, 10);
    pointer(screen.getByTestId("placement-surface"), "pointerup", 300, 300);
    expect(screen.getAllByTestId(/^placed-/)).toHaveLength(1);
  });

  it("computes boxes, keys and problems the way the server will check them", () => {
    expect(boxFromDrag({ x: 300, y: 400 }, { x: 60, y: 640 }, { width: 600, height: 800 })).toEqual({ xFrac: 0.1, yFrac: 0.5, widthFrac: 0.4, heightFrac: 0.3 });
    expect(boxFromDrag({ x: -50, y: 0 }, { x: 900, y: 900 }, { width: 600, height: 800 })).toEqual({ xFrac: 0, yFrac: 0, widthFrac: 1, heightFrac: 1 });   // clamped to the page
    expect(nextFieldKey("initials", [{ fieldKey: "initials_1" } as PlacedField, { fieldKey: "initials_3" } as PlacedField])).toBe("initials_2");
    expect(placementProblems([{ fieldKey: "a", fieldType: "signature", page: 2, xFrac: 0.9, yFrac: 0, widthFrac: 0.2, heightFrac: 0.1, signerRole: "", required: true }], 1)).toEqual(["a is on page 2, which does not exist.", "a runs off the page.", "a names no signer role."]);
  });
});

const review = (over: Partial<AttestReviewData["revision"]> = {}, artifacts: AttestReviewData["artifacts"] = []): AttestReviewData => ({
  revision: { revisionRef: "ATR-9", instanceRef: "EV-773621", revision: 1, subjectType: "evidence_record", subjectRef: "evidence:41:v1", revisionHash: "ab".repeat(32), state: "completed", finalizedAt: null, receiptHash: null, eventChainHead: null, voidReason: null, supersedesRevisionId: null, supersededByRevisionId: null, ...over },
  fields: [
    { fieldRef: "ATF-1", fieldKey: "driver_sig", fieldType: "signature", page: 1, signerRef: "ATS-1", required: true, state: "completed", mark: { markKind: "drawn", inputKind: "pen", payloadHash: "11".repeat(32), completedAt: "2026-10-04T15:00:00Z" } },
    { fieldRef: "ATF-2", fieldKey: "note", fieldType: "comment", page: 1, signerRef: "ATS-2", required: false, state: "pending", mark: null },
  ],
  signers: [
    { signerRef: "ATS-1", partyKind: "internal_user", displayName: "Dana Driver", company: null, signerRole: "driver", requiredAuth: "session_login", state: "completed" },
    { signerRef: "ATS-2", partyKind: "named_witnessed", displayName: "M. Johnson", company: "ABC Energy", signerRole: "consultant", requiredAuth: "witnessed", state: "active" },
  ],
  sessions: [
    { sessionRef: "ATS-S1", signerRef: "ATS-1", authMethod: "device_auth", state: "completed", rejectionCode: null, capturedOffline: true, completedAt: "2026-10-04T15:00:00Z" },
    { sessionRef: "ATS-S2", signerRef: "ATS-1", authMethod: "device_auth", state: "rejected", rejectionCode: "FIELD_ALREADY_COMPLETED", capturedOffline: true, completedAt: null },
  ],
  events: [{ sequence: 1, eventType: "document_scanned", eventHash: "cd".repeat(32), occurredAt: "2026-10-04T14:00:00Z" }],
  artifacts,
});

describe("the staff review", () => {
  it("offers finalize on a completed revision and shows refusals with their codes", () => {
    const onFinalize = vi.fn();
    render(<AttestRevisionReview data={review()} canFinalize onFinalize={onFinalize} onVerify={() => {}} />);
    expect(screen.getByTestId("review-state")).toHaveTextContent("Every required field is signed — not yet finalized");
    expect(screen.getByTestId("review-progress")).toHaveTextContent("1 of 1");
    expect(screen.getByText("Refused: FIELD_ALREADY_COMPLETED")).toBeInTheDocument();
    expect(screen.getAllByText(/device_auth · captured offline/, { selector: "td" })).toHaveLength(2);   // the accepted session and the refused one
    fireEvent.click(screen.getByRole("button", { name: "Finalize" }));
    expect(onFinalize).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole("button", { name: "Export signed PDF" })).toBeNull();
  });

  it("says a finalized revision cannot be edited, offers no edit, and exports the signed PDF only with permission", () => {
    const finalized = review({ state: "finalized", finalizedAt: "2026-10-04T15:30:00Z", receiptHash: "ef".repeat(32), eventChainHead: "cd".repeat(32) }, [
      { artifactRef: "ATA-1", kind: "audit_receipt", contentHash: "ef".repeat(32), rendererKey: "attest-receipt", rendererVersion: "1" },
      { artifactRef: "ATA-2", kind: "finalized_pdf", contentHash: "12".repeat(32), rendererKey: "attest-signed-pdf", rendererVersion: "1" },
    ]);
    const { unmount } = render(<AttestRevisionReview data={finalized} canFinalize canExport onFinalize={() => {}} onExportPdf={() => {}} onVerify={() => {}} />);
    expect(screen.getByTestId("review-sealed")).toHaveTextContent(/Nothing on it can be edited; a correction is a superseding revision/);
    expect(screen.queryByRole("button", { name: "Finalize" })).toBeNull();
    expect(screen.getByRole("button", { name: "Export signed PDF" })).toBeInTheDocument();
    expect(screen.getByText(/Signed PDF/)).toHaveTextContent("attest-signed-pdf/1");
    // Nothing in the review is an input that edits the record.
    expect(within(screen.getByTestId("attest-review")).queryAllByRole("textbox")).toHaveLength(0);
    expect(within(screen.getByTestId("attest-review")).queryAllByRole("checkbox")).toHaveLength(0);
    unmount();
    render(<AttestRevisionReview data={finalized} canExport={false} onExportPdf={() => {}} />);
    expect(screen.queryByRole("button", { name: "Export signed PDF" })).toBeNull();
  });

  it("reports a failed verification in words and offers nothing that would repair it", () => {
    render(<AttestRevisionReview data={review({ state: "finalized", finalizedAt: "2026-10-04T15:30:00Z" })} onVerify={() => {}}
      verification={{ verified: false, chain: { ok: true, length: 14 }, receipt: { matches: true }, pdf: { matches: false, reason: "the stored bytes do not hash to the signed PDF's recorded hash" } }} />);
    const v = screen.getByTestId("review-verification");
    expect(v).toHaveTextContent("Event chain recomputed: 14 events, unbroken.");
    expect(v).toHaveTextContent("Signed PDF does NOT match: the stored bytes do not hash");
    expect(v).toHaveTextContent("Not verified — report it; nothing is repaired automatically.");
    expect(screen.queryByRole("button", { name: /repair|fix|regenerate/i })).toBeNull();
  });
});
