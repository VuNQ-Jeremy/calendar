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
  return [(STRINGS.en as Record<string, string>)[tk], (STRINGS.vi as Record<string, string>)[tk]];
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
