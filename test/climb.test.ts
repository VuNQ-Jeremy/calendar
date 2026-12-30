import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  climbClash,
  climbPos,
  climbWords,
  scriptJson,
  type ClimbSource,
} from '../shared/logic/climb';

const word = (id: string, over: Partial<ClimbSource> = {}): ClimbSource => ({
  id,
  word: id,
  meaningVi: `nghĩa ${id}`,
  partOfSpeech: 'n',
  ...over,
});

describe('climbPos', () => {
  it('reads the spellings decks use', () => {
    expect(['n', 'noun', 'v', 'verb', 'adj', 'adv', 'phr.v', '', null].map(climbPos)).toEqual([
      'n',
      'n',
      'v',
      'v',
      'adj',
      'adv',
      'phr',
      '',
      '',
    ]);
  });
});

describe('climbWords', () => {
  const deck = [
    word('protect', { partOfSpeech: 'v', meaningVi: 'bảo vệ' }),
    word('preserve', { partOfSpeech: 'v', meaningVi: 'bảo vệ, bảo tồn' }),
    word('run', { partOfSpeech: 'v', exampleEn: 'He ran home.', exampleAnswer: 'ran' }),
    word('hunt', { partOfSpeech: 'v', exampleEn: 'They hunt at night.', exampleAnswer: 'hunt' }),
    word('move (to)', { partOfSpeech: 'v' }),
    word('coast'),
    word('camel'),
  ];
  const by = Object.fromEntries(climbWords(deck).map((w) => [w.w, w]));

  it('never offers a word with a shared meaning as a wrong answer', () => {
    expect(climbClash(deck[0], deck[1])).toBe(true);
    expect(by.protect.d1).not.toContain('preserve');
    expect(by.protect.d2).not.toContain('preserve');
  });

  it('never offers the word itself, and keeps the part of speech when it can', () => {
    for (const w of climbWords(deck)) expect(w.d1).not.toContain(w.w);
    expect([...by.hunt.d1].sort()).toEqual(['move (to)', 'preserve', 'protect', 'run']);
    // Only one other noun, so the rest of the deck fills in.
    expect(by.coast.d1.length).toBeGreaterThanOrEqual(3);
  });

  it('puts the closest spelling first among the level 2 wrong answers', () => {
    const near = climbWords(['nation', 'station', 'river', 'camel', 'pupil'].map((w) => word(w)));
    for (let i = 0; i < 5; i++) expect(near[0].d2[0]).toBe('station');
  });

  it('asks the gap question only when the headword itself is in the sentence', () => {
    expect(by.hunt.s).toEqual(['They ', ' at night.']);
    expect(by.run.s).toBeNull();
  });

  it('does not ask a class to spell a word with brackets', () => {
    expect(by['move (to)'].spell).toBe(false);
    expect(by.hunt.spell).toBe(true);
  });
});

describe('the page', () => {
  const page = readFileSync('src/flashcards/climb/page.html', 'utf8');

  it('still holds the marker the route fills in, exactly once', () => {
    expect(page.split('/*CLIMB_DATA*/ null')).toHaveLength(2);
  });

  it('fetches words per deck instead of carrying them', () => {
    expect(page).toContain("'/climb?words='");
    expect(page).not.toContain('d.words');
  });

  it('fetches units per book, and switches book without leaving the page', () => {
    expect(page).toContain("'/climb?units='");
    expect(page).not.toContain('DATA.decks');
    expect(page).not.toContain("location.href = '/climb");
  });

  it('cannot be broken out of by a word', () => {
    expect(scriptJson({ w: '</script><b>' })).not.toContain('<');
    expect(JSON.parse(scriptJson({ w: '</script>' }))).toEqual({ w: '</script>' });
  });
});
