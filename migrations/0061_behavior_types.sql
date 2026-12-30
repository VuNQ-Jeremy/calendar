-- 0061: behavior types become a managed list per school, with ranking points per type.
--
-- `key` is what behavior_records.type stores. Built-in types keep their old slugs, so no record is
-- rewritten. `name` is NULL until an admin renames a built-in: the UI then shows the translated
-- default. No FK from records to types; server/services/behavior-types.ts enforces the link.
CREATE TABLE behavior_types (
  id          TEXT PRIMARY KEY,
  tenant_id   TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  key         TEXT NOT NULL,
  name        TEXT,
  points      REAL NOT NULL,
  color       TEXT NOT NULL,
  active      INTEGER NOT NULL DEFAULT 1,
  sort_order  INTEGER NOT NULL DEFAULT 0,
  UNIQUE (tenant_id, key),
  UNIQUE (tenant_id, name)
);

-- json_each rather than UNION ALL: D1 caps the number of terms in a compound SELECT.
INSERT INTO behavior_types (id, tenant_id, key, name, points, color, active, sort_order)
SELECT lower(hex(randomblob(16))), t.id,
       json_extract(j.value, '$[0]'), NULL, json_extract(j.value, '$[1]'),
       json_extract(j.value, '$[2]'), 1, j.key + 1
FROM tenants t
CROSS JOIN json_each('[["late",-1,"orange"],["absent",-1,"rose"],["missing_homework",-1,"violet"],["missing_practice",-1,"blue"],["no_review",-1,"orange"],["disruptive",-1,"cocoa"],["praise",0.5,"green"],["other",-1,"blue"]]') j;

-- The points a record was logged with, so a later change to the type leaves history alone.
-- Nullable: the code deployed before 0062 does not write it.
ALTER TABLE behavior_records ADD COLUMN points REAL;
UPDATE behavior_records SET points = CASE type WHEN 'praise' THEN 0.5 ELSE -1 END;
