import { eq, and, asc } from 'drizzle-orm';
import type { BatchItem } from 'drizzle-orm/batch';
import {
  scoreRecords,
  behaviorRecords,
  classes,
  curriculumUnits,
  monthlyRemarks,
  scoreHiddenStudents,
  scoreSheetOrders,
  students,
} from '../db/schema';
import type { TenantDb } from '../db/index';
import type {
  ClassScoresInput,
  ScoreHiddenInput,
  ScoreOrderInput,
  ScoreRecordInput,
  BehaviorRecordInput,
  MonthlyRemarkInput,
} from '../../shared/schemas';
import { behaviorPoints } from '../../shared/logic/assess';
import { record, recordCreate, recordDelete } from './audit';
import * as behaviorTypesSvc from './behavior-types';

function sameJson(a: unknown, b: unknown): boolean {
  try {
    return JSON.stringify(a) === JSON.stringify(b);
  } catch {
    return false;
  }
}

export type ScoreRow = {
  id: string;
  studentId: string;
  classId: string | null;
  date: string;
  score: number;
  assessmentTypeId: string | null;
  /** The unit it was scored for on the whole-class sheet; null for every other score. */
  unitId: string | null;
  /** How many questions the score was out of; null when not recorded. */
  questionCount: number | null;
  notes: string | null;
};

export type BehaviorRow = {
  id: string;
  studentId: string;
  classId: string | null;
  date: string;
  type: string;
  points: number;
  notes: string | null;
};

function mapScore(r: typeof scoreRecords.$inferSelect): ScoreRow {
  return {
    id: r.id,
    studentId: r.studentId,
    classId: r.classId,
    date: r.date,
    score: r.score,
    assessmentTypeId: r.assessmentTypeId,
    unitId: r.unitId,
    questionCount: r.questionCount,
    notes: r.notes,
  };
}

function mapBehavior(r: typeof behaviorRecords.$inferSelect): BehaviorRow {
  return {
    id: r.id,
    studentId: r.studentId,
    classId: r.classId,
    date: r.date,
    type: r.type,
    points: behaviorPoints(r),
    notes: r.notes,
  };
}

export async function listScores(db: TenantDb): Promise<ScoreRow[]> {
  const rows = await db.raw
    .select()
    .from(scoreRecords)
    .where(db.own(scoreRecords))
    .orderBy(asc(scoreRecords.date));
  return rows.map(mapScore);
}

export async function createScore(db: TenantDb, input: ScoreRecordInput): Promise<ScoreRow> {
  const id = crypto.randomUUID();
  await db.insert(scoreRecords).values({
    id,
    studentId: input.studentId,
    classId: input.classId ?? null,
    date: input.date,
    score: input.score,
    assessmentTypeId: input.assessmentTypeId ?? null,
    notes: input.notes ?? null,
  });
  const rows = await db.raw
    .select()
    .from(scoreRecords)
    .where(db.own(scoreRecords, eq(scoreRecords.id, id)));
  const row = mapScore(rows[0]);
  recordCreate('assessment', id, { kind: 'score', ...row });
  return row;
}

export async function updateScore(
  db: TenantDb,
  id: string,
  patch: Partial<ScoreRecordInput>,
): Promise<ScoreRow> {
  const beforeRows = await db.raw
    .select()
    .from(scoreRecords)
    .where(db.own(scoreRecords, eq(scoreRecords.id, id)));
  const before = beforeRows[0] ? mapScore(beforeRows[0]) : undefined;
  const set: Partial<typeof scoreRecords.$inferInsert> = {};
  if (patch.studentId !== undefined) set.studentId = patch.studentId;
  if (patch.classId !== undefined) set.classId = patch.classId ?? null;
  if (patch.date !== undefined) set.date = patch.date;
  if (patch.score !== undefined) set.score = patch.score;
  if (patch.assessmentTypeId !== undefined) set.assessmentTypeId = patch.assessmentTypeId ?? null;
  if (patch.notes !== undefined) set.notes = patch.notes ?? null;
  if (Object.keys(set).length) {
    await db.update(scoreRecords, set, eq(scoreRecords.id, id));
  }
  const rows = await db.raw
    .select()
    .from(scoreRecords)
    .where(db.own(scoreRecords, eq(scoreRecords.id, id)));
  const after = mapScore(rows[0]);
  if (!sameJson(before, after)) {
    record({
      action: 'update',
      entityType: 'assessment',
      entityId: id,
      before,
      after,
      meta: { kind: 'score' },
    });
  }
  return after;
}

