# Mechanic Portal CP2a — Every Critical Defect Holds Its Unit, Whichever Path Raised It (2026-10-09)

Branch `claude/mechanic-portal-domain-82efa9`, restarted from `main` `a16ff20` after #166 merged.
**Commits:** `73ee8dc` (the paths), `5c0a994` (keeping the worker's import graph small). No migration.

## The decision

CP2 made a critical defect hold its unit (a `unitHolds` safety hold, `sourceKind: defect`) until a
second person returns it to service — but only for defects raised by `maintenance.defectReport`. Four
older paths wrote `maintenanceDefects` directly. Their critical defects blocked dispatch through
`critical_defect`, and under the 0169 model the technician who signed the release could clear them
with nobody else looking. The CP2 record named the gap and left it as its own decision.

The owner decided on 2026-10-08, when asked in session:

| Question | Answer |
|---|---|
| Route the older paths through `reportDefect`? | **All four**: `roadside.open`, `enforcement.eventConfirm`, `fieldRoute.compliance.maintenance.create`, `telematics.faultAcknowledge` |
| Who may return a truck to service from a safety hold after hours? | **Safety or management only**: the portfolio's hold rule, unchanged |

The CP2 record listed three paths. `telematics.faultAcknowledge` was found while checking the code
against that record, and the decision named it explicitly.

## What changed

All four paths now raise their defect through `reportDefect` (`server/defectLifecycleService.ts`),
the one way a defect is raised. So every defect gets a `defectRef`, its `source`, the reporter's
proposal and a `reported` event naming the actor and the role they acted in. A **critical** one also
places a safety hold, out of service, in the same transaction.

| Path | Source | Severity | Also |
|---|---|---|---|
| `roadside.open` | `roadside` | the roadside rule's, as the report's **proposal** (triage decides) | the defect and the roadside event now commit together (they were two writes) |
| `enforcement.eventConfirm` | `enforcement` | **decided** by the confirmed inspection: a prohibition is critical, a required repair inspection-required | the work order the commit opens is recorded as `sent_to_shop` |
| `fieldRoute.compliance.maintenance.create` | `driver_report` / `mechanic_inspection` / `office`, by the caller's role | the reporter's **proposal** | `reportedBy` is refused (the reporter is the caller); `db.createMaintenanceDefect`, its only user, is removed |
| `telematics.faultAcknowledge` | `telematics` | **decided** by the acknowledging mechanic | the defect and the acknowledgement now commit together |

`reportDefect` gained `detail`, `decided` (writes `severityDecidedByUserId`/`At` and a
`severity_decided` event) and pass-through columns for the field-route form. `roleActingFor` records
the role holding the procedure's own permission.

**Enforcement and the worker.** `_core/enforcementCommit` is in the worker's import graph, and the
lifecycle reaches the readiness composer (and `@trpc/server`). So the commit takes the defect writer
as a **required** input, `defects`, as it already takes `enqueue`. The router passes
`enforcementDefects(actor, orgRef)`; the suites that call the commit directly pass the same. Because
it's required, the commit has no other way to write a defect.

**Two records, two releases.** A government out-of-service order and the defect's hold are different
facts. `enforcement.orderRelease` lifts the order and leaves the hold. `maintenance.returnToService`
lifts the hold and never the order.

## The operational effect, stated

- A critical defect from any path holds the truck until a **second person** returns it to service:
  safety or management for a safety hold, never whoever placed it, and never the technician who signed
  the release.
- **Enforcement needs two people in safety or management.** Only safety or management may confirm a
  stop (`enforcement.confirm`), and the confirmer places the hold, so a different safety or management
  person must return the truck. `productionPath` shows it: the safety officer who confirmed the stop
  is refused, and management returns the truck.
- A roadside breakdown the rule calls critical (immovable, or brakes, engine, air, tire blowout,
  collision recovery, trailer failure) can no longer be returned by a second mechanic; safety or
  management must.
- A defect below critical places no hold from any path, as before.
- After hours: nobody else may lift a safety hold, so the truck waits for safety or management, by the
  owner's choice.

## Tests

`server/defectPathsHold.db.test.ts` has 7 cases through the real router and readiness composer.

- **For each path** (4 cases): a critical defect carries its ref, source, proposal and decision, and a
  `reported` event with actor and role. It places one active safety hold, out of service, that
  readiness reads as `unit_hold_safety`. `fleet.holdRelease` refuses that hold. After the repair and
  its release, another mechanic is refused the return to service, and so is the placer where the
  placer is safety. A second safety officer's return lifts the hold, and `unit_hold_safety` and
  `critical_defect` are both gone.
- **Below critical**: one defect from each path, none held, each with a `reported` event.
- **`reportedBy` refused**, with nothing written.

**Red on untouched `main` `a16ff20`:** 6 of 6 behavioural cases failed. With the defect-row
assertions removed, all 4 per-path cases failed on the hold itself (`expected undefined to match
{ holdType: 'safety', … }`): none of the four paths placed a hold.

**Changed, as the decision predicted:**
- `productionPath`: it now ends in the return to service. Lifting the order leaves the truck held,
  the confirmer is refused, and management returns it. The timeline grows from 12 steps to 14.
- `defectLifecycle.db` (S-4): the roadside critical holds for safety, so another mechanic is refused
  and safety returns the truck.
- `operationalTruth`: the refused-field pin gains `reportedBy`.
- The three direct-commit enforcement suites pass the defect writer.

## Gate

`scripts/ci-gate.sh`, unmodified, from an empty database on Node 22.23.3 (`.nvmrc`):

| Run | Commit | Result |
|---|---|---|
| First | `73ee8dc` | stage 6: 564 of 565 files. `productionDependencyBoundary` failed: "the worker graph is small" found `@trpc/server`, because `_core/enforcementCommit` now imported the lifecycle. Fixed in `5c0a994` (the injected `defects` writer above). |
| Result | `5c0a994` | **`== PASS ==`**: 565 of 565 files, 8762 passed, 3 skipped. Fixture isolation, the production build, production-only boot, the external, tracking and machine gates, and the current-state document were all green. `defectPathsHold.db` 7/7, `productionPath` 1/1, `defectLifecycle.db` 11/11, `productionDependencyBoundary` 12/12. |

No migration, no new procedure and no new permission, so the pins and the current-state counts are
unchanged.

## Not in CP2a

- The pre-trip typed form (`inspectionItems`: one failed line → one defect), the assistant's
  `severityProposed` (S-5), and wiring `domainEmitters` and notifications are still CP2b.
- Defects that already exist keep their state: nothing back-fills holds for critical defects raised
  before this change.
- Preventive maintenance, parts, labour and costing, and the mechanic UI are not started.
