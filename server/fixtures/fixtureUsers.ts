import { randomInt, randomUUID } from "node:crypto";
import type mysql from "mysql2/promise";

type Executor = Pick<mysql.Pool, "execute">;

// Older fixtures granted roles and memberships without first creating a users row.
// Read a short range at once so crossing a previously occupied run costs one query per block.
const occupied = `SELECT id FROM users WHERE id BETWEEN ? AND ?
  UNION ALL SELECT userId FROM userRoleAssignments WHERE userId BETWEEN ? AND ?
  UNION ALL SELECT userId FROM organizationMemberships WHERE userId BETWEEN ? AND ?
  UNION ALL SELECT userId FROM operators WHERE userId BETWEEN ? AND ?`;

/** Claim explicit ids inside the suite's declared window, including on a reused database. */
export function fixtureUserBand(base: number, width: number) {
  let cursor = randomInt(width);
  return async function claimUser(db: Executor): Promise<number> {
    const start = cursor;
    for (let checked = 0; checked < width;) {
      const offset = (start + checked) % width;
      const count = Math.min(64, width - offset, width - checked);
      const low = base + offset, high = low + count - 1;
      const [rows] = await db.execute<mysql.RowDataPacket[]>(occupied, [low, high, low, high, low, high, low, high]);
      const taken = new Set(rows.map(r => Number(r.id)));
      for (let id = low; id <= high; id++) {
        if (taken.has(id)) continue;
        try {
          await db.execute("INSERT INTO users (id, openId) VALUES (?, ?)", [id, `fixture-${randomUUID()}`]);
          cursor = (id - base + 1) % width;
          return id;
        } catch (err) {
          // Another copy can claim this id after our read. Only the users
          // primary key is contention. Surface every other error at its source.
          const e = err as { code?: string; sqlMessage?: string };
          if (e.code !== "ER_DUP_ENTRY" || !/for key ['`](?:users\.)?PRIMARY['`]/i.test(e.sqlMessage ?? "")) throw err;
        }
      }
      checked += count;
    }
    throw new Error(`Fixture user band exhausted (${base}..${base + width - 1})`);
  };
}