export async function removeScore(db: TenantDb, id: string): Promise<void> {
  await recordDelete(db, 'assessment', scoreRecords, id, { kind: 'score' });
  await db.delete(scoreRecords, eq(scoreRecords.id, id));
}

/**
 * Save one unit's scores for many students of a class as a single atomic write.
 *
 * Rows are matched against what is stored now, not against what the client last saw: a student
 * who already has a record for this unit gets it updated, so saving twice, or from two tabs,
 * corrects the score instead of adding a second one.
 */
export async function saveClassScores(db: TenantDb, input: ClassScoresInput): Promise<void> {
  const unit = await db.raw
    .select({ id: curriculumUnits.id })
    .from(curriculumUnits)
    .where(db.pool(curriculumUnits, eq(curriculumUnits.id, input.unitId)));
  if (!unit[0]) throw Response.json({ error: 'unit_not_found' }, { status: 404 });
  const rows = await db.raw
    .select()
    .from(scoreRecords)
    .where(
      db.own(
        scoreRecords,
        eq(scoreRecords.classId, input.classId),
        eq(scoreRecords.unitId, input.unitId),
      ),
    )
    .orderBy(asc(scoreRecords.date));
  const existing = rows.map(mapScore);

  const ops: BatchItem<'sqlite'>[] = [];
  const audits: (() => void)[] = [];
  for (const e of input.entries) {
    const own = existing.filter((r) => r.studentId === e.studentId);
    const before = own.find((r) => r.id === e.id) ?? own.at(-1);
    if (e.score === null) {
      if (!before) continue;
      ops.push(db.delete(scoreRecords, eq(scoreRecords.id, before.id)));
      audits.push(() =>
        record({
          action: 'delete',
          entityType: 'assessment',
          entityId: before.id,
          before: { kind: 'score', ...before },
        }),
      );
      continue;
    }
    const fields = {
      score: e.score,
      questionCount:
        e.questionCount === undefined ? (before?.questionCount ?? null) : e.questionCount,
      notes: e.notes || null,
    };
    if (before) {
      const after = { ...before, ...fields };
      if (sameJson(before, after)) continue;
      ops.push(db.update(scoreRecords, fields, eq(scoreRecords.id, before.id)));
      audits.push(() =>
        record({
          action: 'update',
          entityType: 'assessment',
          entityId: before.id,
          before,
          after,
          meta: { kind: 'score' },
        }),
      );
      continue;
    }
    const row: ScoreRow = {
      id: crypto.randomUUID(),
      studentId: e.studentId,
      classId: input.classId,
      date: input.date,
      assessmentTypeId: null,
      unitId: input.unitId,
      ...fields,
    };
    ops.push(db.insert(scoreRecords).values(row));
    audits.push(() => recordCreate('assessment', row.id, { kind: 'score', ...row }));
  }
  if (!ops.length) return;
  await db.batch(ops as [BatchItem<'sqlite'>, ...BatchItem<'sqlite'>[]]);
  for (const audit of audits) audit();
}

/** Every (class, student) hidden from that class's score sheet. */
export async function listScoreHidden(
  db: TenantDb,
): Promise<{ classId: string; studentId: string }[]> {
  return db.raw
    .select({ classId: scoreHiddenStudents.classId, studentId: scoreHiddenStudents.studentId })
    .from(scoreHiddenStudents)
    .where(db.own(scoreHiddenStudents));
}

/** Hide or show one student. Doing either twice is harmless. Scores are never touched. */
export async function setScoreHidden(db: TenantDb, input: ScoreHiddenInput): Promise<void> {
  const { classId, studentId, hidden } = input;
  const [cls, student] = await db.batch([
    db.raw
      .select({ id: classes.id })
      .from(classes)
      .where(db.own(classes, eq(classes.id, classId))),
    db.raw
      .select({ id: students.id })
      .from(students)
      .where(db.own(students, eq(students.id, studentId))),
  ]);
  if (!cls[0] || !student[0]) throw Response.json({ error: 'not_found' }, { status: 404 });
  if (hidden) {
    await db.insert(scoreHiddenStudents).values({ classId, studentId }).onConflictDoNothing();
  } else {
    await db.delete(
      scoreHiddenStudents,
      and(eq(scoreHiddenStudents.classId, classId), eq(scoreHiddenStudents.studentId, studentId)),
    );
  }
  record({
    action: 'update',
    entityType: 'class',
    entityId: classId,
    after: { scoreSheet: { studentId, hidden } },
  });
}

/** Every class whose score sheet has been put in an order of its own. */
export async function listScoreOrders(
  db: TenantDb,
): Promise<{ classId: string; studentIds: string[] }[]> {
  return db.raw
    .select({ classId: scoreSheetOrders.classId, studentIds: scoreSheetOrders.studentIds })
    .from(scoreSheetOrders)
    .where(db.own(scoreSheetOrders));
}

