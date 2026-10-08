/**
 * SPINE item 4, Commit B — readiness reads the route jurisdiction set through `composeReadiness`.
 *
 * The composer already resolves route geography for a named, in-scope route approval; it now turns
 * that same resolution into the jurisdiction set and maps it onto readiness. Pinned here, end to end:
 * AB-only vs AB+BC move the fingerprint; order does not; an unestablished segment is
 * `route_jurisdiction_unknown` and the check is not ready; an emergency job is treated no
 * differently; another unit's (another tenant's) approval leaks no geography; and no route stays
 * `route_not_evaluated`.
 */
import { beforeAll, describe, expect, it } from "vitest";
import mysql from "mysql2/promise";
import { appRouter } from "./routers";
import { grantUserRole } from "./db";
import { composeReadiness } from "./readinessComposer";
import type { DomainRole } from "./_core/recordsAuthorization";

const URL = process.env.DATABASE_URL;
const d = URL ? describe : describe.skip;
let pool: mysql.Pool;
let seq = 7_480_000 + Math.floor(Math.random() * 40_000);
beforeAll(async () => { if (URL) pool = mysql.createPool({ uri: URL, connectionLimit: 3 }); });
const key = (p: string) => `${p}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`.toUpperCase();
const caller = (id: number) => appRouter.createCaller({ req: {} as never, res: {} as never, user: { id, role: "user" } as never });
async function withRole(role: DomainRole) { const id = seq++; await grantUserRole({ userId: id, role, scopeType: "global", grantedByUserId: 1, grantedAt: new Date() }); return id; }

async function source(jurisdiction: string, status: "verified" | "unverified") {
  const sourceKey = key("RJR-SRC").toLowerCase();
  await pool.execute(
    "INSERT INTO externalDataSources (sourceKey, displayName, authority, category, jurisdiction, status) VALUES (?, ?, 'fixture authority', 'road_network', ?, ?)",
    [sourceKey, `Fixture ${jurisdiction}`, jurisdiction, status],
  );
  return sourceKey;
}

/** One graph build (superseded, tightly boxed: never a `current` build another suite's routing could pick), one two-point road per entry. */
async function build(roads: { sourceKey: string; lng: number }[]) {
  const buildRef = key("GB");
  await pool.execute(
    "INSERT INTO roadGraphBuilds (buildRef, label, minLatitude, minLongitude, maxLatitude, maxLongitude, snapToleranceMetres, segmentsConsidered, nodeCount, edgeCount, componentCount, largestComponentEdges, isolatedEdges, excludedSurfacesJson, sourceRunRefsJson, status, builtByUserId, builtAt) VALUES (?, 'route jurisdiction readiness fixture', 53.99, -121.01, 54.03, -105.94, 5, ?, ?, ?, 1, ?, 0, '[]', '[]', 'superseded', 1, NOW())",
    [buildRef, roads.length, roads.length * 2, roads.length, roads.length],
  );
  const segmentIds: string[] = [];
  for (const r of roads) {
    const objectId = Math.floor(Math.random() * 1_000_000_000) + 1_000_000;
    const segmentId = `RJR-${objectId}`;
    await pool.execute(
      "INSERT INTO accessRoadSegments (objectId, name, featureType, featureTypeLabel, surfaceKind, lengthMetres, minLatitude, minLongitude, maxLatitude, maxLongitude, pathJson, sourceKey, sourceLayer, importRunRef, retrievedAt) VALUES (?, 'Fixture road', 2, 'Road', 'gravel', 4000, 54.0, ?, 54.02, ?, ?, ?, 'access', ?, NOW())",
      [objectId, r.lng, r.lng + 0.05, JSON.stringify([[r.lng, 54.0], [r.lng + 0.05, 54.02]]), r.sourceKey, key("RUN")],
    );
    const a = `N-${objectId}-A`, b = `N-${objectId}-B`;
    await pool.execute("INSERT INTO roadGraphNodes (buildRef, nodeKey, latitude, longitude, degree, componentId) VALUES (?, ?, 54.0, ?, 1, 1), (?, ?, 54.02, ?, 1, 1)", [buildRef, a, r.lng, buildRef, b, r.lng + 0.05]);
    await pool.execute(
      "INSERT INTO roadGraphEdges (buildRef, segmentId, accessRoadObjectId, label, fromNodeKey, toNodeKey, lengthMetres, surfaceKind, featureTypeLabel, componentId) VALUES (?, ?, ?, 'Fixture road', ?, ?, 4000, 'gravel', 'Road', 1)",
      [buildRef, segmentId, objectId, a, b],
    );
    segmentIds.push(segmentId);
  }
  return { buildRef, segmentIds };
}

