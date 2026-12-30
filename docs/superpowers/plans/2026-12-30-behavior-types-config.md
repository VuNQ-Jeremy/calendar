# Configurable Behavior Types Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** School admins manage the behavior types and the ranking points of each type on `/config`.

**Architecture:** A per-school `behavior_types` table replaces the hardcoded list. `behavior_records.type` keeps storing a stable key, and each record stores the points it was logged with. All maths reads the record's points, never the type name.

**Tech Stack:** React Router 7 on Cloudflare Workers, D1 through Drizzle, Zod 4, Expo/React Native with TanStack Query, Vitest, Playwright.

**Spec:** `docs/superpowers/specs/2026-12-29-behavior-types-config-design.md`

## Global Constraints

- Points: −10 to +10, steps of 0.1. Below 0 is a violation, above 0 is praise, 0 is a note with no ranking effect.
- Starting points: `praise` +0.5, every other built-in type −1.
- `late`, `absent`, `missing_practice` cannot be deleted. `missing_practice` cannot be turned off.
- A type used by any record in the school cannot be deleted.
- The client never sends a record's points. Old records keep the points they were logged with.
- Every query on a tenant table goes through `TenantDb` (`db.own`, `db.insert`, `db.update`, `db.delete`).
- Every user-visible string exists in both `en_strings` and `STRINGS.vi` in `shared/i18n/strings.ts`.
- Mobile consumes the list. Editing it is web only. No `runtimeVersion` bump.
- Commit on `main`, one commit and one push per task, with a changelog entry. Stage files by name.
- **Test suites are owner-triggered.** Steps marked **[owner-run]** need the owner's explicit yes in the executing session. Without it, write the tests, skip the run, and say so in the report.
- Free checks, run before every commit: `npm run typecheck`, `npm run lint`, `npm run check:i18n`, `npx prettier --check --end-of-line auto <changed files>`, `cd mobile && npm run typecheck && npm test`.

## Why this order

Each task is safe to deploy alone, because other sessions also push `main`. Task 1 must be applied in production before Task 2 is pushed. The admin screen comes last, so no custom type can exist before every reader understands it.

## File Structure

| File | Responsibility |
|---|---|
| `migrations/0061_behavior_types.sql` | New. Table, seed, `points` column, backfill |
| `migrations/0062_behavior_types_topup.sql` | New. Repeat seed and backfill for rows written between pushes |
| `shared/logic/assess.ts` | Built-in defaults, points and label helpers, week buckets |
| `server/services/behavior-types.ts` | New. The list: CRUD, refusals, lookup for record writes |
| `server/services/assessments.ts`, `practice.ts` | Copy points onto records |
| `src/config/use-drag-order.ts` | New. Drag-reorder state for one list |
| `src/config/behavior-types-section.tsx` | New. The `/config` section |
| `app/routes/api.behavior-types.tsx` | New. Read-only list for the phone |

If another session has taken 0061 or 0062 by then, use the next free numbers and keep the order.

---

### Task 1: Migration

**Files:**
- Create: `migrations/0061_behavior_types.sql`

**Interfaces:**
- Produces: table `behavior_types(id, tenant_id, key, name, points, color, active, sort_order)` and column `behavior_records.points REAL` (nullable).

Do **not** touch `server/db/schema.ts` here. Drizzle's `select()` names every column, so a schema that already lists `points` would break `/assessments` if the Worker deploys before the migration.

- [ ] **Step 1: Write the migration**

```sql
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
```

- [ ] **Step 2: Apply every migration to an in-memory SQLite (free, about a second)**

Save as `check-migrations.mjs` in the session scratchpad, not in the repo:

```js
import { DatabaseSync } from 'node:sqlite';
import { readFileSync, readdirSync } from 'node:fs';
const dir = process.argv[2];
const db = new DatabaseSync(':memory:');
db.exec('PRAGMA foreign_keys = ON');
for (const f of readdirSync(dir).filter((x) => x.endsWith('.sql')).sort()) {
  if (f.startsWith('0061')) {
    db.exec("INSERT INTO students (id, tenant_id, name) VALUES ('s_chk','tnt_mochi_0001','Check')");
    db.exec(`INSERT INTO behavior_records (id, tenant_id, student_id, date, type)
             VALUES ('b1','tnt_mochi_0001','s_chk','2026-01-01','late'),
                    ('b2','tnt_mochi_0001','s_chk','2026-01-01','praise')`);
  }
  if (f.startsWith('0062')) {
    db.exec("INSERT INTO behavior_records (id, tenant_id, student_id, date, type) VALUES ('b3','tnt_mochi_0001','s_chk','2026-01-01','absent')");
    db.exec("DELETE FROM behavior_types WHERE key = 'other'");
  }
  db.exec(readFileSync(`${dir}/${f}`, 'utf8'));
}
console.table(db.prepare('SELECT tenant_id, key, name, points, color, sort_order FROM behavior_types ORDER BY sort_order').all());
console.table(db.prepare('SELECT id, type, points FROM behavior_records').all());
```

Run: `node <scratchpad>/check-migrations.mjs F:/code/calendar/migrations`
Expected: 8 types with sort order 1–8, `praise` 0.5 and the rest −1. `b1` is −1 and `b2` is 0.5.

- [ ] **Step 3: Commit and push the migration alone**

```bash
node scripts/changelog.mjs "Database groundwork for admin-managed behavior types"
git add migrations/0061_behavior_types.sql CHANGELOG.md
git commit -m "feat(db): behavior_types table and per-record points"
git push origin main
```

- [ ] **Step 4: Confirm production has it before starting Task 2's push**

Run: `gh run list --workflow main.yml --limit 1`, then `npx wrangler d1 migrations list mochi-class --remote`
Expected: the run is `completed success`, and 0061 is not in the pending list. If it is pending, or no `CLOUDFLARE_API_TOKEN` is available, stop and tell the owner.

---

### Task 2: Shared defaults, schema and the types service

**Files:**
- Modify: `shared/logic/assess.ts`, `src/lib/assess.ts`, `shared/schemas.ts`, `server/db/schema.ts`, `server/services/tenant-defaults.ts`, `src/screens-activity.tsx`, `scripts/test-accounts.sql`
- Create: `server/services/behavior-types.ts`, `migrations/0062_behavior_types_topup.sql`
- Test: `test/assess.test.ts`, `test-worker/behavior-types.test.js`

**Interfaces:**
- Produces, from `shared/logic/assess.ts`:
  - `BEHAVIOR_META: Record<BehaviorTypeId, { tk: string; color: string; points: number }>`
  - `PROTECTED_BEHAVIOR_KEYS: readonly string[]`, `ALWAYS_ACTIVE_BEHAVIOR_KEYS: readonly string[]`
  - `interface BehaviorTypeLike { key: string; name: string | null; points: number; color: string; active: boolean }`
  - `DEFAULT_BEHAVIOR_TYPES: BehaviorTypeLike[]`
  - `behaviorPoints(r: { type: string; points?: number | null }): number`
  - `behaviorView(types: BehaviorTypeLike[], key: string, t: (k: string) => string): { label: string; color: string }`
  - `incidentTypeKeys(types: BehaviorTypeLike[], counts: Record<string, number>): string[]`
- Produces, from `server/services/behavior-types.ts`:
  - `type BehaviorTypeRow = BehaviorTypeLike & { id: string; sortOrder: number }`
  - `list(db)`, `listWithUsage(db): Promise<(BehaviorTypeRow & { used: boolean })[]>`
  - `create(db, input)`, `update(db, id, patch)`, `remove(db, id)`, `reorder(db, ids)`
  - `requireActive(db, key): Promise<BehaviorTypeRow>`, `currentPoints(db, key): Promise<number>`
  - Refusals throw `ValidationError` with message `protected | in_use | duplicate | name_required | unknown_type | inactive_type`
- Produces, from `shared/schemas.ts`: `BehaviorTypeInput`, `BehaviorTypeReorder`

- [ ] **Step 1: Write the failing unit tests**

Add these names to the import in `test/assess.test.ts`: `DEFAULT_BEHAVIOR_TYPES`, `behaviorPoints`, `behaviorView`, `incidentTypeKeys`. Append:

```ts
describe('behavior type helpers', () => {
  const t = (k: string) => `<${k}>`;
  const custom = { key: 'k1', name: 'Nói chuyện', points: -2, color: 'rose', active: true };

  it('ships praise at +0.5 and every other built-in at -1', () => {
    for (const ty of DEFAULT_BEHAVIOR_TYPES) expect(ty.points).toBe(ty.key === 'praise' ? 0.5 : -1);
    expect(DEFAULT_BEHAVIOR_TYPES).toHaveLength(8);
  });

  it('reads stored points first, then the built-in default, then zero', () => {
    expect(behaviorPoints({ type: 'late', points: -3 })).toBe(-3);
    expect(behaviorPoints({ type: 'late', points: 0 })).toBe(0);
    expect(behaviorPoints({ type: 'late', points: null })).toBe(-1);
    expect(behaviorPoints({ type: 'praise' })).toBe(0.5);
    expect(behaviorPoints({ type: 'gone' })).toBe(0);
  });

  it('labels by custom name, then translation, then "other"', () => {
    const renamed = { ...DEFAULT_BEHAVIOR_TYPES[0], name: 'Trễ' };
    expect(behaviorView([custom], 'k1', t)).toEqual({ label: 'Nói chuyện', color: 'rose' });
    expect(behaviorView([renamed], 'late', t).label).toBe('Trễ');
    expect(behaviorView([], 'late', t)).toEqual({ label: '<bh_late>', color: 'orange' });
    expect(behaviorView([], 'gone', t).label).toBe('<bh_other>');
  });

  it('orders incident keys by the admin list, with unlisted ones last', () => {
    const types = [custom, ...DEFAULT_BEHAVIOR_TYPES];
    expect(incidentTypeKeys(types, { late: 1, gone: 2, k1: 1, absent: 0 })).toEqual([
      'k1',
      'late',
      'gone',
    ]);
  });
});
```

- [ ] **Step 2: [owner-run] See them fail**

Run: `npx vitest run test/assess.test.ts`
Expected: FAIL, the new helpers are not exported.

- [ ] **Step 3: Implement the shared helpers**

In `shared/logic/assess.ts`, replace `BEHAVIOR_META` (keep `BEHAVIOR_TYPES` and `NEGATIVE_TYPES` for now) and add the rest below it:

