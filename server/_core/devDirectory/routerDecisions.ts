/**
 * Developer Directory — what each backend router is FOR, decided by a person.
 *
 * The coverage report (`./coverage.ts`) measures, from the syntax tree, which procedures a screen
 * calls. A router no screen calls is either work nobody has built yet or an API that never needs a
 * screen (device sync, inbound webhooks, health). The code cannot tell those apart, so this file
 * records the decision — and a router not listed here is UNDECIDED, never assumed headless.
 *
 * Nothing is pre-filled. A plausible guess ("`sync` is surely headless") written here would read as
 * a decision someone took; leave it out until someone takes it. `devDirectory.test.ts` refuses a key
 * that is not a live router, so a decision cannot outlive its router.
 *
 * DEVELOPMENT ONLY — see `./routeTable.ts`.
 */
export type RouterDecision = "needs_screen" | "headless_by_design";

export type DecisionEntry = { decision: RouterDecision; note: string };

/** Keyed by the router's top-level namespace on `appRouter` (`closeout`, `fieldRoute`, …). */
export const ROUTER_DECISIONS: Record<string, DecisionEntry> = {};
