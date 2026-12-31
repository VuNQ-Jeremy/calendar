import type {
  LoaderFunctionArgs,
  ActionFunctionArgs,
  ClientLoaderFunctionArgs,
  ClientActionFunctionArgs,
} from 'react-router';
import { AssessmentsScreen } from '../../src/screens-assessments.jsx';
import { tenantDbFor } from '../../server/db/index';
import { cloudflareCtx } from '../../app/load-context';
import { requireStaff } from '../../server/services/auth';
import { isValidation } from '../../server/errors';
import * as assessSvc from '../../server/services/assessments';
import * as peopleSvc from '../../server/services/people';
import * as classesSvc from '../../server/services/classes';
import * as typesSvc from '../../server/services/assessment-types';
import * as criteriaSvc from '../../server/services/remark-criteria';
import * as curriculaSvc from '../../server/services/vocab-curricula';
import * as behaviorTypesSvc from '../../server/services/behavior-types';
import {
  ClassScoresInput,
  ScoreHiddenInput,
  ScoreOrderInput,
  ScoreRecordInput,
  ScoreTestInput,
  BehaviorRecordInput,
  MonthlyRemarkInput,
  parsePatch,
} from '../../shared/schemas';
import { K, swrLoad, invalidateAfterMutation } from '../../src/lib/route-cache.js';
import { withLiveAction } from '../../server/live';

export async function loader({ request, context }: LoaderFunctionArgs) {
  const env = context.get(cloudflareCtx).env;
  const session = await requireStaff(request, env);
  const db = tenantDbFor(env, session);
  const [
    scores,
    behavior,
    remarks,
    students,
    classes,
    types,
    criteria,
    behaviorTypes,
    curricula,
    allUnits,
    hidden,
    orders,
    tests,
  ] = await Promise.all([
    assessSvc.listScores(db),
    assessSvc.listBehavior(db),
    assessSvc.listRemarks(db),
    peopleSvc.listStudents(db),
    classesSvc.listLite(db),
    typesSvc.list(db),
    criteriaSvc.list(db),
    behaviorTypesSvc.list(db),
    curriculaSvc.list(db),
    curriculaSvc.listUnits(db),
    assessSvc.listScoreHidden(db),
    assessSvc.listScoreOrders(db),
    assessSvc.listScoreTests(db),
  ]);
  return {
    scores,
    behavior,
    remarks,
    students,
    classes,
    types,
    criteria,
    behaviorTypes,
    hidden,
    orders,
    tests,
    books: curricula.map((c) => ({
      id: c.id,
      name: c.name,
      gradeLevelId: c.gradeLevelId,
      active: c.active,
    })),
    units: allUnits.map((u) => ({
      id: u.id,
      bookId: u.curriculumId,
      unitNo: u.unitNo,
      name: u.name,
    })),
  };
}

export async function clientLoader({ serverLoader }: ClientLoaderFunctionArgs) {
  return swrLoad(
    K.assessments,
    () => serverLoader() as Promise<Awaited<ReturnType<typeof loader>>>,
  );
}
clientLoader.hydrate = true as const;

function preprocessRaw(raw: Record<string, unknown>) {
  const out = { ...raw };
  if (out.classId === '') delete out.classId;
  if (out.assessmentTypeId === '') out.assessmentTypeId = null;
  if (out.testId === '') out.testId = null;
  if (out.notes === '') delete out.notes;
  if (out.comment === '') delete out.comment;
  return out;
}

