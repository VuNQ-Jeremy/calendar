-- Scores by unit, for the monthly report: a class sits several tests inside a unit, and each test
-- gives every student a vocabulary score and a grammar score.
--
-- Separate from `score_records` on purpose. That table is one number per row with a free assessment
-- type, and it feeds the rankings page; a unit test is a pair of numbers that belongs to a unit.
CREATE TABLE unit_tests (
  id         TEXT PRIMARY KEY,
  tenant_id  TEXT NOT NULL,
  class_id   TEXT NOT NULL REFERENCES classes(id) ON DELETE CASCADE,
  -- RESTRICT: deleting a unit (or its book, which cascades to units) must not take scores with it.
  -- The service refuses first with a readable message; this is the backstop.
  unit_id    TEXT NOT NULL REFERENCES curriculum_units(id) ON DELETE RESTRICT,
  name       TEXT NOT NULL,
  date       TEXT NOT NULL,
  created_at TEXT
);
CREATE INDEX idx_unit_tests_class ON unit_tests(class_id, unit_id);
CREATE INDEX idx_unit_tests_unit ON unit_tests(unit_id);
CREATE INDEX idx_unit_tests_tenant_date ON unit_tests(tenant_id, date);

-- NULL means "not scored" and is left out of every average; it is never a zero. A row with both
-- halves NULL is not stored.
CREATE TABLE unit_test_scores (
  tenant_id  TEXT NOT NULL,
  test_id    TEXT NOT NULL REFERENCES unit_tests(id) ON DELETE CASCADE,
  student_id TEXT NOT NULL REFERENCES students(id) ON DELETE CASCADE,
  vocab      REAL,
  grammar    REAL,
  PRIMARY KEY (test_id, student_id)
);
CREATE INDEX idx_unit_test_scores_student ON unit_test_scores(student_id);
CREATE INDEX idx_unit_test_scores_tenant ON unit_test_scores(tenant_id);
