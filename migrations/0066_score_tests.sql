-- 0066: tests on the whole-class score sheet. A unit is tested any number of times, and each test is
-- either vocabulary or grammar, so a score's identity there becomes (test, student) instead of
-- (class, unit, student).
--
-- Not `unit_tests`: those hold a vocabulary and a grammar score side by side and print on the
-- parents' report, while these are one score each, kept in `score_records`.
CREATE TABLE score_tests (
  id         TEXT PRIMARY KEY,
  tenant_id  TEXT NOT NULL,
  class_id   TEXT NOT NULL REFERENCES classes(id) ON DELETE CASCADE,
  -- CASCADE takes only tests nobody was scored on: score_records.unit_id still RESTRICTs the rest.
  unit_id    TEXT NOT NULL REFERENCES curriculum_units(id) ON DELETE CASCADE,
  -- 'vocab' or 'grammar'. NULL is a test from before there were types, until a teacher picks one.
  kind       TEXT CHECK (kind IN ('vocab', 'grammar')),
  name       TEXT NOT NULL,
  date       TEXT NOT NULL,
  created_at TEXT
);
CREATE INDEX idx_score_tests_class ON score_tests(class_id, unit_id);
CREATE INDEX idx_score_tests_unit ON score_tests(unit_id);
CREATE INDEX idx_score_tests_tenant ON score_tests(tenant_id);

-- SET NULL: deleting a class drops its tests but has always left the students their scores.
ALTER TABLE score_records ADD COLUMN test_id TEXT REFERENCES score_tests(id) ON DELETE SET NULL;
CREATE INDEX idx_score_records_test ON score_records(test_id);

-- What was scored per unit so far becomes one test of that unit, dated by its first score.
INSERT INTO score_tests (id, tenant_id, class_id, unit_id, kind, name, date, created_at)
SELECT 'first-' || class_id || '-' || unit_id, tenant_id, class_id, unit_id, NULL, 'Test 1',
       MIN(date), MIN(date)
FROM score_records
WHERE unit_id IS NOT NULL AND class_id IS NOT NULL
GROUP BY tenant_id, class_id, unit_id;
UPDATE score_records SET test_id = 'first-' || class_id || '-' || unit_id
WHERE unit_id IS NOT NULL AND class_id IS NOT NULL;
