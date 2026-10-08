/**
 * SPINE item 4a, Commit A — the route jurisdiction set comes from the one route-geography resolver.
 *
 * `resolveRouteCommunicationGeography` asks `decideJurisdiction` per segment (no boundary layer is
 * loaded, so a verified dataset province is `probable` fallback evidence and nothing is `confirmed`);
 * `routeJurisdictionsOf` aggregates those segments into the set. An unverified source contributes no
 * province, and a segment the resolver cannot place makes the set incomplete.
 */
import { beforeAll, describe, expect, it } from "vitest";
import mysql from "mysql2/promise";
import { getDb } from "./db";
import { resolveRouteCommunicationGeography, routeJurisdictionsOf } from "./routeCommunicationGeography";

const URL = process.env.DATABASE_URL;
const d = URL ? describe : describe.skip;
let pool: mysql.Pool;
beforeAll(async () => { if (URL) pool = mysql.createPool({ uri: URL, connectionLimit: 2 }); });
const key = (p: string) => `${p}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`.toUpperCase();

async function source(jurisdiction: string, status: "verified" | "unverified") {
  const sourceKey = key("RJ-SRC").toLowerCase();
  await pool.execute(
    "INSERT INTO externalDataSources (sourceKey, displayName, authority, category, jurisdiction, status) VALUES (?, ?, 'fixture authority', 'road_network', ?, ?)",
    [sourceKey, `Fixture ${jurisdiction}`, jurisdiction, status],
  );
  return sourceKey;
}

/** One graph build (superseded, tightly boxed: never a `current` build another suite's routing could pick), one edge per (sourceKey, longitude) — a real two-point polyline each. */
async function route(roads: { sourceKey: string; lng: number }[]) {
  const buildRef = key("GB");
  await pool.execute(
    "INSERT INTO roadGraphBuilds (buildRef, label, minLatitude, minLongitude, maxLatitude, maxLongitude, snapToleranceMetres, segmentsConsidered, nodeCount, edgeCount, componentCount, largestComponentEdges, isolatedEdges, excludedSurfacesJson, sourceRunRefsJson, status, builtByUserId, builtAt) VALUES (?, 'route jurisdiction fixture', 53.99, -121.01, 54.03, -105.94, 5, ?, ?, ?, 1, ?, 0, '[]', '[]', 'superseded', 1, NOW())",
    [buildRef, roads.length, roads.length * 2, roads.length, roads.length],
  );
  const segmentIds: string[] = [];
  for (const r of roads) {
    const objectId = Math.floor(Math.random() * 1_000_000_000) + 1_000_000;
    const segmentId = `RJ-${objectId}`;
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

d("the route-geography resolver produces the jurisdiction set", () => {
  it("an AB road then a BC road is {AB, BC}: probable (dataset fallback, no boundary layer), complete, never confirmed", async () => {
    const ab = await source("CA-AB", "verified"), bc = await source("CA-BC", "verified");
    const r = await route([{ sourceKey: ab, lng: -114.0 }, { sourceKey: bc, lng: -121.0 }]);
    const geo = await resolveRouteCommunicationGeography((await getDb())!, r);
    expect(Object.values(geo.geographyBySegment).map(g => [g.province, g.jurisdictionConfidence])).toEqual([["AB", "probable"], ["BC", "probable"]]);
    expect(routeJurisdictionsOf(geo)).toMatchObject({ jurisdictions: ["AB", "BC"], complete: true, confidence: "probable", segmentCount: 2 });
    // The same roads in the opposite order are a different trip (the geography hash moves) but the same set.
    const back = await resolveRouteCommunicationGeography((await getDb())!, { buildRef: r.buildRef, segmentIds: [...r.segmentIds].reverse() });
    expect(back.geographyHash).not.toBe(geo.geographyHash);
    expect(routeJurisdictionsOf(back)).toEqual(routeJurisdictionsOf(geo));
  });

  it("an unverified source states no province: its road is unknown and the set is incomplete — not AB-only", async () => {
    const ab = await source("CA-AB", "verified"), sk = await source("CA-SK", "unverified");
    const r = await route([{ sourceKey: ab, lng: -114.0 }, { sourceKey: sk, lng: -106.0 }]);
    const geo = await resolveRouteCommunicationGeography((await getDb())!, r);
    const set = routeJurisdictionsOf(geo);
    expect(set).toMatchObject({ jurisdictions: ["AB"], complete: false, confidence: "unknown" });
    expect(set.unknownSegments).toEqual([r.segmentIds[1]]);
  });

  it("a segment missing from the build is unknown evidence, so the set cannot be complete", async () => {
    const ab = await source("CA-AB", "verified");
    const r = await route([{ sourceKey: ab, lng: -114.0 }]);
    const geo = await resolveRouteCommunicationGeography((await getDb())!, { buildRef: r.buildRef, segmentIds: [...r.segmentIds, "RJ-NOT-IN-BUILD"] });
    expect(routeJurisdictionsOf(geo)).toMatchObject({ jurisdictions: ["AB"], complete: false, confidence: "unknown", unknownSegments: ["RJ-NOT-IN-BUILD"] });
  });

  it("a verified source with an unrecognizable jurisdiction is unknown, never Alberta", async () => {
    const odd = await source("CA-ZZ", "verified");
    const r = await route([{ sourceKey: odd, lng: -114.0 }]);
    const geo = await resolveRouteCommunicationGeography((await getDb())!, r);
    expect(geo.geographyBySegment[r.segmentIds[0]!]!.province).toBeNull();
    expect(routeJurisdictionsOf(geo)).toMatchObject({ jurisdictions: [], complete: false, confidence: "unknown" });
  });
});
