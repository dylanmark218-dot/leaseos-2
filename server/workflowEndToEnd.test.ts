import { beforeAll, describe, expect, it } from "vitest";
import mysql from "mysql2/promise";
import {
  applyEventConsequences,
  bootstrapRuleSeeds,
  createWorkerPorts,
  loadRules,
  type PoolLike,
} from "./_core/workflowRuntime";
import {
  emitCalloutAuthorityUnverified,
  emitCriticalDefectOpened,
  emitDisposalTicketMissing,
  emitAssignmentAtRisk,
  type EmitContext,
} from "./_core/domainEmitters";
import { type WorkerPorts } from "./_core/drainWorker";
import { emitDomainEvent, type OutboxRow } from "./_core/eventEmitter";
import { drainBacklog, drainUntilSettled } from "./testSupport/outboxSettle";

// A unit id no test creates. These rows only need a unitId to satisfy the column;
// the literal 1 used here before collided with whichever suite happened to create
// the first unit in a fresh database, handing that suite's truck open critical
// defects (complianceReadinessC1a failed on exactly that, order-dependently).
const NO_SUCH_UNIT = 2_000_000_000;

/**
 * The chain end to end.
 *
 * Every previous checkpoint proved this in halves — seeds → engine → tasks in
 * unit tests, outbox → claim → mark against the database. This joins them:
 * a real domain mutation, inside a real transaction, producing a real task
 * from the real released rule set.
 */

const URL = process.env.DATABASE_URL;
const d = URL ? describe : describe.skip;

let pool: mysql.Pool & PoolLike;
const uid = (p: string) =>
  `${p}-${Date.now()}-${Math.floor(Math.random() * 1e6)}`;

const ctx = (): EmitContext => ({
  tenantId: "T1",
  branchId: "GP",
  actor: { source: "human", userId: "u1", role: "driver" },
});

beforeAll(async () => {
  if (!URL) return;
  pool = mysql.createPool({ uri: URL, connectionLimit: 8 }) as never;
  await bootstrapRuleSeeds(pool);
  // What earlier suites left queued is drained here, under this hook's own bound, so no case below
  // absorbs it inside its own timeout. See drainBacklog.
  await drainBacklog(pool);
}, 120_000);

const openTasks = async (subjectType: string, subjectId: string) => {
  const [rows] = await pool.execute<mysql.RowDataPacket[]>(
    `SELECT taskNumber, taskType, assignedRole, priority, requiresEvidence,
            rootDedupeKey, sourceRuleKey, sourceRuleVersion
     FROM operationalTasks
     WHERE subjectType = ? AND subjectId = ? AND status = 'open'
     ORDER BY id`,
    [subjectType, subjectId]
  );
  return rows;
};

/**
 * Drain until THIS test's events carry a terminal receipt, so assertions are about end state.
 *
 * This used to run the worker for a fixed 300 ms; then, once Open Work began writing board events
 * into the same outbox, for up to 15 s until nothing was claimable; then (#129) for up to 15 s until
 * this file's correlation id had nothing pending, after a fixed 300 ms. Each ended at a deadline by
 * falling through to the assertions. The worker drains the whole outbox in id order, so the time to
 * reach the test's event is whatever earlier suites left queued: behind 5000 unrelated rows the
 * correlation-id version failed with `expected [] to have a length of 2`, a clock reading as a rules
 * defect. See server/testSupport/outboxSettle.ts, and the backlog suite at the end of this file,
 * which fails if a fixed window comes back.
 */
async function settle(rows: Array<OutboxRow | null>, workerId = "test-worker") {
  const ids = rows.map(r => {
    expect(r, "the emitter returned no event to wait for").not.toBeNull();
    return r!.eventId;
  });
  const result = await drainUntilSettled(pool, ids, { workerId });
  // Settled includes dead-lettered; none of these tests expects that outcome.
  expect(result.events.filter(e => e.deadLetteredAt !== null)).toEqual([]);
  return result;
}

