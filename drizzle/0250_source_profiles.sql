-- 0250 — Integration Checkpoint 2: the client → site → tank/source profile.
-- Design and operating notes: docs/register/OPERATIONS_INTEGRATION_TRACK.md (Checkpoint 2).
--
-- Numbered 0250. Drafted as 0247 against main `74bd88d` (head 0245); before it merged, main took 0247 (billing)
-- and open branches held 0248 (axle-rule-entry-t3) and 0249 (leaseos-platform-architecture), so on merging main
-- `92890fd` it moved, unchanged apart from this header, to 0250–0251: the first contiguous slots free on main and
-- on all 318 remote refs. docs/architecture/MIGRATION_COLLISION_REGISTER.md carries the claim.
--
-- EXTENDS, DOES NOT DUPLICATE.
--   customerAccounts (0046/0217) stays the one record of a customer, and its book (financialEntityId) stays
--     the tenant boundary: a profile copies the account's book and is read under the same money scope.
--   locationIdentities (0004/0058) and facilities (0003/0139) stay the one record of a site; a profile names
--     exactly one of them. Neither gains a column.
--   evidenceRecords (0001/0019) stays the one store of a document's bytes, sealed and versioned there. A
--     fact names the evidence record it was read from; nothing here stores a file, a URL or a storage key.
--   wasteStreamVocabulary (0139) stays the one list of waste-stream codes; a waste-stream fact carries one.
--
-- WHAT A FACT IS. One row per thing somebody said about a source, never edited: who said it (the client, a
-- machine reading a document, or a member of staff), what document backs it and where in it, its revision,
-- effective and expiry dates, and — later, once — whether a second person verified or rejected it. A new
-- statement about the same thing is a new row; a correction names the claim it replaces; a verified fact is
-- replaced only by verifying another. Superseded rows stay, so every version is kept.
--
-- WHAT IT REFUSES, here in the database as well as in the service:
--   a machine-extracted value with no document, no extractor and no confidence (a suggestion that cannot be
--     traced is not admitted at all);
--   an SDS fact with no SDS document behind it;
--   a verified UN number, class, packing group, shipping name, TDG status or SDS with no document behind it;
--   a review by the person who recorded the fact.
-- Placards and disposal authorizations are not facts here at all: LeaseOS does not determine them.
--
-- ADDITIVE. Two new tables; no existing row or column changes. No foreign keys (the 0226/0227 convention);
-- explicit indexes, each named for the lookup it serves. The guards that keep a fact from being rewritten or
-- deleted are trigger DDL, in 0251 on their own.

CREATE TABLE `sourceProfiles` (
  `id` int AUTO_INCREMENT NOT NULL,
  `profileRef` varchar(40) NOT NULL,
  -- The customer account's book, copied when the profile is created: the scope a reader is checked against.
  `financialEntityId` int NOT NULL,
  `customerAccountId` int NOT NULL,
  -- The site: a lease/well location identity or a facility, exactly one (the CHECK below).
  `locationIdentityId` int NULL,
  `facilityId` int NULL,
  `sourceKind` enum('tank','container','vessel','pit','sump','other') NOT NULL,
  `label` varchar(160) NOT NULL,
  -- The client's own name or number for it (the tank number painted on the side).
  `clientIdentifier` varchar(80) NULL,
  `createdByUserId` int NOT NULL,
  `createdAt` timestamp NOT NULL DEFAULT (now()),
  CONSTRAINT `sourceProfiles_id` PRIMARY KEY(`id`),
  CONSTRAINT `sourceProfiles_ref_unique` UNIQUE(`profileRef`),
  CONSTRAINT `sourceProfiles_one_site_chk` CHECK ((`locationIdentityId` IS NULL) <> (`facilityId` IS NULL))
);
--> statement-breakpoint
CREATE INDEX `sourceProfiles_customer_idx` ON `sourceProfiles` (`financialEntityId`, `customerAccountId`);
--> statement-breakpoint
CREATE INDEX `sourceProfiles_location_idx` ON `sourceProfiles` (`locationIdentityId`);
--> statement-breakpoint
CREATE INDEX `sourceProfiles_facility_idx` ON `sourceProfiles` (`facilityId`);
--> statement-breakpoint

