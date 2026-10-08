/**
 * Integration Checkpoint 2 — the source-profile screen asks for a document through Quick Capture, with a scanned-document
 * action, and never through a picker of its own (SPINE item 3; `spineItem3Structure.test.ts` holds the second half).
 */
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("@/portal/QuickCapture", () => ({ startQuickCapture: vi.fn() }));
import { startQuickCapture } from "@/portal/QuickCapture";
import { SOURCE_DOCUMENT_CAPTURE, captureRuntimeAvailable, captureSourceDocument } from "./sourceProfileCapture";

afterEach(() => { delete (globalThis as { leaseosRuntime?: unknown }).leaseosRuntime; vi.mocked(startQuickCapture).mockClear(); });

describe("source documents are captured through Quick Capture", () => {
  it("hands Quick Capture a scanned-document action and nothing else", () => {
    captureSourceDocument();
    expect(startQuickCapture).toHaveBeenCalledTimes(1);
    expect(startQuickCapture).toHaveBeenCalledWith(SOURCE_DOCUMENT_CAPTURE);
    expect(SOURCE_DOCUMENT_CAPTURE).toEqual({ key: "source_document", label: "Source document", kind: "scanned_document", formKey: null, category: "document", needsPhoto: true, needsVoice: false });
  });

  it("knows whether a field runtime will take the capture on this device", () => {
    expect(captureRuntimeAvailable()).toBe(false);
    (globalThis as { leaseosRuntime?: unknown }).leaseosRuntime = { capture: async () => ({ localId: "x" }) };
    expect(captureRuntimeAvailable()).toBe(true);
    (globalThis as { leaseosRuntime?: unknown }).leaseosRuntime = { outboxStatus: async () => ({}) };
    expect(captureRuntimeAvailable()).toBe(false);
  });
});
