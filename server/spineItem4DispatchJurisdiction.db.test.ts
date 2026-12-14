/**
 * SPINE item 4 — the dispatch gate's jurisdiction comes from the one resolver.
 *
 * `readinessComposer` (the dispatch gate), route legality, the comms plan and the offline package all
 * read a segment's jurisdiction from `resolveRouteCommunicationGeography`. Until this checkpoint that
 * file decided jurisdiction with its own inline rule (a verified source's dataset tag → `probable`,
 * else `unknown`), and `_core/jurisdiction.ts` — the canonical resolver, which can reach `confirmed`
 * from a verified boundary layer — had no caller. Now the geography resolver asks
 * `decideJurisdiction`, with the source tag as its fallback.
 *
 * No boundary layer is stored in production yet, so every production answer is unchanged — the
 * first test pins that, against the same fixture `geographyAgreement.test.ts` uses. The rest pass a
 * layer in directly, to prove the engine's answers now reach the dispatch path.
 */
import { beforeAll, describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import mysql from "mysql2/promise";
import { getDb, seedExternalDataSources } from "./db";
import { resolveRouteCommunicationGeography, routeJurisdictionsOf } from "./routeCommunicationGeography";
import type { BoundaryPolygon } from "./_core/jurisdiction";
import type { LngLat } from "./_core/geoImport";

const URL = process.env.DATABASE_URL;
const d = URL ? describe : describe.skip;
let pool: mysql.Pool;
const key = (p: string) => `${p}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 5)}`.toUpperCase();
// The verified Alberta access-road source the fixture roads come from. Seeded here (idempotent) so
// this suite does not depend on another suite having seeded it first.
beforeAll(async () => { if (!URL) return; pool = mysql.createPool({ uri: URL, connectionLimit: 4 }); await seedExternalDataSources(); });

/** One road with a real polyline, from the verified Alberta access-road source. */
async function roadGraph(path: LngLat[]) {
  const buildRef = key("GB"), objectId = Math.floor(Math.random() * 1_000_000) + 2_500_000;
  const segmentId = `AB-ACCESS-${objectId}`;
  const lats = path.map(p => p[1]), lngs = path.map(p => p[0]);
  await pool.execute(
    "INSERT INTO accessRoadSegments (objectId, name, featureType, featureTypeLabel, surfaceKind, lengthMetres, minLatitude, minLongitude, maxLatitude, maxLongitude, pathJson, sourceKey, sourceLayer, importRunRef, retrievedAt) VALUES (?, 'Boundary Road', 2, 'Road', 'gravel', 4000, ?, ?, ?, ?, ?, 'ats_road_allowance', 'access', ?, NOW())",
    [objectId, Math.min(...lats), Math.min(...lngs), Math.max(...lats), Math.max(...lngs), JSON.stringify(path), key("RUN")],
  );
  await pool.execute(
    "INSERT INTO roadGraphBuilds (buildRef, label, minLatitude, minLongitude, maxLatitude, maxLongitude, snapToleranceMetres, segmentsConsidered, nodeCount, edgeCount, componentCount, largestComponentEdges, isolatedEdges, excludedSurfacesJson, sourceRunRefsJson, status, builtByUserId, builtAt) VALUES (?, 'jurisdiction fixture', 49.0, -125.0, 60.0, -110.0, 5, 1, 2, 1, 1, 1, 0, '[]', '[]', 'current', 1, NOW())",
    [buildRef],
  );
  const a = `N-${objectId}-A`, b = `N-${objectId}-B`;
  const [first, last] = [path[0], path[path.length - 1]];
  await pool.execute("INSERT INTO roadGraphNodes (buildRef, nodeKey, latitude, longitude, degree, componentId) VALUES (?, ?, ?, ?, 1, 1), (?, ?, ?, ?, 1, 1)", [buildRef, a, first[1], first[0], buildRef, b, last[1], last[0]]);
  await pool.execute(
    "INSERT INTO roadGraphEdges (buildRef, segmentId, accessRoadObjectId, label, fromNodeKey, toNodeKey, lengthMetres, surfaceKind, featureTypeLabel, componentId) VALUES (?, ?, ?, 'Boundary Road', ?, ?, 4000, 'gravel', 'Road', 1)",
    [buildRef, segmentId, objectId, a, b],
  );
  return { buildRef, segmentId };
}

/** A rough box per province — enough to decide a test road, not a real boundary. */
const box = (province: string, west: number, east: number, status: BoundaryPolygon["verificationStatus"] = "verified"): BoundaryPolygon => ({
  province, ringsAreOuter: true, sourceKey: `test_${province}`, sourceCitation: `test boundary ${province}`, verificationStatus: status,
  rings: [[[west, 49], [east, 49], [east, 60], [west, 60], [west, 49]]],
});
const AB = box("AB", -120, -110), BC = box("BC", -139, -120);
const INSIDE_AB: LngLat[] = [[-118.80, 55.10], [-118.75, 55.12]];
const ACROSS_AB_BC: LngLat[] = [[-120.20, 55.10], [-119.80, 55.12]];

d("the dispatch path's jurisdiction is decided by the canonical resolver", () => {
  it("with no boundary layer — production today — answers exactly as before: the verified source tag, probable", async () => {
    const { buildRef, segmentId } = await roadGraph(INSIDE_AB);
    const geo = await resolveRouteCommunicationGeography((await getDb())!, { buildRef, segmentIds: [segmentId] });
    const seg = geo.geographyBySegment[segmentId];
    expect(seg).toMatchObject({ province: "AB", jurisdictionConfidence: "probable", jurisdictionCandidates: ["AB"], crossing: null });
    expect(seg.jurisdictionEvidenceRefs).toEqual(["externalDataSources:ats_road_allowance:CA-AB"]);
    expect(geo.missing).toHaveLength(0);
  });

  it("confirms a road wholly inside a verified boundary — the answer that could never be reached before", async () => {
    const { buildRef, segmentId } = await roadGraph(INSIDE_AB);
    const geo = await resolveRouteCommunicationGeography((await getDb())!, { buildRef, segmentIds: [segmentId], boundaries: [AB, BC] });
    expect(geo.geographyBySegment[segmentId]).toMatchObject({ province: "AB", jurisdictionConfidence: "confirmed", jurisdictionCandidates: ["AB"], crossing: null });
    expect(geo.missing).toHaveLength(0);
  });

  it("names both sides of a road that crosses a verified boundary, and confirms neither", async () => {
    const { buildRef, segmentId } = await roadGraph(ACROSS_AB_BC);
    const geo = await resolveRouteCommunicationGeography((await getDb())!, { buildRef, segmentIds: [segmentId], boundaries: [AB, BC] });
    const seg = geo.geographyBySegment[segmentId];
    expect(seg).toMatchObject({ province: null, jurisdictionConfidence: "ambiguous" });
    expect([...seg.jurisdictionCandidates].sort()).toEqual(["AB", "BC"]);
    expect(seg.crossing).toMatchObject({ fromProvince: "BC", toProvince: "AB" });
    expect(geo.missing).toEqual([expect.objectContaining({ segmentId, reason: "jurisdiction_unknown" })]);
    expect(geo.missing[0].detail).toMatch(/crosses a provincial boundary/);
  });

  it("reports all jurisdictions for one road crossing three verified boundaries", async () => {
    const path: LngLat[] = [[-123, 55.1], [-119, 55.12]];
    const { buildRef, segmentId } = await roadGraph(path);
    const boundaries = [box("AB", -124, -122), box("BC", -122, -120), box("MB", -120, -118)];
    const geo = await resolveRouteCommunicationGeography((await getDb())!, { buildRef, segmentIds: [segmentId], boundaries });
    const segment = geo.geographyBySegment[segmentId];
    expect(segment.jurisdictionCandidates).toEqual(["AB", "BC", "MB"]);
    expect(segment.crossing).toMatchObject({ fromProvince: "AB", toProvince: "MB" });
    expect(routeJurisdictionsOf(geo)).toMatchObject({ jurisdictions: ["AB", "BC", "MB"], confidence: "ambiguous", complete: false });
  });

  it("does not promote an unverified layer: still the source tag, still probable", async () => {
    const { buildRef, segmentId } = await roadGraph(INSIDE_AB);
    const geo = await resolveRouteCommunicationGeography((await getDb())!, { buildRef, segmentIds: [segmentId], boundaries: [box("AB", -120, -110, "unverified")] });
    expect(geo.geographyBySegment[segmentId]).toMatchObject({ province: "AB", jurisdictionConfidence: "probable" });
  });

  it("does not assume a road into a province a verified layer does not cover, whatever the source tag says", async () => {
    const { buildRef, segmentId } = await roadGraph(INSIDE_AB);
    const geo = await resolveRouteCommunicationGeography((await getDb())!, { buildRef, segmentIds: [segmentId], boundaries: [BC] });
    expect(geo.geographyBySegment[segmentId]).toMatchObject({ province: null, jurisdictionConfidence: "unknown" });
    expect(geo.missing[0]).toMatchObject({ reason: "jurisdiction_unknown" });
  });

  it("moves the segment's hash when the jurisdiction answer moves, so a carried package goes stale", async () => {
    const { buildRef, segmentId } = await roadGraph(INSIDE_AB);
    const db = (await getDb())!;
    const before = await resolveRouteCommunicationGeography(db, { buildRef, segmentIds: [segmentId] });
    const after = await resolveRouteCommunicationGeography(db, { buildRef, segmentIds: [segmentId], boundaries: [AB] });
    expect(after.geographyBySegment[segmentId].geometryHash).not.toBe(before.geographyBySegment[segmentId].geometryHash);
    expect(after.geographyHash).not.toBe(before.geographyHash);
  });
});

describe("one jurisdiction rule", () => {
  const resolver = readFileSync("server/routeCommunicationGeography.ts", "utf8");
  it("the geography resolver asks the canonical engine", () => {
    expect(resolver).toMatch(/from "\.\/_core\/jurisdiction"/);
    expect(resolver).toMatch(/decideJurisdiction\(/);
  });
  it("and no longer decides jurisdiction inline", () => {
    expect(resolver).not.toMatch(/province \? "probable" : "unknown"/);
  });
});
