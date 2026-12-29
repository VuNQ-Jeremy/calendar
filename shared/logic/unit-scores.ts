/**
 * Unit score maths: the averages the score-entry page shows and the monthly report prints.
 *
 * Pure, like `rankings.ts`: no React, no DOM, no `server/` imports.
 *
 *   unit vocab / grammar = mean of that half over the unit's tests, missing scores left out
 *   unit overall         = mean of those two, as DISPLAYED (already rounded to one decimal), so a
 *                          parent adding up the printed numbers gets the printed answer
 *
 * When only one half has any scores the overall is that half alone.
 */

export interface UnitTestScore {
  vocab: number | null;
  grammar: number | null;
}

export interface UnitAverage {
  vocab: number | null;
  grammar: number | null;
  overall: number | null;
}

/** The epsilon keeps 6.95 from rounding down because it is stored as 6.9499999…. */
const round1 = (x: number): number => Math.round(x * 10 + 1e-6) / 10;

function meanOf(values: (number | null)[]): number | null {
  const xs = values.filter((v): v is number => v != null);
  return xs.length ? round1(xs.reduce((a, b) => a + b, 0) / xs.length) : null;
}

/** One student's averages over one unit's tests. */
export function unitAverage(scores: UnitTestScore[]): UnitAverage {
  const vocab = meanOf(scores.map((s) => s.vocab));
  const grammar = meanOf(scores.map((s) => s.grammar));
  return { vocab, grammar, overall: meanOf([vocab, grammar]) };
}

/**
 * Read a typed score. '' is null (not scored); anything that is not 0–10 is undefined (invalid).
 * Takes "7,5" as well as "7.5", because that is how a Vietnamese keyboard types it.
 */
export function parseScore(text: string): number | null | undefined {
  const s = text.trim().replace(',', '.');
  if (s === '') return null;
  if (!/^\d{1,2}(\.\d*)?$|^\.\d+$/.test(s)) return undefined;
  const n = Math.round(Number(s) * 100) / 100;
  return n <= 10 ? n : undefined;
}