async function newUnit() {
  const [r] = await pool.execute<mysql.ResultSetHeader>("INSERT INTO units (unitNumber, vehicleType, inspectionStatus, maintenanceStatus, createdAt) VALUES (?, 'vac truck', 'current', 'clear', NOW())", [key("U").slice(0, 30)]);
  return Number(r.insertId);
}
async function newOperator() {
  const [r] = await pool.execute<mysql.ResultSetHeader>("INSERT INTO operators (name, createdAt) VALUES (?, NOW())", [key("Op").slice(0, 40)]);
  return Number(r.insertId);
}
/** A job whose dispatch posting carries `priority` — the only place emergency is recorded. */
async function newJob(priority: "normal" | "emergency") {
  const [r] = await pool.execute<mysql.ResultSetHeader>("INSERT INTO jobs (jobCode, type, customer, location) VALUES (?, 'haul', 'Fixture', 'Site')", [key("J").slice(0, 30)]);
  const jobId = Number(r.insertId);
  await pool.execute("INSERT INTO dispatchPostings (postingNumber, jobId, planningState, priority, crewSize) VALUES (?, ?, 'direct', ?, 1)", [key("POST").slice(0, 60), jobId, priority]);
  return jobId;
}

/** An approved route for `unitId` over `segmentIds`, bound to `buildRef`. */
async function approve(dispatcher: number, unitId: number, buildRef: string, segmentIds: string[]) {
  const approval = await caller(dispatcher).spatial.routeApprove({
    unitId, originRef: "YARD", destinationRef: "LEASE", segmentIds, dispatchStatus: "clear",
    explanation: "route jurisdiction fixture", requiredChecks: ["road_weight_restriction"], load: { grossWeightKg: 20_000, dangerousGoods: false },
  });
  await pool.execute("UPDATE routeApprovals SET buildRef = ? WHERE approvalRef = ?", [buildRef, approval.approvalRef]);
  return approval.approvalRef as string;
}

const codes = (r: Awaited<ReturnType<typeof composeReadiness>>) => r.eligibility.blockers.map(b => b.code);

