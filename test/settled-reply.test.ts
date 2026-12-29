import { describe, it, expect } from 'vitest';
import { settledReply } from '../src/lib/settled-reply';

describe('settledReply()', () => {
  it('withholds the reply until the page has finished reloading', () => {
    const data = { id: 'x' };
    expect(settledReply({ state: 'submitting', data: undefined })).toBeUndefined();
    expect(settledReply({ state: 'loading', data })).toBeUndefined();
    expect(settledReply({ state: 'idle', data })).toBe(data);
  });
});