/** The outbox holds nothing at all about this aggregate. */
const outboxCount = async (aggregateId: string) => {
  const [rows] = await pool.execute<mysql.RowDataPacket[]>(
    "SELECT COUNT(*) AS n FROM domainEventOutbox WHERE aggregateId = ?",
    [aggregateId]
  );
  return Number(rows[0].n);
};

d("rule seed bootstrap", () => {
  it("publishes the source-controlled rules exactly once", async () => {
    const second = await bootstrapRuleSeeds(pool);
    expect(second.inserted).toEqual([]);
    expect(second.unchanged.length).toBeGreaterThanOrEqual(7);
    expect(second.conflicts).toEqual([]);
  });

  it("loads only the newest released version of each rule", async () => {
    const rules = await loadRules(pool, "unit.critical_defect_opened");
    expect(rules.length).toBeGreaterThan(0);
    expect(new Set(rules.map(r => r.ruleKey)).size).toBe(rules.length);
  });
});

d("end to end: critical defect", () => {
  it("turns a real mutation into a mechanic task and a dispatcher consequence", async () => {
    const unit = uid("VAC");
    const conn = await pool.getConnection();

    // The operational write and its event, in ONE transaction.
    await conn.beginTransaction();
    await conn.execute(
      "INSERT INTO maintenanceDefects (unitId, title, severity, status, reportedAt) VALUES (?,?,?,?,NOW())",
      [NO_SUCH_UNIT, `Grinding on start-up — ${unit}`, "critical", "open"]
    );
    const row = await emitCriticalDefectOpened(conn as never, ctx(), {
      unitId: unit,
      defectId: uid("MD"),
      severity: "critical",
      reportedObservation: "Grinding when I first started it",
      affectedAssignments: ["JOB-8851"],
    });
    await conn.commit();
    conn.release();

    const { stats, events } = await settle([row]);
    expect(stats.processed).toBeGreaterThan(0);
    expect(events.map(e => e.processedAt !== null)).toEqual([true]);

    const tasks = await openTasks("unit", unit);
    expect(tasks).toHaveLength(2);

    const root = tasks.find(t => t.rootDedupeKey === null)!;
    expect(root.taskType).toBe("resolve_critical_defect");
    expect(root.assignedRole).toBe("mechanic");
    expect(root.priority).toBe("critical");
    expect(root.requiresEvidence).toBe(1);
    expect(root.sourceRuleKey).toBe("fleet.critical_defect.opened");

    const consequence = tasks.find(t => t.rootDedupeKey !== null)!;
    expect(consequence.assignedRole).toBe("dispatcher");
  });

  it("queues a notification for the owning role", async () => {
    const unit = uid("VAC-N");
    const conn = await pool.getConnection();
    await conn.beginTransaction();
    const row = await emitCriticalDefectOpened(conn as never, ctx(), {
      unitId: unit,
      defectId: uid("MD"),
      severity: "critical",
      reportedObservation: "noise",
      affectedAssignments: [],
    });
    await conn.commit();
    conn.release();

    await settle([row]);

    const [rows] = await pool.execute<mysql.RowDataPacket[]>(
      "SELECT recipientRole, status FROM workflowNotifications WHERE title LIKE ? ORDER BY id DESC LIMIT 5",
      ["%critical defect%"]
    );
    expect(rows.length).toBeGreaterThan(0);
    expect(rows.map(r => r.recipientRole)).toContain("mechanic");
  });

  it("creates no second task when the same defect is reported again", async () => {
    const unit = uid("VAC-DUP");
    for (const n of [1, 2, 3]) {
      const conn = await pool.getConnection();
      await conn.beginTransaction();
      const row = await emitCriticalDefectOpened(conn as never, ctx(), {
        unitId: unit,
        defectId: `MD-${n}`,
        severity: "critical",
        reportedObservation: `report ${n}`,
        affectedAssignments: [],
      });
      await conn.commit();
      conn.release();
      await settle([row]);
    }
    expect(await openTasks("unit", unit)).toHaveLength(2);
  });

  it("does not fire for an advisory defect", async () => {
    const unit = uid("VAC-ADV");
    const conn = await pool.getConnection();
    await conn.beginTransaction();
    const row = await emitCriticalDefectOpened(conn as never, ctx(), {
      unitId: unit,
      defectId: uid("MD"),
      severity: "advisory",
      reportedObservation: "marker light out",
      affectedAssignments: [],
    });
    await conn.commit();
    conn.release();

    // The event was processed and created nothing — not merely "nothing yet".
    await settle([row]);
    expect(await openTasks("unit", unit)).toHaveLength(0);
  });
});