```ts
/**
 * Built-in defaults: tk = i18n key; color = a ColorId understood by `colorOf()` (web) and
 * `theme.category` (mobile); points = the starting ranking points. Each school's real list lives in
 * `behavior_types`; this is its seed and the fallback when a row or a request is missing.
 */
export const BEHAVIOR_META: Record<
  BehaviorTypeId,
  { tk: string; color: string; points: number }
> = {
  late: { tk: 'bh_late', color: 'orange', points: -1 },
  absent: { tk: 'bh_absent', color: 'rose', points: -1 },
  missing_homework: { tk: 'bh_missing_homework', color: 'violet', points: -1 },
  // Written only by the nightly practice finalize job (server/services/practice.ts).
  missing_practice: { tk: 'bh_missing_practice', color: 'blue', points: -1 },
  no_review: { tk: 'bh_no_review', color: 'orange', points: -1 },
  disruptive: { tk: 'bh_disruptive', color: 'cocoa', points: -1 },
  praise: { tk: 'bh_praise', color: 'green', points: 0.5 },
  other: { tk: 'bh_other', color: 'blue', points: -1 },
};

/** Not deletable: the report slip and the practice job refer to these by key. */
export const PROTECTED_BEHAVIOR_KEYS: readonly string[] = ['late', 'absent', 'missing_practice'];
/** Not even deactivatable: the practice job writes it every night. */
export const ALWAYS_ACTIVE_BEHAVIOR_KEYS: readonly string[] = ['missing_practice'];

/** One row of a school's list, as much of it as any screen reads. */
export interface BehaviorTypeLike {
  /** What `behavior_records.type` stores. A slug for built-ins, a UUID for custom types. */
  key: string;
  /** Null for a built-in nobody renamed: show the translated default. */
  name: string | null;
  points: number;
  color: string;
  active: boolean;
}

export const DEFAULT_BEHAVIOR_TYPES: BehaviorTypeLike[] = BEHAVIOR_TYPES.map((key) => ({
  key,
  name: null,
  points: BEHAVIOR_META[key].points,
  color: BEHAVIOR_META[key].color,
  active: true,
}));

const builtIn = (key: string) =>
  Object.hasOwn(BEHAVIOR_META, key) ? BEHAVIOR_META[key as BehaviorTypeId] : undefined;

/**
 * The points a record counts for. The sign is the classification: below 0 a violation, above 0
 * praise, 0 a note. Rows written before migration 0061 landed, and rows in a phone's old cache,
 * carry none and read as the built-in default.
 */
export function behaviorPoints(r: { type: string; points?: number | null }): number {
  return r.points ?? builtIn(r.type)?.points ?? 0;
}

/** Label and color for a type key, surviving a type that is missing from the list. */
export function behaviorView(
  types: BehaviorTypeLike[],
  key: string,
  t: (k: string) => string,
): { label: string; color: string } {
  const row = types.find((ty) => ty.key === key);
  const base = builtIn(key);
  return {
    label: row?.name ?? t(base?.tk ?? 'bh_other'),
    color: row?.color ?? base?.color ?? 'blue',
  };
}

/** Keys with at least one incident, in the admin's order; keys no longer listed come last. */
export function incidentTypeKeys(
  types: BehaviorTypeLike[],
  counts: Record<string, number>,
): string[] {
  const listed = types.map((ty) => ty.key);
  const rest = Object.keys(counts).filter((k) => !listed.includes(k));
  return [...listed, ...rest].filter((k) => counts[k] > 0);
}
```

In `src/lib/assess.ts`, add to the value re-exports: `DEFAULT_BEHAVIOR_TYPES`, `PROTECTED_BEHAVIOR_KEYS`, `ALWAYS_ACTIVE_BEHAVIOR_KEYS`, `behaviorPoints`, `behaviorView`, `incidentTypeKeys`. Add `BehaviorTypeLike` to the type re-exports.

- [ ] **Step 4: [owner-run] See them pass**

Run: `npx vitest run test/assess.test.ts`
Expected: PASS.

- [ ] **Step 5: Schemas and Drizzle**

In `shared/schemas.ts`, after `AssessmentTypeReorder`:

```ts
/**
 * Points arrive as a string from the web form. A blank must be refused, not coerced to 0, which is
 * why this is not `z.coerce.number()`.
 */
const BehaviorPoints = z
  .union([z.number(), z.string().trim().min(1).transform(Number)])
  .pipe(
    z
      .number()
      .min(-10)
      .max(10)
      .refine((n) => Math.abs(n * 10 - Math.round(n * 10)) < 1e-9, 'one_decimal'),
  );

/** A school's behavior type. A blank name on a built-in type means "back to the default name". */
export const BehaviorTypeInput = z.object({
  name: z.string().trim().max(100).nullish(),
  points: BehaviorPoints,
  color: ColorId,
  active: FormBool.default(true),
});
export type BehaviorTypeInput = z.infer<typeof BehaviorTypeInput>;

export const BehaviorTypeReorder = z.object({ ids: z.array(z.string().min(1)).min(1) });
export type BehaviorTypeReorder = z.infer<typeof BehaviorTypeReorder>;
```

In `server/db/schema.ts`, import `real` from `drizzle-orm/sqlite-core` if it is not already imported. After `assessmentTypes`:

```ts
/** What a behavior record can be, and what it costs in the rankings. Seeded per school. */
export const behaviorTypes = sqliteTable(
  'behavior_types',
  {
    id: text('id').primaryKey(),
    tenantId: text('tenant_id')
      .notNull()
      .references(() => tenants.id, { onDelete: 'cascade' }),
    key: text('key').notNull(),
    name: text('name'),
    points: real('points').notNull(),
    color: text('color').notNull(),
    active: integer('active', { mode: 'boolean' }).notNull().default(true),
    sortOrder: integer('sort_order').notNull().default(0),
  },
  (t) => [unique().on(t.tenantId, t.key), unique().on(t.tenantId, t.name)],
);
```

In `behaviorRecords`, after `type`:

```ts
    /** Copied from the type when logged. Null only for rows written before 0061 was live. */
    points: real('points'),
```

- [ ] **Step 6: Write the failing worker tests**

Create `test-worker/behavior-types.test.js`:

```js
import { describe, it, expect } from 'vitest';
import { env } from 'cloudflare:test';
import { createRawDb } from '../server/db/internal';
import { TenantDb, PRIMARY_TENANT_ID } from '../server/db/index';
import { behaviorRecords, tenants } from '../server/db/schema';
import * as peopleSvc from '../server/services/people';
import * as svc from '../server/services/behavior-types';
import { seedTenantDefaults } from '../server/services/tenant-defaults';

const db = () => new TenantDb(createRawDb(env), PRIMARY_TENANT_ID);
const uniq = (s) => `${s} ${crypto.randomUUID().slice(0, 8)}`;
const byKey = async (d, key) => (await svc.list(d)).find((r) => r.key === key);

async function logRaw(d, type) {
  const s = await peopleSvc.createStudent(d, { name: uniq('BT'), color: 'blue', classIds: [] });
  await d.insert(behaviorRecords).values({
    id: crypto.randomUUID(),
    studentId: s.id,
    date: '2026-05-02',
    type,
    points: -1,
  });
}

describe('behavior types', () => {
  it('starts with the eight built-ins in order', async () => {
    const keys = (await svc.list(db())).slice(0, 8).map((r) => r.key);
    expect(keys).toEqual([
      'late',
      'absent',
      'missing_homework',
      'missing_practice',
      'no_review',
      'disruptive',
      'praise',
      'other',
    ]);
  });

  it('creates, updates and deletes a custom type', async () => {
    const d = db();
    const name = uniq('Nói chuyện');
    const row = await svc.create(d, { name, points: -2, color: 'rose', active: true });
    expect(row).toMatchObject({ name, points: -2, color: 'rose', active: true });
    expect((await svc.update(d, row.id, { points: 0.3 })).points).toBe(0.3);
    await svc.remove(d, row.id);
    expect(await byKey(d, row.key)).toBeUndefined();
  });

  it('refuses protected, used, unnamed and duplicate types', async () => {
    const d = db();
    for (const key of ['late', 'absent', 'missing_practice']) {
      await expect(svc.remove(d, (await byKey(d, key)).id)).rejects.toThrow('protected');
    }
    const mp = await byKey(d, 'missing_practice');
    await expect(svc.update(d, mp.id, { active: false })).rejects.toThrow('protected');

    const used = await svc.create(d, { name: uniq('Used'), points: -1, color: 'blue', active: true });
    await logRaw(d, used.key);
    await expect(svc.remove(d, used.id)).rejects.toThrow('in_use');
    expect((await svc.listWithUsage(d)).find((r) => r.id === used.id).used).toBe(true);

    const base = { points: -1, color: 'blue', active: true };
    await expect(svc.create(d, { ...base, name: '  ' })).rejects.toThrow('name_required');
    await expect(svc.create(d, { ...base, name: used.name.toUpperCase() })).rejects.toThrow(
      'duplicate',
    );
    // Untouched built-in names are taken in both languages.
    await expect(svc.create(d, { ...base, name: 'đi muộn' })).rejects.toThrow('duplicate');
    await expect(svc.create(d, { ...base, name: 'LATE' })).rejects.toThrow('duplicate');
  });

  it('renames a built-in and restores its default name on blank', async () => {
    const d = db();
    const row = await byKey(d, 'disruptive');
    expect((await svc.update(d, row.id, { name: uniq('Ồn ào') })).name).toMatch(/^Ồn ào/);
    expect((await svc.update(d, row.id, { name: '' })).name).toBeNull();
  });

  it('reorders', async () => {
    const d = db();
    const ids = (await svc.list(d)).map((r) => r.id);
    await svc.reorder(d, ids.toReversed());
    expect((await svc.list(d)).map((r) => r.id)).toEqual(ids.toReversed());
    await svc.reorder(d, ids);
  });

  it('keeps schools apart, and a new school gets its own eight', async () => {
    const raw = createRawDb(env);
    const id = `tnt_bt_${crypto.randomUUID().slice(0, 8)}`;
    await raw.insert(tenants).values({
      id,
      slug: id,
      name: 'Other',
      status: 'active',
      verified: false,
      createdAt: new Date().toISOString(),
    });
    await raw.batch(seedTenantDefaults(raw, id));
    const b = new TenantDb(raw, id);
    expect(await svc.list(b)).toHaveLength(8);

    const mine = await svc.create(db(), {
      name: uniq('A only'),
      points: -1,
      color: 'blue',
      active: true,
    });
    expect((await svc.list(b)).some((r) => r.id === mine.id)).toBe(false);
    await expect(svc.update(b, mine.id, { points: -9 })).rejects.toThrow('unknown_type');
    await expect(svc.requireActive(b, mine.key)).rejects.toThrow('unknown_type');
  });
});
```

- [ ] **Step 7: [owner-run] See them fail**

Run: `npx vitest run --config vitest.workers.config.js test-worker/behavior-types.test.js`
Expected: FAIL, the service module does not exist.

- [ ] **Step 8: Implement the service**

Create `server/services/behavior-types.ts`:

