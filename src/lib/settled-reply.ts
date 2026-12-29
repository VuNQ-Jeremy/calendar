import type { Fetcher } from 'react-router';

/**
 * A fetcher's reply, but only once it has fully settled. Use it wherever a reply leads to
 * `navigate()`.
 *
 * `fetcher.data` arrives while the page is still reloading after the action (`state: 'loading'`).
 * Navigating in that window races React Router: when that reload finishes it completes the pending
 * navigation with the OLD page's routes, so the address changes and the screen does not. It happens
 * whenever the target route has not been visited yet, because its code is still being looked up.
 */
export function settledReply<T>(fetcher: Pick<Fetcher<T>, 'state' | 'data'>): T | undefined {
  return fetcher.state === 'idle' ? (fetcher.data as T | undefined) : undefined;
}
