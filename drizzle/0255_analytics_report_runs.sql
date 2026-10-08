-- 0255 — Analytics Checkpoint D: the report-run audit log.
--
-- Slot: main (8a500c1) ends at 0253. A scan of main and all 170 remote refs before this commit found
-- 0248 reserved for T3 (claude/axle-rule-entry-t3), 0249 held by claude/leaseos-platform-architecture-uyd8gs,
-- and 0254 held by claude/leaseos-records-file-manager-bqgyjk; nothing above 0254. 0255 is the first
-- number free everywhere. See docs/architecture/MIGRATION_COLLISION_REGISTER.md, "Claim: 0255".
--
-- One row per report run, written BEFORE the content is returned (screen, CSV or PDF). It records who
-- ran which report, in which organization and how that organization was resolved, over which range and
-- zone, under which filters, against which report-definition and metric-registry versions, how many
-- detail rows it held, which metrics were withheld from the caller, and the SHA-256 of exactly the bytes
-- handed back. The report CONTENTS are not stored: they are recomputed from the authoritative records,
-- and a file someone presents later is checked against `contentHash`. `storageKey` stays NULL until an
-- owner decides exports should be retained.
--
-- Nothing here copies a metric value or a record. Append-only: no code path updates or deletes a row.
-- `orgRef`, not `tenantId` (survey contradiction C14): the organization reference as resolveActingScope
-- returned it, NOT NULL because the router never runs a report without one.
CREATE TABLE `analyticsReportRuns` (
  `id` int AUTO_INCREMENT NOT NULL,
  `runRef` varchar(40) NOT NULL,
  `orgRef` varchar(64) NOT NULL,
  `scopeDerivedFrom` enum('membership','single_tenant_fallback') NOT NULL,
  `generatedByUserId` int NOT NULL,
  `generatedAt` timestamp(3) NOT NULL,
  `reportKey` varchar(80) NOT NULL,
  `definitionVersion` varchar(16) NOT NULL,
  `registryVersion` varchar(16) NOT NULL,
  `rangeLabel` varchar(32) NOT NULL,
  `rangeFrom` timestamp(3) NOT NULL,
  `rangeTo` timestamp(3) NOT NULL,
  `zone` varchar(64) NOT NULL,
  `filtersJson` text NOT NULL,
  `exportType` enum('screen','csv','pdf') NOT NULL,
  `rowCount` int NOT NULL,
  `withheldJson` text NULL,
  `contentHash` varchar(64) NOT NULL,
  `byteLength` int NOT NULL,
  `storageKey` varchar(255) NULL,
  `createdAt` timestamp NOT NULL DEFAULT (now()),
  CONSTRAINT `analyticsReportRuns_id` PRIMARY KEY(`id`),
  CONSTRAINT `analyticsReportRuns_runRef_unique` UNIQUE(`runRef`),
  CONSTRAINT `analyticsReportRuns_counts_chk` CHECK (`rowCount` >= 0 AND `byteLength` >= 0),
  CONSTRAINT `analyticsReportRuns_range_chk` CHECK (`rangeFrom` <= `rangeTo`)
);
--> statement-breakpoint
CREATE INDEX `analyticsReportRuns_org_generated` ON `analyticsReportRuns` (`orgRef`, `generatedAt`);
--> statement-breakpoint
CREATE INDEX `analyticsReportRuns_org_hash` ON `analyticsReportRuns` (`orgRef`, `contentHash`);