```ts
import { asc, eq, sql } from 'drizzle-orm';
import { behaviorRecords, behaviorTypes } from '../db/schema';
import type { TenantDb } from '../db/index';
import { ValidationError } from '../errors';
import type { BehaviorTypeInput } from '../../shared/schemas';
import { STRINGS } from '../../shared/i18n/strings';
import {
  ALWAYS_ACTIVE_BEHAVIOR_KEYS,
  BEHAVIOR_META,
  PROTECTED_BEHAVIOR_KEYS,
  behaviorPoints,
  type BehaviorTypeId,
  type BehaviorTypeLike,
} from '../../shared/logic/assess';
import { record, recordCreate } from './audit';

/**
 * A school's behavior types and their ranking points.
 *
 * Every refusal is a `ValidationError` whose message is a stable code (`protected`, `in_use`,
 * `duplicate`, `name_required`, `unknown_type`, `inactive_type`). Routes pass it to the client,
 * which owns the wording.
 */
export type BehaviorTypeRow = BehaviorTypeLike & { id: string; sortOrder: number };

function map(r: typeof behaviorTypes.$inferSelect): BehaviorTypeRow {
  return {
    id: r.id,
    key: r.key,
    name: r.name,
    points: r.points,
    color: r.color,
    active: Boolean(r.active),
    sortOrder: r.sortOrder,
  };
}

export async function list(db: TenantDb): Promise<BehaviorTypeRow[]> {
  const rows = await db.raw
    .select()
    .from(behaviorTypes)
    .where(db.own(behaviorTypes))
    .orderBy(asc(behaviorTypes.sortOrder), asc(behaviorTypes.key));
  return rows.map(map);
}

/** The /config list, which needs to know which rows can still be deleted. */
export async function listWithUsage(
  db: TenantDb,
): Promise<(BehaviorTypeRow & { used: boolean })[]> {
  const [rows, used] = await Promise.all([
    list(db),
    db.raw
      .selectDistinct({ type: behaviorRecords.type })
      .from(behaviorRecords)
      .where(db.own(behaviorRecords)),
  ]);
  const keys = new Set(used.map((u) => u.type));
  return rows.map((r) => ({ ...r, used: keys.has(r.key) }));
}

const isBuiltIn = (key: string) => Object.hasOwn(BEHAVIOR_META, key);

/** Every name a row answers to. An untouched built-in is known by its name in both languages. */
function namesOf(row: { key: string; name: string | null }): string[] {
  if (row.name) return [row.name];
  if (!isBuiltIn(row.key)) return [];
  const { tk } = BEHAVIOR_META[row.key as BehaviorTypeId];
  return [
    (STRINGS.en as Record<string, string>)[tk],
    (STRINGS.vi as Record<string, string>)[tk],
  ];
}

const fold = (s: string) => s.trim().normalize('NFC').toLocaleLowerCase('vi');

function assertNameFree(rows: BehaviorTypeRow[], self: { key: string; name: string | null }) {
  const mine = new Set(namesOf(self).map(fold));
  const taken = rows.some((r) => r.key !== self.key && namesOf(r).some((n) => mine.has(fold(n))));
  if (taken) throw new ValidationError('duplicate');
}

export async function create(db: TenantDb, input: BehaviorTypeInput): Promise<BehaviorTypeRow> {
  const name = input.name?.trim();
  if (!name) throw new ValidationError('name_required');
  const rows = await list(db);
  const id = crypto.randomUUID();
  assertNameFree(rows, { key: id, name });
  const row: BehaviorTypeRow = {
    id,
    key: id,
    name,
    points: input.points,
    color: input.color,
    active: input.active,
    sortOrder: rows.reduce((max, r) => Math.max(max, r.sortOrder), 0) + 1,
  };
  await db.insert(behaviorTypes).values(row);
  recordCreate('behavior_type', id, row);
  return row;
}

export async function update(
  db: TenantDb,
  id: string,
  patch: Partial<BehaviorTypeInput>,
): Promise<BehaviorTypeRow> {
  const rows = await list(db);
  const before = rows.find((r) => r.id === id);
  if (!before) throw new ValidationError('unknown_type');
  if (patch.active === false && ALWAYS_ACTIVE_BEHAVIOR_KEYS.includes(before.key)) {
    throw new ValidationError('protected');
  }
  const set: Partial<typeof behaviorTypes.$inferInsert> = {};
  if (patch.name !== undefined) {
    const name = patch.name?.trim() || null;
    if (!name && !isBuiltIn(before.key)) throw new ValidationError('name_required');
    assertNameFree(rows, { key: before.key, name });
    set.name = name;
  }
  if (patch.points !== undefined) set.points = patch.points;
  if (patch.color !== undefined) set.color = patch.color;
  if (patch.active !== undefined) set.active = patch.active;
  if (!Object.keys(set).length) return before;
  await db.update(behaviorTypes, set, eq(behaviorTypes.id, id));
  const after = { ...before, ...set } as BehaviorTypeRow;
  record({ action: 'update', entityType: 'behavior_type', entityId: id, before, after });
  return after;
}

export async function remove(db: TenantDb, id: string): Promise<void> {
  const before = (await list(db)).find((r) => r.id === id);
  if (!before) return;
  if (PROTECTED_BEHAVIOR_KEYS.includes(before.key)) throw new ValidationError('protected');
  // The usage check lives inside the DELETE so it cannot go stale between two statements.
  const gone = await db
    .delete(
      behaviorTypes,
      eq(behaviorTypes.id, id),
      sql`NOT EXISTS (SELECT 1 FROM behavior_records r
                      WHERE r.tenant_id = ${db.tenantId} AND r.type = ${before.key})`,
    )
    .returning({ id: behaviorTypes.id });
  if (!gone.length) throw new ValidationError('in_use');
  record({ action: 'delete', entityType: 'behavior_type', entityId: id, before });
}

/** One event for the whole reorder, with the new id order in meta. */
export async function reorder(db: TenantDb, ids: string[]): Promise<void> {
  for (let i = 0; i < ids.length; i++) {
    await db.update(behaviorTypes, { sortOrder: i + 1 }, eq(behaviorTypes.id, ids[i]));
  }
  record({ action: 'update', entityType: 'behavior_type', meta: { reordered: ids } });
}

/** The type a record is about to be given. */
export async function requireActive(db: TenantDb, key: string): Promise<BehaviorTypeRow> {
  const row = (await list(db)).find((r) => r.key === key);
  if (!row) throw new ValidationError('unknown_type');
  if (!row.active) throw new ValidationError('inactive_type');
  return row;
}

/** For writers that are not a person choosing from the list: the nightly practice job. */
export async function currentPoints(db: TenantDb, key: string): Promise<number> {
  const row = (await list(db)).find((r) => r.key === key);
  return row?.points ?? behaviorPoints({ type: key });
}
```

- [ ] **Step 9: New schools, activity filter, reset sweep, top-up migration**

`server/services/tenant-defaults.ts`: import `behaviorTypes` from the schema and `DEFAULT_BEHAVIOR_TYPES` from `../../shared/logic/assess`. Add `+ DEFAULT_BEHAVIOR_TYPES.length` to `DEFAULT_ROW_COUNT`. Add to the returned array:

```ts
    db.insert(behaviorTypes).values(
      DEFAULT_BEHAVIOR_TYPES.map((ty, i) => ({
        ...ty,
        id: crypto.randomUUID(),
        tenantId,
        sortOrder: i + 1,
      })),
    ),
```

`src/screens-activity.tsx`: add `'behavior_type',` after `'assessment_type',` in `ENTITY_TYPES`.

Create `migrations/0062_behavior_types_topup.sql`:

```sql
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
```

Append to `scripts/test-accounts.sql`:

```sql
-- Behavior types. The config spec creates, renames and re-points rows; put the school back to the
-- eight built-ins so the assessments and rankings specs find the default names and points.
DELETE FROM behavior_types WHERE tenant_id = 'tnt_mochi_0001';
INSERT INTO behavior_types (id, tenant_id, key, name, points, color, active, sort_order)
SELECT 'bt_' || json_extract(j.value, '$[0]'), 'tnt_mochi_0001',
       json_extract(j.value, '$[0]'), NULL, json_extract(j.value, '$[1]'),
       json_extract(j.value, '$[2]'), 1, j.key + 1
FROM json_each('[["late",-1,"orange"],["absent",-1,"rose"],["missing_homework",-1,"violet"],["missing_practice",-1,"blue"],["no_review",-1,"orange"],["disruptive",-1,"cocoa"],["praise",0.5,"green"],["other",-1,"blue"]]') j;
```

- [ ] **Step 10: Verify**

Run the Task 1 script again. Expected: still 8 types, `b3` is −1, `other` is back.
**[owner-run]** the Step 7 command. Expected: PASS.
Run the free checks from Global Constraints. Expected: all exit 0.

- [ ] **Step 11: Commit and push (only after Task 1 Step 4 passed)**

```bash
node scripts/changelog.mjs "Behavior types now live in a per-school list; nothing changes on screen yet"
git add migrations/0062_behavior_types_topup.sql server/services/behavior-types.ts server/services/tenant-defaults.ts server/db/schema.ts shared/logic/assess.ts shared/schemas.ts src/lib/assess.ts src/screens-activity.tsx scripts/test-accounts.sql test/assess.test.ts test-worker/behavior-types.test.js CHANGELOG.md
git commit -m "feat(assess): behavior types service and defaults"
git push origin main
```

---

### Task 3: Records store their points

**Files:**
- Modify: `shared/schemas.ts`, `shared/api-contract.ts`, `server/services/assessments.ts`, `server/services/practice.ts`, `app/routes/assessments.tsx`, `app/routes/api.assessments.behavior.tsx`, `mobile/lib/types.ts`, `test/assess.test.ts`
- Test: `test-worker/behavior-types.test.js`, `test-worker/practice.test.js`

**Interfaces:**
- Consumes: `requireActive`, `currentPoints`, `behaviorPoints` from Task 2.
- Produces: `BehaviorRow` gains `points: number`. `BehaviorRecordInput.type` is a `string`. A refused write answers 400 with `{ error: 'unknown_type' | 'inactive_type' }`.

- [ ] **Step 1: Write the failing tests**

Append inside the `describe` in `test-worker/behavior-types.test.js`, and add `import * as assessSvc from '../server/services/assessments';`:

```js
  it('copies points on create and only refreshes them when the type changes', async () => {
    const d = db();
    const s = await peopleSvc.createStudent(d, { name: uniq('P'), color: 'blue', classIds: [] });
    const ty = await svc.create(d, { name: uniq('Pts'), points: -2, color: 'rose', active: true });
    const rec = await assessSvc.createBehavior(d, {
      studentId: s.id,
      date: '2026-05-02',
      type: ty.key,
    });
    expect(rec.points).toBe(-2);

    // The points of the type change; the old record does not.
    await svc.update(d, ty.id, { points: -5 });
    const stored = (await assessSvc.listBehavior(d)).find((r) => r.id === rec.id);
    expect(stored.points).toBe(-2);

    // The web form resends every field, the type included.
    const noted = await assessSvc.updateBehavior(d, rec.id, { type: ty.key, notes: 'x' });
    expect(noted).toMatchObject({ points: -2, notes: 'x' });

    expect((await assessSvc.updateBehavior(d, rec.id, { type: 'praise' })).points).toBe(0.5);
    expect((await assessSvc.updateBehavior(d, rec.id, { type: ty.key })).points).toBe(-5);
  });

  it('refuses unknown and inactive types, but lets an old record keep one', async () => {
    const d = db();
    const s = await peopleSvc.createStudent(d, { name: uniq('I'), color: 'blue', classIds: [] });
    const input = { studentId: s.id, date: '2026-05-02' };
    await expect(assessSvc.createBehavior(d, { ...input, type: 'nope' })).rejects.toThrow(
      'unknown_type',
    );
    const ty = await svc.create(d, { name: uniq('Off'), points: -1, color: 'blue', active: true });
    const rec = await assessSvc.createBehavior(d, { ...input, type: ty.key });
    await svc.update(d, ty.id, { active: false });
    await expect(assessSvc.createBehavior(d, { ...input, type: ty.key })).rejects.toThrow(
      'inactive_type',
    );
    const kept = await assessSvc.updateBehavior(d, rec.id, { type: ty.key, notes: 'ok' });
    expect(kept.notes).toBe('ok');
  });

  it('reads a record without points as the built-in default', async () => {
    const d = db();
    const s = await peopleSvc.createStudent(d, { name: uniq('N'), color: 'blue', classIds: [] });
    const id = crypto.randomUUID();
    await d
      .insert(behaviorRecords)
      .values({ id, studentId: s.id, date: '2026-05-02', type: 'praise' });
    expect((await assessSvc.listBehavior(d)).find((r) => r.id === id).points).toBe(0.5);
  });
```

