-- 0193 — Marketplace checkpoint 6 (P10.6): the private client ↔ bidder conversation, on the board.
--
-- No second messaging engine. A message channel gains a COUNTERPARTY organization: a channel of
-- type `marketplace` is owned by the client organization (tenantId) and opened to exactly one
-- other organization (counterpartyOrgRef), and the board's one access rule admits a member of
-- either and nobody else. `marketplaceRef` ties the channel to the posting it belongs to; one
-- channel per (posting, counterparty) is a unique index, so opening it twice finds it once.
--
-- The marketplace mints and lists these channels; reading, posting, receipts, history, edits and
-- withdrawals stay on the board's own procedures.
ALTER TABLE `messageChannels` MODIFY COLUMN `type` enum('announcement','dispatch','safety','maintenance','field_operations','road_conditions','training','general','job','client','private','emergency','marketplace') NOT NULL;
--> statement-breakpoint
ALTER TABLE `messageChannels` ADD COLUMN `counterpartyOrgRef` varchar(40) NULL AFTER `clientRef`;
--> statement-breakpoint
ALTER TABLE `messageChannels` ADD COLUMN `marketplaceRef` varchar(64) NULL AFTER `counterpartyOrgRef`;
--> statement-breakpoint
CREATE UNIQUE INDEX `messageChannels_marketplace_counterparty_unique` ON `messageChannels` (`marketplaceRef`, `counterpartyOrgRef`);
--> statement-breakpoint
CREATE INDEX `messageChannels_counterparty_idx` ON `messageChannels` (`counterpartyOrgRef`, `archived`);
