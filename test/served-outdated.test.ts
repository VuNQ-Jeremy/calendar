import { describe, it, expect, beforeEach } from 'vitest';
import { clearCache, markStale } from '../src/lib/cache';
import { servedOutdated, swrLoad } from '../src/lib/route-cache';

describe('servedOutdated()', () => {
  beforeEach(() => clearCache());

  it('is false while the page has what the cache has', async () => {
    await swrLoad('route:x', async () => 'first');
    expect(servedOutdated('route:x')).toBe(false);
    expect(servedOutdated('route:never-loaded')).toBe(false);
  });

  // The page is handed the old copy at once; the fresh one lands before it has mounted.
  it('is true once a background refresh has landed, until the page is served again', async () => {
    await swrLoad('route:x', async () => 'old');
    markStale('route:x');
    expect(await swrLoad('route:x', async () => 'new')).toBe('old');
    await new Promise((r) => setTimeout(r, 0));
    expect(servedOutdated('route:x')).toBe(true);
    expect(await swrLoad('route:x', async () => 'unused')).toBe('new');
    expect(servedOutdated('route:x')).toBe(false);
  });
});