In `test-worker/practice.test.js`, in the finalize test that ends with `// Idempotent`, add after `expect(beh).toHaveLength(1);`:

```js
    expect(beh[0].points).toBe(-1);
```

Add this test to the same `describe`. `fixture` is that file's existing helper:

```js
  it('stores the points the school configured for missing practice', async () => {
    const d = db();
    const { b, cls } = await fixture(d);
    const mp = (await behaviorTypesSvc.list(d)).find((r) => r.key === 'missing_practice');
    await behaviorTypesSvc.update(d, mp.id, { points: -2.5 });
    try {
      await practiceSvc.finalizeDay(d, cls.id, '2031-03-03');
      const beh = (await assessSvc.listBehavior(d)).filter(
        (r) => r.studentId === b.id && r.type === 'missing_practice',
      );
      expect(beh.map((r) => r.points)).toEqual([-2.5]);
    } finally {
      await behaviorTypesSvc.update(d, mp.id, { points: -1 });
    }
  });
```

Import it with `import * as behaviorTypesSvc from '../server/services/behavior-types';`.

- [ ] **Step 2: [owner-run] See them fail**

Run: `npx vitest run --config vitest.workers.config.js test-worker/behavior-types.test.js test-worker/practice.test.js`
Expected: FAIL, `points` is undefined.

- [ ] **Step 3: Schema and contract**

`shared/schemas.ts`: delete the `BehaviorType` enum and its type export. In `BehaviorRecordInput`:

```ts
  /** A `behavior_types.key` of this school. The service checks it against the list. */
  type: z.string().min(1).max(64),
```

`shared/api-contract.ts`:

```ts
/** `points` is what the record was logged with. Server-set, never accepted from the client. */
export const BehaviorRecordRow = rowOf(
  BehaviorRecordInput.extend({ points: z.number() }),
  'BehaviorRecordRow',
);
```

`mobile/lib/types.ts`. Optional, because the phone's persisted cache can hold older rows:

```ts
export type BehaviorRecordRow = Row<z.infer<typeof BehaviorRecordInput>> & { points?: number };
```

`test/assess.test.ts`, the `beh` helper:

```ts
function beh(date: string, type: string, points = type === 'praise' ? 0.5 : -1): BehaviorRow {
  return { id: `${date}-${type}`, studentId: 's1', classId: null, date, type, points, notes: null };
}
```

- [ ] **Step 4: Service**

`server/services/assessments.ts`: import `* as behaviorTypesSvc from './behavior-types'` and `behaviorPoints` from `../../shared/logic/assess`. Add `points: number;` to `BehaviorRow` after `type`, and `points: behaviorPoints(r),` to `mapBehavior`. In `createBehavior`, before the insert:

```ts
  const type = await behaviorTypesSvc.requireActive(db, input.type);
```

and `points: type.points,` in the inserted values. In `updateBehavior`, replace the `patch.type` line:

```ts
  // Only a real change of type re-copies the points. The web form resends every field, so an
  // edited note must not re-price the record or trip over a type that was since turned off.
  if (patch.type !== undefined && patch.type !== before?.type) {
    const type = await behaviorTypesSvc.requireActive(db, patch.type);
    set.type = type.key;
    set.points = type.points;
  }
```

`server/services/practice.ts`: import `* as behaviorTypesSvc from './behavior-types'`. In `finalizeDay`, before `const out: FinalizeOutcome[] = [];`:

```ts
  const missPoints = await behaviorTypesSvc.currentPoints(db, 'missing_practice');
```

and `points: missPoints,` after `type: 'missing_practice',` in the `behaviorRecords` insert.

- [ ] **Step 5: Routes answer 400**

`app/routes/assessments.tsx`: import `isValidation` from `../../server/errors`. Replace the two service calls:

```ts
  if (intent === 'create-behavior') {
    const parsed = BehaviorRecordInput.safeParse(raw);
    if (!parsed.success) return Response.json({ errors: parsed.error.flatten() }, { status: 400 });
    try {
      await assessSvc.createBehavior(db, parsed.data);
    } catch (e) {
      if (isValidation(e)) return Response.json({ error: e.message }, { status: 400 });
      throw e;
    }
    return { ok: true };
  }
  if (intent === 'update-behavior') {
    if (!id) return Response.json({ error: 'missing id' }, { status: 400 });
    const parsed = parsePatch(BehaviorRecordInput, raw);
    if (!parsed.success) return Response.json({ errors: parsed.error.flatten() }, { status: 400 });
    try {
      await assessSvc.updateBehavior(db, id, parsed.data);
    } catch (e) {
      if (isValidation(e)) return Response.json({ error: e.message }, { status: 400 });
      throw e;
    }
    return { ok: true };
  }
```

`app/routes/api.assessments.behavior.tsx`:

```ts
import { crud, fail } from '../../server/api/handler';
import { isValidation } from '../../server/errors';
import * as svc from '../../server/services/assessments';
import { BehaviorRecordInput } from '../../shared/schemas';

/** An unknown or switched-off type is the caller's mistake, not a 500. */
const refusing = <T,>(p: Promise<T>): Promise<T> =>
  p.catch((e: unknown) => {
    throw isValidation(e) ? fail(e.message, 400) : e;
  });

const routes = crud({
  level: 'staff',
  schema: BehaviorRecordInput,
  live: 'assessments',
  list: ({ db }) => svc.listBehavior(db),
  create: (input, { db }) => refusing(svc.createBehavior(db, input)),
  update: (id, patch, { db }) => refusing(svc.updateBehavior(db, id, patch)),
  remove: (id, { db }) => svc.removeBehavior(db, id).then(() => ({ id })),
});

export const loader = routes.loader;
export const action = routes.action;
```

- [ ] **Step 6: Verify, commit, push**

**[owner-run]** the Step 2 command, plus `npx vitest run test/assess.test.ts`. Expected: PASS.
Run the free checks. Expected: all exit 0.

```bash
node scripts/changelog.mjs "Each behavior record now remembers the points it was logged with"
git add shared/schemas.ts shared/api-contract.ts server/services/assessments.ts server/services/practice.ts app/routes/assessments.tsx app/routes/api.assessments.behavior.tsx mobile/lib/types.ts test/assess.test.ts test-worker/behavior-types.test.js test-worker/practice.test.js CHANGELOG.md
git commit -m "feat(assess): store ranking points on each behavior record"
git push origin main
```

---

### Task 4: Rankings and week buckets count points

**Files:**
- Modify: `shared/logic/rankings.ts`, `shared/logic/assess.ts`, `server/services/rankings.ts`, `src/screens-rankings.tsx`
- Test: `test/rankings.test.ts`, `test/assess.test.ts`

**Interfaces:**
- Consumes: `behaviorPoints` from Task 2.
- Produces: `behaviorComponent(points: number[]): number | null`. `RankRowInput.behaviorPoints: number[]` replaces `behaviorTypes`. `RankBehaviorRow` is `{ studentId; classId; points: number }`. `BehaviorLike` gains `points?: number | null`.

- [ ] **Step 1: Rewrite the tests**

In `test/rankings.test.ts`, change `behaviorTypes: []` to `behaviorPoints: []` in `row()`, and `behaviorTypes: ['late'], // 9` to `behaviorPoints: [-1], // 9`. Replace the whole `behaviorComponent()` block:

```ts
describe('behaviorComponent()', () => {
  it('is null with no records', () => {
    expect(behaviorComponent([])).toBeNull();
  });

  it('gives the scores it gave before points were configurable', () => {
    expect(behaviorComponent([0.5])).toBe(10); // praise is capped
    expect(behaviorComponent([-1, -1])).toBe(8);
    expect(behaviorComponent([-1, 0.5])).toBe(9.5);
    expect(behaviorComponent(Array(12).fill(-1))).toBe(0); // floored
  });

  it('adds up different points without float noise', () => {
    expect(behaviorComponent([-0.1, -0.2])).toBe(9.7);
    expect(behaviorComponent([-2, -0.5, 1])).toBe(8.5);
  });

  it('ignores 0-point notes, even when they are all there is', () => {
    expect(behaviorComponent([0, -1])).toBe(9);
    expect(behaviorComponent([0, 0])).toBeNull();
  });
});
```

In `test/assess.test.ts`, add to `describe('bucketBehaviorByWeek()')`:

```ts
  it('counts by the sign of the points, not by the type', () => {
    const records = [
      beh('2026-06-23', 'custom', -0.5),
      beh('2026-06-23', 'late', 0), // re-pointed to a plain note
      beh('2026-06-23', 'helpful', 2),
    ];
    const [b] = bucketBehaviorByWeek(records, 1, '2026-06-24');
    expect(b.counts).toEqual({ custom: 1 });
  });
```

- [ ] **Step 2: [owner-run] See them fail**

Run: `npx vitest run test/rankings.test.ts test/assess.test.ts`
Expected: FAIL.

- [ ] **Step 3: Implement**

`shared/logic/rankings.ts`: remove the `./assess` import and both `RANK_*` constants. In the file comment, replace the behaviour line with `behaviour  — starts at 10, plus the points stored on each record, clamped to [0, 10].` Then:

```ts
  /** `behavior_records.points` values, signed. Zeroes are notes and are ignored. */
  behaviorPoints: number[];
```

```ts
/** 10 plus the records' signed points, clamped to [0, 10]. Null when nothing carries points. */
export function behaviorComponent(points: number[]): number | null {
  const counted = points.filter((p) => p !== 0);
  if (counted.length === 0) return null;
  const score = counted.reduce((a, b) => a + b, 10);
  return round1(Math.min(10, Math.max(0, score)));
}
```

and `const behavior = behaviorComponent(r.behaviorPoints);` in `computeMonthRankings`.

`shared/logic/assess.ts`: add `points?: number | null;` to `BehaviorLike`. In both bucket functions replace the `NEGATIVE_TYPES` line with:

```ts
    if (behaviorPoints(r) >= 0) continue; // praise and notes are not incidents
```

and "Only NEGATIVE_TYPES are counted" in the comment with "Only records with points below 0 are counted".

`server/services/rankings.ts`: import `behaviorPoints` from `../../shared/logic/assess`:

```ts
export type RankBehaviorRow = { studentId: string; classId: string | null; points: number };

export async function listMonthBehavior(db: TenantDb, month: string): Promise<RankBehaviorRow[]> {
  const [start, end] = monthRange(month);
  const rows = await db.raw
    .select({
      studentId: behaviorRecords.studentId,
      classId: behaviorRecords.classId,
      type: behaviorRecords.type,
      points: behaviorRecords.points,
    })
    .from(behaviorRecords)
    .where(
      db.own(behaviorRecords, gte(behaviorRecords.date, start), lte(behaviorRecords.date, end)),
    );
  return rows.map((r) => ({
    studentId: r.studentId,
    classId: r.classId,
    points: behaviorPoints(r),
  }));
}
```

