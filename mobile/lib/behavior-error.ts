import { ApiError } from './api';

/**
 * What to tell a teacher when saving a behavior record fails. Only a refused type says so (and
 * means the cached list is stale); a dropped connection or a 500 gets its own message.
 */
export function behaviorSaveError(e: unknown): { messageKey: string; refused: boolean } {
  if (!(e instanceof ApiError)) return { messageKey: 'err_generic_msg', refused: false };
  const refused = e.code === 'inactive_type' || e.code === 'unknown_type';
  return { messageKey: refused ? 'bh_save_refused' : e.messageKey, refused };
}
