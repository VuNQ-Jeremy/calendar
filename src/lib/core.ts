import { ictDateOf } from '../../shared/logic/tests';

export const PALETTE = [
  {
    id: 'violet',
    label: 'Violet',
    soft: 'var(--cat-violet-soft)',
    base: 'var(--cat-violet)',
    ink: 'var(--cat-violet-ink)',
    hex: '#A185E4',
  },
  {
    id: 'green',
    label: 'Green',
    soft: 'var(--cat-green-soft)',
    base: 'var(--cat-green)',
    ink: 'var(--cat-green-ink)',
    hex: '#6FB97A',
  },
  {
    id: 'blue',
    label: 'Blue',
    soft: 'var(--cat-blue-soft)',
    base: 'var(--cat-blue)',
    ink: 'var(--cat-blue-ink)',
    hex: '#57A7D2',
  },
  {
    id: 'orange',
    label: 'Orange',
    soft: 'var(--cat-orange-soft)',
    base: 'var(--cat-orange)',
    ink: 'var(--cat-orange-ink)',
    hex: '#F79A4E',
  },
  { id: 'cocoa', label: 'Cocoa', soft: '#F2E5DA', base: '#A9744F', ink: '#6E472C', hex: '#A9744F' },
  { id: 'rose', label: 'Rose', soft: '#FBE3DD', base: '#DC6A52', ink: '#a23a25', hex: '#DC6A52' },
] as const;

export type PaletteEntry = (typeof PALETTE)[number];

export const colorOf = (id: string | null | undefined): PaletteEntry =>
  (PALETTE.find((p) => p.id === id) as PaletteEntry | undefined) ?? PALETTE[0];

export const ICON_TINT = (
  color: string | null | undefined,
): { background: string; color: string } => {
  const c = colorOf(color);
  return { background: c.soft, color: c.ink };
};

/**
 * Today in the school's zone (ICT), as a local-midnight Date. A function, not a constant: a
 * module-level `new Date()` is epoch 0 inside a Worker (the clock is frozen during global
 * initialisation), so the server rendered "Thursday, January 1" / "January 1970" and React threw
 * hydration error #418 when the browser rendered the real day. It would also go stale across
 * midnight in a long-lived isolate or tab. Both sides now compute the same ICT calendar date.
 */
export function schoolToday(): Date {
  const [y, m, d] = ictDateOf(new Date().toISOString()).split('-').map(Number);
  return new Date(y!, m! - 1, d!);
}

// Date helpers live in shared/logic/dates.ts so the mobile app uses the identical
// implementations. Re-exported here — ~20 files import them from this module.
export {
  iso,
  addDays,
  parseISO,
  startOfWeek,
  toMin,
  addMin,
  fmtStamp,
} from '../../shared/logic/dates';

// Invite codes moved to shared/logic/invite-code.ts in phase 5 — the phone generates them too,
// and the XXX-XXX format is validated server-side.
export { makeInviteCode as makeCode } from '../../shared/logic/invite-code';
