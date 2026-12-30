# Configurable behavior types: design

**Date:** 2026-12-29 · **Status:** approved 2026-12-30 ·
**Tier:** Native/infra (D1 migration; no native mobile change)

## Problem

The behavior types a teacher picks in "Log behavior" are hardcoded in `shared/schemas.ts` and
`shared/logic/assess.ts`. Adding "Không ôn bài cũ" took a code change and a release. Every negative
type also costs the same 1 point in the rankings. A school admin should manage the list and set
the points for each type.

## Decisions

| # | Question | Decision |
|---|---|---|
| 1 | Who manages the list | School admins, on `/config`. Each school has its own list. |
| 2 | Points | Set per type, −10 to +10 in steps of 0.1. |
| 3 | Violation or praise | The sign decides. Below 0 is a violation, above 0 is praise, 0 is a note. |
| 4 | Changing points later | Old records keep the points they were logged with. |
| 5 | Starting values | `praise` +0.5, every other type −1. Rankings do not move on release. |
| 6 | Deleting | Only a type that no record uses. A used type can be turned off. |
| 7 | Protected types | `late`, `absent` and `missing_practice` cannot be deleted. `missing_practice` cannot be turned off either. |
| 8 | Names | A built-in type shows its Vietnamese/English name until renamed. A renamed or custom type has one name for both languages. |

Added while writing this spec, approved with it:

| # | Question | Decision |
|---|---|---|
| 9 | Color | Each type has one of the six existing colors, chosen in the same form. The chart and chips need one. |
| 10 | Mobile | The phone app uses the list. Editing it is web only. |

## Data

### Migration 0061 (push 1, alone)

The Drizzle schema waits for push 2. Drizzle names every column it reads, so a schema that already
lists `points` would break `/assessments` if the Worker deployed before the migration.

```sql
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
ALTER TABLE behavior_records ADD COLUMN points REAL;
```

- `key` is what `behavior_records.type` stores. Built-in types keep their current slugs, so no
  existing record is rewritten. A custom type gets a UUID as its key. The key never changes.
- `name` is NULL for a built-in type that was never renamed. SQLite allows many NULLs under UNIQUE.
- The migration seeds the 8 built-in types for every existing school, in today's order and colors.
- It backfills `points` on every record: `praise` 0.5, each other built-in type −1.
- No foreign key from records to types. The service enforces the link, and deletion is blocked
  while a record uses the type.

### Migration 0062 (next push, data only)

Between the two pushes the old code still writes records without points, and a new school gets no
types. Migration 0062 repeats the seed with `INSERT OR IGNORE` and the backfill with
`WHERE points IS NULL`. It is safe in either order with the deploy, because the new code reads a
NULL as the built-in default for that key.

### New schools

`seedTenantDefaults` also inserts the 8 built-in types. `DEFAULT_ROW_COUNT` includes them.

## Server

### `server/services/behavior-types.ts`

Follows `assessment-types.ts`: `list`, `create`, `update`, `remove`, `reorder`, all tenant-scoped
and audited as `behavior_type`. Extra rules:

| Case | Result |
|---|---|
| Delete a protected type | refused, `protected` |
| Turn off `missing_practice` | refused, `protected` |
| Delete a type used by any record in the school | refused, `in_use`. The check is part of the DELETE statement, so a record logged at the same moment cannot be orphaned. |
| Name equals another type's name, ignoring case, including untouched built-in names in either language | refused, `duplicate` |
| Blank name on a built-in type | name returns to NULL, so the translated default comes back |
| Blank name on a custom type | refused by validation |

### Records

- `BehaviorRecordInput.type` becomes a non-empty string. The service checks it against the
  school's list. An unknown type is refused with a 400.
- The client never sends points. The service copies the type's current points on create.
- On edit, points are copied again **only when the type actually changes**. The web form resends
  every field, so editing a note must not refresh the points.
- A new record needs an active type. Editing a record may keep a type that was later turned off.
- The nightly practice job writes `missing_practice` with that type's current points.

