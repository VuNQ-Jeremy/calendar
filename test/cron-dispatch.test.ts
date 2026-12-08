import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { cronJobsFor, FIXED_JOBS, QUARTER_HOUR } from '../server/services/cron-dispatch';

const utc = (h: number, m: number) => Date.UTC(2026, 11, 8, h, m, 0);

describe('cronJobsFor', () => {
  it('runs only the quarter-hour job on ordinary ticks', () => {
    for (const [h, m] of [
      [0, 0],
      [1, 15],
      [1, 45],
      [9, 30],
      [12, 15],
      [17, 45],
      [23, 0],
    ]) {
      expect(cronJobsFor(utc(h, m))).toEqual([QUARTER_HOUR]);
    }
  });

  it('adds each fixed job on its top-of-hour tick, after the quarter-hour job', () => {
    expect(cronJobsFor(utc(1, 0))).toEqual([QUARTER_HOUR, '0 1 * * *']);
    expect(cronJobsFor(utc(12, 0))).toEqual([QUARTER_HOUR, '0 12 * * *']);
    expect(cronJobsFor(utc(13, 0))).toEqual([QUARTER_HOUR, '0 13 * * *']);
    expect(cronJobsFor(utc(17, 0))).toEqual([QUARTER_HOUR, '0 17 * * *']);
  });

  it('tolerates a tick that fires a little late', () => {
    expect(cronJobsFor(utc(1, 0) + 42_000)).toEqual([QUARTER_HOUR, '0 1 * * *']);
  });

  it('runs every fixed job exactly once a day', () => {
    const counts = new Map<string, number>();
    for (let t = utc(0, 0); t < utc(24, 0); t += 15 * 60_000) {
      for (const job of cronJobsFor(t)) counts.set(job, (counts.get(job) ?? 0) + 1);
    }
    expect(counts.get(QUARTER_HOUR)).toBe(96);
    for (const job of Object.values(FIXED_JOBS)) expect(counts.get(job)).toBe(1);
  });

  it('wrangler.jsonc registers only the quarter-hour trigger for prod', () => {
    const cfg = readFileSync(new URL('../wrangler.jsonc', import.meta.url), 'utf8');
    const prod = cfg.slice(cfg.indexOf('"triggers"'), cfg.indexOf('"observability"'));
    expect(prod.match(/"[^"]*\*[^"]*"/g)).toEqual([`"${QUARTER_HOUR}"`]);
  });
});
