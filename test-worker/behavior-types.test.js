import { describe, it, expect } from 'vitest';
import { env } from 'cloudflare:test';
import { createRawDb } from '../server/db/internal';
import { TenantDb, PRIMARY_TENANT_ID } from '../server/db/index';
import { behaviorRecords, tenants } from '../server/db/schema';
import * as peopleSvc from '../server/services/people';
import * as svc from '../server/services/behavior-types';
import * as assessSvc from '../server/services/assessments';
import { seedTenantDefaults } from '../server/services/tenant-defaults';
import { buildReportCard } from '../server/services/report-card';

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

    const used = await svc.create(d, {
      name: uniq('Used'),
      points: -1,
      color: 'blue',
      active: true,
    });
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

    // Changing an existing record's type is checked like a new one.
    await expect(assessSvc.updateBehavior(d, rec.id, { type: 'nope' })).rejects.toThrow(
      'unknown_type',
    );
    const other = await assessSvc.createBehavior(d, { ...input, type: 'other' });
    await expect(assessSvc.updateBehavior(d, other.id, { type: ty.key })).rejects.toThrow(
      'inactive_type',
    );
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

  it('puts custom violations on the monthly report, with their names', async () => {
    const d = db();
    const s = await peopleSvc.createStudent(d, { name: uniq('R'), color: 'blue', classIds: [] });
    const bad = await svc.create(d, { name: uniq('Bad'), points: -2, color: 'rose', active: true });
    const good = await svc.create(d, {
      name: uniq('Good'),
      points: 1,
      color: 'green',
      active: true,
    });
    for (const type of [bad.key, good.key, 'praise', 'late', 'other']) {
      await assessSvc.createBehavior(d, { studentId: s.id, date: '2026-05-02', type });
    }
    const { stats } = await buildReportCard(d, s.id, '2026-05');
    expect(stats.incidents).toEqual({ [bad.key]: 1, other: 1 }); // late stays off the slip
    expect(stats.incidentLabels).toEqual({ [bad.key]: bad.name });
    expect(stats.praiseCount).toBe(2);
  });
});
