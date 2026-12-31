/**
 * Assessment vocabulary and score/behaviour maths — shared by the web app and the mobile app.
 *
 * Pure data plus pure functions: no React, no DOM, and — the reason this moved out of
 * `src/lib/assess.ts` — no `server/` imports. The old module typed its arguments as the Drizzle
 * row types from `server/services/assessments.ts`, which pulled the Workers types into anything
 * that touched it. React Native cannot follow that graph, so the rows are described structurally
 * here instead: the only fields any of this reads are `date`, `type` and `score`.
 *
 * `src/lib/assess.ts` re-exports this file, so every existing web import keeps working.
 */

export const BEHAVIOR_TYPES = [
  'late',
  'absent',
  'missing_homework',
  'missing_practice',
  'no_review',
  'disruptive',
  'praise',
  'other',
] as const;
export type BehaviorTypeId = (typeof BEHAVIOR_TYPES)[number];

/**
 * Built-in defaults: tk = i18n key; color = a ColorId understood by `colorOf()` (web) and
 * `theme.category` (mobile); points = the starting ranking points. Each school's real list lives in
 * `behavior_types`; this is its seed and the fallback when a row or a request is missing.
 */
export const BEHAVIOR_META: Record<BehaviorTypeId, { tk: string; color: string; points: number }> =
  {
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

/**
 * Keys a picker offers, in the admin's order: every active type, plus the edited record's own type
 * (`ownKey`, undefined for a new record) even if it is turned off or missing from the list. A
 * selection outside these cannot be saved.
 */
export function offeredTypeKeys(types: BehaviorTypeLike[], ownKey?: string): string[] {
  const keys = types.filter((ty) => ty.active || ty.key === ownKey).map((ty) => ty.key);
  return ownKey && !keys.includes(ownKey) ? [...keys, ownKey] : keys;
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

/** The minimum a behaviour record must have for the bucketing below. */
export interface BehaviorLike {
  date: string;
  type: string;
  points?: number | null;
}

/** The minimum a score record must have for `scoreStats`. */
export interface ScoreLike {
  score: number;
}

/** Monday-of-week for an ISO date, as ISO string. Pure local-date math, no timezone/locale. */
export function weekStart(isoDate: string): string {
  const [y, m, d] = isoDate.split('-').map(Number);
  const dt = new Date(y, m - 1, d);
  const shift = (dt.getDay() + 6) % 7; // Mon=0 … Sun=6
  dt.setDate(dt.getDate() - shift);
  const mm = String(dt.getMonth() + 1).padStart(2, '0');
  const dd = String(dt.getDate()).padStart(2, '0');
  return `${dt.getFullYear()}-${mm}-${dd}`;
}

export type WeekBucket = { key: string; counts: Record<string, number>; total: number };

/**
 * Last `weeks` week-buckets ending at the week containing `todayIso`.
 * Only records with points below 0 are counted. Weeks with zero incidents still appear
 * (an empty week is the visual evidence of improvement).
 */
export function bucketBehaviorByWeek(
  records: BehaviorLike[],
  weeks: number,
  todayIso: string,
): WeekBucket[] {
  const end = weekStart(todayIso);
  const [y, m, d] = end.split('-').map(Number);
  const keys: string[] = [];
  for (let i = weeks - 1; i >= 0; i--) {
    const dt = new Date(y, m - 1, d);
    dt.setDate(dt.getDate() - i * 7);
    const mm = String(dt.getMonth() + 1).padStart(2, '0');
    const dd = String(dt.getDate()).padStart(2, '0');
    keys.push(`${dt.getFullYear()}-${mm}-${dd}`);
  }
  const buckets = new Map<string, WeekBucket>(
    keys.map((k) => [k, { key: k, counts: {}, total: 0 }]),
  );
  for (const r of records) {
    if (behaviorPoints(r) >= 0) continue; // praise and notes are not incidents
    const b = buckets.get(weekStart(r.date));
    if (!b) continue; // outside the window
    b.counts[r.type] = (b.counts[r.type] || 0) + 1;
    b.total += 1;
  }
  return keys.map((k) => buckets.get(k)!);
}

/** Monday keys of every week that overlaps the month 'YYYY-MM', in order (4–6 keys). */
export function monthWeekStarts(month: string): string[] {
  const first = weekStart(`${month}-01`);
  const [y, m] = month.split('-').map(Number);
  const lastDay = new Date(y, m, 0).getDate(); // day 0 of the next month = last day of this one
  const last = weekStart(`${month}-${String(lastDay).padStart(2, '0')}`);
  const keys: string[] = [];
  let [cy, cm, cd] = first.split('-').map(Number);
  for (;;) {
    const key = `${cy}-${String(cm).padStart(2, '0')}-${String(cd).padStart(2, '0')}`;
    keys.push(key);
    if (key === last) break;
    const dt = new Date(cy, cm - 1, cd + 7);
    cy = dt.getFullYear();
    cm = dt.getMonth() + 1;
    cd = dt.getDate();
  }
  return keys;
}

/**
 * `bucketBehaviorByWeek`, but the window is one month instead of the trailing N weeks.
 *
 * Only records dated inside the month are counted. A boundary week (say Jul 27 – Aug 2) shows up
 * in both months' charts, but each chart counts only its own month's days — the alternative,
 * dropping the partial week, would hide incidents entirely.
 */
export function bucketBehaviorByWeekInMonth(records: BehaviorLike[], month: string): WeekBucket[] {
  const keys = monthWeekStarts(month);
  const buckets = new Map<string, WeekBucket>(
    keys.map((k) => [k, { key: k, counts: {}, total: 0 }]),
  );
  for (const r of records) {
    if (!r.date.startsWith(month)) continue;
    if (behaviorPoints(r) >= 0) continue; // praise and notes are not incidents
    const b = buckets.get(weekStart(r.date));
    if (!b) continue;
    b.counts[r.type] = (b.counts[r.type] || 0) + 1;
    b.total += 1;
  }
  return keys.map((k) => buckets.get(k)!);
}

export const ATTENDANCE_STATUSES = ['present', 'late', 'absent', 'excused'] as const;
export type AttendanceStatusId = (typeof ATTENDANCE_STATUSES)[number];

export const ATTENDANCE_META: Record<AttendanceStatusId, { tk: string; color: string }> = {
  present: { tk: 'att_present', color: 'green' },
  late: { tk: 'att_late', color: 'orange' },
  absent: { tk: 'att_absent', color: 'rose' },
  excused: { tk: 'att_excused', color: 'blue' },
};

export type ScoreColorId = 'green' | 'orange' | 'rose';

/**
 * The one score→colour convention, on a 0–10 scale: below 5 is red, 5 up to 7 is orange,
 * 7 and above is green. Every score the teacher sees — badges, stat chips, chart points and
 * the line between them — goes through this, so a colour means the same thing everywhere.
 *
 * Returns a ColorId understood by `colorOf()` (web) / `theme.category` (mobile).
 */
export function scoreColorId(score: number): ScoreColorId {
  return score >= 7 ? 'green' : score >= 5 ? 'orange' : 'rose';
}

export type ScoreStats = { average: number | null; latest: number | null; delta: number | null };

/**
 * `records` should be sorted ascending by date (the service guarantees this).
 * delta = avg(last 3) − avg(previous 3); null when fewer than 2 scores exist.
 */
export function scoreStats(records: ScoreLike[]): ScoreStats {
  if (!records.length) return { average: null, latest: null, delta: null };
  const scores = records.map((r) => r.score);
  const avg = (xs: number[]) => xs.reduce((a, b) => a + b, 0) / xs.length;
  const average = Math.round(avg(scores) * 10) / 10;
  const latest = scores[scores.length - 1];
  let delta: number | null = null;
  if (scores.length >= 2) {
    const recent = scores.slice(-3);
    const prior = scores.slice(Math.max(0, scores.length - 6), scores.length - 3);
    const base = prior.length ? avg(prior) : scores[0];
    delta = Math.round((avg(recent) - base) * 10) / 10;
  }
  return { average, latest, delta };
}

/** The minimum a score record must have for the per-class breakdown on the report slip. */
export interface ClassScoreLike extends ScoreLike {
  classId: string | null;
}

export type ClassScoreSummary = { classId: string | null; average: number; count: number };

/**
 * Per-class score averages for the monthly report. Records with no class group under
 * `classId: null` (rendered with the generic "no class" label). First-appearance order is kept:
 * the input is date-sorted, so classes come out in the order they were first tested that month.
 */
export function scoreStatsByClass(records: ClassScoreLike[]): ClassScoreSummary[] {
  const groups = new Map<string | null, number[]>();
  for (const r of records) {
    const list = groups.get(r.classId);
    if (list) list.push(r.score);
    else groups.set(r.classId, [r.score]);
  }
  const out: ClassScoreSummary[] = [];
  for (const [classId, scores] of groups) {
    const avg = scores.reduce((a, b) => a + b, 0) / scores.length;
    out.push({ classId, average: Math.round(avg * 10) / 10, count: scores.length });
  }
  return out;
}

/* ---------- scoring a whole class ---------- */

/**
 * The first column of a block copied out of Excel or Google Sheets, one entry per row. The
 * trailing newline a spreadsheet adds is dropped; a blank cell in the middle is kept as '' so
 * the rows below it still line up with their students.
 */
export function parsePastedColumn(text: string): string[] {
  return text
    .replace(/\r\n?/g, '\n')
    .replace(/\n$/, '')
    .split('\n')
    .map((line) => line.split('\t')[0].trim());
}

export const MAX_QUESTION_COUNT = 500;

/** A typed number of questions: null when blank, undefined when it is not a whole number in range. */
export function parseQuestionCount(text: string): number | null | undefined {
  const s = text.trim();
  if (s === '') return null;
  const n = /^\d{1,3}$/.test(s) ? Number(s) : 0;
  return n >= 1 && n <= MAX_QUESTION_COUNT ? n : undefined;
}

/** Score ranges for the spread chart, best first: `from` inclusive, up to the band above it. */
export const SCORE_BANDS = [
  { id: '9', from: 9 },
  { id: '7', from: 7 },
  { id: '5', from: 5 },
  { id: '0', from: 0 },
] as const;
export type ScoreBandId = (typeof SCORE_BANDS)[number]['id'];

export const scoreBandId = (score: number): ScoreBandId =>
  SCORE_BANDS.find((b) => score >= b.from)?.id ?? '0';

/** The minimum a score record must have to be placed on the whole-class sheet. */
export interface SheetScoreLike {
  studentId: string;
  classId: string | null;
  date: string;
  score: number;
  assessmentTypeId: string | null;
  unitId: string | null;
  testId: string | null;
}

export const TEST_KINDS = ['vocab', 'grammar'] as const;
export type ScoreTestKind = (typeof TEST_KINDS)[number];
/** A test of one unit in one class. A null kind is one nobody has picked a type for yet. */
export type ScoreTest = {
  id: string;
  classId: string;
  unitId: string;
  kind: ScoreTestKind | null;
  name: string;
  date: string;
};

export type ScoreBook = { id: string; name: string; gradeLevelId: string | null; active: boolean };
export type ScoreUnit = { id: string; bookId: string; unitNo: number; name: string };

/**
 * The units a class can be scored on, book by book: every active book of the class's grade, plus any
 * unit the class already has tests in, so moving a class up a grade never hides last year's scores.
 * Books and units keep the order they arrive in; books with nothing to show are left out.
 */
export function unitGroups<U extends ScoreUnit>(
  cls: { id: string; gradeLevelId: string | null },
  books: ScoreBook[],
  units: U[],
  records: Pick<SheetScoreLike, 'classId' | 'unitId'>[],
): { book: ScoreBook; units: U[] }[] {
  const scored = new Set(records.filter((r) => r.classId === cls.id).map((r) => r.unitId));
  return books
    .map((book) => {
      const ofGrade =
        book.active && cls.gradeLevelId !== null && book.gradeLevelId === cls.gradeLevelId;
      return {
        book,
        units: units.filter((u) => u.bookId === book.id && (ofGrade || scored.has(u.id))),
      };
    })
    .filter((g) => g.units.length > 0);
}

/**
 * Each student's record on one test. The last record wins when a student has two, matching the order
 * the service lists them in.
 */
export function scoresForTest<T extends SheetScoreLike>(
  records: T[],
  testId: string,
): Map<string, T> {
  const out = new Map<string, T>();
  for (const r of records) {
    if (r.testId === testId) out.set(r.studentId, r);
  }
  return out;
}

/** The first "Test 1", "Test 2"… not taken yet, given how to write the nth. */
export function nextTestName(taken: string[], nth: (n: number) => string): string {
  let n = taken.length + 1;
  while (taken.includes(nth(n))) n++;
  return nth(n);
}

export type TestAverage = {
  date: string;
  typeId: string | null;
  testId: string | null;
  average: number;
};

/**
 * The class's average on each test before (and on the same day as) the one on screen, oldest first,
 * leaving that one itself out: the caller adds it from what is on screen, unsaved edits included.
 * A score that belongs to no test of the sheet is grouped by its (type, date) instead.
 * Only `studentIds` count, so every point describes the class as it is now.
 */
export function classTestAverages(
  records: SheetScoreLike[],
  classId: string,
  studentIds: ReadonlySet<string>,
  current: { testId: string; date: string },
): TestAverage[] {
  const tests = new Map<
    string,
    Omit<TestAverage, 'average'> & { byStudent: Map<string, number> }
  >();
  for (const r of records) {
    if (r.classId !== classId || !studentIds.has(r.studentId)) continue;
    if (r.testId === current.testId) continue;
    const typeId = r.assessmentTypeId ?? null;
    const testId = r.testId ?? null;
    const key = testId ? `test|${testId}` : `${r.date}|${typeId ?? ''}`;
    const test = tests.get(key) ?? { date: r.date, typeId, testId, byStudent: new Map() };
    if (r.date < test.date) test.date = r.date;
    test.byStudent.set(r.studentId, r.score);
    tests.set(key, test);
  }
  return [...tests.values()]
    .filter((test) => test.date <= current.date)
    .sort((a, b) => a.date.localeCompare(b.date))
    .map(({ byStudent, ...test }) => {
      const sum = [...byStudent.values()].reduce((a, b) => a + b, 0);
      return { ...test, average: Math.round((sum / byStudent.size) * 10) / 10 };
    });
}

/** Students in the order a class was put in. Anyone the order doesn't know goes last, as listed. */
export function inOrder<T extends { id: string }>(students: T[], ids: readonly string[]): T[] {
  const at = new Map(ids.map((id, i) => [id, i]));
  const place = (s: T) => at.get(s.id) ?? ids.length;
  return students.toSorted((a, b) => place(a) - place(b));
}

/** Move one id to where another is: moving down lands just after it, moving up just before it. */
export function moveId(ids: readonly string[], id: string, overId: string): string[] {
  const next = [...ids];
  const from = next.indexOf(id);
  const to = next.indexOf(overId);
  if (from < 0 || to < 0) return next;
  next.splice(from, 1);
  next.splice(to, 0, id);
  return next;
}
