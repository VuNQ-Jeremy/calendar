import { describe, it, expect } from 'vitest';
import { parseScore, unitAverage } from '../shared/logic/unit-scores';

describe('unitAverage()', () => {
  it('averages each half over the tests, then the two halves', () => {
    expect(
      unitAverage([
        { vocab: 7, grammar: 6.8 },
        { vocab: 7.9, grammar: 6 },
        { vocab: 8.5, grammar: 6.4 },
      ]),
    ).toEqual({ vocab: 7.8, grammar: 6.4, overall: 7.1 });
  });

  it('leaves a missing score out instead of counting it as zero', () => {
    expect(
      unitAverage([
        { vocab: 8, grammar: null },
        { vocab: null, grammar: 6 },
      ]),
    ).toEqual({ vocab: 8, grammar: 6, overall: 7 });
  });

  it('uses the only half that has scores', () => {
    expect(unitAverage([{ vocab: null, grammar: 5 }])).toEqual({
      vocab: null,
      grammar: 5,
      overall: 5,
    });
  });

  it('is null with nothing scored, and keeps a real zero', () => {
    expect(unitAverage([])).toEqual({ vocab: null, grammar: null, overall: null });
    expect(unitAverage([{ vocab: 0, grammar: 0 }]).overall).toBe(0);
  });

  it('rounds a half up', () => {
    expect(unitAverage([{ vocab: 7.8, grammar: 6.1 }]).overall).toBe(7);
  });
});

describe('parseScore()', () => {
  it('accepts a comma or a point, and trims', () => {
    expect(parseScore('7,5')).toBe(7.5);
    expect(parseScore(' 7.25 ')).toBe(7.25);
    expect(parseScore('10')).toBe(10);
    expect(parseScore('0')).toBe(0);
  });

  it('reads blank as not scored', () => {
    expect(parseScore('')).toBeNull();
    expect(parseScore('  ')).toBeNull();
  });

  it('rejects anything outside 0 to 10', () => {
    for (const bad of ['11', '10.5', '-1', 'abc', '7.5.1', '1e1']) {
      expect(parseScore(bad), bad).toBeUndefined();
    }
  });
});
