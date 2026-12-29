import type { ActionFunctionArgs, LoaderFunctionArgs } from 'react-router';
import { MockExamsScreen } from '../../src/screens-mock-exams.jsx';
import { tenantDbFor } from '../../server/db/index';
import { cloudflareCtx } from '../../app/load-context';
import { requireStaff } from '../../server/services/auth';
import * as mockSvc from '../../server/services/mock-exams';
import * as classesSvc from '../../server/services/classes';
import * as peopleSvc from '../../server/services/people';
import { MockExamInput, MockResultsInput } from '../../shared/schemas';
import { withLiveAction } from '../../server/live';

/**
 * Mock exam scores and comments for one class. `?class=&exam=` is resolved here, and there is no
 * clientLoader, for the reasons given in routes/unit-scores.tsx.
 */
export async function loader({ request, context }: LoaderFunctionArgs) {
  const env = context.get(cloudflareCtx).env;
  const db = tenantDbFor(env, await requireStaff(request, env));
  const q = new URL(request.url).searchParams;
  const [allClasses, students] = await Promise.all([
    classesSvc.list(db),
    peopleSvc.listStudents(db),
  ]);
  const classes = [...allClasses].sort((a, b) => a.name.localeCompare(b.name, 'vi'));
  const cls = classes.find((c) => c.id === q.get('class')) ?? classes[0];
  const exams = cls ? await mockSvc.listForClass(db, cls.id) : [];
  const exam = exams.find((e) => e.id === q.get('exam')) ?? exams[0];
  const results = exam ? await mockSvc.listResults(db, exam.id) : [];

  // The roster, then anyone who left the class but still has a result here.
  const enrolled = new Set(cls?.studentIds ?? []);
  const known = new Set(results.map((r) => r.studentId));
  const roster = students
    .filter((s) => enrolled.has(s.id) || known.has(s.id))
    .map((s) => ({ id: s.id, name: s.name, left: !enrolled.has(s.id) }))
    .sort((a, b) => Number(a.left) - Number(b.left) || a.name.localeCompare(b.name, 'vi'));

  return {
    classes: classes.map((c) => ({ id: c.id, name: c.name })),
    classId: cls?.id ?? '',
    exams,
    examId: exam?.id ?? '',
    results,
    roster,
  };
}

async function actionImpl({ request, context }: ActionFunctionArgs) {
  const env = context.get(cloudflareCtx).env;
  const db = tenantDbFor(env, await requireStaff(request, env));
  const formData = await request.formData();
  const intent = formData.get('intent');
  const id = formData.get('id') as string | null;
  // The service refuses by throwing a Response; returned, so the page keeps what was typed.
  try {
    if (intent === 'save-results') {
      let payload: unknown;
      try {
        payload = JSON.parse((formData.get('payload') as string) ?? '');
      } catch {
        return Response.json({ error: 'bad payload json' }, { status: 400 });
      }
      const parsed = MockResultsInput.safeParse(payload);
      if (!parsed.success)
        return Response.json({ errors: parsed.error.flatten() }, { status: 400 });
      await mockSvc.saveResults(db, parsed.data);
      return { ok: true };
    }
    if (intent === 'exam-create') {
      const parsed = MockExamInput.safeParse(Object.fromEntries(formData));
      if (!parsed.success)
        return Response.json({ errors: parsed.error.flatten() }, { status: 400 });
      return { ok: true, id: await mockSvc.createExam(db, parsed.data) };
    }
    if (intent === 'exam-update' || intent === 'exam-delete') {
      if (!id) return Response.json({ error: 'missing id' }, { status: 400 });
      if (intent === 'exam-delete') {
        await mockSvc.removeExam(db, id);
        return { ok: true };
      }
      const parsed = MockExamInput.pick({ name: true, date: true }).safeParse(
        Object.fromEntries(formData),
      );
      if (!parsed.success)
        return Response.json({ errors: parsed.error.flatten() }, { status: 400 });
      await mockSvc.updateExam(db, id, parsed.data);
      return { ok: true };
    }
  } catch (err) {
    if (err instanceof Response) return err;
    throw err;
  }
  return Response.json({ error: 'unknown intent' }, { status: 400 });
}

export const action = withLiveAction('assessments', actionImpl);

export default function MockExams() {
  return <MockExamsScreen />;
}