`src/screens-rankings.tsx`: in the first memo, `new Map<string, number[]>()` for `behaviorBy`, with `list.push(r.points)` and `[r.points]`. In the second, `(r) => r.points`. In both row builders, `behaviorPoints:` instead of `behaviorTypes:`.

- [ ] **Step 4: Verify, commit, push**

**[owner-run]** the Step 2 command. Expected: PASS.
Run the free checks. Expected: all exit 0.

```bash
node scripts/changelog.mjs "Rankings add up the points stored on behavior records; scores are unchanged"
git add shared/logic/rankings.ts shared/logic/assess.ts server/services/rankings.ts src/screens-rankings.tsx test/rankings.test.ts test/assess.test.ts CHANGELOG.md
git commit -m "feat(rankings): behavior score from stored points"
git push origin main
```

---

### Task 5: Web screens and the monthly report use the list

**Files:**
- Modify: `app/routes/assessments.tsx`, `src/screens-assessments.tsx`, `server/services/report-card.ts`, `src/assessments/report-slip.tsx`, `shared/api-contract.ts`, `mobile/lib/types.ts`, `shared/i18n/strings.ts`
- Test: `test-worker/behavior-types.test.js`

**Interfaces:**
- Consumes: `list` (Task 2), `behaviorView`, `behaviorPoints`, `incidentTypeKeys`.
- Produces: the `/assessments` loader returns `behaviorTypes: BehaviorTypeRow[]`. The report's `stats` gains `incidentLabels?: Record<string, string>`.

- [ ] **Step 1: Write the failing report test**

Append to `test-worker/behavior-types.test.js`, with `import { buildReportCard } from '../server/services/report-card';`:

```js
  it('puts custom violations on the monthly report, with their names', async () => {
    const d = db();
    const s = await peopleSvc.createStudent(d, { name: uniq('R'), color: 'blue', classIds: [] });
    const bad = await svc.create(d, { name: uniq('Bad'), points: -2, color: 'rose', active: true });
    const good = await svc.create(d, { name: uniq('Good'), points: 1, color: 'green', active: true });
    for (const type of [bad.key, good.key, 'praise', 'late', 'other']) {
      await assessSvc.createBehavior(d, { studentId: s.id, date: '2026-05-02', type });
    }
    const { stats } = await buildReportCard(d, s.id, '2026-05');
    expect(stats.incidents).toEqual({ [bad.key]: 1, other: 1 }); // late stays off the slip
    expect(stats.incidentLabels).toEqual({ [bad.key]: bad.name });
    expect(stats.praiseCount).toBe(2);
  });
```

- [ ] **Step 2: [owner-run] See it fail**

Run: `npx vitest run --config vitest.workers.config.js test-worker/behavior-types.test.js`
Expected: FAIL, the custom type is missing from `incidents`.

- [ ] **Step 3: Report**

`server/services/report-card.ts`: import `* as behaviorTypesSvc from './behavior-types'`. Change the assess import to `import { behaviorPoints, incidentTypeKeys, scoreStats, scoreStatsByClass } from '../../shared/logic/assess';`. Add `behaviorTypes` as the last name in the destructuring and `behaviorTypesSvc.list(db)` as the last promise. Replace the incidents loop, keeping its comment:

```ts
  const counts: Record<string, number> = {};
  for (const r of monthBehavior) {
    if (r.type === 'late' || r.type === 'absent' || behaviorPoints(r) >= 0) continue;
    counts[r.type] = (counts[r.type] ?? 0) + 1;
  }
  const incidents: Record<string, number> = {};
  // Names only for types an admin named; the slip translates the rest itself.
  const incidentLabels: Record<string, string> = {};
  for (const key of incidentTypeKeys(behaviorTypes, counts)) {
    incidents[key] = counts[key];
    const name = behaviorTypes.find((ty) => ty.key === key)?.name;
    if (name) incidentLabels[key] = name;
  }
```

In `stats`, add `incidentLabels,` and set `praiseCount: monthBehavior.filter((r) => behaviorPoints(r) > 0).length,`.

`shared/api-contract.ts`, in `ParentReportResponse.stats` after `incidents`:

```ts
      /** Behaviour type -> the school's own name. Absent keys use the built-in translation. */
      incidentLabels: z.record(z.string(), z.string()).optional(),
```

`mobile/lib/types.ts`, same place: `incidentLabels?: Record<string, string>;`

`src/assessments/report-slip.tsx`: add `incidentLabels?: Record<string, string>;` to its `stats` type, remove the `BehaviorTypeId` import, import `behaviorView` where `BEHAVIOR_META` was imported, and print:

```tsx
                  {stats.incidentLabels?.[ty] ?? behaviorView([], ty, t).label}: <b>{n}</b>
```

- [ ] **Step 4: Loader and strings**

`app/routes/assessments.tsx`: import `* as behaviorTypesSvc from '../../server/services/behavior-types'`. Add `behaviorTypes` to the destructuring, `behaviorTypesSvc.list(db)` to the `Promise.all`, and `behaviorTypes` to the return.

`shared/i18n/strings.ts`, English after `bh_other`:

```ts
  bh_none_active: 'Every behavior type is turned off. Turn one on in Config → Behavior types.',
  bh_save_refused: 'Not saved: that behavior type was turned off or removed. Pick another one.',
```

Vietnamese after `bh_other`:

```ts
    bh_none_active: 'Mọi loại ghi nhận đang tắt. Bật lại trong Cấu hình → Loại ghi nhận.',
    bh_save_refused: 'Chưa lưu: loại ghi nhận này đã bị tắt hoặc xoá. Hãy chọn loại khác.',
```

- [ ] **Step 5: Assessments screen**

In `src/screens-assessments.tsx`:

1. Imports: drop `BEHAVIOR_META`, `BEHAVIOR_TYPES`, `NEGATIVE_TYPES`, `type BehaviorTypeId`. Add `behaviorPoints`, `behaviorView`, `incidentTypeKeys`, and `import type { BehaviorTypeRow } from '../server/services/behavior-types.js';`.
2. `AssessLoaderData` gains `behaviorTypes: BehaviorTypeRow[];`. `BehaviorDraft.type` becomes `string`. Destructure `behaviorTypes` from the loader data.
3. Change the fetcher to `useFetcher<{ ok?: boolean; error?: string }>()`.
4. `TypeBadge`:

```tsx
function TypeBadge({ color, label }: { color: string; label: string }) {
  const c = colorOf(color);
  return (
    <span className="mchip" style={{ background: c.soft, color: c.ink, fontWeight: 700 }}>
      {label}
    </span>
  );
}
```

5. Counts:

```tsx
  const typeCounts: Record<string, number> = {};
  for (const b of buckets) {
    for (const [ty, n] of Object.entries(b.counts)) typeCounts[ty] = (typeCounts[ty] || 0) + n;
  }
  const incidentKeys = incidentTypeKeys(behaviorTypes, typeCounts);
  const praiseCount = studentBehavior.filter((r) => behaviorPoints(r) > 0 && inWindow(r)).length;
  const viewOf = (key: string) => behaviorView(behaviorTypes, key, t);
  const activeTypes = behaviorTypes.filter((ty) => ty.active);
```

6. `openNewBehavior`: `type: activeTypes[0]?.key ?? '',`.
7. Report counts:

```tsx
  const reportIncidents: Record<string, number> = {};
  for (const r of reportBehavior) {
    if (behaviorPoints(r) < 0) reportIncidents[r.type] = (reportIncidents[r.type] || 0) + 1;
  }
  const reportIncidentTotal = Object.values(reportIncidents).reduce((a, b) => a + b, 0);
  const reportPraise = reportBehavior.filter((r) => behaviorPoints(r) > 0).length;
```

8. Tiles:

```tsx
            {['late', 'absent', 'missing_homework']
              .filter((key) => behaviorTypes.some((ty) => ty.key === key))
              .map((key) => (
                <Stat
                  key={key}
                  num={typeCounts[key] || 0}
                  label={viewOf(key).label}
                  color={viewOf(key).color}
                />
              ))}
```

9. Chart segments and legend:

```tsx
                segments: incidentKeys.map((ty) => ({
                  type: ty,
                  count: b.counts[ty] || 0,
                  color: colorOf(viewOf(ty).color).base,
                  title: viewOf(ty).label,
                })),
```

```tsx
              {incidentKeys.map((ty) => (
                <span key={ty} className="m-row" style={{ gap: 6, fontSize: 'var(--text-xs)' }}>
                  <span
                    style={{
                      width: 10,
                      height: 10,
                      borderRadius: 3,
                      background: colorOf(viewOf(ty).color).base,
                      display: 'inline-block',
                    }}
                  />
                  {viewOf(ty).label}
                </span>
              ))}
```

10. Record rows: `<TypeBadge {...viewOf(r.type)} />`. The edit button passes `type: r.type`. Report badges:

```tsx
                  {incidentTypeKeys(behaviorTypes, reportIncidents).map((ty) => (
                    <TypeBadge
                      key={ty}
                      color={viewOf(ty).color}
                      label={`${viewOf(ty).label} · ${reportIncidents[ty]}`}
                    />
                  ))}
```

11. A refused save. Put this as the first child of the behavior tab's fragment:

```tsx
          {(fetcher.data?.error === 'inactive_type' || fetcher.data?.error === 'unknown_type') && (
            <div role="alert" style={{ color: 'var(--danger)', fontWeight: 700 }}>
              {t('bh_save_refused')}
            </div>
          )}
```

12. Dialog. Save becomes `<Button variant="primary" disabled={!behaviorModal.type} onClick={() => saveBehavior(behaviorModal)}>`. The type select:

```tsx
            <MSelect
              label={t('assess_type')}
              value={behaviorModal.type}
              hint={behaviorModal.type ? undefined : t('bh_none_active')}
              onChange={(v) => setBehaviorModal((m) => (m ? { ...m, type: v } : m))}
              // The record's own type stays offered even after an admin turned it off.
              options={behaviorTypes
                .filter((ty) => ty.active || ty.key === behaviorModal.type)
                .map((ty) => ({ value: ty.key, label: viewOf(ty.key).label }))}
            />
```

- [ ] **Step 6: Verify, commit, push**

**[owner-run]** the Step 2 command. Expected: PASS.
Run the free checks. Expected: all exit 0.

```bash
node scripts/changelog.mjs "Assessments and the monthly report read behavior types from the school's list"
git add app/routes/assessments.tsx src/screens-assessments.tsx server/services/report-card.ts src/assessments/report-slip.tsx shared/api-contract.ts mobile/lib/types.ts shared/i18n/strings.ts test-worker/behavior-types.test.js CHANGELOG.md
git commit -m "feat(assess): screens and report use the managed behavior types"
git push origin main
```

After the deploy, open `/assessments` → Attitude & behavior as staff. Expected: the picker shows the same 8 types and existing records keep their labels.

---

### Task 6: Phone app

**Files:**
- Create: `app/routes/api.behavior-types.tsx`, `mobile/test/behavior-types.test.ts`
- Modify: `app/routes.ts`, `server/api/docs/registry.ts`, `shared/api-contract.ts`, `docs/api.md`, `mobile/lib/types.ts`, `mobile/lib/contract-check.ts`, `mobile/lib/endpoints.ts`, `mobile/lib/query.ts`, `mobile/lib/staff-data.ts`, `mobile/app/(app)/assessments.tsx`, `shared/logic/assess.ts`, `src/lib/assess.ts`
- Test: `test-worker/api-docs.test.js`

