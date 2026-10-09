-- 0256 — P10.6: the private client ↔ bidder conversation, carried by the existing message board.
-- Drafted as 0193; main had taken 0193 (mfa_secret_ref), and every slot up to 0255 was held on main or a
-- remote branch at the scan, so it moved to 0256 before any shared environment applied it.
-- The enum keeps every type 0205 added and appends `marketplace`; nothing is removed.
ALTER TABLE `messageChannels` MODIFY COLUMN `type` enum('announcement','dispatch','safety','maintenance','field_operations','road_conditions','training','general','job','client','private','emergency','direct','group','department','unit','shift','marketplace') NOT NULL;
--> statement-breakpoint
ALTER TABLE `messageChannels` ADD COLUMN `counterpartyOrgRef` varchar(40) NULL AFTER `clientRef`;
--> statement-breakpoint
ALTER TABLE `messageChannels` ADD COLUMN `marketplaceRef` varchar(64) NULL AFTER `counterpartyOrgRef`;
--> statement-breakpoint
CREATE UNIQUE INDEX `messageChannels_marketplace_counterparty_unique` ON `messageChannels` (`marketplaceRef`, `counterpartyOrgRef`);
--> statement-breakpoint
CREATE INDEX `messageChannels_counterparty_idx` ON `messageChannels` (`counterpartyOrgRef`, `archived`);