/** Replace a class's order. Ids are not checked: one that is not in the class is never shown. */
export async function setScoreOrder(db: TenantDb, input: ScoreOrderInput): Promise<void> {
  const { classId } = input;
  const studentIds = [...new Set(input.studentIds)];
  const cls = await db.raw
    .select({ id: classes.id })
    .from(classes)
    .where(db.own(classes, eq(classes.id, classId)));
  if (!cls[0]) throw Response.json({ error: 'not_found' }, { status: 404 });
  await db
    .insert(scoreSheetOrders)
    .values({ classId, studentIds })
    .onConflictDoUpdate({ target: scoreSheetOrders.classId, set: { studentIds } });
  record({
    action: 'update',
    entityType: 'class',
    entityId: classId,
    after: { scoreSheet: { order: studentIds } },
  });
}

export async function listBehavior(db: TenantDb): Promise<BehaviorRow[]> {
  const rows = await db.raw
    .select()
    .from(behaviorRecords)
    .where(db.own(behaviorRecords))
    .orderBy(asc(behaviorRecords.date));
  return rows.map(mapBehavior);
}

export async function createBehavior(
  db: TenantDb,
  input: BehaviorRecordInput,
): Promise<BehaviorRow> {
  const type = await behaviorTypesSvc.requireActive(db, input.type);
  const id = crypto.randomUUID();
  await db.insert(behaviorRecords).values({
    id,
    studentId: input.studentId,
    classId: input.classId ?? null,
    date: input.date,
    type: input.type,
    points: type.points,
    notes: input.notes ?? null,
  });
  const rows = await db.raw
    .select()
    .from(behaviorRecords)
    .where(db.own(behaviorRecords, eq(behaviorRecords.id, id)));
  const row = mapBehavior(rows[0]);
  recordCreate('assessment', id, { kind: 'behavior', ...row });
  return row;
}

export async function updateBehavior(
  db: TenantDb,
  id: string,
  patch: Partial<BehaviorRecordInput>,
): Promise<BehaviorRow> {
  const beforeRows = await db.raw
    .select()
    .from(behaviorRecords)
    .where(db.own(behaviorRecords, eq(behaviorRecords.id, id)));
  const before = beforeRows[0] ? mapBehavior(beforeRows[0]) : undefined;
  const set: Partial<typeof behaviorRecords.$inferInsert> = {};
  if (patch.studentId !== undefined) set.studentId = patch.studentId;
  if (patch.classId !== undefined) set.classId = patch.classId ?? null;
  if (patch.date !== undefined) set.date = patch.date;
  // Only a real change of type re-copies the points. The web form resends every field, so an
  // edited note must not re-price the record or trip over a type that was since turned off.
  if (patch.type !== undefined && patch.type !== before?.type) {
    const type = await behaviorTypesSvc.requireActive(db, patch.type);
    set.type = type.key;
    set.points = type.points;
  }
  if (patch.notes !== undefined) set.notes = patch.notes ?? null;
  if (Object.keys(set).length) {
    await db.update(behaviorRecords, set, eq(behaviorRecords.id, id));
  }
  const rows = await db.raw
    .select()
    .from(behaviorRecords)
    .where(db.own(behaviorRecords, eq(behaviorRecords.id, id)));
  const after = mapBehavior(rows[0]);
  if (!sameJson(before, after)) {
    record({
      action: 'update',
      entityType: 'assessment',
      entityId: id,
      before,
      after,
      meta: { kind: 'behavior' },
    });
  }
  return after;
}

export async function removeBehavior(db: TenantDb, id: string): Promise<void> {
  await recordDelete(db, 'assessment', behaviorRecords, id, { kind: 'behavior' });
  await db.delete(behaviorRecords, eq(behaviorRecords.id, id));
}

export type RemarkRow = {
  id: string;
  studentId: string;
  month: string;
  /** remark_criteria id -> 1-5 rating. Keys for deleted criteria may linger; no screen renders them. */
  ratings: Record<string, number>;
  comment: string | null;
  staffId: string | null;
  createdAt: string | null;
  updatedAt: string | null;
  /** When the slip image last reached a family chat; null = never sent. */
  sentAt: string | null;
};

function mapRemark(r: typeof monthlyRemarks.$inferSelect): RemarkRow {
  let ratings: Record<string, number> = {};
  try {
    ratings = JSON.parse(r.ratings);
  } catch {
    // A corrupt row renders as an unrated report rather than a 500.
  }
  return {
    id: r.id,
    studentId: r.studentId,
    month: r.month,
    ratings,
    comment: r.comment,
    staffId: r.staffId,
    createdAt: r.createdAt,
    updatedAt: r.updatedAt,
    sentAt: r.sentAt,
  };
}