d("end to end: disposal ticket", () => {
  it("raises a driver task naming the specific evidence", async () => {
    const load = uid("LD");
    const conn = await pool.getConnection();
    await conn.beginTransaction();
    const row = await emitDisposalTicketMissing(conn as never, ctx(), {
      loadId: load,
      tripId: "TR-1",
      jobId: "JOB-1",
      facilityId: "F-3",
      facilityIssuesTicket: true,
      missingChecks: ["Facility ticket"],
    });
    await conn.commit();
    conn.release();

    await settle([row]);
    const tasks = await openTasks("load", load);
    expect(tasks).toHaveLength(1);
    expect(tasks[0].taskType).toBe("upload_disposal_ticket");
    expect(tasks[0].assignedRole).toBe("driver");
  });

  it("emits nothing at all for a facility that issues no tickets", async () => {
    const load = uid("LD-NOTICKET");
    const conn = await pool.getConnection();
    await conn.beginTransaction();
    const row = await emitDisposalTicketMissing(conn as never, ctx(), {
      loadId: load,
      tripId: "TR-2",
      jobId: "JOB-2",
      facilityId: "F-9",
      facilityIssuesTicket: false,
      missingChecks: [],
    });
    await conn.commit();
    conn.release();

    expect(row).toBeNull();
    // Nothing was emitted, so there is nothing to drain: the outbox itself is the evidence.
    expect(await outboxCount(load)).toBe(0);
    expect(await openTasks("load", load)).toHaveLength(0);
  });
});

d("end to end: dispatch invalidation", () => {
  it("raises a dispatcher task when the verdict actually moved", async () => {
    const assignment = uid("ASG");
    const conn = await pool.getConnection();
    await conn.beginTransaction();
    const row = await emitAssignmentAtRisk(conn as never, ctx(), {
      assignmentId: assignment,
      postingId: "P-1",
      operatorId: "OP-47",
      unitId: "VAC-27",
      invalidationCause: "Unit inspection expired after assignment",
      previousVerdict: "eligible",
      nextVerdict: "blocked",
    });
    await conn.commit();
    conn.release();

    await settle([row]);
    const tasks = await openTasks("assignment", assignment);
    expect(tasks).toHaveLength(1);
    expect(tasks[0].assignedRole).toBe("dispatcher");
  });

  it("emits nothing when a re-evaluation produced the same verdict", async () => {
    const assignment = uid("ASG-SAME");
    const conn = await pool.getConnection();
    await conn.beginTransaction();
    const row = await emitAssignmentAtRisk(conn as never, ctx(), {
      assignmentId: assignment,
      postingId: "P-2",
      operatorId: "OP-47",
      unitId: null,
      invalidationCause: "recheck",
      previousVerdict: "eligible_review",
      nextVerdict: "eligible_review",
    });
    await conn.commit();
    conn.release();

    // This is the loop guard: without it, re-evaluate → emit → re-evaluate.
    expect(row).toBeNull();
    expect(await outboxCount(assignment)).toBe(0);
    expect(await openTasks("assignment", assignment)).toHaveLength(0);
  });
});

