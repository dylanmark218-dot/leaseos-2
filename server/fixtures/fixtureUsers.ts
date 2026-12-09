import { randomInt, randomUUID } from "node:crypto";
import type mysql from "mysql2/promise";

type Executor = Pick<mysql.Pool, "execute">;
type FixtureTable = "users" | "financialEntities" | "units" | "operators";

// Older suites created role grants, memberships and operator links without a users row.
const occupiedUsers = `SELECT id FROM users WHERE id BETWEEN ? AND ?
  UNION ALL SELECT userId FROM userRoleAssignments WHERE userId BETWEEN ? AND ?
  UNION ALL SELECT userId FROM organizationMemberships WHERE userId BETWEEN ? AND ?
  UNION ALL SELECT userId FROM operators WHERE userId BETWEEN ? AND ?`;

function primaryKeyConflict(err: unknown, table: FixtureTable): boolean {
  const e = err as { code?: string; sqlMessage?: string };
  if (e?.code !== "ER_DUP_ENTRY") return false;
  const key = /for key ['`]([^'`]+)['`]/i.exec(e.sqlMessage ?? "")?.[1];
  return key === "PRIMARY" || key === `${table}.PRIMARY`;
}

/** Reserve an explicit ID inside the suite's declared window by inserting its row. */
export function fixtureRecordBand(base: number, width: number) {
  let cursor = randomInt(width);
  return async (db: Executor, table: FixtureTable, insert: (id: number) => Promise<unknown>): Promise<number> => {
    const start = cursor;
    for (let checked = 0; checked < width;) {
      const offset = (start + checked) % width;
      const count = Math.min(64, width - offset, width - checked);
      const low = base + offset, high = low + count - 1;
      // Scan in blocks so a populated window costs one query per block of occupied IDs.
      const query = table === "users" ? occupiedUsers : `SELECT id FROM ${table} WHERE id BETWEEN ? AND ?`;
      const bounds = table === "users" ? [low, high, low, high, low, high, low, high] : [low, high];
      const [rows] = await db.execute<mysql.RowDataPacket[]>(query, bounds);
      const taken = new Set(rows.map(row => Number(row.id)));
      for (let id = low; id <= high; id++) {
        if (taken.has(id)) continue;
        try {
          await insert(id);
          cursor = (id - base + 1) % width;
          return id;
        } catch (err) {
          // Two runners can see the same gap. The primary key arbitrates the claim.
          if (!primaryKeyConflict(err, table)) throw err;
        }
      }
      checked += count;
    }
    const kind = table === "users" ? "user" : table;
    throw new Error(`Fixture ${kind} band exhausted (${base}..${base + width - 1})`);
  };
}

export function fixtureUserBand(base: number, width: number) {
  const claim = fixtureRecordBand(base, width);
  return (db: Executor) => claim(db, "users", id =>
    db.execute("INSERT INTO users (id, openId) VALUES (?, ?)", [id, `fixture-${randomUUID()}`]));
}
