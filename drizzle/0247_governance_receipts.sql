-- 0247 — G2: governance receipts. One row per evaluation of the Trust & Governance kernel
-- (server/_core/governance/), written before the governed work runs.
--
-- Slot: main ends at 0245. Open branches claim 0244, 0245 (three branches) and 0246 (two branches) at the
-- scan of 2026-10-08; nothing claims 0247. docs/architecture/MIGRATION_COLLISION_REGISTER.md records it.
--
-- Why a new table rather than an existing ledger. `authorizationDecisions` answers "may this role do this"
-- and has a 400-character `detail`; a governance receipt answers "which policy, which version, which rule,
-- under which rule set, and what else did the kernel consider", and keeps the whole trace. Folding the
-- second into the first would truncate the trace and blur two questions. The receipt links to the
-- permission row instead (`authorizationDecisionId`), so the two are read together and neither is copied.
--
-- Append-only by trigger, not by convention: a receipt that can be edited proves nothing. Both triggers
-- refuse for every row and every column; a correction is a later evaluation with its own receipt.
CREATE TABLE `governanceReceipts` (
  `id` int AUTO_INCREMENT NOT NULL,
  `receiptRef` varchar(64) NOT NULL,
  `authorizationDecisionId` int NULL,
  `orgRef` varchar(64) NULL,
  `actorType` enum('user','external','integration','agent','system') NOT NULL,
  `actorId` varchar(64) NOT NULL,
  `delegatedByUserId` int NULL,
  `procedureName` varchar(120) NOT NULL,
  `action` varchar(120) NOT NULL,
  `resourceType` varchar(60) NULL,
  `resourceRef` varchar(120) NULL,
  `decision` enum('allow','deny','require_action','require_review','not_evaluated') NOT NULL,
  `policyId` varchar(120) NOT NULL,
  `policyVersion` varchar(40) NOT NULL,
  `ruleId` varchar(160) NOT NULL,
  `authority` varchar(40) NOT NULL,
  `reasonCode` varchar(64) NOT NULL,
  `rulesetVersion` varchar(20) NOT NULL,
  `ruleSetHash` varchar(64) NOT NULL,
  `traceJson` text NOT NULL,
  `evaluatedAt` timestamp NOT NULL,
  `createdAt` timestamp NOT NULL DEFAULT (now()),
  CONSTRAINT `governanceReceipts_id` PRIMARY KEY(`id`),
  CONSTRAINT `governanceReceipts_ref_unique` UNIQUE(`receiptRef`)
);
--> statement-breakpoint
CREATE INDEX `governanceReceipts_org_idx` ON `governanceReceipts` (`orgRef`,`evaluatedAt`);
--> statement-breakpoint
CREATE INDEX `governanceReceipts_authz_idx` ON `governanceReceipts` (`authorizationDecisionId`);
--> statement-breakpoint
CREATE TRIGGER `governanceReceipts_no_update`
BEFORE UPDATE ON `governanceReceipts`
FOR EACH ROW
BEGIN
  SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'A governance receipt is append-only; it is never edited';
END;
--> statement-breakpoint
CREATE TRIGGER `governanceReceipts_no_delete`
BEFORE DELETE ON `governanceReceipts`
FOR EACH ROW
BEGIN
  SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'A governance receipt is append-only; it is never deleted';
END;
