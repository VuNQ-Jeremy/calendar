import { describe, it, expect } from 'vitest';
import {
  weekStart,
  bucketBehaviorByWeek,
  bucketBehaviorByWeekInMonth,
  classTestAverages,
  inOrder,
  moveId,
  monthWeekStarts,
  parsePastedColumn,
  parseQuestionCount,
  scoreBandId,
  scoreColorId,
  scoreStats,
  scoreStatsByClass,
  nextTestName,
  scoresForTest,
  unitGroups,
  DEFAULT_BEHAVIOR_TYPES,
  behaviorPoints,
  behaviorView,
  incidentTypeKeys,
  offeredTypeKeys,
} from '../src/lib/assess.js';
import type { BehaviorRow, ScoreRow } from '../server/services/assessments.js';

function beh(date: string, type: string, points = type === 'praise' ? 0.5 : -1): BehaviorRow {
  return { id: `${date}-${type}`, studentId: 's1', classId: null, date, type, points, notes: null };
}

function score(date: string, value: number): ScoreRow {
  return {
    id: date,
    studentId: 's1',
    classId: null,
    date,
    score: value,
    assessmentTypeId: null,
    unitId: null,
    testId: null,
    questionCount: null,
    notes: null,
  };
}

describe('weekStart()', () => {
  it('maps a Wednesday to its Monday', () => {
    // 2026-06-24 is a Wednesday
    expect(weekStart('2026-06-24')).toBe('2026-06-22');
  });

  it('maps a Monday to itself', () => {
    expect(weekStart('2026-06-22')).toBe('2026-06-22');
  });

  it('maps a Sunday to the previous Monday', () => {
    // 2026-06-28 is a Sunday, belongs to the week starting 2026-06-22
    expect(weekStart('2026-06-28')).toBe('2026-06-22');
  });

  it('handles a month boundary', () => {
    // 2026-06-01 is a Monday
    expect(weekStart('2026-06-02')).toBe('2026-06-01');
  });

  it('handles a year boundary', () => {
    // 2026-01-01 is a Thursday, week starts 2025-12-29
    expect(weekStart('2026-01-01')).toBe('2025-12-29');
  });
});

describe('bucketBehaviorByWeek()', () => {
  it('counts by the sign of the points, not by the type', () => {
    const records = [
      beh('2026-06-23', 'custom', -0.5),
      beh('2026-06-23', 'late', 0), // re-pointed to a plain note
      beh('2026-06-23', 'helpful', 2),
    ];
    const [b] = bucketBehaviorByWeek(records, 1, '2026-06-24');
    expect(b.counts).toEqual({ custom: 1 });
  });

  it('returns exactly N buckets ending at the current week', () => {
    const buckets = bucketBehaviorByWeek([], 4, '2026-06-24');
    expect(buckets.length).toBe(4);
    expect(buckets[buckets.length - 1].key).toBe('2026-06-22');
  });

  it('counts land in the right bucket and empty weeks show zero', () => {
    const records = [beh('2026-06-23', 'late'), beh('2026-06-23', 'absent')];
    const buckets = bucketBehaviorByWeek(records, 2, '2026-06-24');
    expect(buckets[0].total).toBe(0);
    expect(buckets[1].total).toBe(2);
    expect(buckets[1].counts.late).toBe(1);
    expect(buckets[1].counts.absent).toBe(1);
  });

  it('excludes praise from the counts', () => {
    const records = [beh('2026-06-23', 'praise')];
    const buckets = bucketBehaviorByWeek(records, 1, '2026-06-24');
    expect(buckets[0].total).toBe(0);
  });

  it('ignores records outside the window', () => {
    const records = [beh('2025-01-01', 'late')];
    const buckets = bucketBehaviorByWeek(records, 2, '2026-06-24');
    expect(buckets.every((b) => b.total === 0)).toBe(true);
  });
});

describe('scoreStats()', () => {
  it('returns all nulls for no records', () => {
    expect(scoreStats([])).toEqual({ average: null, latest: null, delta: null });
  });

  it('single score: average equals latest, delta is null', () => {
    const stats = scoreStats([score('2026-05-01', 7)]);
    expect(stats.average).toBe(7);
    expect(stats.latest).toBe(7);
    expect(stats.delta).toBeNull();
  });

  it('computes delta as avg(last 3) - avg(prev 3) for 6+ scores', () => {
    const records = [
      score('2026-01-01', 5),
      score('2026-02-01', 5),
      score('2026-03-01', 5),
      score('2026-04-01', 8),
      score('2026-05-01', 8),
      score('2026-06-01', 8),
    ];
    const stats = scoreStats(records);
    expect(stats.average).toBe(6.5);
    expect(stats.latest).toBe(8);
    expect(stats.delta).toBe(3);
  });
});

describe('scoreColorId()', () => {
  it('is red below 5', () => {
    expect(scoreColorId(0)).toBe('rose');
    expect(scoreColorId(4.9)).toBe('rose');
  });

  it('is orange from 5 up to 7', () => {
    expect(scoreColorId(5)).toBe('orange');
    expect(scoreColorId(6.9)).toBe('orange');
  });

  it('is green from 7 up', () => {
    expect(scoreColorId(7)).toBe('green');
    expect(scoreColorId(10)).toBe('green');
  });
});

