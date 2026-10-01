import {
  startDrainWorker,
  type WorkerConfig,
  type WorkerPorts,
  type WorkerStats,
} from "../_core/drainWorker";
import { CLAIM_LEASE_SECONDS, createWorkerPorts, type PoolLike } from "../_core/workflowRuntime";

/**
 * Run the real drain worker until named outbox events are settled — not for a fixed time.
 *
 * WHY THIS EXISTS. The suites that prove "event in, task out" used to start the worker, wait
 * 300 ms and stop it. The worker claims the WHOLE outbox in id order, so what those 300 ms covered
 * depended on how much other suites had left queued ahead of the test's own event, and on how busy
 * the machine was. On a branch that put board and marketplace events into the same outbox, the
 * test's event was not reached inside the window — and stopping the worker mid-batch left the rest
 * of that batch leased for CLAIM_LEASE_SECONDS, so the next window could not reach it either.
 * "expected [] to have a length of 2" read as a rules defect. It was a clock.
 *
 * WHAT "SETTLED" MEANS. Every named event, and every event caused by one of them (causationId,
 * followed to a fixed point), carries a terminal receipt in the outbox: `processedAt` or
 * `deadLetteredAt`. That is the worker's own durable record that it is finished with the event.
 * "No pending rows" at some instant is not used, because other suites' events and follow-on events
 * both make it meaningless. A dead-lettered event is settled — it will never be retried — and the
 * caller's assertions decide whether that is what it expected. An event waiting out a retry backoff
 * is not settled.
 *
 * NO SLEEPS. The condition is re-read after each thing the worker reports — an event processed, an
 * event failed, a poll that found nothing — never on a timer. The timeout is a failure bound only:
 * reaching it throws with the state of every unsettled event; it never falls through to the
 * assertions as though the drain had finished.
 *
 * STOPPED AT A CLAIM BOUNDARY. `stop()` lets the event in hand finish and abandons the rest of the
 * batch, which keeps its claim for CLAIM_LEASE_SECONDS with an attempt spent. Once settled, this
 * hands the worker an empty claim instead, so it finishes the batch it holds before it is stopped,
 * and no other suite's row is left leased behind it.
 *
 * This changes nothing in production: it composes `startDrainWorker` and `createWorkerPorts` as
 * they are, and observes the ports rather than replacing them. It is a harness for tests, not an
 * engine, which is why it lives outside `_core`: the engine census (engineReachability.test.ts)
 * would otherwise have to list it as "built and awaiting wiring", which it never will be.
 */

export type SettledEvent = {
  eventId: string;
  causationId: string | null;
  processedAt: Date | null;
  deadLetteredAt: Date | null;
  lastError: string | null;
};

export type DrainUntilSettledOptions = {
  workerId?: string;
  /** Failure bound, not a wait. Defaults to 60 s — far beyond any honest drain in a test. */
  timeoutMs?: number;
  /** Ports to drive; defaults to the production `createWorkerPorts(pool)`. */
  ports?: WorkerPorts;
  worker?: Partial<Omit<WorkerConfig, "workerId">>;
};

type OutboxReceiptRow = {
  eventId: string;
  causationId: string | null;
  processedAt: Date | string | null;
  deadLetteredAt: Date | string | null;
  claimedBy: string | null;
  claimedAt: Date | string | null;
  retryAvailableAt: Date | string | null;
  attemptCount: number;
  lastError: string | null;
};

const asDate = (v: Date | string | null): Date | null =>
  v === null ? null : v instanceof Date ? v : new Date(v);

