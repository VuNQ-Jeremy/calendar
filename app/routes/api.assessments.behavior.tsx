import { crud, fail } from '../../server/api/handler';
import { isValidation } from '../../server/errors';
import * as svc from '../../server/services/assessments';
import { BehaviorRecordInput } from '../../shared/schemas';

/** An unknown or switched-off type is the caller's mistake, not a 500. */
const refusing = <T,>(p: Promise<T>): Promise<T> =>
  p.catch((e: unknown) => {
    throw isValidation(e) ? fail(e.message, 400) : e;
  });

const routes = crud({
  level: 'staff',
  schema: BehaviorRecordInput,
  live: 'assessments',
  list: ({ db }) => svc.listBehavior(db),
  create: (input, { db }) => refusing(svc.createBehavior(db, input)),
  update: (id, patch, { db }) => refusing(svc.updateBehavior(db, id, patch)),
  remove: (id, { db }) => svc.removeBehavior(db, id).then(() => ({ id })),
});

export const loader = routes.loader;
export const action = routes.action;
