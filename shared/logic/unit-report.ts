/**
 * The maths behind the two printed reports: the monthly one by unit, and the mock exam one.
 *
 * Pure, like `unit-scores.ts`. Everything returned is safe to print: a ranking row carries a score
 * and whether it is THIS student, never anyone else's name or id, because the report goes to a
 * parent and the page source would give away what the layout hides.
 */

import { unitAverage } from './unit-scores';

/** One student's scores on one unit test, with where the test sits. */
export interface UnitScoreInput {
  studentId: string;
  testId: string;
  testName: string;
  date: string;
  createdAt: string | null;
  classId: string;
  className: string;
  bookId: string;
  bookName: string;
  unitId: string;
  unitNo: number;
  unitName: string;
  vocab: number | null;
  grammar: number | null;
}

export interface RankRow {
  rank: number;
  score: number;
  me: boolean;
}

export interface UnitDetail {
  unitNo: number;
  unitName: string;
  /** The student's tests in this unit, oldest first — the line chart. */
  tests: { name: string; date: string; vocab: number | null; grammar: number | null }[];
  ranking: RankRow[];
}

/** One class taught from one book. Nearly every report has exactly one of these. */
export interface UnitSection {
  className: string;
  bookName: string;
  /** Units with a test in the reported month. */
  units: UnitDetail[];
  /** Every unit so far in this book — the bar chart. */
  bars: { unitNo: number; vocab: number | null; grammar: number | null }[];
}

export const RANK_ROWS = 5;

/**
 * Competition ranking (1, 2, 2, 4) cut to the top rows, plus this student when they are lower.
 *
 * Among equal scores this student sorts first, so a tie on the cut line shows them inside the table
 * rather than as an extra row with the same number.
 */
export function topRanking(scores: { studentId: string; score: number }[], me: string): RankRow[] {
  const sorted = [...scores].sort(
    (a, b) => b.score - a.score || Number(b.studentId === me) - Number(a.studentId === me),
  );
  const rows = sorted.map((s) => ({
    rank: sorted.findIndex((x) => x.score === s.score) + 1,
    score: s.score,
    me: s.studentId === me,
  }));
  return rows.filter((r, i) => i < RANK_ROWS || r.me);
}

const groupBy = <T>(items: T[], key: (x: T) => string): T[][] => {
  const m = new Map<string, T[]>();
  for (const x of items) {
    const k = key(x);
    const g = m.get(k);
    if (g) g.push(x);
    else m.set(k, [x]);
  }
  return [...m.values()];
};

/**
 * Build the monthly report's sections, or [] when the student has no unit scores that month.
 *
 * `mine` is the student's own scores up to the END of the month, not of today, so reprinting an old
 * month gives the paper that was handed out. `peers` is every student's scores in the month's units,
 * over the same period. A test the student has no score on is left off their line.
 */
export function buildUnitSections(
  studentId: string,
  month: string,
  mine: UnitScoreInput[],
  peers: UnitScoreInput[],
): UnitSection[] {
  const scored = mine.filter((r) => r.vocab != null || r.grammar != null);
  return groupBy(scored, (r) => `${r.classId}|${r.bookId}`)
    .map((rows) => {
      const { classId, className, bookName } = rows[0]!;
      const units = groupBy(rows, (r) => r.unitId).sort((a, b) => a[0]!.unitNo - b[0]!.unitNo);
      return {
        className,
        bookName,
        units: units
          .filter((u) => u.some((r) => r.date.startsWith(month)))
          .map((u) => {
            const { unitId, unitNo, unitName } = u[0]!;
            const here = peers.filter((p) => p.classId === classId && p.unitId === unitId);
            const totals = groupBy(here, (p) => p.studentId).flatMap((p) => {
              const score = unitAverage(p).overall;
              return score == null ? [] : [{ studentId: p[0]!.studentId, score }];
            });
            return {
              unitNo,
              unitName,
              tests: [...u]
                .sort(
                  (a, b) =>
                    a.date.localeCompare(b.date) ||
                    (a.createdAt ?? '').localeCompare(b.createdAt ?? ''),
                )
                .map((r) => ({
                  name: r.testName,
                  date: r.date,
                  vocab: r.vocab,
                  grammar: r.grammar,
                })),
              ranking: topRanking(totals, studentId),
            };
          }),
        bars: units.map((u) => {
          const { vocab, grammar } = unitAverage(u);
          return { unitNo: u[0]!.unitNo, vocab, grammar };
        }),
      };
    })
    .filter((s) => s.units.length > 0)
    .sort(
      (a, b) =>
        a.className.localeCompare(b.className, 'vi') || a.bookName.localeCompare(b.bookName, 'vi'),
    );
}

export interface ExamPoint {
  name: string;
  date: string;
  /** Null when this student did not sit it: the line passes over it. */
  score: number | null;
  classAverage: number | null;
}

/** The mock exam chart, oldest first: this student against the class mean, one point per exam. */
export function examHistory(
  exams: { id: string; name: string; date: string }[],
  results: { examId: string; studentId: string; score: number | null }[],
  studentId: string,
): ExamPoint[] {
  return exams.map((e) => {
    const scores = results.filter(
      (r): r is typeof r & { score: number } => r.examId === e.id && r.score != null,
    );
    const sum = scores.reduce((a, r) => a + r.score, 0);
    return {
      name: e.name,
      date: e.date,
      score: scores.find((r) => r.studentId === studentId)?.score ?? null,
      classAverage: scores.length ? Math.round((sum / scores.length) * 10 + 1e-6) / 10 : null,
    };
  });
}
