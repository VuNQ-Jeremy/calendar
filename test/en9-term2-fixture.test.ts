import { readFileSync } from 'node:fs';
import { read, utils } from 'xlsx';
import { describe, expect, it } from 'vitest';
import { parseVocabRows } from '../shared/logic/vocab-csv';
import { climbWords } from '../shared/logic/climb';

/** Units 7 to 12 are written by hand, so this holds every row to what the games need. */
describe('en9-global-success-term2.csv', () => {
  const sheet = read(readFileSync('data/curricula/en9-global-success-term2.csv', 'utf8'), {
    type: 'string',
  });
  const rows = utils.sheet_to_json<string[]>(sheet.Sheets[sheet.SheetNames[0]], {
    header: 1,
    raw: false,
    defval: '',
  });
  const { units, skipped, truncated } = parseVocabRows(rows, []);

  it('parses into units 7 to 12 with nothing lost', () => {
    expect(units.map((u) => u.unitNo)).toEqual([7, 8, 9, 10, 11, 12]);
    expect(skipped).toEqual([]);
    expect(truncated).toBe(false);
    expect(units.flatMap((u) => u.words).filter((w) => w.issues.length)).toEqual([]);
  });

  it('gives every word a definition, a gap sentence and three wrong answers', () => {
    for (const u of units) {
      const deck = climbWords(u.words.map((w, i) => ({ ...w, id: String(i) })));
      for (const w of deck) {
        expect(w.def, w.w).not.toBe('');
        expect(w.s, w.w).not.toBeNull();
        expect(w.d1.length, w.w).toBeGreaterThanOrEqual(3);
        expect(w.d2.length, w.w).toBeGreaterThanOrEqual(3);
      }
    }
  });
});
