-- 0245 — Sign & Attest, SA3: signable-field layouts on a template revision.
--
-- Slot: the first number no branch held at the 2026-10-04 scan of every remote branch
-- (0242–0243 fleet-equipment-portfolio, 0244 document-control-g-disposal; main's head is 0241).
-- docs/architecture/MIGRATION_COLLISION_REGISTER.md records the claim.
--
-- docs/sign-attest/SIGN_ATTEST_DESIGN.md §3.8. A layout is the fixed set of signable fields for a form
-- family — a JSA's "supervisor signature" and "each attendee initials" — placed once, in page fractions
-- (D-03), and copied into `attestFields` (with `layoutRef` set) every time a document is opened from it.
-- `templateRevisionRef` is Document Control's template revision reference, held as a STRING with no
-- foreign key: Document Control's template revisions (DC1/DC2) are not on main, and the design keys the
-- layout this way precisely so this checkpoint does not wait for them.
--
-- A released layout is immutable (0246); a change is a new version. Documents already opened from an
-- older version keep the fields they were opened with — they hold copies, never references to edit.

CREATE TABLE `attestFieldLayouts` (
	`id` int AUTO_INCREMENT NOT NULL,
	`layoutRef` varchar(64) NOT NULL,
	`orgRef` varchar(64),
	`orgScopeKey` varchar(64) NOT NULL,
	`templateRevisionRef` varchar(64) NOT NULL,
	`layoutVersion` int NOT NULL,
	`name` varchar(200) NOT NULL,
	`status` enum('draft','released','retired') NOT NULL DEFAULT 'draft',
	`pageCount` int NOT NULL,
	`fieldsJson` text NOT NULL,
	`fieldsHash` varchar(64) NOT NULL,
	`supersedesLayoutId` int,
	`createdByUserId` int NOT NULL,
	`releasedByUserId` int,
	`releasedAt` timestamp NULL,
	`retiredByUserId` int,
	`retiredAt` timestamp NULL,
	`retireReason` varchar(500),
	`createdAt` timestamp NOT NULL DEFAULT (now()),
	`updatedAt` timestamp NOT NULL DEFAULT (now()),
	CONSTRAINT `attestFieldLayouts_id` PRIMARY KEY(`id`),
	CONSTRAINT `attestFieldLayouts_layoutRef_unique` UNIQUE(`layoutRef`),
	CONSTRAINT `attestFieldLayouts_template_version_uq` UNIQUE(`orgScopeKey`,`templateRevisionRef`,`layoutVersion`)
);
--> statement-breakpoint
CREATE INDEX `attestFieldLayouts_template_idx` ON `attestFieldLayouts` (`orgScopeKey`,`templateRevisionRef`,`status`);
