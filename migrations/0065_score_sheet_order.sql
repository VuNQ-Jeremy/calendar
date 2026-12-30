-- 0065: the order a school has put a class's students in on the whole-class score sheet.
--
-- One row per class holding the whole order as a JSON array of student ids, so a move is a single
-- write that either lands or does not. The ids are a preference, not a relation: one that has left
-- the class is ignored, and a student missing from the array goes at the end. A class with no row
-- uses the usual order.
CREATE TABLE score_sheet_orders (
  class_id    TEXT PRIMARY KEY REFERENCES classes(id) ON DELETE CASCADE,
  tenant_id   TEXT NOT NULL,
  student_ids TEXT NOT NULL
);
CREATE INDEX idx_score_sheet_orders_tenant ON score_sheet_orders(tenant_id);
