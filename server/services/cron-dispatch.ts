/**
 * Cron fan-out for the single registered trigger.
 *
 * The Cloudflare account is on the Workers Free plan, which allows 5 cron triggers per
 * ACCOUNT, not per Worker. calendar used to register all five, which left no slot for other
 * Workers. It now registers only `*\/15 * * * *` and derives the fixed-time jobs from the
 * tick's scheduled time here. Each job keeps its old cron string as its key, so
 * `runScheduled`, the audit actor and the log lines are unchanged.
 */

/** The every-15-minutes job (class starting soon). Runs on every tick. */
export const QUARTER_HOUR = '*/15 * * * *';

/** Fixed-time jobs, keyed by their UTC hour. All run at minute 0. ICT = UTC+7. */
export const FIXED_JOBS: Readonly<Record<number, string>> = {
  1: '0 1 * * *', // 08:00 ICT daily digest + garden sweep + purges
  12: '0 12 * * *', // 19:00 ICT tomorrow's session previews
  13: '0 13 * * *', // 20:00 ICT practice reminders
  17: '0 17 * * *', // 00:00 ICT practice finalize
};

/**
 * The job keys one tick must run, in order: the quarter-hour job, then the fixed job whose
 * hour it is, if the tick is the top-of-hour one. `minute < 15` rather than `=== 0` so a
 * tick whose scheduled time drifts by a few seconds or minutes still matches; the next tick
 * (:15) never does.
 */
export function cronJobsFor(scheduledTime: number | Date): string[] {
  const at = new Date(scheduledTime);
  const jobs = [QUARTER_HOUR];
  const fixed = FIXED_JOBS[at.getUTCHours()];
  if (fixed && at.getUTCMinutes() < 15) jobs.push(fixed);
  return jobs;
}
