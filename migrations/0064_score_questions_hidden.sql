-- 0064: two additions to the whole-class score sheet on Assessments.
--
-- How many questions a 0-10 score was out of, e.g. an 8 on a 20-question test. NULL is "not
-- recorded", which is every score before this. The score itself never depends on it.
ALTER TABLE score_records ADD COLUMN question_count INTEGER;

-- Students a school has hidden from a class's score sheet. Only the sheet reads it: a hidden student
-- stays in the class and keeps every score. A table of its own, not a flag on class_students, whose
-- rows are deleted and re-inserted each time the class is edited.
CREATE TABLE score_hidden_students (
  tenant_id  TEXT NOT NULL,
  class_id   TEXT NOT NULL REFERENCES classes(id) ON DELETE CASCADE,
  student_id TEXT NOT NULL REFERENCES students(id) ON DELETE CASCADE,
  PRIMARY KEY (class_id, student_id)
);
CREATE INDEX idx_score_hidden_students_tenant ON score_hidden_students(tenant_id);
CREATE INDEX idx_score_hidden_students_student ON score_hidden_students(student_id);