**Interfaces:**
- Produces: `GET /api/behavior-types` (staff) → `BehaviorTypeRow[]`. `useBehaviorTypes(): BehaviorTypeLike[]`, never undefined.

- [ ] **Step 1: Write the failing mobile test**

Create `mobile/test/behavior-types.test.ts`:

```ts
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { DEFAULT_BEHAVIOR_TYPES, behaviorView } from '@mochi/shared/logic/assess';

/** The behavior type list: the URL, and what the screen shows when the request fails. */
const ORIGINAL_ENV = process.env.EXPO_PUBLIC_API_URL;

beforeEach(() => {
  vi.resetModules();
  process.env.EXPO_PUBLIC_API_URL = 'https://api.example.com';
});

afterEach(() => {
  if (ORIGINAL_ENV === undefined) delete process.env.EXPO_PUBLIC_API_URL;
  else process.env.EXPO_PUBLIC_API_URL = ORIGINAL_ENV;
  vi.restoreAllMocks();
});

describe('behavior types', () => {
  it('reads GET /api/behavior-types and unwraps { data }', async () => {
    const rows = [
      { id: 'x', key: 'x', name: 'Nói chuyện', points: -2, color: 'rose', active: true, sortOrder: 1 },
    ];
    const fetchMock = vi.fn(async (_url: string, _init?: RequestInit) => ({
      ok: true,
      status: 200,
      text: async () => JSON.stringify({ data: rows }),
    }));
    globalThis.fetch = fetchMock as unknown as typeof fetch;
    const api = await import('../lib/api');
    api.configureApi({ getToken: async () => 'tok123', onUnauthorized: () => {} });
    const { listBehaviorTypes } = await import('../lib/endpoints');

    expect(await listBehaviorTypes()).toEqual(rows);
    expect(fetchMock.mock.calls[0][0]).toBe('https://api.example.com/api/behavior-types');
  });

  it('falls back to built-ins that all have a label', () => {
    for (const ty of DEFAULT_BEHAVIOR_TYPES) {
      expect(behaviorView(DEFAULT_BEHAVIOR_TYPES, ty.key, (k) => k).label).toBe(`bh_${ty.key}`);
    }
  });
});
```

- [ ] **Step 2: See it fail**

Run: `cd mobile && npm test`
Expected: FAIL, `listBehaviorTypes` is not a function.

- [ ] **Step 3: Endpoint, contract and docs**

Create `app/routes/api.behavior-types.tsx`:

```ts
import { withAuth } from '../../server/api/handler';
import * as svc from '../../server/services/behavior-types';

/** Read-only: teachers need the list to log a record. Admins edit it on the web /config page. */
export const loader = withAuth('staff', ({ db }) => svc.list(db));
```

`app/routes.ts`, after the assessment-types routes:

```ts
  route('api/behavior-types', 'routes/api.behavior-types.tsx'),
```

`shared/api-contract.ts`, after `AssessmentTypeRow`:

```ts
export const BehaviorTypeRow = z
  .object({
    id: z.string(),
    /** What a behavior record's `type` holds. */
    key: z.string(),
    /** Null for a built-in type nobody renamed: show the translated default. */
    name: Nullable(z.string()),
    /** Ranking points, signed: below 0 a violation, above 0 praise. */
    points: z.number(),
    color: z.string(),
    active: z.boolean(),
    sortOrder: z.number().int(),
  })
  .meta({ id: 'BehaviorTypeRow' });
```

`server/api/docs/registry.ts`, right after the `...crudDoc({ routePattern: 'api/assessment-types/:id?', … }),` entry. If `z` is not imported there, import it from `zod`:

```ts
  {
    path: '/api/behavior-types',
    routePattern: 'api/behavior-types',
    tag: 'Config',
    operations: [
      {
        method: 'get',
        auth: 'staff',
        summary: 'List behavior types',
        description:
          'The school’s behavior types in admin order, with ranking points. Edited on the web only.',
        responses: { 200: ok(z.array(c.BehaviorTypeRow), 'Every type, inactive ones included.') },
      },
    ],
  },
```

`test-worker/api-docs.test.js`, after the assessment-types rows: `['api/behavior-types', 'api.behavior-types'],`

`docs/api.md`, after the `/api/assessment-types/:id?` row:

```md
| `/api/behavior-types` | staff (GET only) | The school's behavior types and ranking points. `BehaviorRecordInput.type` must be the `key` of an active one; otherwise the write answers 400 `unknown_type` or `inactive_type` |
```

- [ ] **Step 4: Mobile data layer**

`mobile/lib/types.ts`, importing `type BehaviorTypeLike` from `@mochi/shared/logic/assess`:

```ts
export type BehaviorTypeRow = BehaviorTypeLike & { id: string; sortOrder: number };
```

`mobile/lib/contract-check.ts`, after the `_AssessmentTypeRow` line:

```ts
type _BehaviorTypeRow = Expect<Extends<Infer<typeof c.BehaviorTypeRow>, t.BehaviorTypeRow>>;
```

`mobile/lib/endpoints.ts`, after `assessmentTypes`, with `BehaviorTypeRow` added to the type import:

```ts
/** Read-only: the list is edited on the web /config page. */
export const listBehaviorTypes = () => apiFetch<BehaviorTypeRow[]>('/api/behavior-types');
```

`mobile/lib/query.ts`, after `remarkCriteria`:

```ts
  behaviorTypes: ['assessments', 'behaviorTypes'] as const,
```

`mobile/lib/staff-data.ts`:

```ts
/** Never undefined: a failed request must not leave a teacher unable to log anything. */
export function useBehaviorTypes(): BehaviorTypeLike[] {
  const { data } = useQuery({ queryKey: qk.behaviorTypes, queryFn: api.listBehaviorTypes });
  return data ?? DEFAULT_BEHAVIOR_TYPES;
}
```

with `import { DEFAULT_BEHAVIOR_TYPES, type BehaviorTypeLike } from '@mochi/shared/logic/assess';`.

- [ ] **Step 5: Mobile screen**

In `mobile/app/(app)/assessments.tsx`:

1. Imports: drop `BEHAVIOR_META`, `BEHAVIOR_TYPES`, `NEGATIVE_TYPES`, `type BehaviorTypeId`. Add `behaviorPoints`, `behaviorView`, `incidentTypeKeys` and `useBehaviorTypes`. `Draft`'s behavior `type` becomes `string`. Add `const behaviorTypes = useBehaviorTypes();` next to the other hooks.
2. Counts:

```tsx
  const typeCounts: Record<string, number> = {};
  for (const b of buckets) {
    for (const [ty, n] of Object.entries(b.counts)) typeCounts[ty] = (typeCounts[ty] ?? 0) + n;
  }
  const incidentKeys = incidentTypeKeys(behaviorTypes, typeCounts);
  const viewOf = (key: string) => behaviorView(behaviorTypes, key, t);
  const colorBase = (key: string) =>
    th.category[viewOf(key).color as keyof typeof th.category].base;
  const activeTypes = behaviorTypes.filter((ty) => ty.active);
  const praiseCount = myBehavior.filter(
    (r) => behaviorPoints(r) > 0 && (!windowStart || r.date >= windowStart),
  ).length;
```

3. Report: `reportIncidentTotal = reportBehavior.filter((r) => behaviorPoints(r) < 0).length` and `reportPraise = reportBehavior.filter((r) => behaviorPoints(r) > 0).length`.
4. The add button uses `type: activeTypes[0]?.key ?? ''`. Edit uses `type: r.type`.
5. Tiles:

```tsx
              {['late', 'absent', 'missing_homework']
                .filter((key) => behaviorTypes.some((ty) => ty.key === key))
                .map((key) => (
                  <CountTile
                    key={key}
                    n={typeCounts[key] ?? 0}
                    label={viewOf(key).label}
                    color={viewOf(key).color}
                  />
                ))}
```

If `CountTile`'s `color` prop is a narrower union than `string`, widen the prop to `string` and cast at its `th.category` lookup.

6. Chart and legend: map over `incidentKeys` instead of `NEGATIVE_TYPES`, with `color: colorBase(ty)`, `backgroundColor: colorBase(ty)` and `{viewOf(ty).label}`.
7. `BehaviorCard` gets `view: { label: string; color: string }` in its props, passed as `view={viewOf(r.type)}`. Remove its `meta` constant and render `<Tag color={view.color}>{view.label}</Tag>`.
8. `BehaviorForm` gets `types: { value: string; label: string }[]`, passed as:

```tsx
                types={behaviorTypes
                  .filter((ty) => ty.active || ty.key === draft.type)
                  .map((ty) => ({ value: ty.key, label: viewOf(ty.key).label }))}
```

Its type picker becomes:

```tsx
      <ChipSelect
        label={t('assess_type')}
        value={draft.type}
        onChange={(v) => setDraft({ ...draft, type: v })}
        options={types}
      />
      {draft.type ? null : <Muted>{t('bh_none_active')}</Muted>}
```

and its Save button gets `disabled={!draft.type}`.

9. `saveBehavior` gains an error message, because a type can be turned off while the form is open:

```tsx
    onError: () => Alert.alert(t('err_generic_title'), t('bh_save_refused')),
```

- [ ] **Step 6: Remove the old list**

Delete `NEGATIVE_TYPES` from `shared/logic/assess.ts` and from the re-exports in `src/lib/assess.ts`.
Run: `grep -rn "NEGATIVE_TYPES\|RANK_NEGATIVE_PENALTY\|RANK_PRAISE_BONUS" src shared app server mobile/app mobile/lib test test-worker`
Expected: no output.

- [ ] **Step 7: Verify, commit, push**

Run: `cd mobile && npm test`. Expected: PASS.
**[owner-run]** `npx vitest run test/api-docs-completeness.test.ts` and `npx vitest run --config vitest.workers.config.js test-worker/api-docs.test.js`. Expected: PASS.
Run the free checks. Expected: all exit 0.

```bash
node scripts/changelog.mjs "The phone app reads behavior types from the school's list"
git add app/routes/api.behavior-types.tsx app/routes.ts server/api/docs/registry.ts shared/api-contract.ts docs/api.md mobile/lib/types.ts mobile/lib/contract-check.ts mobile/lib/endpoints.ts mobile/lib/query.ts mobile/lib/staff-data.ts "mobile/app/(app)/assessments.tsx" mobile/test/behavior-types.test.ts shared/logic/assess.ts src/lib/assess.ts test-worker/api-docs.test.js CHANGELOG.md
git commit -m "feat(mobile): managed behavior types"
git push origin main
```

---

### Task 7: The admin section on `/config`

**Files:**
- Create: `src/config/use-drag-order.ts`, `src/config/behavior-types-section.tsx`
- Modify: `app/routes/config.tsx`, `src/screens-config.tsx`, `shared/i18n/strings.ts`, `shared/walkthrough.ts`, `e2e/crud-assess.spec.ts`
- Test: `e2e/crud-config3.spec.ts`

**Interfaces:**
- Consumes: `listWithUsage`, `create`, `update`, `remove`, `reorder`, `BehaviorTypeInput`, `BehaviorTypeReorder`.
- Produces: intents `create-behavior-type`, `update-behavior-type`, `delete-behavior-type`, `reorder-behavior-types`.