export async function listRemarks(db: TenantDb): Promise<RemarkRow[]> {
  const rows = await db.raw
    .select()
    .from(monthlyRemarks)
    .where(db.own(monthlyRemarks))
    .orderBy(asc(monthlyRemarks.month));
  return rows.map(mapRemark);
}

/** One student's report for one month, or null. The printable slip loads exactly this. */
export async function getRemark(
  db: TenantDb,
  studentId: string,
  month: string,
): Promise<RemarkRow | null> {
  const rows = await db.raw
    .select()
    .from(monthlyRemarks)
    .where(
      db.own(
        monthlyRemarks,
        and(eq(monthlyRemarks.studentId, studentId), eq(monthlyRemarks.month, month)),
      ),
    );
  return rows[0] ? mapRemark(rows[0]) : null;
}

/**
 * UPSERT on (student_id, month). There is exactly one report per student per month, so a second
 * "create" from a client that had not seen the first must land on the same row rather than fail
 * the UNIQUE constraint — the teacher would only see an opaque 500 for what is a save.
 */
export async function createRemark(
  db: TenantDb,
  input: MonthlyRemarkInput,
  staffId: string | null,
): Promise<RemarkRow> {
  const before = await getRemark(db, input.studentId, input.month);
  const now = new Date().toISOString();
  const fields = {
    ratings: JSON.stringify(input.ratings),
    comment: input.comment ?? null,
    staffId,
    updatedAt: now,
  };
  await db
    .insert(monthlyRemarks)
    .values({
      id: crypto.randomUUID(),
      studentId: input.studentId,
      month: input.month,
      createdAt: now,
      ...fields,
    })
    .onConflictDoUpdate({
      target: [monthlyRemarks.studentId, monthlyRemarks.month],
      // created_at and sent_at deliberately survive the upsert: first save and delivery are
      // historical facts a re-save must not rewrite.
      set: fields,
    });
  const after = (await getRemark(db, input.studentId, input.month))!;
  if (!before) recordCreate('assessment', after.id, { kind: 'remark', ...after });
  else if (!sameJson(before, after)) {
    record({
      action: 'update',
      entityType: 'assessment',
      entityId: after.id,
      before,
      after,
      meta: { kind: 'remark' },
    });
  }
  return after;
}

export async function updateRemark(
  db: TenantDb,
  id: string,
  patch: Partial<MonthlyRemarkInput>,
  staffId: string | null,
): Promise<RemarkRow> {
  const beforeRows = await db.raw
    .select()
    .from(monthlyRemarks)
    .where(db.own(monthlyRemarks, eq(monthlyRemarks.id, id)));
  const before = beforeRows[0] ? mapRemark(beforeRows[0]) : undefined;
  const set: Partial<typeof monthlyRemarks.$inferInsert> = {};
  if (patch.studentId !== undefined) set.studentId = patch.studentId;
  if (patch.month !== undefined) set.month = patch.month;
  if (patch.ratings !== undefined) set.ratings = JSON.stringify(patch.ratings);
  if (patch.comment !== undefined) set.comment = patch.comment ?? null;
  if (Object.keys(set).length) {
    set.staffId = staffId;
    set.updatedAt = new Date().toISOString();
    await db.update(monthlyRemarks, set, eq(monthlyRemarks.id, id));
  }
  const rows = await db.raw
    .select()
    .from(monthlyRemarks)
    .where(db.own(monthlyRemarks, eq(monthlyRemarks.id, id)));
  const after = mapRemark(rows[0]);
  if (!sameJson(before, after)) {
    record({
      action: 'update',
      entityType: 'assessment',
      entityId: id,
      before,
      after,
      meta: { kind: 'remark' },
    });
  }
  return after;
}

export async function removeRemark(db: TenantDb, id: string): Promise<void> {
  await recordDelete(db, 'assessment', monthlyRemarks, id, { kind: 'remark' });
  await db.delete(monthlyRemarks, eq(monthlyRemarks.id, id));
}

/**
 * Stamp the moment a slip image for this remark reached at least one family chat.
 * Called by /zalo-send-card only after Zalo accepted the photo — never speculatively.
 * A repeat send simply moves the stamp forward; "last sent" is the honest reading.
 */
export async function markRemarkSent(db: TenantDb, id: string): Promise<void> {
  await db.update(monthlyRemarks, { sentAt: new Date().toISOString() }, eq(monthlyRemarks.id, id));
}