CREATE TABLE `sourceProfileFacts` (
  `id` int AUTO_INCREMENT NOT NULL,
  `factRef` varchar(40) NOT NULL,
  `sourceProfileId` int NOT NULL,
  `factKey` enum('material_name','waste_stream_code','sds_document','tdg_status','un_number','proper_shipping_name','dg_class','packing_group') NOT NULL,
  -- The value as normalized by the service (UN numbers as UN####, packing groups as I/II/III).
  `value` varchar(255) NOT NULL,
  -- Who asserted it. A machine-extracted value is a suggestion until a person verifies it.
  `sourceKind` enum('client_supplied','machine_extracted','staff_recorded') NOT NULL,
  -- Who at the client supplied it: a contact on the account, or a name when there is no contact record.
  `suppliedByContactId` int NULL,
  `suppliedByName` varchar(160) NULL,
  -- What read it, when a machine did: the extractor and how sure it said it was.
  `extractorRef` varchar(120) NULL,
  `confidence` enum('low','medium','high') NULL,
  -- The document behind it, and where in that document (the hazard/classification source).
  `evidenceRecordId` int NULL,
  `evidenceSection` varchar(160) NULL,
  -- The document's revision as printed, and its dates.
  `revisionLabel` varchar(80) NULL,
  `revisionDate` date NULL,
  `effectiveFrom` date NULL,
  `expiresOn` date NULL,
  `recordedByUserId` int NOT NULL,
  `recordedAt` timestamp NOT NULL DEFAULT (now()),
  -- Set once, by a second person.
  `verificationStatus` enum('unverified','verified','rejected') NOT NULL DEFAULT 'unverified',
  `reviewedByUserId` int NULL,
  `reviewedAt` timestamp NULL,
  `reviewNote` varchar(500) NULL,
  -- The open claim this one corrects; that claim stays open until this one is verified, and is superseded then.
  `supersedesFactId` int NULL,
  -- Set once, when a later fact replaces this one.
  `supersededByFactId` int NULL,
  `supersededAt` timestamp NULL,
  CONSTRAINT `sourceProfileFacts_id` PRIMARY KEY(`id`),
  CONSTRAINT `sourceProfileFacts_ref_unique` UNIQUE(`factRef`),
  CONSTRAINT `sourceProfileFacts_machine_traceable_chk` CHECK (`sourceKind` <> 'machine_extracted' OR (`evidenceRecordId` IS NOT NULL AND `extractorRef` IS NOT NULL AND `confidence` IS NOT NULL)),
  CONSTRAINT `sourceProfileFacts_client_named_chk` CHECK (`sourceKind` <> 'client_supplied' OR `suppliedByContactId` IS NOT NULL OR `suppliedByName` IS NOT NULL),
  CONSTRAINT `sourceProfileFacts_sds_document_chk` CHECK (`factKey` <> 'sds_document' OR `evidenceRecordId` IS NOT NULL),
  CONSTRAINT `sourceProfileFacts_regulatory_verified_chk` CHECK (`verificationStatus` <> 'verified' OR `factKey` NOT IN ('sds_document','tdg_status','un_number','proper_shipping_name','dg_class','packing_group') OR `evidenceRecordId` IS NOT NULL),
  CONSTRAINT `sourceProfileFacts_reviewed_chk` CHECK (`verificationStatus` = 'unverified' OR (`reviewedByUserId` IS NOT NULL AND `reviewedAt` IS NOT NULL AND `reviewNote` IS NOT NULL)),
  CONSTRAINT `sourceProfileFacts_second_person_chk` CHECK (`reviewedByUserId` IS NULL OR `reviewedByUserId` <> `recordedByUserId`),
  CONSTRAINT `sourceProfileFacts_superseded_chk` CHECK ((`supersededByFactId` IS NULL) = (`supersededAt` IS NULL)),
  CONSTRAINT `sourceProfileFacts_dates_chk` CHECK (`expiresOn` IS NULL OR `effectiveFrom` IS NULL OR `expiresOn` >= `effectiveFrom`)
);
--> statement-breakpoint
CREATE INDEX `sourceProfileFacts_profile_idx` ON `sourceProfileFacts` (`sourceProfileId`, `factKey`, `id`);
--> statement-breakpoint
CREATE INDEX `sourceProfileFacts_evidence_idx` ON `sourceProfileFacts` (`evidenceRecordId`);