d("transactional integrity of emission", () => {
  it("loses the event when the operational write rolls back", async () => {
    const unit = uid("VAC-RB");
    const conn = await pool.getConnection();
    await conn.beginTransaction();
    await emitCriticalDefectOpened(conn as never, ctx(), {
      unitId: unit,
      defectId: uid("MD"),
      severity: "critical",
      reportedObservation: "x",
      affectedAssignments: [],
    });
    await conn.rollback();
    conn.release();

    const [rows] = await pool.execute<mysql.RowDataPacket[]>(
      "SELECT COUNT(*) AS n FROM domainEventOutbox WHERE aggregateId = ?",
      [unit]
    );
    expect(rows[0].n).toBe(0);
    expect(await openTasks("unit", unit)).toHaveLength(0);
  });
});

d("unmatched events", () => {
  it("marks an event with no matching rule processed rather than retrying it forever", async () => {
    const conn = await pool.getConnection();
    await conn.beginTransaction();
    const row = await emitCalloutAuthorityUnverified(conn as never, ctx(), {
      calloutRef: uid("CO"),
      callerName: "Unknown",
      callerCompany: "Bearpaw Drilling",
      claimedAuthority: "third_party_operator",
      billToParty: null,
    });
    await conn.commit();
    conn.release();

    const { stats, events } = await settle([row]);
    expect(stats.processed).toBeGreaterThan(0);
    expect(stats.deadLettered).toBe(0);
    expect(events.map(e => e.processedAt !== null)).toEqual([true]);

    const [rows] = await pool.execute<mysql.RowDataPacket[]>(
      "SELECT COUNT(*) AS n FROM domainEventOutbox WHERE eventType = ? AND processedAt IS NULL",
      ["billing.callout_authority_unverified"]
    );
    expect(rows[0].n).toBe(0);
  });
});

