-- 0062: repeat 0061's seed and backfill for whatever the old code wrote between the two pushes: a
-- school created without behavior types, or a record logged without points. Data only, and safe in
-- either order with the deploy because the code reads a missing value as the built-in default.
INSERT OR IGNORE INTO behavior_types (id, tenant_id, key, name, points, color, active, sort_order)
SELECT lower(hex(randomblob(16))), t.id,
       json_extract(j.value, '$[0]'), NULL, json_extract(j.value, '$[1]'),
       json_extract(j.value, '$[2]'), 1, j.key + 1
FROM tenants t
CROSS JOIN json_each('[["late",-1,"orange"],["absent",-1,"rose"],["missing_homework",-1,"violet"],["missing_practice",-1,"blue"],["no_review",-1,"orange"],["disruptive",-1,"cocoa"],["praise",0.5,"green"],["other",-1,"blue"]]') j;

UPDATE behavior_records
SET points = CASE type WHEN 'praise' THEN 0.5 ELSE -1 END
WHERE points IS NULL;
