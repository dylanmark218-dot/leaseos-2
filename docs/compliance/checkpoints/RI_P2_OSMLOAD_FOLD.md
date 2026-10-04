# RI-P2 — one OSM loader, and ice roads kept seasonal

**Reconciled onto:** `origin/main` `251f758` (v23.31, 217 migrations, 503 tables), on branch
`claude/ri-p2-osm-loader-current-main`. The branch was built on `a46078a`. Before it was pushed, it
was rebased twice: onto `6e03ee9` when PR #115 (Intelligence Engine) merged, then onto `251f758`
when PR #109 (Marketplace) merged. Neither PR touches an OSM file. Their only overlap was the
engine census pin, which is now 79 → 78.

**Historical sources (inspected, not merged):**
- RI-P2: `claude/ri-p2-osmload-fold`, head `3aa0716`, base `6f52b57`. Commits `117462a` (tests),
  `f9656a1` (fold), `a112ed4` and `3aa0716` (docs).
- A1: RI-P0's `08e3591`, by owner decision folded in here.

**Migrations, tables, columns, permissions, procedures:** none added.

Main had not touched `osmLoad`, `osmLoadPlan`, `osmImport`, `osmTopology`, `tools/osm-extract.py`
or the mapping spec since `6f52b57`. So the historical code replayed cleanly, and only the engine
census had moved.

## Part A — A1, ice roads

**Before:** on `a46078a` and every later main up to `251f758`, `highway=track` + `ice_road=yes` imported as `dry_weather`, the same as
a plain track, with no seasonal advisory. `surfaceFor` knew `winter_road=yes` and `seasonal=winter`
but not `ice_road`, so through `roadAsSegment` an ice road reached the evaluator as an ordinary
dry-weather track.

**After:** `isSeasonalCrossing` covers all three tags. `surfaceFor` maps them to the **existing**
`winter` surface, and `advisoriesFrom` raises the **existing** `seasonal_road_ban` check as an
advisory that states no date. No new seasonal vocabulary was added. The existing pieces already
mean what is needed:
- `roadGraph` costs `winter` at 2.2× and reports "dry-weather or winter road";
- `legalLand` reads it as `winter_road`, operationally `review`, at the OSM source's `unverified`
  standing;
- `seasonal_closure` and `road_ban_level` stay silent (UNKNOWN), because only verified restriction
  evidence (`routingCompiler`) answers them.

| Test (`osmImport.test.ts`) | Proves | On main |
|---|---|---|
| A1-1 | ice / winter / seasonal tags → `winter`; `isSeasonalCrossing` | RED |
| A1-2 | ice-road track ≠ plain track (surface and advisory) | RED |
| A1-3 | through `roadAsSegment`: `winter_road`, `unverified`, season checks silent — no year-round pass | RED |
| A1-4 | identifying the road does not answer "open now"; no window fields | already holds (kept as a guard) |
| A1-5 | no date invented from tags | RED |

## Part B — the fold

### Equivalence: every `osmLoadPlan` case has a named successor

| Old `osmLoadPlan.test.ts` case | `osmLoad.test.ts` successor |
|---|---|
| reads a well-formed header and its ways | reads a well-formed header and its ways, and keeps the header on the plan |
| takes the source's standing from the registry, not from the file | takes the source's standing from the registry, not from the file |
| refuses a version it does not read, rather than reading it leniently | refuses a version it does not read, and the plan is not loadable; refuses a format version it does not know |
| stops at a bad header instead of reporting thousands of identical rejections | stops at a bad header with exactly one refusal, however many lines follow; stops on a first line that is not a header |
| names the header field that is missing | **RESTORED:** names the header field that is missing, for every required field |
| reports an unparseable line by number and keeps reading | reports an unparseable line by number and keeps reading |
| refuses a way whose node ids and coordinates disagree | refuses a way whose node ids and coordinates disagree, inside a real plan |
| refuses a way record missing a required field | refuses a way record missing a required field, inside a real plan |
| refuses an unregistered source even though it has an id prefix | refuses an unregistered source even though the registry would hand it an id prefix (now refused before a plan exists) |
| refuses a header with no ways behind it | **RESTORED:** refuses a valid header with no way records behind it |
| refuses an empty file without crashing on it | refuses an empty file without crashing on it; refuses an empty extract instead of reporting a successful build of nothing |

### The three recovered protections, final behaviour

1. **Missing header metadata.** `sourceKey`, `extractFile`, `extractSha256` and
   `extractPublishedAt` are all required. A missing or blank one is `bad_header`, naming the field.
   New on current main: `extractPublishedAt` must also be an ISO date. `"unknown"`, `"tbd"`,
   `2026-13-45` and `10/09/2026` are refused, so a build must be datable, not merely dated. No
   default source exists.
2. **Source mismatch.** A header naming another source than the caller's is `source_mismatch`. It
   is never loaded under the caller's standing, id prefix or jurisdiction.
3. **Empty build.** `planIsLoadable` refuses three cases: no valid header; a valid header with no
   records; and, new on current main, a valid header whose records were all refused
   (`"N record(s) read, none imported as a road"`). The historical `117462a` called that last case
   loadable, and the owner's Protection 3 reverses it. Healthy refusals beside real roads stay
   loadable.

### Canonical wire format, one only

Line 1 is the header:

```json
{"format":"leaseos.osm.intermediate","version":1,"sourceKey":"geofabrik_osm_ab",
 "extractFile":"alberta-260910.osm.pbf","extractSha256":"<sha256 of the bytes read>",
 "extractPublishedAt":"2026-09-10T00:00:00Z"}
```

Each following line is one way: `{"id":…,"tags":{…},"nodes":[…],"geometry":[[lon,lat],…]}`.
`nodes` and `geometry` are parallel arrays. `osmLoadPlan`'s `nodeIds` spelling is gone with it. The
extractor writes exactly this, and the loader reads exactly this. Further checks:
- `wrong_version` refuses any other format version;
- `extract_mismatch` refuses a header whose `extractSha256` is not the caller's, catching "the file
  you hashed is not the file you are reading";
- a bad header stops the read with one refusal.

### Deleted

`server/_core/osmLoadPlan.ts` and `server/_core/osmLoadPlan.test.ts`. Deleting them is safe because:
- every case above has a named successor;
- the three protections are pinned on `osmLoad`;
- nothing imported `osmLoadPlan` (it could not read a real extract: it expected `nodeIds` and a
  header the extractor never wrote);
- the engine census drops it from `DECLARED_UNWIRED` (pin 79 → 78 on `251f758`; 73 → 72 on `a46078a`).

A guard in `osmLoad.test.ts` fails on any real `import`, dynamic `import()` or `require` of
`osmLoadPlan` under `server/`, `scripts/` or `tools/`. Comments and documents may still name it. The
SPINE wiring plan and other historical records are untouched; only the live mapping spec's M2 line
now points at `osmLoad.ts`.

### Extractor (`tools/osm-extract.py`)

The extractor:
- requires `SOURCE_KEY` and `PUBLISHED_AT` (no Alberta default, no blank date);
- checks that `PUBLISHED_AT` is an ISO date before reading the PBF;
- writes the header;
- hashes the bytes it actually read, rather than taking a hash on trust.

## Part C — A1 survives the loader

On main, `planLoad` handed topology only the id, label, nodes, geometry and direction, so its edges
dropped everything the importer decided. Even with A1 fixed, an ice road left the loader as the
same kind of edge as a plain track (RED). Plan edges are now `PlannedEdge`: the topology edge plus
the importer's `surfaceKind`, `advisories` and `silentChecks` for the road it was cut from.

- Integration test: an ice road stays `winter` with its seasonal advisory through header → parse →
  plan → edges, while a plain track stays `dry_weather`.

## The authority boundary

OSM may establish candidate topology and source-backed characteristics: surface, the tags it
states (as advisories), and that a road is a seasonal crossing.

It may not establish, and nothing here claims:
- that a seasonal road is open now;
- a legal weight or axle limit;
- bridge capacity;
- dangerous-goods permission;
- permit coverage;
- government route authorization.

Every planned edge keeps every legal check silent. Tagged limits arrive only as advisories that say
they are unverified. A test asserts both, and that no edge field could be read as a limit, permit,
opening or authorization.

## Verification

All runs used the pinned Node 22.23.3 and MariaDB 10.11. The gate rebuilds its database fresh.

- **Focused tests:** the OSM loader, importer, topology and engine census pass 73/73. The 14 files
  touching OSM, `legalLand`, `roadGraph` and `routingCompiler` pass 218/218, run three times.
- **Typecheck:** 0 source errors, 0 test-file errors.
- **`scripts/ci-gate.sh` on the final base `251f758`.** Main is its GitHub CI run 37167564543; this
  branch was run locally. Both PASS:

| | Main `251f758` | This branch |
|---|---|---|
| Test-file type errors | 0 | 0 |
| Test files | 525 passed | 524 passed |
| Tests | 8052 passed, 3 skipped | 8070 passed, 3 skipped |
| Fixture isolation | 67/67 | 67/67 |
| Build, production boot, gates 7b/7c | pass | pass |
| Gate 8 document | current | current |
| Metrics (`testFiles` / `testCases`) | 525 / 7143 | 524 / 7161 |

  The one fewer file is `osmLoadPlan.test.ts`, deleted after its cases moved into `osmLoad.test.ts`.
  The 18 more cases match the metrics' `it(` delta exactly. The same −1 / +18 held on both earlier
  bases, each compared locally against untouched main with the full gate and both PASS:
  - `a46078a`: 513 / 7795 against 512 / 7813;
  - `6e03ee9`: 517 / 7937 against 516 / 7955.
- **Failures introduced: 0.**
- **Pre-existing, order-dependent: 2.** The first gate run on `251f758` failed two tests outside
  this change. The rerun passed both. Each is reproduced on untouched main `251f758` and recorded,
  not fixed here:
  - `integrationGateway.test.ts`, the webhook case. Its `test.*` subscription also delivers other
    undelivered `test.*` outbox rows. Those come from `webhookSecretMigration.db.test` and
    `webhookCutoverPreflight.db.test`, or from its own earlier run. `seen[seen.length - 1]` then
    picks the wrong event. On main it passes on a fresh database and fails once those suites have
    run.
  - `auditPackage.test.ts`, the job-package case. `commercialOffice.db.test.ts:362` inserts a
    ticket document for the hardcoded `fieldTicketId = 1`. When the audit suite's ticket is the
    database's first, the package gains a `ticket_document`. On main, running
    `commercialOffice.db.test` first and then `auditPackage` fails the same way.
