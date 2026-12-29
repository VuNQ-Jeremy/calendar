import { and, asc, eq, inArray, lte, type SQL } from 'drizzle-orm';
import type { BatchItem } from 'drizzle-orm/batch';
import {
  classes,
  curriculumUnits,
  students,
  unitTests,
  unitTestScores,
  vocabCurricula,
} from '../db/schema';
import { chunk, rowsPerStatement, SCOPED_MAX_BOUND_PARAMS, type TenantDb } from '../db/index';
import type { UnitScoresInput, UnitTestInput } from '../../shared/schemas';
import {
  buildUnitSections,
  type UnitScoreInput,
  type UnitSection,
} from '../../shared/logic/unit-report';
import { record, recordCreate, recordDelete } from './audit';

/**
 * Unit tests and their scores (migration 0059): what the score-entry page writes and the monthly
 * report reads. The averages live in shared/logic/unit-scores.ts and are never stored.
 */

export type UnitTestRow = {
  id: string;
  classId: string;
  unitId: string;
  name: string;
  date: string;
};

export type UnitTestScoreRow = {
  testId: string;
  studentId: string;
  vocab: number | null;
  grammar: number | null;
};

const fail = (error: string, status: number) => Response.json({ error }, { status });

/** The units this class already has tests in — so a book dropped from the class stays reachable. */
export async function testedUnitIds(db: TenantDb, classId: string): Promise<string[]> {
  const rows = await db.raw
    .selectDistinct({ unitId: unitTests.unitId })
    .from(unitTests)
    .where(db.own(unitTests, eq(unitTests.classId, classId)));
  return rows.map((r) => r.unitId);
}

/** One class's tests in one unit, oldest first, with every score on them. */
export async function forUnit(
  db: TenantDb,
  classId: string,
  unitId: string,
): Promise<{ tests: UnitTestRow[]; scores: UnitTestScoreRow[] }> {
  const here = db.own(unitTests, eq(unitTests.classId, classId), eq(unitTests.unitId, unitId));
  const [tests, scores] = await db.batch([
    db.raw
      .select({
        id: unitTests.id,
        classId: unitTests.classId,
        unitId: unitTests.unitId,
        name: unitTests.name,
        date: unitTests.date,
      })
      .from(unitTests)
      .where(here)
      .orderBy(asc(unitTests.date), asc(unitTests.createdAt)),
    db.raw
      .select({
        testId: unitTestScores.testId,
        studentId: unitTestScores.studentId,
        vocab: unitTestScores.vocab,
        grammar: unitTestScores.grammar,
      })
      .from(unitTestScores)
      .innerJoin(unitTests, eq(unitTests.id, unitTestScores.testId))
      .where(here),
  ]);
  return { tests, scores };
}

export async function createTest(db: TenantDb, input: UnitTestInput): Promise<string> {
  const [cls, unit] = await db.batch([
    db.raw
      .select({ id: classes.id })
      .from(classes)
      .where(db.own(classes, eq(classes.id, input.classId))),
    db.raw
      .select({ id: curriculumUnits.id })
      .from(curriculumUnits)
      .where(db.pool(curriculumUnits, eq(curriculumUnits.id, input.unitId))),
  ]);
  if (!cls[0]) throw fail('class_not_found', 404);
  if (!unit[0]) throw fail('unit_not_found', 404);
  const id = crypto.randomUUID();
  await db.insert(unitTests).values({ id, ...input, createdAt: new Date().toISOString() });
  recordCreate('unit_test', id, input);
  return id;
}

/** Rename or re-date. A test never moves to another class or unit. */
export async function updateTest(
  db: TenantDb,
  id: string,
  input: { name: string; date: string },
): Promise<void> {
  const rows = await db.raw
    .select()
    .from(unitTests)
    .where(db.own(unitTests, eq(unitTests.id, id)));
  if (!rows[0]) throw fail('not_found', 404);
  const set = { name: input.name, date: input.date };
  await db.update(unitTests, set, eq(unitTests.id, id));
  record({ action: 'update', entityType: 'unit_test', entityId: id, before: rows[0], after: set });
}

/** Delete a test and its scores. The scores go into the audit entry: this is the only copy. */
export async function removeTest(db: TenantDb, id: string): Promise<void> {
  const scores = await db.raw
    .select()
    .from(unitTestScores)
    .where(db.own(unitTestScores, eq(unitTestScores.testId, id)));
  await recordDelete(db, 'unit_test', unitTests, id, {
    scores: scores.map((s) => [s.studentId, s.vocab, s.grammar]),
  });
  await db.delete(unitTests, eq(unitTests.id, id));
}

/**
 * Save the cells a teacher changed. Each names only the half it changes, and the other half is read
 * back from the row first, so one teacher typing vocabulary and another typing grammar for the same
 * test do not erase each other.
 */
