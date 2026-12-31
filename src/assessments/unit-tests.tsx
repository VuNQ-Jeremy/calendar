/**
 * The tests inside a unit on the whole-class score sheet: the buttons that pick one, and the read-only
 * table that puts them side by side with each student's averages.
 */
import React from 'react';
import { MIcon } from '../icons.jsx';
import { useLang } from '../lib/i18n.jsx';
import { TEST_KINDS, scoresForTest, type ScoreTest, type ScoreTestKind } from '../lib/assess.js';
import { unitAverage } from '../../shared/logic/unit-scores.js';
import type { ScoreRow } from '../../server/services/assessments.js';

/** What is open under a unit when it is not a test. */
export const AVERAGE_VIEW = 'average';

type Roster = { id: string; name: string }[];

/** One group of buttons per type, however many tests there are, and one for the averages. */
export function TestPicker({
  tests,
  scores,
  roster,
  open,
  onOpen,
  onAdd,
}: {
  /** The unit's tests, oldest first. */
  tests: ScoreTest[];
  scores: ScoreRow[];
  roster: Roster;
  /** A test id, or AVERAGE_VIEW. */
  open: string;
  onOpen: (id: string) => void;
  onAdd: (kind: ScoreTestKind) => void;
}) {
  const { t } = useLang();
  const buttons = (group: ScoreTest[]) =>
    group.map((test) => {
      const by = scoresForTest(scores, test.id);
      return (
        <button
          key={test.id}
          type="button"
          aria-pressed={test.id === open}
          onClick={() => onOpen(test.id)}
        >
          <strong>{test.name}</strong>{' '}
          <small>
            {t('assess_unit_scored', {
              n: roster.filter((s) => by.has(s.id)).length,
              total: roster.length,
            })}
          </small>
        </button>
      );
    });
  const untyped = tests.filter((x) => x.kind === null);
  return (
    <div className="assess-units assess-tests">
      {TEST_KINDS.map((kind) => (
        <div key={kind} role="group" aria-label={t(`us_${kind}`)}>
          <h3>{t(`us_${kind}`)}</h3>
          {buttons(tests.filter((x) => x.kind === kind))}
          <button
            type="button"
            className="assess-tests__add"
            aria-label={t(`assess_add_${kind}`)}
            title={t(`assess_add_${kind}`)}
            onClick={() => onAdd(kind)}
          >
            <MIcon name="plus" size={16} />
          </button>
        </div>
      ))}
      {untyped.length > 0 && (
        <div role="group" aria-label={t('assess_no_kind')}>
          <h3>{t('assess_no_kind')}</h3>
          {buttons(untyped)}
        </div>
      )}
      {tests.length > 0 && (
        <button
          type="button"
          aria-pressed={open === AVERAGE_VIEW}
          onClick={() => onOpen(AVERAGE_VIEW)}
        >
          <strong>{t('us_average')}</strong>
        </button>
      )}
    </div>
  );
}

/** Every test of a unit side by side. A test not taken is left out of the averages, never a zero. */
export function UnitAverages({
  tests,
  scores,
  roster,
}: {
  tests: ScoreTest[];
  scores: ScoreRow[];
  roster: Roster;
}) {
  const { t } = useLang();
  const columns = tests.map((test) => ({ test, by: scoresForTest(scores, test.id) }));
  const groups = TEST_KINDS.map((kind) => ({
    kind,
    columns: columns.filter((c) => c.test.kind === kind),
  })).filter((g) => g.columns.length > 0);
  const untyped = columns.filter((c) => c.test.kind === null);
  const cell = (n: number | null | undefined) => n ?? '-';
  return (
    <table className="assess-class__table assess-averages">
      <thead>
        <tr>
          <th scope="col">{t('assess_student')}</th>
          {groups.map((g) => (
            <React.Fragment key={g.kind}>
              {g.columns.map(({ test }) => (
                <th key={test.id} scope="col">
                  <small>{t(`us_${g.kind}`)}</small>
                  {test.name}
                </th>
              ))}
              <th scope="col" className="is-average">
                <small>{t(`us_${g.kind}`)}</small>
                {t('assess_average')}
              </th>
            </React.Fragment>
          ))}
          <th scope="col" className="is-average">
            {t('us_overall')}
          </th>
          {untyped.map(({ test }) => (
            <th key={test.id} scope="col">
              <small>{t('assess_no_kind')}</small>
              {test.name}
            </th>
          ))}
        </tr>
      </thead>
      <tbody>
        {roster.map((s) => {
          const average = unitAverage(
            groups.flatMap((g) =>
              g.columns.map(({ by }) => ({
                vocab: null,
                grammar: null,
                [g.kind]: by.get(s.id)?.score ?? null,
              })),
            ),
          );
          return (
            <tr key={s.id}>
              <th scope="row">{s.name}</th>
              {groups.map((g) => (
                <React.Fragment key={g.kind}>
                  {g.columns.map(({ test, by }) => (
                    <td key={test.id}>{cell(by.get(s.id)?.score)}</td>
                  ))}
                  <td className="is-average">{cell(average[g.kind])}</td>
                </React.Fragment>
              ))}
              <td className="is-average">
                <strong>{cell(average.overall)}</strong>
              </td>
              {untyped.map(({ test, by }) => (
                <td key={test.id}>{cell(by.get(s.id)?.score)}</td>
              ))}
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}