describe('monthWeekStarts()', () => {
  it('covers a month that starts mid-week, including the overlapping week before it', () => {
    // Aug 1 2026 is a Saturday, so the first bucket is the Monday of the week it falls in.
    const keys = monthWeekStarts('2026-08');
    expect(keys[0]).toBe('2026-07-27');
    expect(keys[keys.length - 1]).toBe('2026-08-31');
    expect(keys).toHaveLength(6);
  });

  it('gives exactly four weeks for a 28-day month that starts on a Monday', () => {
    // Feb 2027: Feb 1 is a Monday and there are 28 days, so the weeks line up exactly.
    expect(monthWeekStarts('2027-02')).toEqual([
      '2027-02-01',
      '2027-02-08',
      '2027-02-15',
      '2027-02-22',
    ]);
  });

  it('starts on the 1st when the 1st is a Monday', () => {
    expect(monthWeekStarts('2026-06')[0]).toBe('2026-06-01');
  });
});

describe('bucketBehaviorByWeekInMonth()', () => {
  it('keeps the overlapping week but counts only that month’s days', () => {
    const rows = [
      beh('2026-07-31', 'late'), // same week as the 2026-07-27 bucket, but July
      beh('2026-08-01', 'late'), // August, and lands in that same bucket
    ];
    const buckets = bucketBehaviorByWeekInMonth(rows, '2026-08');
    expect(buckets[0].key).toBe('2026-07-27');
    expect(buckets[0].counts.late).toBe(1);
    expect(buckets[0].total).toBe(1);
  });

  it('counts by the sign of the points, not by the type', () => {
    const records = [
      beh('2026-08-10', 'custom', -0.5),
      beh('2026-08-10', 'late', 0), // re-pointed to a plain note
      beh('2026-08-10', 'helpful', 2),
    ];
    const buckets = bucketBehaviorByWeekInMonth(records, '2026-08');
    expect(buckets.find((b) => b.key === '2026-08-10')?.counts).toEqual({ custom: 1 });
    expect(buckets.reduce((a, b) => a + b.total, 0)).toBe(1);
  });

  it('excludes praise, like the trailing-weeks bucketing does', () => {
    const buckets = bucketBehaviorByWeekInMonth([beh('2026-08-10', 'praise')], '2026-08');
    expect(buckets.reduce((a, b) => a + b.total, 0)).toBe(0);
  });

  it('returns every week of an empty month at zero', () => {
    const buckets = bucketBehaviorByWeekInMonth([], '2027-02');
    expect(buckets.map((b) => b.key)).toEqual(monthWeekStarts('2027-02'));
    expect(buckets.every((b) => b.total === 0)).toBe(true);
  });
});

describe('scoreStatsByClass', () => {
  it('groups by class, rounds to 1dp, keeps first-appearance order', () => {
    const rows = [
      { classId: 'c1', score: 7.5 },
      { classId: 'c2', score: 8 },
      { classId: 'c1', score: 8.5 },
      { classId: null, score: 5 },
    ];
    expect(scoreStatsByClass(rows)).toEqual([
      { classId: 'c1', average: 8, count: 2 },
      { classId: 'c2', average: 8, count: 1 },
      { classId: null, average: 5, count: 1 },
    ]);
  });

  it('returns [] for no records', () => {
    expect(scoreStatsByClass([])).toEqual([]);
  });
});

describe('parsePastedColumn()', () => {
  it('takes the first column, keeps blank cells in place, drops the trailing newline', () => {
    expect(parsePastedColumn('8\tok\r\n\r\n7\r\n')).toEqual(['8', '', '7']);
  });
});

describe('scoreBandId()', () => {
  it('puts each boundary in the band it starts', () => {
    expect([10, 9, 8.9, 7, 5, 4.9, 0].map(scoreBandId)).toEqual([
      '9',
      '9',
      '7',
      '7',
      '5',
      '0',
      '0',
    ]);
  });
});

describe('the order of the score sheet', () => {
  it('follows the saved order, with newcomers last and leavers ignored', () => {
    const students = ['a', 'b', 'new', 'c'].map((id) => ({ id }));
    expect(inOrder(students, ['c', 'gone', 'a', 'b']).map((s) => s.id)).toEqual([
      'c',
      'a',
      'b',
      'new',
    ]);
    expect(inOrder(students, [])).toEqual(students);
  });

  it('moves down to just after the target and up to just before it', () => {
    expect(moveId(['a', 'b', 'c', 'd'], 'a', 'c')).toEqual(['b', 'c', 'a', 'd']);
    expect(moveId(['a', 'b', 'c', 'd'], 'd', 'b')).toEqual(['a', 'd', 'b', 'c']);
    expect(moveId(['a', 'b'], 'x', 'b')).toEqual(['a', 'b']);
  });
});