/** The named events plus everything they caused, transitively. */
async function receiptsFor(pool: PoolLike, eventIds: readonly string[]): Promise<OutboxReceiptRow[]> {
  const byId = new Map<string, OutboxReceiptRow>();
  let frontier = Array.from(new Set(eventIds));
  while (frontier.length > 0) {
    const marks = frontier.map(() => "?").join(",");
    const [rows] = await pool.execute<OutboxReceiptRow[]>(
      `SELECT eventId, causationId, processedAt, deadLetteredAt, claimedBy, claimedAt,
              retryAvailableAt, attemptCount, lastError
       FROM domainEventOutbox
       WHERE eventId IN (${marks}) OR causationId IN (${marks})`,
      [...frontier, ...frontier]
    );
    const next: string[] = [];
    for (const r of rows) {
      if (byId.has(r.eventId)) continue;
      byId.set(r.eventId, r);
      next.push(r.eventId);
    }
    frontier = next;
  }
  return Array.from(byId.values());
}

const isSettled = (r: OutboxReceiptRow) => r.processedAt !== null || r.deadLetteredAt !== null;

export async function drainUntilSettled(
  pool: PoolLike,
  eventIds: readonly string[],
  options: DrainUntilSettledOptions = {}
): Promise<{ stats: WorkerStats; events: SettledEvent[] }> {
  if (eventIds.length === 0) {
    throw new Error("drainUntilSettled: no event ids — there is nothing to wait for. Assert the absence of the event instead.");
  }
  const timeoutMs = options.timeoutMs ?? 60_000;
  const base = options.ports ?? createWorkerPorts(pool);

  // Progress is a generation counter, so a report that lands between "read the condition" and
  // "wait for the next report" is never lost.
  let progress = 0;
  let wake: (() => void) | null = null;
  const report = () => {
    progress++;
    const w = wake;
    wake = null;
    w?.();
  };
  const nextReport = (seen: number) =>
    progress !== seen ? Promise.resolve() : new Promise<void>(resolve => { wake = resolve; });

  // Set once settled: the next claim takes nothing, which is how the worker reaches a batch boundary.
  let closing = false;
  let atBoundary!: () => void;
  const boundary = new Promise<void>(resolve => { atBoundary = resolve; });

  const observed: WorkerPorts = {
    ...base,
    claimBatch: async (workerId, limit) => {
      if (closing) { atBoundary(); return []; }
      const batch = await base.claimBatch(workerId, limit);
      if (batch.length === 0) report();
      return batch;
    },
    markProcessed: async id => {
      await base.markProcessed(id);
      report();
    },
    markFailed: async (id, outcome) => {
      await base.markFailed(id, outcome);
      report();
    },
  };

  const worker = startDrainWorker(observed, {
    pollIntervalMs: 5,
    idleIntervalMs: 5,
    batchSize: 10,
    ...options.worker,
    workerId: options.workerId ?? "settle-worker",
  });

  let expired = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const deadline = new Promise<void>(resolve => {
    timer = setTimeout(() => { expired = true; resolve(); }, timeoutMs);
  });

  try {
    for (;;) {
      const seen = progress;
      const receipts = await receiptsFor(pool, eventIds);
      const missing = eventIds.filter(id => !receipts.some(r => r.eventId === id));
      if (missing.length > 0) {
        throw new Error(`drainUntilSettled: ${missing.join(", ")} not in the outbox — the emit did not commit, or the id is wrong.`);
      }
      if (receipts.every(isSettled)) {
        closing = true;
        await boundary;
        return {
          stats: await stop(),
          events: receipts.map(r => ({
            eventId: r.eventId,
            causationId: r.causationId,
            processedAt: asDate(r.processedAt),
            deadLetteredAt: asDate(r.deadLetteredAt),
            lastError: r.lastError,
          })),
        };
      }
      if (expired) {
        const open = receipts.filter(r => !isSettled(r)).map(r =>
          `${r.eventId} attempts=${r.attemptCount} claimedBy=${r.claimedBy ?? "-"} claimedAt=${asDate(r.claimedAt)?.toISOString() ?? "-"}` +
          ` retryAvailableAt=${asDate(r.retryAvailableAt)?.toISOString() ?? "-"} lastError=${r.lastError ?? "-"}`
        );
        throw new Error(
          `drainUntilSettled: not settled within ${timeoutMs} ms (claim lease ${CLAIM_LEASE_SECONDS} s). Unsettled:\n  ${open.join("\n  ")}`
        );
      }
      await Promise.race([nextReport(seen), deadline]);
    }
  } finally {
    clearTimeout(timer);
    await stop();
  }

  async function stop(): Promise<WorkerStats> {
    worker.stop();
    return worker.done;
  }
}

