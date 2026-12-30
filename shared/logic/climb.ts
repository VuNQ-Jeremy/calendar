/**
 * Team climb ("Chinh phục kỳ quan"): turns vocabulary decks into the questions of the projector
 * game served by `app/routes/climb.$slug.tsx`. Pure, so the choice of wrong answers is testable
 * without the page, which is a standalone document that cannot import modules.
 *
 * Three question levels, and what each one needs from a word:
 *   1. pick the word for a meaning: the English definition, or the Vietnamese meaning without one;
 *   2. pick the word for a gap: an example sentence containing the HEADWORD itself. A sentence that
 *      only holds an inflected form ("ran" for "run") is left out, because the headword offered as
 *      the right option would not fit the gap;
 *   3. spell the word: plain letters only, so "move (to)" is never asked.
 */

import { exampleAnswerIndex, shuffle } from './flashcards';

/** Candidates sent per level. The page shows three at random, so a repeated word varies. */
export const CLIMB_CANDIDATES = 6;
/** Longest word a class is asked to spell. */
export const CLIMB_SPELL_MAX = 22;

export interface ClimbSource {
  id: string;
  word: string;
  meaningVi: string;
  definitionEn?: string | null;
  ipa?: string | null;
  partOfSpeech?: string | null;
  exampleEn?: string | null;
  exampleAnswer?: string | null;
}

export interface ClimbWord {
  id: string;
  w: string;
  /** n, v, adj, adv, phr, or '' when the deck does not say. */
  pos: string;
  vi: string;
  def: string;
  ipa: string;
  /** The sentence around the gap, or null when the word has no usable one. */
  s: [string, string] | null;
  spell: boolean;
  /** Wrong-answer candidates for level 1 (any meaning) and level 2 (look-alikes first). */
  d1: string[];
  d2: string[];
}

/** Decks write the part of speech freely: `n`, `noun`, `phr.v`, `adj, adv`. The first one counts. */
export function climbPos(raw: string | null | undefined): string {
  const p = (raw ?? '').trim().toLowerCase();
  if (p.startsWith('phr')) return 'phr';
  if (p.startsWith('adv')) return 'adv';
  if (p.startsWith('adj')) return 'adj';
  if (/^n(\b|oun)/.test(p)) return 'n';
  if (/^v(\b|erb)/.test(p)) return 'v';
  return '';
}

const lower = (s: string): string => s.trim().toLowerCase();

/** The separate senses of a Vietnamese meaning: "bảo vệ, bảo tồn" is two. */
const senses = (vi: string): string[] =>
  vi
    .split(/[,;/]/)
    .map((x) => lower(x.replace(/\([^)]*\)/g, '')))
    .filter(Boolean);

const letterPairs = (s: string): Set<string> =>
  new Set(Array.from({ length: Math.max(0, s.length - 1) }, (_, i) => s.slice(i, i + 2)));

/**
 * A word with everything the comparisons need, worked out once. Every word is compared with every
 * other, so doing this inside a comparison (or a sort) cost over a second of Worker CPU per page.
 */
interface Prepared {
  w: ClimbSource;
  key: string;
  pos: string;
  senses: Set<string>;
  pairs: Set<string>;
}

const prepare = (w: ClimbSource): Prepared => ({
  w,
  key: lower(w.word),
  pos: climbPos(w.partOfSpeech),
  senses: new Set(senses(w.meaningVi)),
  pairs: letterPairs(lower(w.word)),
});

function clash(a: Prepared, b: Prepared): boolean {
  if (a.key === b.key) return true;
  for (const x of b.senses) if (a.senses.has(x)) return true;
  return false;
}

/** Whether `b` could also be a right answer for `a`: same spelling, or a shared meaning. */
export function climbClash(a: ClimbSource, b: ClimbSource): boolean {
  return clash(prepare(a), prepare(b));
}

/** How alike two spellings are, 0 to 1 (shared letter pairs). */
function likeness(x: Set<string>, y: Set<string>): number {
  if (!x.size || !y.size) return 0;
  let both = 0;
  for (const p of x) if (y.has(p)) both++;
  return (2 * both) / (x.size + y.size);
}

function gap(w: ClimbSource): [string, string] | null {
  if (!w.exampleEn || !w.exampleAnswer || lower(w.exampleAnswer) !== lower(w.word)) return null;
  const at = exampleAnswerIndex(w.exampleEn, w.exampleAnswer);
  if (at < 0) return null;
  return [w.exampleEn.slice(0, at), w.exampleEn.slice(at + w.exampleAnswer.length)];
}

function distinct(words: Prepared[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const w of words) {
    if (out.length === CLIMB_CANDIDATES) break;
    if (seen.has(w.key)) continue;
    seen.add(w.key);
    out.push(w.w.word);
  }
  return out;
}

/**
 * One deck's words, ready to play. Wrong answers share the part of speech where the deck has
 * enough of them, and only then fall back to any other word of the deck.
 */
export function climbWords(deck: readonly ClimbSource[]): ClimbWord[] {
  const all = deck.map(prepare);
  return all.map((me) => {
    const { w, pos } = me;
    const safe = shuffle(all.filter((o) => o.w.id !== w.id && !clash(me, o)));
    const same = safe.filter((o) => o.pos === pos);
    const pool = new Set(same.map((o) => o.key)).size >= 3 ? same : [...same, ...safe];
    const alike = pool
      .map((o) => ({ o, score: likeness(o.pairs, me.pairs) }))
      .sort((a, b) => b.score - a.score)
      .map((x) => x.o);
    return {
      id: w.id,
      w: w.word.trim(),
      pos,
      vi: w.meaningVi,
      def: w.definitionEn ?? '',
      ipa: (w.ipa ?? '').replace(/^[\s/[]+|[\s/\]]+$/g, ''),
      s: gap(w),
      spell: /^[a-z][a-z' -]*$/i.test(w.word.trim()) && w.word.trim().length <= CLIMB_SPELL_MAX,
      d1: distinct(pool),
      d2: distinct(alike),
    };
  });
}

/** JSON that is safe inside a `<script>`: a word containing `</script>` must stay text. */
export function scriptJson(value: unknown): string {
  return JSON.stringify(value)
    .replace(/</g, '\\u003c')
    .replace(/\u2028/g, '\\u2028')
    .replace(/\u2029/g, '\\u2029');
}