export async function saveScores(db: TenantDb, input: UnitScoresInput): Promise<void> {
  const testIds = [...new Set(input.cells.map((c) => c.testId))];
  const studentIds = [...new Set(input.cells.map((c) => c.studentId))];

  // Both ends must be this school's. The ids come from the page, so a foreign one is refused whole.
  let known = 0;
  for (const part of chunk(testIds, SCOPED_MAX_BOUND_PARAMS)) {
    known += (
      await db.raw
        .select({ id: unitTests.id })
        .from(unitTests)
        .where(db.own(unitTests, inArray(unitTests.id, part)))
    ).length;
  }
  for (const part of chunk(studentIds, SCOPED_MAX_BOUND_PARAMS)) {
    known += (
      await db.raw
        .select({ id: students.id })
        .from(students)
        .where(db.own(students, inArray(students.id, part)))
    ).length;
  }
  if (known !== testIds.length + studentIds.length) throw fail('not_found', 404);

  const key = (testId: string, studentId: string) => `${testId}|${studentId}`;
  const rows = new Map<string, UnitTestScoreRow>();
  for (const part of chunk(testIds, SCOPED_MAX_BOUND_PARAMS)) {
    const found = await db.raw
      .select()
      .from(unitTestScores)
      .where(db.own(unitTestScores, inArray(unitTestScores.testId, part)));
    for (const { testId, studentId, vocab, grammar } of found) {
      rows.set(key(testId, studentId), { testId, studentId, vocab, grammar });
    }
  }

  const before: UnitTestScoreRow[] = [];
  const touched = new Map<string, UnitTestScoreRow>();
  for (const c of input.cells) {
    const k = key(c.testId, c.studentId);
    const old = rows.get(k);
    if (old && !touched.has(k)) before.push(old);
    const base = touched.get(k) ??
      old ?? { testId: c.testId, studentId: c.studentId, vocab: null, grammar: null };
    touched.set(k, { ...base, [c.skill]: c.score });
  }

  const after = [...touched.values()];
  const ops: BatchItem<'sqlite'>[] = [];
  // Delete-then-insert rather than an upsert: `db.insert` stamps the school, and a pair whose two
  // halves are both blank should leave no row behind.
  for (const r of after) {
    if (rows.has(key(r.testId, r.studentId))) {
      ops.push(
        db.delete(
          unitTestScores,
          and(eq(unitTestScores.testId, r.testId), eq(unitTestScores.studentId, r.studentId)),
        ),
      );
    }
  }
  const kept = after.filter((r) => r.vocab != null || r.grammar != null);
  for (const part of chunk(kept, rowsPerStatement(5))) {
    ops.push(db.insert(unitTestScores).values(part));
  }
  if (ops.length) await db.batch(ops as [BatchItem<'sqlite'>, ...BatchItem<'sqlite'>[]]);
  record({
    action: 'update',
    entityType: 'unit_test_scores',
    entityId: testIds.length === 1 ? testIds[0] : undefined,
    before,
    after,
  });
}

/**
 * The unit half of one student's monthly report; [] when they have no unit scores that month, which
 * is what keeps older months on the report they always had.
 */
export async function reportSections(
  db: TenantDb,
  studentId: string,
  month: string,
): Promise<UnitSection[]> {
  // Dates are YYYY-MM-DD text, so "-31" bounds every month.
  const upToMonth = lte(unitTests.date, `${month}-31`);
  const read = (where: SQL): Promise<UnitScoreInput[]> =>
    db.raw
      .select({
        studentId: unitTestScores.studentId,
        testId: unitTests.id,
        testName: unitTests.name,
        date: unitTests.date,
        createdAt: unitTests.createdAt,
        classId: unitTests.classId,
        className: classes.name,
        bookId: vocabCurricula.id,
        bookName: vocabCurricula.name,
        unitId: curriculumUnits.id,
        unitNo: curriculumUnits.unitNo,
        unitName: curriculumUnits.name,
        vocab: unitTestScores.vocab,
        grammar: unitTestScores.grammar,
      })
      .from(unitTestScores)
      .innerJoin(unitTests, eq(unitTests.id, unitTestScores.testId))
      .innerJoin(classes, eq(classes.id, unitTests.classId))
      .innerJoin(curriculumUnits, eq(curriculumUnits.id, unitTests.unitId))
      .innerJoin(vocabCurricula, eq(vocabCurricula.id, curriculumUnits.curriculumId))
      .where(db.own(unitTestScores, where, upToMonth));

  const mine = await read(eq(unitTestScores.studentId, studentId));
  const now = mine.filter((r) => r.date.startsWith(month));
  if (!now.length) return [];
  const peers: UnitScoreInput[] = [];
  for (const classId of new Set(now.map((r) => r.classId))) {
    const units = [...new Set(now.filter((r) => r.classId === classId).map((r) => r.unitId))];
    peers.push(
      ...(await read(and(eq(unitTests.classId, classId), inArray(unitTests.unitId, units))!)),
    );
  }
  return buildUnitSections(studentId, month, mine, peers);
}