d("dispatch readiness consumes the route jurisdiction set", () => {
  it("AB-only → AB+BC moves the jurisdiction version and the fingerprint; a complete set adds no blocker", async () => {
    const dispatcher = await withRole("dispatcher");
    const ab = await source("CA-AB", "verified"), bc = await source("CA-BC", "verified");
    const g = await build([{ sourceKey: ab, lng: -114.0 }, { sourceKey: bc, lng: -121.0 }]);
    const unitId = await newUnit(), operatorId = await newOperator();
    const abOnly = await approve(dispatcher, unitId, g.buildRef, [g.segmentIds[0]!]);
    const abBc = await approve(dispatcher, unitId, g.buildRef, g.segmentIds);

    const one = await composeReadiness({ operatorId, unitId, trailerId: null, jobId: null, routeApprovalRef: abOnly });
    const two = await composeReadiness({ operatorId, unitId, trailerId: null, jobId: null, routeApprovalRef: abBc });
    expect(codes(one)).not.toContain("route_jurisdiction_unknown");
    expect(codes(two)).not.toContain("route_jurisdiction_unknown");
    expect(one.facts.routeJurisdictionVersion).toMatch(/^[0-9a-f]{64}$/);
    expect(two.facts.routeJurisdictionVersion).not.toBe(one.facts.routeJurisdictionVersion);
    expect(two.fingerprint).not.toBe(one.fingerprint);
    expect(two.contributions.some(c => c.engine === "route_jurisdiction" && /AB, BC/.test(c.finding))).toBe(true);
  });

  it("the same roads in the opposite order give the same jurisdiction version", async () => {
    const dispatcher = await withRole("dispatcher");
    const ab = await source("CA-AB", "verified"), bc = await source("CA-BC", "verified");
    const g = await build([{ sourceKey: ab, lng: -114.0 }, { sourceKey: bc, lng: -121.0 }]);
    const unitId = await newUnit(), operatorId = await newOperator();
    const fwd = await approve(dispatcher, unitId, g.buildRef, g.segmentIds);
    const back = await approve(dispatcher, unitId, g.buildRef, [...g.segmentIds].reverse());
    const a = await composeReadiness({ operatorId, unitId, trailerId: null, jobId: null, routeApprovalRef: fwd });
    const b = await composeReadiness({ operatorId, unitId, trailerId: null, jobId: null, routeApprovalRef: back });
    expect(a.facts.routeJurisdictionVersion).toMatch(/^[0-9a-f]{64}$/);
    expect(b.facts.routeJurisdictionVersion).toBe(a.facts.routeJurisdictionVersion);
  });

  it("an unestablished segment is route_jurisdiction_unknown, classified BLOCK, and the check is not ready", async () => {
    const dispatcher = await withRole("dispatcher");
    const ab = await source("CA-AB", "verified"), sk = await source("CA-SK", "unverified");
    const g = await build([{ sourceKey: ab, lng: -114.0 }, { sourceKey: sk, lng: -106.0 }]);
    const unitId = await newUnit(), operatorId = await newOperator();
    const ref = await approve(dispatcher, unitId, g.buildRef, g.segmentIds);
    const r = await composeReadiness({ operatorId, unitId, trailerId: null, jobId: null, routeApprovalRef: ref });
    const f = r.eligibility.blockers.find(b => b.code === "route_jurisdiction_unknown") as Record<string, unknown> | undefined;
    expect(f).toMatchObject({ severity: "unknown", dispatchEffect: "BLOCK", overrideClass: "APPROVED_POLICY_ONLY" });
    expect(r.eligibility.verdict).not.toBe("eligible");
    expect(r.eligibility.verdict).not.toBe("eligible_review");
  });

  it("a segment missing from the build keeps communication_geometry_missing and adds route_jurisdiction_unknown", async () => {
    const dispatcher = await withRole("dispatcher");
    const ab = await source("CA-AB", "verified");
    const g = await build([{ sourceKey: ab, lng: -114.0 }]);
    const unitId = await newUnit(), operatorId = await newOperator();
    const ref = await approve(dispatcher, unitId, g.buildRef, [...g.segmentIds, "RJR-NOT-IN-BUILD"]);
    const r = await composeReadiness({ operatorId, unitId, trailerId: null, jobId: null, routeApprovalRef: ref });
    expect(codes(r)).toContain("communication_geometry_missing");
    expect(codes(r)).toContain("route_jurisdiction_unknown");
  });

  it("an emergency job is treated exactly like a normal one: the unknown still blocks", async () => {
    const dispatcher = await withRole("dispatcher");
    const sk = await source("CA-SK", "unverified");
    const g = await build([{ sourceKey: sk, lng: -106.0 }]);
    const unitId = await newUnit(), operatorId = await newOperator();
    const ref = await approve(dispatcher, unitId, g.buildRef, g.segmentIds);
    const normal = await composeReadiness({ operatorId, unitId, trailerId: null, jobId: await newJob("normal"), routeApprovalRef: ref });
    const emergency = await composeReadiness({ operatorId, unitId, trailerId: null, jobId: await newJob("emergency"), routeApprovalRef: ref });
    expect(codes(emergency)).toContain("route_jurisdiction_unknown");
    expect(codes(emergency).sort()).toEqual(codes(normal).sort());
    expect(emergency.eligibility.verdict).toBe(normal.eligibility.verdict);
    expect(emergency.facts.routeJurisdictionVersion).toBe(normal.facts.routeJurisdictionVersion);
  });

  it("another unit's (another tenant's) approval leaks no geography into this readiness", async () => {
    const dispatcher = await withRole("dispatcher");
    const ab = await source("CA-AB", "verified"), bc = await source("CA-BC", "verified");
    const g = await build([{ sourceKey: ab, lng: -114.0 }, { sourceKey: bc, lng: -121.0 }]);
    const theirUnit = await newUnit(), myUnit = await newUnit(), operatorId = await newOperator();
    const theirs = await approve(dispatcher, theirUnit, g.buildRef, g.segmentIds);
    const r = await composeReadiness({ operatorId, unitId: myUnit, trailerId: null, jobId: null, routeApprovalRef: theirs });
    expect(codes(r)).toContain("route_approval_missing");
    expect(codes(r)).not.toContain("route_jurisdiction_unknown");
    expect(r.facts.routeJurisdictionVersion).toBe("none");
    expect(r.contributions.some(c => c.engine === "route_jurisdiction")).toBe(false);
    expect(JSON.stringify(r.eligibility)).not.toMatch(/\bBC\b/);
  });

  it("no route named stays route_not_evaluated, with no jurisdiction version", async () => {
    const unitId = await newUnit(), operatorId = await newOperator();
    const r = await composeReadiness({ operatorId, unitId, trailerId: null, jobId: null, routeApprovalRef: null });
    expect(codes(r)).toContain("route_not_evaluated");
    expect(codes(r)).not.toContain("route_jurisdiction_unknown");
    expect(r.facts.routeJurisdictionVersion).toBe("none");
  });
});
