import type { LoaderFunctionArgs, ActionFunctionArgs } from 'react-router';
import { UnitScoresScreen } from '../../src/screens-unit-scores.jsx';
import { tenantDbFor } from '../../server/db/index';
import { cloudflareCtx } from '../../app/load-context';
import { requireStaff } from '../../server/services/auth';
import * as unitScoresSvc from '../../server/services/unit-scores';
import * as curriculaSvc from '../../server/services/vocab-curricula';
import * as classesSvc from '../../server/services/classes';
import * as peopleSvc from '../../server/services/people';
import { UnitScoresInput, UnitTestInput } from '../../shared/schemas';
import { withLiveAction } from '../../server/live';

/**
 * Score entry by unit: pick a class, a book and a unit, then type every student's scores in a grid.
 *
 * The selection lives in the query string (`?class=&book=&unit=`) and is RESOLVED here, so a bare
 * /unit-scores, a stale link and a unit that was just deleted all land on something real. There is
 * no clientLoader: the SWR cache is keyed by pathname and would hand one class another's grid.
 */
export async function loader({ request, context }: LoaderFunctionArgs) {
  const env = context.get(cloudflareCtx).env;
  const db = tenantDbFor(env, await requireStaff(request, env));
  const q = new URL(request.url).searchParams;
  const [allClasses, students, curricula, units] = await Promise.all([
    classesSvc.list(db),
    peopleSvc.listStudents(db),
    curriculaSvc.list(db),
    curriculaSvc.listUnits(db),
  ]);
  const classes = [...allClasses].sort((a, b) => a.name.localeCompare(b.name, 'vi'));

  const cls =
    classes.find((c) => c.id === q.get('class')) ??
    classes.find((c) => c.curriculumIds.length) ??
    classes[0];
  const tested = new Set(cls ? await unitScoresSvc.testedUnitIds(db, cls.id) : []);
  // The class's books, plus any book it already has scores in even if it was since unticked.
  const bookIds = new Set([
    ...(cls?.curriculumIds ?? []),
    ...units.filter((u) => tested.has(u.id)).map((u) => u.curriculumId),
  ]);
  const books = curricula.filter((c) => bookIds.has(c.id));
  const asked = units.find((u) => u.id === q.get('unit') && bookIds.has(u.curriculumId));
  const book =
    books.find((b) => b.id === (q.get('book') ?? asked?.curriculumId)) ??
    // Otherwise the book being marked, not merely the first one listed.
    books.find((b) => units.some((u) => u.curriculumId === b.id && tested.has(u.id))) ??
    books[0];
  const bookUnits = units.filter((u) => u.curriculumId === book?.id);
  const unit =
    bookUnits.find((u) => u.id === asked?.id) ??
    bookUnits.filter((u) => tested.has(u.id)).at(-1) ??
    bookUnits[0];

  const { tests, scores } =
    cls && unit ? await unitScoresSvc.forUnit(db, cls.id, unit.id) : { tests: [], scores: [] };

  // The roster, then anyone who left the class but still has scores here.
  const enrolled = new Set(cls?.studentIds ?? []);
  const scored = new Set(scores.map((s) => s.studentId));
  const roster = students
    .filter((s) => enrolled.has(s.id) || scored.has(s.id))
    .map((s) => ({ id: s.id, name: s.name, color: s.color, left: !enrolled.has(s.id) }))
    .sort((a, b) => Number(a.left) - Number(b.left) || a.name.localeCompare(b.name, 'vi'));

  return {
    classes: classes.map((c) => ({ id: c.id, name: c.name })),
    books: books.map((b) => ({ id: b.id, name: b.name })),
    units: bookUnits.map((u) => ({ id: u.id, unitNo: u.unitNo, name: u.name })),
    classId: cls?.id ?? '',
    bookId: book?.id ?? '',
    unitId: unit?.id ?? '',
    tests,
    scores,
    roster,
  };
}

async function actionImpl({ request, context }: ActionFunctionArgs) {
  const env = context.get(cloudflareCtx).env;
  const db = tenantDbFor(env, await requireStaff(request, env));
  const formData = await request.formData();
  const intent = formData.get('intent');
  const id = formData.get('id') as string | null;
  // The service refuses by throwing a Response; returned, so the grid stays up with its typing.
  try {
    if (intent === 'save-scores') {
      let payload: unknown;
      try {
        payload = JSON.parse((formData.get('payload') as string) ?? '');
      } catch {
        return Response.json({ error: 'bad payload json' }, { status: 400 });
      }
      const parsed = UnitScoresInput.safeParse(payload);
      if (!parsed.success)
        return Response.json({ errors: parsed.error.flatten() }, { status: 400 });
      await unitScoresSvc.saveScores(db, parsed.data);
      return { ok: true };
    }
    if (intent === 'test-create') {
      const parsed = UnitTestInput.safeParse(Object.fromEntries(formData));
      if (!parsed.success)
        return Response.json({ errors: parsed.error.flatten() }, { status: 400 });
      return { ok: true, id: await unitScoresSvc.createTest(db, parsed.data) };
    }
    if (intent === 'test-update' || intent === 'test-delete') {
      if (!id) return Response.json({ error: 'missing id' }, { status: 400 });
      if (intent === 'test-delete') {
        await unitScoresSvc.removeTest(db, id);
        return { ok: true };
      }
      const parsed = UnitTestInput.pick({ name: true, date: true }).safeParse(
        Object.fromEntries(formData),
      );
      if (!parsed.success)
        return Response.json({ errors: parsed.error.flatten() }, { status: 400 });
      await unitScoresSvc.updateTest(db, id, parsed.data);
      return { ok: true };
    }
  } catch (err) {
    if (err instanceof Response) return err;
    throw err;
  }
  return Response.json({ error: 'unknown intent' }, { status: 400 });
}

export const action = withLiveAction('assessments', actionImpl);

export default function UnitScores() {
  return <UnitScoresScreen />;
}
