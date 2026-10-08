-- 0249 — a Mac can enrol as a Mac (HS5, the shared client contract).
-- Contract: shared/clientContract.ts; design: docs/hybrid-seam/HS5_CLIENT_CONTRACT.md.
--
-- `fieldDevices.platform` predates the desktop plan (0035) and had no `macos`. LeaseOS ships the Tauri
-- desktop shell on Windows, macOS and Linux, so until now a Mac enrolled as `other` and the device
-- register could not tell it from anything else — `enrolmentPlatform()` reported that as a gap rather
-- than hiding it. This closes it.
--
-- Appended, not inserted in order: adding a value at the END of an ENUM changes no existing value's
-- index, so MariaDB applies it in place without copying the table. Every existing row keeps its value.
--
-- Numbered 0249: main's head is 0247, and `claude/axle-rule-entry-t3` holds 0248. 0249 is the first number
-- free on `main` and on all 162 remote refs at the scan of 2026-10-08.
-- docs/architecture/MIGRATION_COLLISION_REGISTER.md carries the claim.

ALTER TABLE `fieldDevices`
  MODIFY COLUMN `platform` enum('android','ios','windows','linux','web','other','macos') NOT NULL;
