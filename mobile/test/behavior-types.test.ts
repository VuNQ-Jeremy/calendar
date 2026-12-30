import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { DEFAULT_BEHAVIOR_TYPES, behaviorView } from '@mochi/shared/logic/assess';

/** The behavior type list: the URL, and what the screen shows when the request fails. */
const ORIGINAL_ENV = process.env.EXPO_PUBLIC_API_URL;

beforeEach(() => {
  vi.resetModules();
  process.env.EXPO_PUBLIC_API_URL = 'https://api.example.com';
});

afterEach(() => {
  if (ORIGINAL_ENV === undefined) delete process.env.EXPO_PUBLIC_API_URL;
  else process.env.EXPO_PUBLIC_API_URL = ORIGINAL_ENV;
  vi.restoreAllMocks();
});

describe('behavior types', () => {
  it('reads GET /api/behavior-types and unwraps { data }', async () => {
    const rows = [
      {
        id: 'x',
        key: 'x',
        name: 'Nói chuyện',
        points: -2,
        color: 'rose',
        active: true,
        sortOrder: 1,
      },
    ];
    const fetchMock = vi.fn(async (_url: string, _init?: RequestInit) => ({
      ok: true,
      status: 200,
      text: async () => JSON.stringify({ data: rows }),
    }));
    globalThis.fetch = fetchMock as unknown as typeof fetch;
    const api = await import('../lib/api');
    api.configureApi({ getToken: async () => 'tok123', onUnauthorized: () => {} });
    const { listBehaviorTypes } = await import('../lib/endpoints');

    expect(await listBehaviorTypes()).toEqual(rows);
    expect(fetchMock.mock.calls[0][0]).toBe('https://api.example.com/api/behavior-types');
  });

  it('falls back to built-ins that all have a label', () => {
    for (const ty of DEFAULT_BEHAVIOR_TYPES) {
      expect(behaviorView(DEFAULT_BEHAVIOR_TYPES, ty.key, (k) => k).label).toBe(`bh_${ty.key}`);
    }
  });

  it('says "turned off" only when the server refused the type', async () => {
    const { ApiError } = await import('../lib/api');
    const { behaviorSaveError } = await import('../lib/behavior-error');
    for (const code of ['inactive_type', 'unknown_type']) {
      expect(behaviorSaveError(new ApiError(400, code, 'err_generic_msg'))).toEqual({
        messageKey: 'bh_save_refused',
        refused: true,
      });
    }
    expect(behaviorSaveError(new ApiError(0, 'offline', 'm_offline'))).toEqual({
      messageKey: 'm_offline',
      refused: false,
    });
    expect(behaviorSaveError(new ApiError(500, 'internal_error', 'm_server_error'))).toEqual({
      messageKey: 'm_server_error',
      refused: false,
    });
    expect(behaviorSaveError(new Error('boom'))).toEqual({
      messageKey: 'err_generic_msg',
      refused: false,
    });
  });

  it('gives the screen the built-ins while the request has no data', async () => {
    // lib/query pulls in React Native, and there is no renderer here: stand in for both.
    vi.doMock('../lib/query', () => ({ qk: { behaviorTypes: ['behaviorTypes'] } }));
    const useQuery = vi.fn(() => ({ data: undefined, isError: true }));
    vi.doMock('@tanstack/react-query', () => ({ useQuery }));
    const { useBehaviorTypes } = await import('../lib/staff-data');
    const { listBehaviorTypes } = await import('../lib/endpoints');

    expect(useBehaviorTypes()).toEqual(DEFAULT_BEHAVIOR_TYPES);
    expect(useQuery).toHaveBeenCalledWith({
      queryKey: ['behaviorTypes'],
      queryFn: listBehaviorTypes,
    });
    vi.doUnmock('../lib/query');
    vi.doUnmock('@tanstack/react-query');
  });
});
