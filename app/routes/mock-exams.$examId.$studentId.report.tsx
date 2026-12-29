import type { LoaderFunctionArgs } from 'react-router';
import { MockReportView } from '../../src/assessments/unit-report.jsx';
import { tenantDbFor } from '../../server/db/index';
import { cloudflareCtx } from '../../app/load-context';
import { requireStaff } from '../../server/services/auth';
import { buildMockReport } from '../../server/services/mock-exams';

/** One student's mock exam report, to copy or send as an image. Staff only: parents get the image. */
export async function loader({ request, params, context }: LoaderFunctionArgs) {
  const env = context.get(cloudflareCtx).env;
  const db = tenantDbFor(env, await requireStaff(request, env));
  const data = await buildMockReport(db, params.examId!, params.studentId!);
  if (!data) throw Response.json({ error: 'not_found' }, { status: 404 });
  return data;
}

export default function MockExamReport() {
  return <MockReportView />;
}
