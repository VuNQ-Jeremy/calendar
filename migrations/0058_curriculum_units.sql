-- Units become rows of their own, and a class can say which books it uses.
--
-- Until now a unit existed only as a vocabulary deck carrying (curriculum_id, unit_no). That could
-- not express a grammar-only unit, let two decks both claim to be Unit 5 of one book, and gave
-- per-unit test scores nothing to point at. The hierarchy is now:
--
--   grade 1─n book (vocab_curricula) 1─n unit (curriculum_units) 1─n deck (flashcard_topics.unit_id)
--   class n─n book (class_curricula)
--
-- Decks keep their ids, so games, homework, garden, mastery and the mobile bundle are untouched.
--
-- Two-tier like the book above it: tenant_id NULL is a platform-library unit, anything else is one
-- school's own unit, which may sit inside a shared book.
CREATE TABLE curriculum_units (
  id            TEXT PRIMARY KEY,
  tenant_id     TEXT,
  curriculum_id TEXT NOT NULL REFERENCES vocab_curricula(id) ON DELETE CASCADE,
  unit_no       INTEGER NOT NULL,
  name          TEXT NOT NULL,
  created_at    TEXT
);
-- COALESCE because SQLite treats NULLs as distinct, which would let the library hold two Unit 5s.
CREATE UNIQUE INDEX uq_curriculum_units_no
  ON curriculum_units(curriculum_id, COALESCE(tenant_id, ''), unit_no);
CREATE INDEX idx_curriculum_units_tenant ON curriculum_units(tenant_id);

ALTER TABLE flashcard_topics ADD COLUMN unit_id TEXT REFERENCES curriculum_units(id) ON DELETE SET NULL;
CREATE INDEX idx_flashcard_topics_unit ON flashcard_topics(unit_id);

-- A deck filed in a book without a number gets the next free one, so none falls out of its book.
UPDATE flashcard_topics SET unit_no = n.unit_no
FROM (
  SELECT t.id AS id,
         (SELECT COALESCE(MAX(x.unit_no), 0) FROM flashcard_topics x WHERE x.curriculum_id = t.curriculum_id)
           + ROW_NUMBER() OVER (PARTITION BY t.curriculum_id ORDER BY t.created_at, t.id) AS unit_no
  FROM flashcard_topics t
  WHERE t.curriculum_id IS NOT NULL AND t.unit_no IS NULL
) AS n
WHERE flashcard_topics.id = n.id;

-- Library units first, so a school deck with the same number joins the shared unit below instead of
-- creating a second one.
INSERT INTO curriculum_units (id, tenant_id, curriculum_id, unit_no, name, created_at)
SELECT lower(hex(randomblob(16))), NULL, curriculum_id, unit_no, MIN(name), MIN(created_at)
FROM flashcard_topics
WHERE curriculum_id IS NOT NULL AND tenant_id IS NULL
GROUP BY curriculum_id, unit_no;

INSERT INTO curriculum_units (id, tenant_id, curriculum_id, unit_no, name, created_at)
SELECT lower(hex(randomblob(16))), t.tenant_id, t.curriculum_id, t.unit_no, MIN(t.name), MIN(t.created_at)
FROM flashcard_topics t
WHERE t.curriculum_id IS NOT NULL AND t.tenant_id IS NOT NULL
  AND NOT EXISTS (
    SELECT 1 FROM curriculum_units u
    WHERE u.curriculum_id = t.curriculum_id AND u.unit_no = t.unit_no AND u.tenant_id IS NULL
  )
GROUP BY t.tenant_id, t.curriculum_id, t.unit_no;

UPDATE flashcard_topics SET unit_id = (
  SELECT u.id FROM curriculum_units u
  WHERE u.curriculum_id = flashcard_topics.curriculum_id
    AND u.unit_no = flashcard_topics.unit_no
    AND (u.tenant_id IS NULL OR u.tenant_id = flashcard_topics.tenant_id)
  LIMIT 1
)
WHERE curriculum_id IS NOT NULL;

-- Which books a class is taught from. Starts empty: nothing recorded it before.
CREATE TABLE class_curricula (
  tenant_id     TEXT NOT NULL,
  class_id      TEXT NOT NULL REFERENCES classes(id) ON DELETE CASCADE,
  curriculum_id TEXT NOT NULL REFERENCES vocab_curricula(id) ON DELETE CASCADE,
  PRIMARY KEY (class_id, curriculum_id)
);
CREATE INDEX idx_class_curricula_curriculum ON class_curricula(curriculum_id);
CREATE INDEX idx_class_curricula_tenant ON class_curricula(tenant_id);
