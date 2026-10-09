/**
 * Integration Checkpoint 2 — how the source-profile screen asks for a document: through Quick Capture, never through a
 * picker or an upload of its own (SPINE item 3). `startQuickCapture` hands the action to the field runtime when one is
 * mounted (`window.leaseosRuntime.capture`: the device's gated outbox, which keeps a capture through being offline) and
 * otherwise sends the person to the evidence surface. The screen links a fact to the evidence record a document became,
 * by its number; filing a document that belongs to no job or unit is the capture runtime's to support, not this screen's.
 */
import { startQuickCapture } from "@/portal/QuickCapture";
import type { QuickCaptureAction } from "@/portal/viewModels";

/** A scanned document — the showcase's own document action. Capturing one does not by itself make it an evidence record of this source. */
export const SOURCE_DOCUMENT_CAPTURE: QuickCaptureAction = { key: "source_document", label: "Source document", kind: "scanned_document", formKey: null, category: "document", needsPhoto: true, needsVoice: false };

/** Whether a field runtime will take the capture on this device; without one, the hand-off leaves the page. */
export const captureRuntimeAvailable = (): boolean =>
  typeof (globalThis as { leaseosRuntime?: { capture?: unknown } }).leaseosRuntime?.capture === "function";

export function captureSourceDocument(): void {
  startQuickCapture(SOURCE_DOCUMENT_CAPTURE);
}