type ClaimSnapshot = { id: number; claimedAt: Date | null; claimedBy: string | null; attemptCount: number };

/**
 * Probing the production claim SQL without disturbing other suites' rows.
 *
 * The lease and retry suites asked "is my row claimable?" by claiming the 50 oldest claimable rows
 * and looking for theirs. Two things wrong with that, both about other suites' rows: with more than
 * 50 older claimable rows in the shared database the answer was "no" whatever the truth (reproduced
 * with 200 unrelated rows: the crash-recovery and two-claimer cases fail), and every probe left up to
 * 50 rows of other suites leased for CLAIM_LEASE_SECONDS with an attempt spent.
 *
 * So: snapshot the open rows, size the claim window to everything at or before the row in question,
 * run the claim SQL under test as it is, then put every other row it took back to its snapshot —
 * claim, claimer and attempt count. The row in question keeps its claim, as before.
 */
export async function openClaimWindow(pool: PoolLike, id: number) {
  const [open] = await pool.execute<ClaimSnapshot[]>(
    "SELECT id, claimedAt, claimedBy, attemptCount FROM domainEventOutbox WHERE processedAt IS NULL AND deadLetteredAt IS NULL"
  );
  const limit = Math.max(1, open.filter(r => Number(r.id) <= id).length);
  /** Restore every claimed row except `id` to how it was when the window opened. */
  const restoreBystanders = async (claimed: ReadonlyArray<{ id: number }>) => {
    for (const event of claimed) {
      if (event.id === id) continue;
      const before = open.find(r => Number(r.id) === event.id);
      if (!before) throw new Error(`openClaimWindow: claimed row ${event.id}, which was not open when the window opened`);
      await pool.execute(
        "UPDATE domainEventOutbox SET claimedAt = ?, claimedBy = ?, attemptCount = ? WHERE id = ?",
        [before.claimedAt, before.claimedBy, before.attemptCount, event.id]
      );
    }
  };
  return { limit, restoreBystanders };
}

/** Claim through the production `claimBatch` far enough to reach row `id`; the claimed event, or null. */
export async function claimThrough(pool: PoolLike, ports: WorkerPorts, workerId: string, id: number) {
  const window = await openClaimWindow(pool, id);
  const batch = await ports.claimBatch(workerId, window.limit);
  await window.restoreBystanders(batch);
  return batch.find(event => event.id === id) ?? null;
}

/**
 * Settle everything that is claimable right now — what earlier suites left in the shared outbox.
 *
 * The worker takes the outbox in id order, so the first test to settle its own event would
 * otherwise absorb the whole inherited backlog inside its own test timeout: with 3000 unrelated
 * rows queued, the first two cases of the end-to-end suite timed out at 5 s under either drain.
 * Called from beforeAll with its own bound, it moves that cost out of the cases, whose time then
 * depends only on their own events. Rows leased to another worker or waiting out a retry are not
 * claimable and are left alone: they do not stand in front of anything. Their outcomes are not this
 * suite's business, so dead letters among them are not an error here.
 */
export async function drainBacklog(pool: PoolLike, options: DrainUntilSettledOptions = {}) {
  const [rows] = await pool.execute<Array<{ eventId: string }>>(
    `SELECT eventId FROM domainEventOutbox
     WHERE processedAt IS NULL AND deadLetteredAt IS NULL
       AND (retryAvailableAt IS NULL OR retryAvailableAt <= NOW())
       AND (claimedAt IS NULL OR claimedAt < DATE_SUB(NOW(), INTERVAL ${CLAIM_LEASE_SECONDS} SECOND))`
  );
  if (rows.length === 0) return { drained: 0 };
  await drainUntilSettled(pool, rows.map(r => r.eventId), { workerId: "backlog-drain", ...options });
  return { drained: rows.length };
}
