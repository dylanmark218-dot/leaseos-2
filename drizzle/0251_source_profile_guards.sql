-- Compound bodies: this file contains trigger DDL and nothing else.
--
-- 0251 — what a source profile records cannot be rewritten, by the application or by hand (the 0130 / 0222
-- convention: the database refuses it even when the write arrives around the service).
--
-- sourceProfiles: never deleted; the customer, the book, the site and the kind of source a profile was
-- created for never change (its label and the client's identifier for it may).
-- sourceProfileFacts: never deleted. What was said, by whom, from which document, is never edited. The review
-- is written once, onto an unverified fact that has not been superseded, and then never changes; supersession
-- is written once and then never changes.

CREATE TRIGGER `sourceProfiles_identity_immutable`
BEFORE UPDATE ON `sourceProfiles`
FOR EACH ROW
BEGIN
  IF NOT (NEW.`profileRef` <=> OLD.`profileRef`) OR NOT (NEW.`financialEntityId` <=> OLD.`financialEntityId`) OR NOT (NEW.`customerAccountId` <=> OLD.`customerAccountId`)
    OR NOT (NEW.`locationIdentityId` <=> OLD.`locationIdentityId`) OR NOT (NEW.`facilityId` <=> OLD.`facilityId`) OR NOT (NEW.`sourceKind` <=> OLD.`sourceKind`)
    OR NOT (NEW.`createdByUserId` <=> OLD.`createdByUserId`) OR NOT (NEW.`createdAt` <=> OLD.`createdAt`) THEN
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'a source profile keeps the customer, site and kind it was created for';
  END IF;
END;

CREATE TRIGGER `sourceProfiles_no_delete`
BEFORE DELETE ON `sourceProfiles`
FOR EACH ROW
BEGIN
  SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'a source profile is never deleted';
END;

CREATE TRIGGER `sourceProfileFacts_history`
BEFORE UPDATE ON `sourceProfileFacts`
FOR EACH ROW
BEGIN
  IF NOT (NEW.`factRef` <=> OLD.`factRef`) OR NOT (NEW.`sourceProfileId` <=> OLD.`sourceProfileId`) OR NOT (NEW.`factKey` <=> OLD.`factKey`) OR NOT (NEW.`value` <=> OLD.`value`)
    OR NOT (NEW.`sourceKind` <=> OLD.`sourceKind`) OR NOT (NEW.`suppliedByContactId` <=> OLD.`suppliedByContactId`) OR NOT (NEW.`suppliedByName` <=> OLD.`suppliedByName`)
    OR NOT (NEW.`extractorRef` <=> OLD.`extractorRef`) OR NOT (NEW.`confidence` <=> OLD.`confidence`) OR NOT (NEW.`evidenceRecordId` <=> OLD.`evidenceRecordId`)
    OR NOT (NEW.`evidenceSection` <=> OLD.`evidenceSection`) OR NOT (NEW.`revisionLabel` <=> OLD.`revisionLabel`) OR NOT (NEW.`revisionDate` <=> OLD.`revisionDate`)
    OR NOT (NEW.`effectiveFrom` <=> OLD.`effectiveFrom`) OR NOT (NEW.`expiresOn` <=> OLD.`expiresOn`) OR NOT (NEW.`recordedByUserId` <=> OLD.`recordedByUserId`)
    OR NOT (NEW.`recordedAt` <=> OLD.`recordedAt`) OR NOT (NEW.`supersedesFactId` <=> OLD.`supersedesFactId`) THEN
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'a source profile fact is never rewritten; record a new one';
  END IF;
  IF NOT (NEW.`verificationStatus` <=> OLD.`verificationStatus`) OR NOT (NEW.`reviewedByUserId` <=> OLD.`reviewedByUserId`)
    OR NOT (NEW.`reviewedAt` <=> OLD.`reviewedAt`) OR NOT (NEW.`reviewNote` <=> OLD.`reviewNote`) THEN
    IF OLD.`verificationStatus` <> 'unverified' OR OLD.`supersededAt` IS NOT NULL OR NEW.`verificationStatus` = 'unverified' THEN
      SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'a source profile fact is reviewed once, while it is an open claim';
    END IF;
  END IF;
  IF OLD.`supersededAt` IS NOT NULL AND (NOT (NEW.`supersededAt` <=> OLD.`supersededAt`) OR NOT (NEW.`supersededByFactId` <=> OLD.`supersededByFactId`)) THEN
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'a superseded source profile fact stays superseded';
  END IF;
END;

CREATE TRIGGER `sourceProfileFacts_no_delete`
BEFORE DELETE ON `sourceProfileFacts`
FOR EACH ROW
BEGIN
  SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'a source profile fact is never deleted';
END;
