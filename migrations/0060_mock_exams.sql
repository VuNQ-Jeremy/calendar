-- Mock exams (thi thử): one total score per student per exam, and a comment written for that exam.
-- Each exam has its own report, separate from the monthly one, made whenever there is an exam.
CREATE TABLE mock_exams (
  id         TEXT PRIMARY KEY,
  tenant_id  TEXT NOT NULL,
  class_id   TEXT NOT NULL REFERENCES classes(id) ON DELETE CASCADE,
  name       TEXT NOT NULL,
  date       TEXT NOT NULL,
  created_at TEXT
);
CREATE INDEX idx_mock_exams_class ON mock_exams(class_id, date);
CREATE INDEX idx_mock_exams_tenant ON mock_exams(tenant_id);

-- score NULL means the student did not sit it, never zero. A row with neither a score nor a comment
-- is not stored.
CREATE TABLE mock_exam_results (
  tenant_id  TEXT NOT NULL,
  exam_id    TEXT NOT NULL REFERENCES mock_exams(id) ON DELETE CASCADE,
  student_id TEXT NOT NULL REFERENCES students(id) ON DELETE CASCADE,
  score      REAL,
  comment    TEXT,
  PRIMARY KEY (exam_id, student_id)
);
CREATE INDEX idx_mock_exam_results_student ON mock_exam_results(student_id);
CREATE INDEX idx_mock_exam_results_tenant ON mock_exam_results(tenant_id);
