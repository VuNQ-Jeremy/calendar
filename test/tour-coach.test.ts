import { describe, it, expect } from 'vitest';
import { chooseCoachBand } from '../src/walkthrough/tour-driver';

/**
 * Where the tour's coach bubble sits. It is the one part of the overlay that takes clicks, so a
 * bubble resting on a dialog's footer blocked Save / Add event / Publish in seven stories on a
 * 900px-tall window (2026-11-20 staging run) even though no step pointed at the footer.
 */
describe('chooseCoachBand', () => {
  const vh = 900;
  const coachH = 160;

  it('defaults to the bottom when nothing is in the way', () => {
    expect(chooseCoachBand({ vh, coachH, target: null, foot: null })).toBe('bottom');
  });

  it('moves up when the spotlit control is in the bottom band', () => {
    expect(chooseCoachBand({ vh, coachH, target: { top: 820, bottom: 860 }, foot: null })).toBe(
      'top',
    );
  });

  it('moves up when an open dialog’s footer is in the bottom band', () => {
    expect(chooseCoachBand({ vh, coachH, target: null, foot: { top: 770, bottom: 846 } })).toBe(
      'top',
    );
  });

  it('never covers the target to clear the footer', () => {
    // Target at the top of a tall dialog, footer at the bottom: the footer loses.
    expect(
      chooseCoachBand({
        vh,
        coachH,
        target: { top: 40, bottom: 80 },
        foot: { top: 770, bottom: 846 },
      }),
    ).toBe('bottom');
  });

  it('stays at the bottom for a footer that sits clear of the bottom band', () => {
    expect(chooseCoachBand({ vh, coachH, target: null, foot: { top: 400, bottom: 460 } })).toBe(
      'bottom',
    );
  });
});