describe('whole-class tests', () => {
  it('reads a number of questions: blank is none, out of range or not whole is refused', () => {
    expect([' 20 ', '', '1', '500'].map(parseQuestionCount)).toEqual([20, null, 1, 500]);
    for (const s of ['0', '501', '2.5', '-3', 'ten']) expect(parseQuestionCount(s)).toBeUndefined();
  });

  const rec = (studentId: string, date: string, value: number, testId: string | null = null) => ({
    studentId,
    classId: 'c1',
    date,
    score: value,
    assessmentTypeId: testId ? null : 'at1',
    unitId: testId ? 'u1' : null,
    testId,
  });

  it('keeps the tests of one unit apart, and the last duplicate wins', () => {
    const rows = [
      rec('s1', '2026-05-01', 5, 't1'),
      rec('s1', '2026-05-08', 6, 't1'),
      rec('s1', '2026-05-08', 10, 't2'),
      rec('s2', '2026-05-01', 9),
    ];
    const found = scoresForTest(rows, 't1');
    expect([...found.keys()]).toEqual(['s1']);
    expect(found.get('s1')?.score).toBe(6);
  });

  it('averages earlier tests for current students only, without the test on screen', () => {
    const rows = [
      rec('s1', '2026-05-08', 7),
      rec('s1', '2026-05-01', 6),
      rec('s2', '2026-05-01', 9),
      rec('left', '2026-05-01', 0),
      rec('s1', '2026-05-15', 10),
      rec('s1', '2026-05-22', 10),
    ];
    expect(
      classTestAverages(rows, 'c1', new Set(['s1', 's2']), { testId: 't1', date: '2026-05-15' }),
    ).toEqual([
      { date: '2026-05-01', typeId: 'at1', testId: null, average: 7.5 },
      { date: '2026-05-08', typeId: 'at1', testId: null, average: 7 },
    ]);
  });

  it('names a new test with the first free number', () => {
    const nth = (n: number) => `Test ${n}`;
    expect(nextTestName([], nth)).toBe('Test 1');
    expect(nextTestName(['Test 1', 'Midterm'], nth)).toBe('Test 3');
    expect(nextTestName(['Test 2'], nth)).toBe('Test 3');
  });

  it('gives each test of a unit its own average, dated by its first score', () => {
    const rows = [
      rec('s1', '2026-05-01', 6, 't2'),
      rec('s2', '2026-05-20', 8, 't2'),
      rec('s1', '2026-05-02', 10, 't3'),
    ];
    expect(
      classTestAverages(rows, 'c1', new Set(['s1', 's2']), { testId: 't1', date: '2026-05-15' }),
    ).toEqual([
      { date: '2026-05-01', typeId: null, testId: 't2', average: 7 },
      { date: '2026-05-02', typeId: null, testId: 't3', average: 10 },
    ]);
  });

  it("offers the grade's active books, plus units the class already has tests in", () => {
    const books = [
      { id: 'b9', name: 'English 9', gradeLevelId: 'gl9', active: true },
      { id: 'old', name: 'Old 9', gradeLevelId: 'gl9', active: false },
      { id: 'b8', name: 'English 8', gradeLevelId: 'gl8', active: true },
      { id: 'any', name: 'No grade', gradeLevelId: null, active: true },
    ];
    const units = [
      { id: 'u1', bookId: 'b9', unitNo: 1, name: 'A' },
      { id: 'u2', bookId: 'old', unitNo: 1, name: 'B' },
      { id: 'u3', bookId: 'b8', unitNo: 1, name: 'C' },
      { id: 'u4', bookId: 'b8', unitNo: 2, name: 'D' },
      { id: 'u5', bookId: 'any', unitNo: 1, name: 'E' },
    ];
    const ids = (gradeLevelId: string | null, scored: string[] = []) =>
      unitGroups(
        { id: 'c1', gradeLevelId },
        books,
        units,
        scored.map((unitId) => ({ classId: 'c1', unitId })),
      ).map((g) => [g.book.id, g.units.map((u) => u.id)]);
    expect(ids('gl9')).toEqual([['b9', ['u1']]]);
    expect(ids('gl9', ['u4'])).toEqual([
      ['b9', ['u1']],
      ['b8', ['u4']],
    ]);
    expect(ids(null)).toEqual([]);
  });
});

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

  it("offers the active types in admin order, plus the record's own type", () => {
    const off = { ...custom, key: 'off', active: false };
    const types = [custom, off, DEFAULT_BEHAVIOR_TYPES[0]];
    expect(offeredTypeKeys(types)).toEqual(['k1', 'late']);
    expect(offeredTypeKeys(types, 'off')).toEqual(['k1', 'off', 'late']);
    expect(offeredTypeKeys(types, 'late')).toEqual(['k1', 'late']);
  });

  it('keeps an own type that is not listed at all, and offers nothing when all are off', () => {
    expect(offeredTypeKeys([custom], 'gone')).toEqual(['k1', 'gone']);
    expect(offeredTypeKeys([{ ...custom, active: false }])).toEqual([]);
    expect(offeredTypeKeys([{ ...custom, active: false }], '')).toEqual([]);
  });
});
