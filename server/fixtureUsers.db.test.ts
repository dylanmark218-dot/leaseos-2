import { afterEach, beforeEach, describe, expect, it } from "vitest";
import mysql from "mysql2/promise";
import { fixtureRecordBand, fixtureUserBand } from "./fixtures/fixtureUsers";

const url = process.env.DATABASE_URL;
const suite = url ? describe : describe.skip;

// One connection per case. Its temporary tables shadow the real ones
// only on that connection, so even the deliberately exhausted windows are private.
suite("user identity reservation on a reused fixture database", () => {
  let db: mysql.Connection;
  beforeEach(async () => {
    db = await mysql.createConnection(url!);
    await db.query("CREATE TEMPORARY TABLE users (id INT PRIMARY KEY, openId VARCHAR(64) UNIQUE)");
    for (const table of ["userRoleAssignments", "organizationMemberships", "operators"]) {
      await db.query(`CREATE TEMPORARY TABLE ${table} (userId INT PRIMARY KEY)`);
    }
  });
  afterEach(async () => { await db?.end(); });

  it("avoids orphan grants, memberships and operator links and preserves the original holders", async () => {
    await db.query("INSERT INTO userRoleAssignments (userId) VALUES (1)");
    await db.query("INSERT INTO organizationMemberships (userId) VALUES (2)");
    await db.query("INSERT INTO operators (userId) VALUES (3)");
    await db.query("INSERT INTO users (id, openId) VALUES (4, 'old')");
    expect(await fixtureUserBand(1, 5)(db)).toBe(5);
    await expect(fixtureUserBand(1, 5)(db)).rejects.toThrow("Fixture user band exhausted");
    for (const [table, id] of [["userRoleAssignments", 1], ["organizationMemberships", 2], ["operators", 3]] as const) {
      const [rows] = await db.query<mysql.RowDataPacket[]>(`SELECT userId FROM ${table}`);
      expect(rows.map(r => r.userId)).toEqual([id]);
    }
    const [old] = await db.query<mysql.RowDataPacket[]>("SELECT openId FROM users WHERE id = 4");
    expect(old[0]?.openId).toBe("old");
  });

  it("allows only one claimant for the last available identity", async () => {
    const count = 1;
    const a = fixtureUserBand(10, count), b = fixtureUserBand(10, count);
    const results = await Promise.allSettled([a(db), b(db)]);
    expect(results.filter(r => r.status === "fulfilled")).toHaveLength(1);
    const failed = results.find(r => r.status === "rejected");
    expect(failed?.status === "rejected" && failed.reason.message).toContain("Fixture user band exhausted");
    const [rows] = await db.query<mysql.RowDataPacket[]>("SELECT id FROM users");
    expect(rows.map(r => r.id)).toEqual([10]);
  });

  it("surfaces unexpected insert failures on their first occurrence", async () => {
    await db.query("ALTER TABLE users ADD CONSTRAINT refuse_fixture CHECK (id <> 1)");
    await expect(fixtureUserBand(1, 1)(db)).rejects.toMatchObject({ errno: 4025 });
  });

  it("preserves an existing entity and surfaces a duplicate business key", async () => {
    await db.query("CREATE TEMPORARY TABLE financialEntities (id INT PRIMARY KEY, entityRef VARCHAR(32) UNIQUE)");
    await db.query("INSERT INTO financialEntities VALUES (10, 'original')");
    const slots = 2;
    const claim = fixtureRecordBand(10, slots);
    const insert = (ref: string) => (id: number) =>
      db.execute("INSERT INTO financialEntities VALUES (?, ?)", [id, ref]);
    await expect(claim(db, "financialEntities", insert("original"))).rejects.toMatchObject({ code: "ER_DUP_ENTRY" });
    expect(await claim(db, "financialEntities", insert("new"))).toBe(11);
    await expect(claim(db, "financialEntities", insert("another"))).rejects.toThrow("band exhausted");
    const [rows] = await db.query<mysql.RowDataPacket[]>("SELECT entityRef FROM financialEntities ORDER BY id");
    expect(rows.map(row => row.entityRef)).toEqual(["original", "new"]);
  });
});
