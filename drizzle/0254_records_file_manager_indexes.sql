-- 0254 — Records & File Manager: the indexes its paged list reads through.
--
-- Slot: the first free on main (head 0253) and on all 163 remote branches at the 2026-10-08 scan; the highest
-- held anywhere was main's own 0253. Indexes only: no table, no column, no data change, no engine.
--
-- Why. `records.files.list` pages by keyset, newest first: `ORDER BY createdAt DESC, id DESC` with
-- `(createdAt, id) < cursor`. Without an index on that order MariaDB 10.11 scans and sorts the whole of
-- `evidenceRecords` for every page (measured: ~328 ms per first page at 100,000 records; ~2 ms with it).
-- Every page also decides signing visibility by linkage (`recordsService.signingSets`): is this record a
-- mark's stroke data, a mark's rendered image, or an attest artifact (receipt, finalized PDF, page render)?
-- Those are `IN (SELECT …)` probes on columns that had no index, so each was a full scan of `attestMarks` or
-- `attestArtifacts`, materialized per query.
--
-- Additive and non-unique: nothing an existing row could violate, so it cannot fail on populated data, and
-- no read result changes — only how rows are found. InnoDB builds them online (ALGORITHM=INPLACE, LOCK=NONE).
CREATE INDEX `evidenceRecords_created_id_idx` ON `evidenceRecords` (`createdAt`,`id`);
--> statement-breakpoint
CREATE INDEX `attestMarks_stroke_evidence_idx` ON `attestMarks` (`strokeEvidenceRecordId`);
--> statement-breakpoint
CREATE INDEX `attestMarks_rendered_evidence_idx` ON `attestMarks` (`renderedEvidenceRecordId`);
--> statement-breakpoint
CREATE INDEX `attestArtifacts_evidence_kind_idx` ON `attestArtifacts` (`evidenceRecordId`,`kind`);
