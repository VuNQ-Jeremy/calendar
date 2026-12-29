import { describe, it, expect } from 'vitest';
import {
  buildUnitSections,
  examHistory,
  topRanking,
  type UnitScoreInput,
} from '../shared/logic/unit-report';

const row = (over: Partial<UnitScoreInput>): UnitScoreInput => ({
  studentId: 'me',
  testId: 't',
  testName: 'Test 1',
  date: '2026-12-05',
  createdAt: null,
  classId: 'c1',
  className: '9A',
  bookId: 'b1',
  bookName: 'Global Success 9',
  unitId: 'u5',
  unitNo: 5,
  unitName: 'Our experiences',
  vocab: 7,
  grammar: 7,
  ...over,
});

describe('topRanking()', () => {
  const s = (studentId: string, score: number) => ({ studentId, score });

  it('shows the top five, and this student below them', () => {
    const rows = topRanking(
      [s('a', 9), s('b', 8), s('c', 7), s('d', 6), s('e', 5), s('f', 4), s('me', 3)],
      'me',
    );
    expect(rows).toHaveLength(6);
    expect(rows.at(-1)).toEqual({ rank: 7, score: 3, me: true });
  });

  it('shares a rank on a tie and skips the next', () => {
    expect(topRanking([s('a', 9), s('b', 8), s('me', 8), s('c', 7)], 'me')).toEqual([
      { rank: 1, score: 9, me: false },
      { rank: 2, score: 8, me: true },
      { rank: 2, score: 8, me: false },
      { rank: 4, score: 7, me: false },
    ]);
  });

  it('never carries another student’s id', () => {
    expect(JSON.stringify(topRanking([s('secret', 9), s('me', 8)], 'me'))).not.toContain('secret');
  });
});

describe('buildUnitSections()', () => {
  it('charts the month’s units and bars every unit so far', () => {
    const mine = [
      row({ unitId: 'u4', unitNo: 4, date: '2026-11-02', vocab: 6, grammar: 8 }),
      row({ testId: 't2', testName: 'Test 2', date: '2026-12-12', vocab: 9, grammar: 5 }),
      row({}),
    ];
    const [section, ...rest] = buildUnitSections('me', '2026-12', mine, mine.slice(1));
    expect(rest).toEqual([]);
    expect(section!.units.map((u) => u.unitNo)).toEqual([5]);
    expect(section!.units[0]!.tests.map((x) => x.name)).toEqual(['Test 1', 'Test 2']);
    expect(section!.units[0]!.ranking).toEqual([{ rank: 1, score: 7, me: true }]);
    expect(section!.bars).toEqual([
      { unitNo: 4, vocab: 6, grammar: 8 },
      { unitNo: 5, vocab: 8, grammar: 6 },
    ]);
  });

  it('is empty when nothing was scored that month', () => {
    expect(buildUnitSections('me', '2026-12', [row({ date: '2026-11-30' })], [])).toEqual([]);
    expect(buildUnitSections('me', '2026-12', [row({ vocab: null, grammar: null })], [])).toEqual(
      [],
    );
  });

  it('keeps two books apart even when their unit numbers match', () => {
    const mine = [row({}), row({ bookId: 'b2', bookName: 'Smart World 9', unitId: 'w5' })];
    expect(buildUnitSections('me', '2026-12', mine, mine)).toHaveLength(2);
  });
});

describe('examHistory()', () => {
  it('compares with the class and leaves a missed exam blank', () => {
    const exams = [
      { id: 'e1', name: 'A', date: '2026-11-01' },
      { id: 'e2', name: 'B', date: '2026-12-01' },
    ];
    const results = [
      { examId: 'e1', studentId: 'x', score: 6 },
      { examId: 'e1', studentId: 'me', score: null },
      { examId: 'e2', studentId: 'x', score: 6 },
      { examId: 'e2', studentId: 'me', score: 7.5 },
    ];
    expect(examHistory(exams, results, 'me')).toEqual([
      { name: 'A', date: '2026-11-01', score: null, classAverage: 6 },
      { name: 'B', date: '2026-12-01', score: 7.5, classAverage: 6.8 },
    ]);
  });
});
