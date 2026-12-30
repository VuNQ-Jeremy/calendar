-- 0063: which unit a class score belongs to. The whole-class sheet on Assessments picks a unit card
-- instead of a type and a date, so a score's identity there is (class, unit, student).
--
-- NULL is every score recorded before this, and every score added for one student or by a test.
-- RESTRICT, as on unit_tests: deleting a unit or its book must not quietly unfile its scores. The
-- service refuses first with a readable message; this is the backstop.
ALTER TABLE score_records ADD COLUMN unit_id TEXT REFERENCES curriculum_units(id) ON DELETE RESTRICT;
CREATE INDEX idx_score_records_unit ON score_records(unit_id);
