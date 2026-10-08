-- 0248 — T3: rule proposals and their verification, for ledger families other than requirements.
--
-- Slot: main ends at 0245. A scan of main and all 158 remote branches on 2026-10-08 found 0245–0247
-- claimed by open branches (0247: billing-invoicing-ar) and nothing above, so this takes 0248
-- (docs/architecture/MIGRATION_COLLISION_REGISTER.md, "Claim: 0248").
--
-- Owner ruling T3-D1 (narrow carve-out under D-01): two append-only tables, one module reached through
-- compliance procedures, nothing seeded, AI never a verifier. Only the axle-load family may be proposed.
--
-- `promoteRule` takes the proposer and both verifiers in one call. When each person acts in their own
-- request, the proposal and the first approval have to be held somewhere in between, and nothing that
-- exists can hold them honestly: the ledger itself treats every non-revoked row as in force, and the
-- requirement tables are shaped for document requirements. So a proposal is its own immutable row, and
-- every step after it is an append-only event, the same model as 0198.
--
-- Column widths match `hosRuleLimitHistory`, so nothing a proposal records can fail to fit when promoted.

CREATE TABLE `ruleProposals` (
  `id` int AUTO_INCREMENT NOT NULL,
  `proposalRef` varchar(64) NOT NULL,
  `orgRef` varchar(64) NOT NULL,
  `ruleFamily` varchar(40) NOT NULL,
  `ruleRef` varchar(160) NOT NULL,
  `jurisdiction` varchar(64) NOT NULL,
  `domain` varchar(40) NOT NULL,
  `dispatchEffect` varchar(16) NOT NULL,
  `payloadJson` text NOT NULL,
  `authorityType` varchar(40) NOT NULL,
  `instrumentTitle` varchar(400) NOT NULL,
  `issuingAuthority` varchar(200) NOT NULL,
  `sourceSection` varchar(200) NOT NULL,
  `citationUrl` varchar(1000) NOT NULL,
  `instrumentVersion` varchar(120) NULL,
  `targetLevel` varchar(32) NOT NULL,
  `sourceRevisionRef` varchar(64) NULL,
  `effectiveFrom` timestamp NULL,
  `effectiveUntil` timestamp NULL,
  `correctsPromotionRef` varchar(64) NULL,
  `contentHash` varchar(64) NOT NULL,
  `proposedByUserId` int NOT NULL,
  `createdAt` timestamp NOT NULL DEFAULT (now()),
  CONSTRAINT `ruleProposals_id` PRIMARY KEY(`id`),
  CONSTRAINT `ruleProposals_proposalRef_unique` UNIQUE(`proposalRef`)
);
--> statement-breakpoint
CREATE INDEX `ruleProposals_org_rule_idx` ON `ruleProposals` (`orgRef`, `ruleFamily`, `ruleRef`);
--> statement-breakpoint
CREATE TRIGGER `ruleProposals_immutable`
BEFORE UPDATE ON `ruleProposals`
FOR EACH ROW SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'rule proposals are immutable; propose a new revision';
--> statement-breakpoint
CREATE TRIGGER `ruleProposals_no_delete`
BEFORE DELETE ON `ruleProposals`
FOR EACH ROW SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'rule proposals are never deleted';
--> statement-breakpoint
-- Every step after the proposal, in order, never edited. `contentHash` repeats the proposal's, so an
-- approval is provably of the content that was proposed. `step` is 1 or 2 for an approval or rejection.
CREATE TABLE `ruleProposalEvents` (
  `id` int AUTO_INCREMENT NOT NULL,
  `eventRef` varchar(64) NOT NULL,
  `proposalId` int NOT NULL,
  `orgRef` varchar(64) NOT NULL,
  `eventType` enum('approved','rejected','promoted','withdrawn') NOT NULL,
  `step` tinyint NULL,
  `actorUserId` int NOT NULL,
  `contentHash` varchar(64) NOT NULL,
  `reason` text NULL,
  `promotionRef` varchar(64) NULL,
  `verifierUserIdsJson` text NULL,
  `createdAt` timestamp NOT NULL DEFAULT (now()),
  CONSTRAINT `ruleProposalEvents_id` PRIMARY KEY(`id`),
  CONSTRAINT `ruleProposalEvents_eventRef_unique` UNIQUE(`eventRef`)
);
--> statement-breakpoint
CREATE INDEX `ruleProposalEvents_proposal_idx` ON `ruleProposalEvents` (`proposalId`);
--> statement-breakpoint
CREATE TRIGGER `ruleProposalEvents_append_only`
BEFORE UPDATE ON `ruleProposalEvents`
FOR EACH ROW SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'rule proposal events are append-only';
--> statement-breakpoint
CREATE TRIGGER `ruleProposalEvents_no_delete`
BEFORE DELETE ON `ruleProposalEvents`
FOR EACH ROW SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'rule proposal events are never deleted';
