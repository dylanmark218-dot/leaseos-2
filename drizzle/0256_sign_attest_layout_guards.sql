-- 0256 — Sign & Attest, SA3: what "released" and "finalized artifact" mean to the database.
-- Compound bodies: this file contains trigger DDL and nothing else (apply-migrations.sh wraps a file
-- whose lines include a bare BEGIN in a DELIMITER block).
--
-- Slot: follows 0255 (built as 0245/0246, moved when main and open branches took 0245–0254) (docs/architecture/MIGRATION_COLLISION_REGISTER.md).
--
-- A released layout is the field set every document opened from it was copied from; editing it would
-- make the record of what was presented for signing disagree with itself. It may only be retired. An
-- artifact is the bytes a finalized revision was certified as; its identity and content never change
-- and the row is never deleted. It may learn, once, where it was filed (an evidence record, a register
-- row) — a pointer added later, never one moved.

CREATE TRIGGER `attestFieldLayouts_released_guard`
BEFORE UPDATE ON `attestFieldLayouts`
FOR EACH ROW
BEGIN
  IF OLD.`status` <> 'draft' AND (
       NOT (NEW.`fieldsJson` <=> OLD.`fieldsJson`) OR NOT (NEW.`fieldsHash` <=> OLD.`fieldsHash`)
    OR NOT (NEW.`templateRevisionRef` <=> OLD.`templateRevisionRef`) OR NOT (NEW.`layoutVersion` <=> OLD.`layoutVersion`)
    OR NOT (NEW.`layoutRef` <=> OLD.`layoutRef`) OR NOT (NEW.`orgRef` <=> OLD.`orgRef`) OR NOT (NEW.`orgScopeKey` <=> OLD.`orgScopeKey`)
    OR NOT (NEW.`name` <=> OLD.`name`) OR NOT (NEW.`pageCount` <=> OLD.`pageCount`) OR NOT (NEW.`supersedesLayoutId` <=> OLD.`supersedesLayoutId`)
    OR NOT (NEW.`createdByUserId` <=> OLD.`createdByUserId`) OR NOT (NEW.`releasedByUserId` <=> OLD.`releasedByUserId`) OR NOT (NEW.`releasedAt` <=> OLD.`releasedAt`)
    OR (OLD.`status` = 'released' AND NEW.`status` NOT IN ('released', 'retired'))
    OR (OLD.`status` = 'retired' AND NEW.`status` <> 'retired')
    OR (OLD.`status` = 'retired' AND (NOT (NEW.`retiredAt` <=> OLD.`retiredAt`) OR NOT (NEW.`retiredByUserId` <=> OLD.`retiredByUserId`) OR NOT (NEW.`retireReason` <=> OLD.`retireReason`)))
  ) THEN
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'A released Sign & Attest layout is immutable; publish a new version';
  END IF;
END;
--> statement-breakpoint
CREATE TRIGGER `attestFieldLayouts_no_delete`
BEFORE DELETE ON `attestFieldLayouts`
FOR EACH ROW
BEGIN
  IF OLD.`status` <> 'draft' THEN
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'A released or retired Sign & Attest layout is never deleted';
  END IF;
END;
--> statement-breakpoint
CREATE TRIGGER `attestArtifacts_no_rewrite`
BEFORE UPDATE ON `attestArtifacts`
FOR EACH ROW
BEGIN
  IF NOT (NEW.`artifactRef` <=> OLD.`artifactRef`) OR NOT (NEW.`revisionId` <=> OLD.`revisionId`) OR NOT (NEW.`orgRef` <=> OLD.`orgRef`)
    OR NOT (NEW.`kind` <=> OLD.`kind`) OR NOT (NEW.`storageKey` <=> OLD.`storageKey`) OR NOT (NEW.`manifestJson` <=> OLD.`manifestJson`)
    OR NOT (NEW.`mimeType` <=> OLD.`mimeType`) OR NOT (NEW.`byteLength` <=> OLD.`byteLength`) OR NOT (NEW.`contentHash` <=> OLD.`contentHash`)
    OR NOT (NEW.`sourceRevisionHash` <=> OLD.`sourceRevisionHash`) OR NOT (NEW.`eventChainHead` <=> OLD.`eventChainHead`)
    OR NOT (NEW.`rendererKey` <=> OLD.`rendererKey`) OR NOT (NEW.`rendererVersion` <=> OLD.`rendererVersion`)
    OR NOT (NEW.`generatedByUserId` <=> OLD.`generatedByUserId`) OR NOT (NEW.`generatedAt` <=> OLD.`generatedAt`)
    OR (OLD.`evidenceRecordId` IS NOT NULL AND NOT (NEW.`evidenceRecordId` <=> OLD.`evidenceRecordId`))
    OR (OLD.`registerDocumentId` IS NOT NULL AND NOT (NEW.`registerDocumentId` <=> OLD.`registerDocumentId`))
  THEN
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'A Sign & Attest artifact is never rewritten; only a filing pointer may be added once';
  END IF;
END;
--> statement-breakpoint
CREATE TRIGGER `attestArtifacts_no_delete`
BEFORE DELETE ON `attestArtifacts`
FOR EACH ROW
BEGIN
  SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'Sign & Attest artifacts are never deleted';
END;