- [ ] **Step 1: Write the e2e spec**

Append to `e2e/crud-config3.spec.ts`, reusing its imports and adding any of `test, expect, crudGuard, openConfigEntry, signInStaff, ui` it lacks:

```ts
test.describe('CRUD: behavior types', () => {
  crudGuard();

  test('create with points, log it, blocked delete, turn off, clean up', async ({ page }) => {
    const k = ui(page);
    const name = `E2E behavior ${Date.now()}`;
    const note = `E2E note ${Date.now()}`;
    await signInStaff(page);
    await page.goto('/config');
    let card = await openConfigEntry(page, 'Behavior types');
    const row = () => card.locator('.lrow', { hasText: name });

    await card.getByRole('button', { name: 'Add behavior type' }).click();
    const form = k.on(k.dlgOf('Add behavior type').last());
    await form.textIn('Behavior name').fill(name);
    await form.textIn('Points').fill('-2.5');
    let post = k.posted('/config');
    await k.dlgOf('Add behavior type').last().getByRole('button', { name: 'Save' }).click();
    await post;
    await expect(row().getByText('-2.5')).toBeVisible();

    // Protected types offer no delete.
    const late = card.locator('.lrow').filter({ has: page.getByText('Late', { exact: true }) });
    await expect(late.getByRole('button', { name: 'Delete' })).toHaveCount(0);

    // Log a record with it.
    await page.goto('/assessments');
    await page.getByRole('tab', { name: 'Attitude & behavior' }).click();
    await page.getByRole('button', { name: 'Log behavior' }).click();
    await k.pickSel('Type', name);
    await k.textIn('Notes').fill(note);
    post = k.posted('/assessments');
    await k.submit().click();
    await post;
    const rec = page.locator('.lrow', { hasText: note });
    await expect(rec.getByText(name)).toBeVisible();

    // Now it is used: no delete, but it can be turned off.
    await page.goto('/config');
    card = await openConfigEntry(page, 'Behavior types');
    await expect(row().getByRole('button', { name: 'Delete' })).toHaveCount(0);
    await row().getByRole('button', { name: 'Deactivate' }).click();
    post = k.posted('/config');
    await k.dlgOf('Deactivate').last().getByRole('button', { name: 'Confirm' }).click();
    await post;
    await expect(row().getByText('Inactive')).toBeVisible();

    // Clean up: the record first, then the type.
    await page.goto('/assessments');
    await page.getByRole('tab', { name: 'Attitude & behavior' }).click();
    await rec.getByRole('button', { name: 'Delete' }).click();
    post = k.posted('/assessments');
    await k.dlgOf('Delete').getByRole('button', { name: 'Confirm' }).click();
    await post;
    await page.goto('/config');
    card = await openConfigEntry(page, 'Behavior types');
    await row().getByRole('button', { name: 'Delete' }).click();
    post = k.posted('/config');
    await k.confirmDanger('Delete behavior type?').click();
    await post;
    await expect(row()).toHaveCount(0);
  });
});
```

In `e2e/crud-assess.spec.ts`, change the comment `// Defaults (type "Late", today's date)` to `// Defaults (the first active type, "Late" after a reset, and today's date)`.

- [ ] **Step 2: Strings**

English, after `cfg_types_sub`:

```ts
  bt_title: 'Behavior types',
  bt_sub: 'What a teacher can log, and what it costs in the rankings',
  bt_add: 'Add behavior type',
  bt_edit: 'Edit behavior type',
  bt_name: 'Behavior name',
  bt_points: 'Points',
  bt_points_hint: 'From -10 to 10. Below 0 is a violation, above 0 is praise, 0 has no effect.',
  bt_color: 'Color',
  bt_history_hint: 'New points apply to records logged from now on. Old records keep their points.',
  bt_empty: 'No behavior types yet',
  bt_delete_q: 'Delete behavior type?',
  bt_protected: 'Built in. Cannot be deleted.',
  bt_in_use: 'In use. Turn it off instead of deleting it.',
  bt_points_bad: 'Enter a number from -10 to 10 with at most one decimal.',
```

Vietnamese, after `cfg_types_sub`:

```ts
    bt_title: 'Loại ghi nhận',
    bt_sub: 'Những gì giáo viên có thể ghi nhận và điểm tính vào bảng xếp hạng',
    bt_add: 'Thêm loại ghi nhận',
    bt_edit: 'Sửa loại ghi nhận',
    bt_name: 'Tên loại ghi nhận',
    bt_points: 'Điểm',
    bt_points_hint: 'Từ -10 đến 10. Dưới 0 là vi phạm, trên 0 là tuyên dương, 0 không ảnh hưởng.',
    bt_color: 'Màu',
    bt_history_hint: 'Điểm mới chỉ áp dụng cho ghi nhận từ bây giờ. Ghi nhận cũ giữ nguyên điểm.',
    bt_empty: 'Chưa có loại ghi nhận nào',
    bt_delete_q: 'Xoá loại ghi nhận?',
    bt_protected: 'Loại có sẵn, không xoá được.',
    bt_in_use: 'Đang được dùng. Hãy tắt thay vì xoá.',
    bt_points_bad: 'Nhập số từ -10 đến 10, tối đa một chữ số thập phân.',
```

- [ ] **Step 3: Route**

`app/routes/config.tsx`: import `* as behaviorTypesSvc from '../../server/services/behavior-types'`, `isValidation` from `../../server/errors`, and `BehaviorTypeInput`, `BehaviorTypeReorder` from the schemas. In the loader add `behaviorTypes` to the end of the destructuring, `behaviorTypesSvc.listWithUsage(db)` to the end of the `Promise.all`, and `behaviorTypes` to the return. Before `if (intent === 'create-criterion')`:

```ts
    if (intent === 'create-behavior-type') {
      const parsed = BehaviorTypeInput.safeParse(raw);
      if (!parsed.success) {
        return Response.json({ errors: parsed.error.flatten() }, { status: 400 });
      }
      await behaviorTypesSvc.create(db, parsed.data);
      return { ok: true };
    }

    if (intent === 'update-behavior-type') {
      if (!id) return Response.json({ error: 'missing id' }, { status: 400 });
      const parsed = parsePatch(BehaviorTypeInput, raw);
      if (!parsed.success) {
        return Response.json({ errors: parsed.error.flatten() }, { status: 400 });
      }
      await behaviorTypesSvc.update(db, id, parsed.data);
      return { ok: true };
    }

    if (intent === 'delete-behavior-type') {
      if (!id) return Response.json({ error: 'missing id' }, { status: 400 });
      await behaviorTypesSvc.remove(db, id);
      return { ok: true };
    }

    if (intent === 'reorder-behavior-types') {
      let ids: unknown;
      try {
        ids = JSON.parse((formData.get('ids') as string) ?? '');
      } catch {
        return Response.json({ error: 'invalid ids' }, { status: 400 });
      }
      const parsed = BehaviorTypeReorder.safeParse({ ids });
      if (!parsed.success) {
        return Response.json({ errors: parsed.error.flatten() }, { status: 400 });
      }
      await behaviorTypesSvc.reorder(db, parsed.data.ids);
      return { ok: true };
    }
```

Change the final catch:

```ts
  } catch (e) {
    // A service refusal carries its own code; everything else here is a UNIQUE violation.
    if (isValidation(e)) return Response.json({ error: e.message }, { status: 400 });
    return Response.json({ error: 'duplicate' }, { status: 400 });
  }
```

Other services used by this route may already throw `ValidationError`. Run `grep -rn "new ValidationError" server/services` and confirm no `/config` screen depends on receiving `duplicate` for one of them.

- [ ] **Step 4: Drag hook**

Create `src/config/use-drag-order.ts`:

```ts
import React from 'react';

/**
 * Drag-to-reorder state for one list: previews the order while dragging, hands the final id order to
 * `onCommit`, and falls back to the server's order once the save settles.
 */
export function useDragOrder<T extends { id: string }>(
  rows: T[],
  saving: boolean,
  onCommit: (ids: string[]) => void,
) {
  const [dragId, setDragId] = React.useState<string | null>(null);
  const [localOrder, setLocalOrder] = React.useState<string[] | null>(null);
  const pending = React.useRef(false);

  const ordered = React.useMemo(() => {
    if (!localOrder) return rows;
    const byId = new Map(rows.map((r) => [r.id, r]));
    const out = localOrder.flatMap((id) => byId.get(id) ?? []);
    for (const r of rows) if (!localOrder.includes(r.id)) out.push(r);
    return out;
  }, [rows, localOrder]);

  React.useEffect(() => {
    if (!saving && pending.current) {
      pending.current = false;
      setLocalOrder(null);
    }
  }, [saving]);

  const previewMove = (srcId: string, overId: string) =>
    setLocalOrder((prev) => {
      const cur = prev ?? rows.map((r) => r.id);
      const from = cur.indexOf(srcId);
      const to = cur.indexOf(overId);
      if (from < 0 || to < 0 || from === to) return prev;
      const next = cur.slice();
      next.splice(from, 1);
      next.splice(to, 0, srcId);
      return next;
    });

  const commit = () => {
    setDragId(null);
    if (!localOrder) return;
    if (localOrder.join('|') === rows.map((r) => r.id).join('|')) {
      setLocalOrder(null);
      return;
    }
    onCommit(localOrder);
    pending.current = true;
  };

  /** Spread onto each row element. */
  const rowProps = (id: string) => ({
    className: 'lrow' + (dragId === id ? ' is-dragging' : ''),
    draggable: true,
    onDragStart: (e: React.DragEvent) => {
      setDragId(id);
      e.dataTransfer.effectAllowed = 'move';
      e.dataTransfer.setData('text/plain', id);
    },
    onDragOver: (e: React.DragEvent) => {
      e.preventDefault();
      e.dataTransfer.dropEffect = 'move';
      if (dragId && dragId !== id) previewMove(dragId, id);
    },
    onDrop: (e: React.DragEvent) => e.preventDefault(),
    onDragEnd: commit,
  });

  return { ordered, rowProps };
}
```

The two existing copies of this logic in `src/screens-config.tsx` stay as they are. Converting them is a separate change.

- [ ] **Step 5: Section**

Create `src/config/behavior-types-section.tsx`:

```tsx
import React from 'react';
import { useFetcher } from 'react-router';
import { DS } from '../ds/index.js';
import { MIcon } from '../icons.jsx';
import { ColorPicker, Empty, Modal, useConfirm } from '../ui.jsx';
import { colorOf } from '../lib/core.js';
import { useLang, locale } from '../lib/i18n.jsx';
import {
  ALWAYS_ACTIVE_BEHAVIOR_KEYS,
  PROTECTED_BEHAVIOR_KEYS,
  behaviorView,
} from '../lib/assess.js';
import type { BehaviorTypeRow } from '../../server/services/behavior-types.js';
import { useDragOrder } from './use-drag-order.js';

const { Button, IconButton, Badge } = DS;

export type BehaviorTypeConfigRow = BehaviorTypeRow & { used: boolean };

type Draft = {
  id?: string;
  name: string;
  points: string;
  color: string;
  /** The translated name of a built-in nobody renamed. Saving it back unchanged keeps it translated. */
  defaultName?: string;
};

const ERROR_KEYS: Record<string, string> = {
  duplicate: 'cfg_duplicate',
  protected: 'bt_protected',
  in_use: 'bt_in_use',
};

const validPoints = (s: string) => {
  const n = Number(s);
  return s.trim() !== '' && n >= -10 && n <= 10 && Math.abs(n * 10 - Math.round(n * 10)) < 1e-9;
};

/** Behavior types with their ranking points. Renders its body only, like every /config section. */
export function BehaviorTypesSection({ rows }: { rows: BehaviorTypeConfigRow[] }) {
  const fetcher = useFetcher<{ ok?: boolean; error?: string; errors?: unknown }>();
  const { t, lang } = useLang();
  const [confirm, confirmNode] = useConfirm();
  const [draft, setDraft] = React.useState<Draft | null>(null);
  const savingDraft = React.useRef(false);

  const send = (intent: string, fields: Record<string, string>) => {
    const fd = new FormData();
    fd.set('intent', intent);
    for (const [k, v] of Object.entries(fields)) fd.set(k, v);
    fetcher.submit(fd, { action: '/config', method: 'post' });
  };

  const { ordered, rowProps } = useDragOrder(rows, fetcher.state !== 'idle', (ids) =>
    send('reorder-behavior-types', { ids: JSON.stringify(ids) }),
  );

  // Stay open on a refusal, so "that name is taken" lands next to the name.
  React.useEffect(() => {
    if (fetcher.state !== 'idle' || !savingDraft.current) return;
    savingDraft.current = false;
    if (fetcher.data?.ok) setDraft(null);
  }, [fetcher.state, fetcher.data]);

  const failed = fetcher.state === 'idle' && (fetcher.data?.error || fetcher.data?.errors);
  const errorNode = failed ? (
    <div role="alert" style={{ color: 'var(--danger)', fontSize: 'var(--text-sm)' }}>
      {t(ERROR_KEYS[fetcher.data?.error ?? ''] ?? 'err_generic_msg')}
    </div>
  ) : null;

  const save = (d: Draft) => {
    const name = d.name.trim();
    savingDraft.current = true;
    send(d.id ? 'update-behavior-type' : 'create-behavior-type', {
      ...(d.id ? { id: d.id } : {}),
      name: name === d.defaultName ? '' : name,
      points: d.points,
      color: d.color,
    });
  };

  const toggleActive = async (row: BehaviorTypeConfigRow, label: string) => {
    if (row.active) {
      const ok = await confirm({ title: t('cfg_deactivate'), message: `${label}?`, danger: true });
      if (!ok) return;
    }
    send('update-behavior-type', { id: row.id, active: String(!row.active) });
  };

  const del = async (row: BehaviorTypeConfigRow, label: string) => {
    const ok = await confirm({
      title: t('bt_delete_q'),
      message: `${label}?`,
      confirmLabel: t('delete'),
      danger: true,
    });
    if (ok) send('delete-behavior-type', { id: row.id });
  };

  const fmtPoints = (n: number) =>
    (n > 0 ? '+' : '') + n.toLocaleString(locale(lang), { maximumFractionDigits: 1 });
  const pointsOk = draft ? validPoints(draft.points) : false;
  // A blank name is allowed only where it means "back to the default name".
  const nameOk = draft ? draft.name.trim() !== '' || draft.defaultName !== undefined : false;

  return (
    <>
      <div className="m-spread" style={{ gap: 12, marginBottom: 12 }}>
        <span className="m-muted" style={{ fontSize: 'var(--text-sm)' }}>
          {t('bt_history_hint')}
        </span>
        <Button
          variant="primary"
          iconLeft={<MIcon name="plus" size={18} />}
          onClick={() => setDraft({ name: '', points: '-1', color: 'orange' })}
        >
          {t('bt_add')}
        </Button>
      </div>
      {!draft && errorNode}
      {ordered.length ? (
        <div className="m-stack">
          {ordered.map((row) => {
            const { label } = behaviorView(rows, row.key, t);
            const c = colorOf(row.color);
            const isProtected = PROTECTED_BEHAVIOR_KEYS.includes(row.key);
            const why = isProtected ? t('bt_protected') : row.used ? t('bt_in_use') : null;
            return (
              <div key={row.id} {...rowProps(row.id)}>
                <span className="lrow__grip" title={t('cfg_drag_reorder')} aria-hidden="true">
                  <MIcon name="grip" size={16} />
                </span>
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div className="m-row" style={{ gap: 10, flexWrap: 'wrap' }}>
                    <span className="lrow__title">{label}</span>
                    <span
                      className="mchip"
                      style={{ background: c.soft, color: c.ink, fontWeight: 700 }}
                    >
                      {fmtPoints(row.points)}
                    </span>
                    <Badge color={row.active ? 'green' : 'neutral'}>
                      {row.active ? t('cfg_active') : t('cfg_inactive')}
                    </Badge>
                  </div>
                  {why && (
                    <div className="m-muted" style={{ fontSize: 'var(--text-xs)' }}>
                      {why}
                    </div>
                  )}
                </div>
                <div className="lrow__actions">
                  <IconButton
                    label={t('edit')}
                    size="sm"
                    onClick={() =>
                      setDraft({
                        id: row.id,
                        name: label,
                        points: String(row.points),
                        color: row.color,
                        defaultName:
                          row.key === row.id ? undefined : behaviorView([], row.key, t).label,
                      })
                    }
                  >
                    <MIcon name="edit" size={16} />
                  </IconButton>
                  {!ALWAYS_ACTIVE_BEHAVIOR_KEYS.includes(row.key) && (
                    <Button
                      variant="secondary"
                      size="sm"
                      onClick={() => void toggleActive(row, label)}
                    >
                      {row.active ? t('cfg_deactivate') : t('cfg_activate')}
                    </Button>
                  )}
                  {!why && (
                    <IconButton label={t('delete')} size="sm" onClick={() => void del(row, label)}>
                      <MIcon name="trash" size={16} />
                    </IconButton>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      ) : (
        <Empty icon="flag" title={t('bt_empty')} />
      )}

      {draft && (
        <Modal
          open
          onClose={() => setDraft(null)}
          title={draft.id ? t('bt_edit') : t('bt_add')}
          width={460}
          footer={
            <>
              <Button variant="secondary" onClick={() => setDraft(null)}>
                {t('cancel')}
              </Button>
              <Button
                variant="primary"
                disabled={!nameOk || !pointsOk || fetcher.state !== 'idle'}
                onClick={() => save(draft)}
              >
                {t('save')}
              </Button>
            </>
          }
        >
          <div className="mochi-field">
            <label className="mochi-field__label">{t('bt_name')}</label>
            <input
              className="mochi-input"
              autoFocus
              maxLength={100}
              placeholder={draft.defaultName}
              value={draft.name}
              onChange={(e) => setDraft((d) => (d ? { ...d, name: e.target.value } : d))}
            />
          </div>
          <div className="mochi-field">
            <label className="mochi-field__label">{t('bt_points')}</label>
            <input
              className="mochi-input"
              type="number"
              min={-10}
              max={10}
              step={0.1}
              value={draft.points}
              onChange={(e) => setDraft((d) => (d ? { ...d, points: e.target.value } : d))}
            />
            <span className="mochi-field__hint">
              {pointsOk ? t('bt_points_hint') : t('bt_points_bad')}
            </span>
          </div>
          <ColorPicker
            label={t('bt_color')}
            value={draft.color}
            onChange={(v) => setDraft((d) => (d ? { ...d, color: v } : d))}
          />
          {errorNode}
        </Modal>
      )}
      {confirmNode}
    </>
  );
}
```

`row.key === row.id` identifies a custom type: `create` uses one UUID for both, and built-ins have a slug key.

`src/screens-config.tsx`: import `BehaviorTypesSection` and `type BehaviorTypeConfigRow` from `./config/behavior-types-section.js`. Add `behaviorTypes: BehaviorTypeConfigRow[];` to `ConfigLoaderData` and to the destructuring in `SystemConfigScreen`. Change `listSummary`'s parameter to `rows: { active: boolean }[]`. Add this entry right after `types`:

```tsx
        {
          id: 'behaviorTypes',
          icon: 'flag',
          title: t('bt_title'),
          sub: t('bt_sub'),
          summary: listSummary(behaviorTypes),
          width: 680,
          render: () => <BehaviorTypesSection rows={behaviorTypes} />,
        },
```

- [ ] **Step 6: Walkthrough**

In `shared/walkthrough.ts`, story `setup-config`: change the title to `'Configure assessment types, behavior types and remark criteria'`, add `'crud-config3.spec.ts'` to `specs`, and append after the last step:

```ts
      { kind: 'check', text: 'Close this modal and open the Behavior types row' },
      {
        kind: 'click',
        text: 'Click Add behavior type',
        target: { button: 'Add behavior type' },
        opensDialog: 'Add behavior type',
      },
      {
        kind: 'fill',
        text: 'Form pre-filled with a placeholder name. Points start at -1.',
        dialog: 'Add behavior type',
        fields: [{ field: 'Behavior name', value: 'WALKTHROUGH Talking' }],
      },
      { kind: 'submit', text: 'Press Save', target: { button: 'Save' }, post: '/config' },
      {
        kind: 'check',
        text: 'Late, Absent and Missed practice have no Delete button and say why. Do not change the points of a real type here: they apply to every record logged afterwards.',
      },
      {
        kind: 'click',
        text: 'Cleanup: press Delete on the WALKTHROUGH Talking row',
        target: { button: 'Delete', within: 'WALKTHROUGH Talking' },
        opensDialog: 'Delete behavior type?',
      },
      {
        kind: 'submit',
        text: 'Cleanup: confirm with Delete',
        target: { button: 'Delete' },
        post: '/config',
      },
```

Change the two earlier labels "Cleanup 1 of 2" and "Cleanup 2 of 2" to "Cleanup".

- [ ] **Step 7: Verify, commit, push**

**[owner-run]** `npx vitest run test/walkthrough.test.ts`. Expected: PASS.
**[owner-run]** `npm run test:env:setup`, then `npm run test:e2e:staging` (about 4 minutes, redeploys calendar-test). Expected: no failures beyond the known baseline.
Run the free checks. Expected: all exit 0.

```bash
node scripts/changelog.mjs "Config has a Behavior types section: add, rename, recolor, reorder, turn off, and set ranking points"
git add src/config/use-drag-order.ts src/config/behavior-types-section.tsx app/routes/config.tsx src/screens-config.tsx shared/i18n/strings.ts shared/walkthrough.ts e2e/crud-config3.spec.ts e2e/crud-assess.spec.ts CHANGELOG.md
git commit -m "feat(config): admins manage behavior types and their points"
git push origin main
```

---

### Task 8: Release check

- [ ] **Step 1:** Use the `pipeline-verify` skill for the last commit. Report the Actions run, the migrations and the OTA separately.
- [ ] **Step 2:** On the live site as an admin, open Config → Behavior types. Expected: 8 rows, "Praise" at +0.5 and the rest at −1. Change nothing.
- [ ] **Step 3:** Compare one past month on `/rankings` with a screenshot taken before Task 1. Expected: identical totals.
- [ ] **Step 4:** Phones. If `EXPO_TOKEN` is still unset, the OTA is not published. Report that and ask the owner before publishing by hand.

**Rollback:** revert the Task 7 commit to hide the admin screen. Reverting further back than Task 4 makes custom types stop counting in rankings. No revert needs a migration.
