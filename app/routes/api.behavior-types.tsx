import { withAuth } from '../../server/api/handler';
import * as svc from '../../server/services/behavior-types';

/** Read-only: teachers need the list to log a record. Admins edit it on the web /config page. */
export const loader = withAuth('staff', ({ db }) => svc.list(db));