### Routes

- `/config` gains the intents `create-behavior-type`, `update-behavior-type`,
  `delete-behavior-type` and `reorder-behavior-types`, behind the existing `requireAdmin`. Refusals
  return their own code, not the route's general `duplicate`.
- `GET /api/behavior-types` is new, staff level and read-only. The phone app needs it for teachers.
- The `/assessments`, `/config` and report-card loaders return the list.
- Changes broadcast the existing `config` live domain, which already refreshes `/assessments`.

## Shared logic

- `BEHAVIOR_META` and `BEHAVIOR_TYPES` stay as the built-in defaults: slug, i18n key, color,
  points. `NEGATIVE_TYPES` is removed. Code asks for the sign of the points instead.
- New helper `behaviorView(types, key, t)` returns label and color: custom name, else the translated built-in name, else "Khác".
- `behaviorComponent` takes the records' points, not type names: start at 10, add the points,
  clamp to 0–10, round to 1 decimal.
- Records with 0 points are ignored. A student whose only records are 0-point notes has no
  behavior score, the same as a student with no records.
- Weekly buckets count records with points below 0. Praise counts are records above 0.

The Ý thức mean and the total formula do not change.

## Screens

**`/config`: new section "Loại ghi nhận"**, beside "Loại bài kiểm tra" and with the same row
controls. Each row shows color, name, points and active state. The form has name, points and color.
A protected or used type has no delete button and says why. A hint states that new points apply only
to records logged from now on.

**`/assessments`**

- The type picker lists active types in admin order. A new record starts on the first one.
- If every type is off, Save is disabled and a hint points to Config.
- The incident chart and legend show types that have a violation in the visible window.
- The three fixed tiles (late, absent, missing homework) keep their place and use current names. The
  missing-homework tile disappears if that type was deleted.

**Monthly report**

- `late` and `absent` stay off the slip, as today, because the real attendance roll prints there.
- `incidents` keeps its shape. A new optional `incidentLabels` field carries custom names, so older
  phone apps keep working.
- The praise line counts every record above 0.

**Mobile:** the picker, labels, chart and tiles use the fetched list, with the built-in defaults as
the fallback when the request fails. An app without the update shows custom types as "Khác" and
omits them from its chart. No runtime version bump.

## Tests

| Layer | What |
|---|---|
| `test/rankings.test.ts` | Starting values match today's scores; mixed points; clamp at both ends; 0-point records ignored |
| `test/assess.test.ts` | Buckets by sign; label fallback order |
| `test-worker/` | Every row of the refusal table; points copied on create; kept when a note is edited; refreshed when the type changes; old records unchanged after a points edit; NULL points read as the default; one school cannot read or edit another's types |
| `test-worker/practice.test.js` | The nightly job stores the configured points |
| `test-worker/api-docs.test.js` | The new route is documented |
| `mobile/test/` | The new endpoint and its fallback |
| `e2e/crud-config*.spec.ts` | Create a type with points, log a record with it, see delete blocked, turn it off, clean up |

`shared/walkthrough.ts` gets steps for the new section. `scripts/test-accounts.sql` clears
`behavior_types` and reinserts the 8 built-in rows for the seeded school.

Unit, worker and e2e suites stay manual-only.

## Rollout

1. Push 1: migration 0061 alone. Wait for Actions to succeed, then confirm the migration is applied.
2. Then the code, in small pushes that are each safe to deploy. Migration 0062 goes with the first.
   The admin section goes last, so no custom type exists before every reader understands it.
3. Phones: OTA to `preview`. The publish job needs the `EXPO_TOKEN` secret, or an approved manual
   publish.

**Rolling back the code:** the old code ignores the new table and column. Custom types show as "Khác"
and stop counting in rankings until the code is restored. No data is lost.

## Out of scope

- Editing types in the phone app
- Recalculating old records after a points change
- A different starting score or range (it stays 10, clamped to 0–10)
- Showing points to students or parents
