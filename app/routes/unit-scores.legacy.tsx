import { redirect } from 'react-router';

/** /unit-scores while the Unit scores page is switched off. See the note in app/routes.ts. */
export function loader() {
  return redirect('/assessments');
}
