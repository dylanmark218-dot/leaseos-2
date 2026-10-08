/**
 * C2 — characterization of the dispatch composer's Academy acceptance, frozen before it moves.
 *
 * `composerAcademyAcceptance` decides which Academy grants the composer accepts as held at `now`; the
 * accepted list is all `trainingDispatchDecision` ever sees. `BEFORE` was generated from the composer as
 * it stood on `main` @ `d70ec1b`, before any change. Every scenario must equal `BEFORE` unless it is
 * listed in `RESOLVED` with the reason it changed. A dispatch-behaviour change cannot land quietly: it
 * either fails here or is named in `RESOLVED`.
 *
 * Each observation is `held|state`: whether a TDG grant is accepted, and the state a `block` TDG
 * requirement then reports (`satisfied`, or the state `trainingDispatchDecision` names).
 */
import { describe, expect, it } from "vitest";
import type { AcademyGrantRow } from "./_core/qualificationValidity";
import { trainingDispatchDecision } from "./_core/trainingAcademy";
import { composerAcademyAcceptance } from "./readinessComposer";

const NOW = new Date("2026-10-15T12:00:00Z");
const D = 86_400_000;
const at = (ms: number) => new Date(NOW.getTime() + ms);

let id = 0;
type Grant = Partial<AcademyGrantRow> & { status: AcademyGrantRow["status"] };
const grant = (g: Grant): AcademyGrantRow => {
  id++;
  return {
    id, qualificationRef: `AQ-${id}`, qualificationCode: "TDG", validFrom: at(-100 * D), expiresAt: at(400 * D),
    verifiedByUserId: 1, verifiedAt: at(-100 * D), createdAt: at(-100 * D + id), ...g,
  };
};

/** Rows are listed oldest first; `createdAt` orders them. */
const SCENARIOS: Record<string, AcademyGrantRow[]> = {
  in_force_400d: [grant({ status: "current" })],
  expiring_10d: [grant({ status: "current", expiresAt: at(10 * D) })],
  no_expiry: [grant({ status: "current", expiresAt: null })],
  exact_instant: [grant({ status: "current", expiresAt: NOW })],
  plus_1ms: [grant({ status: "current", expiresAt: at(1) })],
  minus_1ms: [grant({ status: "current", expiresAt: at(-1) })],
  future_valid_from: [grant({ status: "current", validFrom: at(5 * D) })],
  no_valid_from: [grant({ status: "current", validFrom: null })],
  no_verifier: [grant({ status: "current", verifiedByUserId: null, verifiedAt: null })],
  pending: [grant({ status: "pending" })],
  revoked: [grant({ status: "revoked" })],
  rejected: [grant({ status: "rejected" })],
  status_expired_future_date: [grant({ status: "expired" })],
  older_ok_newer_lapsed: [grant({ status: "current" }), grant({ status: "current", expiresAt: at(-1 * D) })],
  older_lapsed_newer_ok: [grant({ status: "current", expiresAt: at(-1 * D) }), grant({ status: "current" })],
  older_ok_newer_status_expired: [grant({ status: "current" }), grant({ status: "expired" })],
  older_ok_newer_revoked: [grant({ status: "current" }), grant({ status: "revoked" })],
  older_ok_newer_pending: [grant({ status: "current" }), grant({ status: "pending" })],
  older_revoked_newer_ok: [grant({ status: "revoked" }), grant({ status: "current" })],
  other_code_only: [grant({ status: "current", qualificationCode: "H2S" })],
  nothing: [],
};

const REQUIREMENT = [{ code: "REQ-TDG", qualificationCode: "TDG", title: "TDG", enforcement: "block" as const }];

function observe(rows: readonly AcademyGrantRow[]): string {
  const accepted = composerAcademyAcceptance(rows, NOW);
  const decision = trainingDispatchDecision(REQUIREMENT, accepted, NOW);
  return `${accepted.some(a => a.code === "TDG")}|${decision.blocking[0]?.state ?? "satisfied"}`;
}

/** Generated from `main` @ `d70ec1b` before any change. Do not edit to make a test pass. */
const BEFORE: Record<string, string> = {
  in_force_400d: "true|satisfied",
  expiring_10d: "true|satisfied",
  no_expiry: "true|satisfied",
  exact_instant: "false|never held",
  plus_1ms: "true|satisfied",
  minus_1ms: "false|never held",
  future_valid_from: "true|satisfied",
  no_valid_from: "true|satisfied",
  no_verifier: "true|satisfied",
  pending: "false|never held",
  revoked: "false|never held",
  rejected: "false|never held",
  status_expired_future_date: "false|never held",
  older_ok_newer_lapsed: "true|satisfied",
  older_lapsed_newer_ok: "true|satisfied",
  older_ok_newer_status_expired: "true|satisfied",
  older_ok_newer_revoked: "true|satisfied",
  older_ok_newer_pending: "true|satisfied",
  older_revoked_newer_ok: "true|satisfied",
  other_code_only: "false|never held",
  nothing: "false|never held",
};

/** Scenarios whose outcome changed, each with its reason. Empty until the owner accepts a change. */
const RESOLVED: Record<string, string> = {};

describe("composer Academy acceptance — characterization", () => {
  it("every scenario matches what the composer did before, or is a named, reasoned change", () => {
    const now = Object.fromEntries(Object.entries(SCENARIOS).map(([k, rows]) => [k, observe(rows)]));
    expect(now).toEqual({ ...BEFORE, ...RESOLVED });
  });

  it("the composer reports a refused grant as never held: the pre-filter hides its state", () => {
    // Recorded, not endorsed. `trainingDispatchDecision` was written to name revoked/pending/expired,
    // but the composer only ever passes it accepted rows, so every refusal reaches it as absence.
    for (const k of ["revoked", "pending", "status_expired_future_date", "minus_1ms"]) {
      expect(observe(SCENARIOS[k]!), k).toBe("false|never held");
    }
  });
});