async function actionImpl({ request, context }: ActionFunctionArgs) {
  const env = context.get(cloudflareCtx).env;
  const session = await requireStaff(request, env);
  const db = tenantDbFor(env, session);
  const formData = await request.formData();
  const intent = formData.get('intent') as string;
  const id = formData.get('id') as string | null;

  if (intent === 'delete-score' || intent === 'delete-behavior' || intent === 'delete-remark') {
    if (!id) return Response.json({ error: 'missing id' }, { status: 400 });
    if (intent === 'delete-score') await assessSvc.removeScore(db, id);
    else if (intent === 'delete-behavior') await assessSvc.removeBehavior(db, id);
    else await assessSvc.removeRemark(db, id);
    return { ok: true };
  }

  if (intent === 'save-class-scores') {
    let payload: unknown;
    try {
      payload = JSON.parse(String(formData.get('payload') ?? ''));
    } catch {
      return Response.json({ error: 'bad payload' }, { status: 400 });
    }
    const parsed = ClassScoresInput.safeParse(payload);
    if (!parsed.success) return Response.json({ errors: parsed.error.flatten() }, { status: 400 });
    // Returned, not thrown, so the sheet stays up with its typing.
    try {
      await assessSvc.saveClassScores(db, parsed.data);
    } catch (err) {
      if (err instanceof Response) return err;
      throw err;
    }
    return { ok: true };
  }

  if (intent === 'set-score-hidden') {
    const parsed = ScoreHiddenInput.safeParse(Object.fromEntries(formData));
    if (!parsed.success) return Response.json({ errors: parsed.error.flatten() }, { status: 400 });
    try {
      await assessSvc.setScoreHidden(db, parsed.data);
    } catch (err) {
      if (err instanceof Response) return err;
      throw err;
    }
    return { ok: true };
  }

  if (intent === 'set-score-order') {
    let payload: unknown;
    try {
      payload = JSON.parse(String(formData.get('payload') ?? ''));
    } catch {
      return Response.json({ error: 'bad payload' }, { status: 400 });
    }
    const parsed = ScoreOrderInput.safeParse(payload);
    if (!parsed.success) return Response.json({ errors: parsed.error.flatten() }, { status: 400 });
    try {
      await assessSvc.setScoreOrder(db, parsed.data);
    } catch (err) {
      if (err instanceof Response) return err;
      throw err;
    }
    return { ok: true };
  }

  if (intent === 'test-create' || intent === 'test-update' || intent === 'test-delete') {
    if (intent !== 'test-create' && !id)
      return Response.json({ error: 'missing id' }, { status: 400 });
    const fields = Object.fromEntries(formData);
    try {
      if (intent === 'test-create') {
        const parsed = ScoreTestInput.safeParse(fields);
        if (!parsed.success)
          return Response.json({ errors: parsed.error.flatten() }, { status: 400 });
        return { ok: true, id: await assessSvc.createScoreTest(db, parsed.data) };
      }
      if (intent === 'test-delete') {
        await assessSvc.removeScoreTest(db, id!);
        return { ok: true };
      }
      const parsed = ScoreTestInput.pick({ name: true, date: true, kind: true }).safeParse(fields);
      if (!parsed.success)
        return Response.json({ errors: parsed.error.flatten() }, { status: 400 });
      await assessSvc.updateScoreTest(db, id!, parsed.data);
    } catch (err) {
      if (err instanceof Response) return err;
      throw err;
    }
    return { ok: true };
  }

  const raw = preprocessRaw(Object.fromEntries(formData) as Record<string, unknown>);

  if (intent === 'create-score') {
    const parsed = ScoreRecordInput.safeParse(raw);
    if (!parsed.success) return Response.json({ errors: parsed.error.flatten() }, { status: 400 });
    try {
      await assessSvc.createScore(db, parsed.data);
    } catch (err) {
      if (err instanceof Response) return err;
      throw err;
    }
    return { ok: true };
  }
  if (intent === 'update-score') {
    if (!id) return Response.json({ error: 'missing id' }, { status: 400 });
    const parsed = parsePatch(ScoreRecordInput, raw);
    if (!parsed.success) return Response.json({ errors: parsed.error.flatten() }, { status: 400 });
    try {
      await assessSvc.updateScore(db, id, parsed.data);
    } catch (err) {
      if (err instanceof Response) return err;
      throw err;
    }
    return { ok: true };
  }
  if (intent === 'create-behavior') {
    const parsed = BehaviorRecordInput.safeParse(raw);
    if (!parsed.success) return Response.json({ errors: parsed.error.flatten() }, { status: 400 });
    try {
      await assessSvc.createBehavior(db, parsed.data);
    } catch (e) {
      if (isValidation(e)) return Response.json({ error: e.message }, { status: 400 });
      throw e;
    }
    return { ok: true };
  }
  if (intent === 'update-behavior') {
    if (!id) return Response.json({ error: 'missing id' }, { status: 400 });
    const parsed = parsePatch(BehaviorRecordInput, raw);
    if (!parsed.success) return Response.json({ errors: parsed.error.flatten() }, { status: 400 });
    try {
      await assessSvc.updateBehavior(db, id, parsed.data);
    } catch (e) {
      if (isValidation(e)) return Response.json({ error: e.message }, { status: 400 });
      throw e;
    }
    return { ok: true };
  }
  // create-remark upserts on (studentId, month), so a save from a screen that had not yet seen
  // an existing report updates it instead of failing the UNIQUE.
  if (intent === 'create-remark') {
    const parsed = MonthlyRemarkInput.safeParse(raw);
    if (!parsed.success) return Response.json({ errors: parsed.error.flatten() }, { status: 400 });
    await assessSvc.createRemark(db, parsed.data, session.user.id);
    return { ok: true };
  }
  if (intent === 'update-remark') {
    if (!id) return Response.json({ error: 'missing id' }, { status: 400 });
    const parsed = parsePatch(MonthlyRemarkInput, raw);
    if (!parsed.success) return Response.json({ errors: parsed.error.flatten() }, { status: 400 });
    await assessSvc.updateRemark(db, id, parsed.data, session.user.id);
    return { ok: true };
  }

  return Response.json({ error: 'unknown intent' }, { status: 400 });
}

export const action = withLiveAction('assessments', actionImpl);

export async function clientAction({ request, serverAction }: ClientActionFunctionArgs) {
  const intent = (await request.clone().formData()).get('intent');
  let result: unknown;
  try {
    result = await serverAction();
  } catch (err) {
    // A failed class save must come back as data. Thrown, it would reach the error boundary and
    // unmount the screen, taking a whole class of typed scores with it. The cache is left alone
    // for the same reason: dropping it makes the follow-up reload hit the same dead network and
    // throw. A Response is a redirect (signed out) and still has to go through.
    // Hiding and moving a student, and editing a test, happen on that same sheet.
    const onSheet = [
      'save-class-scores',
      'set-score-hidden',
      'set-score-order',
      'test-create',
      'test-update',
      'test-delete',
    ];
    if (onSheet.includes(String(intent)) && !(err instanceof Response)) {
      return { error: 'save failed' };
    }
    invalidateAfterMutation('assessments');
    throw err;
  }
  invalidateAfterMutation('assessments');
  return result;
}

export default function Assessments() {
  return <AssessmentsScreen />;
}
