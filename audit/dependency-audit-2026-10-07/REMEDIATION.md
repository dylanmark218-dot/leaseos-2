# Dependency audit — 2026-10-07

CI's `pnpm audit --audit-level high` started failing on every branch, `main` included, at `a183b1a`. Four advisories published after `main`'s last green run caused it, in three packages. This record covers what changed and why each new version is compatible.

The audit step, its level and the CI workflow are unchanged. Nothing is excluded or ignored.

## What failed

| Advisory | Severity | Package | Found | Fixed in | Path |
|---|---|---|---|---|---|
| GHSA-jqcg-44mw-7w3h (IP spoofing via an IPv4-mapped IPv6 trust subnet) | critical | `proxy-addr` | 2.0.7 | ≥ 2.0.8 | `express@4.22.3 > proxy-addr` (production) |
| GHSA-5gmw-xhrv-c9v3 (prototype-pollution gadget in worker options → RCE) | critical | `tinypool` | 1.1.1 | ≥ 2.1.1 | `vitest@3.2.7 > tinypool` (dev only) |
| GHSA-85c8-ppgw-ccpr (prototype-pollution gadget in `run()` options → RCE) | critical | `tinypool` | 1.1.1 | ≥ 2.1.2 | `vitest@3.2.7 > tinypool` (dev only) |
| GHSA-68fv-2mgg-jv7q (event-loop DoS through indexed source-map offsets) | high | `source-map-js` | 1.2.1 | ≥ 1.2.2 | `postcss@8.5.28` and `@tailwindcss/node@4.3.3` (dev and build) |

## The change: three `pnpm.overrides` entries

The lockfile diff moves exactly these three packages and records the three overrides. Nothing else is re-resolved.

| Override | Before → after | Why it is compatible |
|---|---|---|
| `"proxy-addr@<2.0.8": "^2.0.8"` | 2.0.7 → 2.0.8 | A patch release inside express 4.22.3's own range (`~2.0.7`). It is a floor, in the same form as the overrides from the 2026-09-24 hardening pass. |
| `"source-map-js@<1.2.2": "^1.2.2"` | 1.2.1 → 1.2.2 | A patch release inside both parents' ranges (`^1.2.1` in postcss 8.5.28 and @tailwindcss/node 4.3.3). |
| `"vitest>tinypool": "2.1.2"` | 1.1.1 → 2.1.2 | Out of vitest's range (`^1.1.1`), so it gets its own section below. |

**Why overrides and not a plain update.** `pnpm update proxy-addr source-map-js` also rewrote unrelated specifiers in `package.json`. With `--no-save` it still bumped `@babel/runtime`. A floor override moves only the named package.

## tinypool: why a version outside vitest's range is safe here

**No compatible fixed version exists inside the range.**
- Every tinypool 1.x is vulnerable, and neither fix was backported to 1.x.
- vitest 3.2.7 is the newest vitest 3 release, and it declares `tinypool: ^1.1.1`.
- The alternative is upgrading vitest to 4, a major change to the test tooling that this repair does not make.

**The 2.x line is compatible with vitest 3.2.7 on this repository's runtime.** This was checked against the published tarballs, not the version number.

1. **The only breaking change in 2.0.0** (per its release notes) is "drop Node 18 support": `engines.node` moves from `^18 || >=20` to `^20 || >=22`. This repository pins Node 22.23.3 (`.nvmrc`, `engines.node >=22 <23`, gate 0a).
2. **`dist/index.d.ts` from 1.1.1 to 2.1.2 is additive only.** It adds an optional `serialization` option and a `withNullPrototype` export. No option or export was removed or renamed.
3. **The runtime diff of `dist/` is fully accounted for:**
   - the default CPU count now comes from `os.availableParallelism()` instead of shelling out to `/proc/cpuinfo`;
   - the constructor, `run()` and `recycleWorkers` options are wrapped in `withNullPrototype`, which is the two fixes;
   - the `serialization` option is passed through to the child process.
4. **vitest 3.2.7 uses only what is unchanged.**
   - It imports `Tinypool` and `workerId`.
   - Across its four pools it passes `runtime`, `filename`, `teardown`, `isolateWorkers`, `minThreads`, `maxThreads`, `env`, `execArgv`, `terminateTimeout`, `concurrentTasksPerWorker`, `useAtomics` and `maxMemoryLimitBeforeRecycle`. Each is declared in 2.1.2 with the same name.
   - It computes the thread counts itself, so tinypool's changed CPU default is never used.
   - This repository runs the default `forks` pool.
5. **The installed tarball is the one that was compared.** Its sha512 matches the lockfile's integrity hash: `9YodfrxS…ZJww==`.

The override is pinned to exactly `2.1.2`, the version compared, and scoped to the vitest → tinypool edge alone. **Remove it** when vitest moves to a release whose own range admits a fixed tinypool, which is vitest 4.

## Left as they were

After the change, `pnpm audit` reports two low and four moderate findings. These are the same six as before, all in dev or build tooling, and below the gate's `high` threshold:
- `esbuild` 0.18 under `drizzle-kit`;
- `vitest` and `@vitest/mocker`, fixed only in vitest 4.1.11;
- `postcss-selector-parser` under `@tailwindcss/typography`;
- `katex` under `streamdown`.

They are not touched here, because each needs a parent upgrade outside this repair's scope.
