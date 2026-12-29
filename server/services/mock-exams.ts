import { and, asc, desc, eq, inArray } from 'drizzle-orm';
import type { BatchItem } from 'drizzle-orm/batch';
import { classes, mockExamResults, mockExams, students } from '../db/schema';
import { chunk, rowsPerStatement, SCOPED_MAX_BOUND_PARAMS, type TenantDb } from '../db/index';
import type { MockExamInput, MockResultsInput } from '../../shared/schemas';
import { examHistory, topRanking } from '../../shared/logic/unit-report';
import { record, recordCreate, recordDelete } from './audit';

/** Mock exams (thi thử), their scores and comments (migration 0060), and the report made from them. */

export type MockExamRow = { id: string; classId: string; name: string; date: string };
export type MockResultRow = { studentId: string; score: number | null; comment: string | null };

const fail = (error: string, status: number) => Response.json({ error }, { status });

const examColumns = {
  id: mockExams.id,
  classId: mockExams.classId,
  name: mockExams.name,
  date: mockExams.date,
};

/** One class's exams, newest first. */
export async function listForClass(db: TenantDb, classId: string): Promise<MockExamRow[]> {
  return db.raw
    .select(examColumns)
    .from(mockExams)
    .where(db.own(mockExams, eq(mockExams.classId, classId)))
    .orderBy(desc(mockExams.date), desc(mockExams.createdAt));
}

export async function listResults(db: TenantDb, examId: string): Promise<MockResultRow[]> {
  return db.raw
    .select({
      studentId: mockExamResults.studentId,
      score: mockExamResults.score,
      comment: mockExamResults.comment,
    })
    .from(mockExamResults)
    .where(db.own(mockExamResults, eq(mockExamResults.examId, examId)));
}

export async function createExam(db: TenantDb, input: MockExamInput): Promise<string> {
  const cls = await db.raw
    .select({ id: classes.id })
    .from(classes)
    .where(db.own(classes, eq(classes.id, input.classId)));
  if (!cls[0]) throw fail('class_not_found', 404);
  const id = crypto.randomUUID();
  await db.insert(mockExams).values({ id, ...input, createdAt: new Date().toISOString() });
  recordCreate('mock_exam', id, input);
  return id;
}

export async function updateExam(
  db: TenantDb,
  id: string,
  input: { name: string; date: string },
): Promise<void> {
  const rows = await db.raw
    .select()
    .from(mockExams)
    .where(db.own(mockExams, eq(mockExams.id, id)));
  if (!rows[0]) throw fail('not_found', 404);
  const set = { name: input.name, date: input.date };
  await db.update(mockExams, set, eq(mockExams.id, id));
  record({ action: 'update', entityType: 'mock_exam', entityId: id, before: rows[0], after: set });
}

/** Delete an exam with its scores and comments, which the audit entry keeps. */
export async function removeExam(db: TenantDb, id: string): Promise<void> {
  const results = await listResults(db, id);
  await recordDelete(db, 'mock_exam', mockExams, id, { results });
  await db.delete(mockExams, eq(mockExams.id, id));
}

/** Save the rows a teacher changed. A field left out of a row keeps what is stored. */
export async function saveResults(db: TenantDb, input: MockResultsInput): Promise<void> {
  const exam = await db.raw
    .select({ id: mockExams.id })
    .from(mockExams)
    .where(db.own(mockExams, eq(mockExams.id, input.examId)));
  if (!exam[0]) throw fail('not_found', 404);
  const ids = [...new Set(input.rows.map((r) => r.studentId))];
  let known = 0;
  for (const part of chunk(ids, SCOPED_MAX_BOUND_PARAMS)) {
    known += (
      await db.raw
        .select({ id: students.id })
        .from(students)
        .where(db.own(students, inArray(students.id, part)))
    ).length;
  }
  if (known !== ids.length) throw fail('not_found', 404);

  const stored = new Map((await listResults(db, input.examId)).map((r) => [r.studentId, r]));
  const next = new Map<string, MockResultRow>();
  for (const r of input.rows) {
    const base = next.get(r.studentId) ??
      stored.get(r.studentId) ?? { studentId: r.studentId, score: null, comment: null };
    next.set(r.studentId, {
      studentId: r.studentId,
      score: r.score === undefined ? base.score : r.score,
      comment: r.comment === undefined ? base.comment : r.comment?.trim() || null,
    });
  }

  const after = [...next.values()];
  const ops: BatchItem<'sqlite'>[] = [];
  for (const r of after) {
    if (!stored.has(r.studentId)) continue;
    ops.push(
      db.delete(
        mockExamResults,
        and(eq(mockExamResults.examId, input.examId), eq(mockExamResults.studentId, r.studentId)),
      ),
    );
  }
  const kept = after.filter((r) => r.score != null || r.comment != null);
  for (const part of chunk(kept, rowsPerStatement(5))) {
    ops.push(db.insert(mockExamResults).values(part.map((r) => ({ examId: input.examId, ...r }))));
  }
  if (ops.length) await db.batch(ops as [BatchItem<'sqlite'>, ...BatchItem<'sqlite'>[]]);
  record({
    action: 'update',
    entityType: 'mock_exam_results',
    entityId: input.examId,
    before: after.flatMap((r) => stored.get(r.studentId) ?? []),
    after,
  });
}

/**
 * One student's report on one mock exam, or null when the exam or student does not exist.
 *
 * The chart stops at THIS exam, so reprinting an old report does not show later results. Nothing
 * here names another student; see shared/logic/unit-report.ts.
 */
export async function buildMockReport(db: TenantDb, examId: string, studentId: string) {
  // NOT db.batch: D1 returns batched rows keyed by column name, so the exam's `name` and the class's
  // `name` would collapse into one and shift every field after them.
  const [exam, student] = await Promise.all([
    db.raw
      .select({ ...examColumns, createdAt: mockExams.createdAt, className: classes.name })
      .from(mockExams)
      .innerJoin(classes, eq(classes.id, mockExams.classId))
      .where(db.own(mockExams, eq(mockExams.id, examId))),
    db.raw
      .select({ id: students.id, name: students.name })
      .from(students)
      .where(db.own(students, eq(students.id, studentId))),
  ]);
  if (!exam[0] || !student[0]) return null;
  const inClass = db.own(mockExams, eq(mockExams.classId, exam[0].classId));
  const [all, results] = await db.batch([
    db.raw
      .select(examColumns)
      .from(mockExams)
      .where(inClass)
      .orderBy(asc(mockExams.date), asc(mockExams.createdAt)),
    db.raw
      .select({
        examId: mockExamResults.examId,
        studentId: mockExamResults.studentId,
        score: mockExamResults.score,
        comment: mockExamResults.comment,
      })
      .from(mockExamResults)
      .innerJoin(mockExams, eq(mockExams.id, mockExamResults.examId))
      .where(inClass),
  ]);
  const upTo = all.slice(0, all.findIndex((e) => e.id === examId) + 1);
  const here = results.filter((r) => r.examId === examId);
  return {
    exam: { id: examId, name: exam[0].name, date: exam[0].date },
    student: student[0],
    className: exam[0].className,
    history: examHistory(upTo, results, studentId),
    ranking: topRanking(
      here.flatMap((r) => (r.score == null ? [] : [{ studentId: r.studentId, score: r.score }])),
      studentId,
    ),
    comment: here.find((r) => r.studentId === studentId)?.comment ?? null,
  };
}

export type MockReport = NonNullable<Awaited<ReturnType<typeof buildMockReport>>>;