d("end to end: under an unrelated backlog", () => {
  /**
   * The failure this pins, reproduced on purpose. On an integration branch that put board and
   * marketplace events into the same outbox, "turns a real mutation into a mechanic task" failed in
   * full runs with `expected [] to have a length of 2`: the drain ran for a fixed 300 ms, and the
   * worker — which takes the whole outbox in id order — never reached the test's event behind other
   * suites' events. (Stopping mid-batch also left the rest of that batch under a claim lease, so the
   * next window could not reach it either; #129 made stop() finish the batch.)
   *
   * Here the backlog is built deliberately and its consumer is slow by construction (a simulated
   * slow handler, not a wait for anything), so this test's event cannot be reached in under
   * BACKLOG_FLOOR_MS on any machine. A drain that waits a fixed window shorter than that fails here
   * every run, not occasionally. A drain that waits for the event's own receipt passes every run.
   */
  const BACKLOG = 24;
  const PER_EVENT_MS = 50;
  // Node may fire a timer up to 1 ms before performance.now() says the delay has elapsed.
  const BACKLOG_FLOOR_MS = BACKLOG * (PER_EVENT_MS - 1);

  const emitUnrelated = async (n: number) => {
    const conn = await pool.getConnection();
    await conn.beginTransaction();
    const ids: string[] = [];
    for (let i = 0; i < n; i++) {
      const row = await emitDomainEvent(conn as never, {
        type: "test.unrelated_backlog",
        actor: { source: "system" },
        subject: { entityType: "backlog", entityId: uid("BL") },
        tenantId: "T-ELSEWHERE",
        payload: { i },
      });
      ids.push(row.eventId);
    }
    await conn.commit();
    conn.release();
    return ids;
  };

  it("reaches this test's event behind a slow backlog by its receipt, not by a window", async () => {
    const backlog = new Set(await emitUnrelated(BACKLOG));

    const unit = uid("VAC-BL");
    const conn = await pool.getConnection();
    await conn.beginTransaction();
    const row = await emitCriticalDefectOpened(conn as never, ctx(), {
      unitId: unit,
      defectId: uid("MD"),
      severity: "critical",
      reportedObservation: "behind the backlog",
      affectedAssignments: [],
    });
    await conn.commit();
    conn.release();
    // Rows behind the event, which the batch that reaches it will also claim.
    const trailing = await emitUnrelated(5);

    const real = createWorkerPorts(pool);
    const t0 = performance.now();
    const startedAt = new Map<string, number>();
    const slow: WorkerPorts = {
      ...real,
      processEvent: async event => {
        startedAt.set(event.eventId, performance.now() - t0);
        if (backlog.has(event.eventId)) await new Promise(r => setTimeout(r, PER_EVENT_MS));
        return real.processEvent(event);
      },
    };

    const { events } = await drainUntilSettled(pool, [row!.eventId], { ports: slow, workerId: "backlog-worker" });

    // The scenario really did put the event out of reach of any short fixed window...
    expect(startedAt.get(row!.eventId)).toBeGreaterThanOrEqual(BACKLOG_FLOOR_MS);
    // ...because the whole backlog, ahead of it in id order, went first.
    expect([...backlog].every(id => startedAt.has(id))).toBe(true);
    // And the outcome is the full one, not a partial one.
    expect(events.map(e => e.processedAt !== null)).toEqual([true]);
    expect(await openTasks("unit", unit)).toHaveLength(2);
    // stop() finishes the batch it claimed (drainWorker.ts, #129): nothing this worker took is left
    // leased for the suites after this one — including the trailing rows claimed with the event.
    const [stranded] = await pool.execute<mysql.RowDataPacket[]>(
      `SELECT COUNT(*) AS n FROM domainEventOutbox
       WHERE claimedBy = 'backlog-worker' AND processedAt IS NULL AND deadLetteredAt IS NULL`
    );
    expect(Number(stranded[0].n)).toBe(0);
    expect(trailing.length).toBe(5);
  });

  it("waits for the events an event caused, not only the event itself", async () => {
    const unit = uid("VAC-CAUSE");
    const conn = await pool.getConnection();
    await conn.beginTransaction();
    const root = await emitCriticalDefectOpened(conn as never, ctx(), {
      unitId: unit,
      defectId: uid("MD"),
      severity: "critical",
      reportedObservation: "root of a chain",
      affectedAssignments: [],
    });
    const child = await emitDomainEvent(conn as never, {
      type: "test.caused_follow_on",
      actor: { source: "system" },
      subject: { entityType: "unit", entityId: unit },
      tenantId: "T1",
      causationId: root!.eventId,
      payload: {},
    });
    await conn.commit();
    conn.release();

    const { events } = await drainUntilSettled(pool, [root!.eventId], { workerId: "chain-worker" });
    expect(events.map(e => e.eventId).sort()).toEqual([root!.eventId, child.eventId].sort());
    expect(events.every(e => e.processedAt !== null)).toBe(true);
  });

  it("fails loudly with the event's state when it cannot settle — it never falls through to the assertions", async () => {
    const [id] = await emitUnrelated(1);
    // Another worker holds a live claim: no drain here may take it inside the lease.
    await pool.execute(
      "UPDATE domainEventOutbox SET claimedAt = NOW(), claimedBy = 'someone-else' WHERE eventId = ?",
      [id]
    );
    try {
      await expect(drainUntilSettled(pool, [id], { timeoutMs: 500, workerId: "bound-worker" }))
        .rejects.toThrow(/not settled within 500 ms[\s\S]*claimedBy=someone-else/);
    } finally {
      // Leave nothing claimed behind for the suites that run after this one.
      await pool.execute(
        "UPDATE domainEventOutbox SET processedAt = NOW(), claimedAt = NULL, claimedBy = NULL WHERE eventId = ?",
        [id]
      );
    }
  });

  it("refuses to wait for an event that is not in the outbox", async () => {
    await expect(drainUntilSettled(pool, ["EVT-never-emitted"], { workerId: "missing-worker" }))
      .rejects.toThrow(/not in the outbox/);
    await expect(drainUntilSettled(pool, [])).rejects.toThrow(/nothing to wait for/);
  });
});
