import React from 'react';
import { useFetcher, useLoaderData, useSearchParams } from 'react-router';
import { DS } from './ds/index.js';
import { MIcon } from './icons.jsx';
import { Empty, MSelect, PageHeader, useConfirm } from './ui.jsx';
import { iso, schoolToday } from './lib/core.js';
import { useLang } from './lib/i18n.jsx';
import {
  moveDown,
  SheetModal,
  useUnsavedGuard,
  type SheetDraft,
} from './components/score-sheet.jsx';
import { formatDmy } from '../shared/logic/dates.js';
import { parseScore } from '../shared/logic/unit-scores.js';
import type { MockExamRow, MockResultRow } from '../server/services/mock-exams.js';

const { Card, Button, IconButton } = DS;

interface MockExamsData {
  classes: { id: string; name: string }[];
  classId: string;
  /** Newest first. */
  exams: MockExamRow[];
  examId: string;
  results: MockResultRow[];
  roster: { id: string; name: string; left: boolean }[];
}

export function MockExamsScreen() {
  const data = useLoaderData() as MockExamsData;
  const { classes, classId, exams, examId } = data;
  const { t } = useLang();
  const [, setParams] = useSearchParams();
  const [modal, setModal] = React.useState<SheetDraft | null>(null);
  const exam = exams.find((e) => e.id === examId);

  const add = (
    <Button
      variant={exam ? 'secondary' : 'primary'}
      iconLeft={<MIcon name="plus" size={18} />}
      onClick={() =>
        setModal({ name: t('mx_default', { n: exams.length + 1 }), date: iso(schoolToday()) })
      }
    >
      {t('mx_add')}
    </Button>
  );

  return (
    <div className="content">
      <PageHeader title={t('mx_title')} subtitle={t('mx_sub')} actions={exam ? add : undefined} />
      {classes.length === 0 ? (
        <Card>
          <Empty icon="book" title={t('us_no_classes')} />
        </Card>
      ) : (
        <>
          <div className="us-pick">
            <MSelect
              label={t('class')}
              value={classId}
              onChange={(v: string) => setParams({ class: v })}
              options={classes.map((c) => ({ value: c.id, label: c.name }))}
            />
            {exam && (
              <div className="us-pick__with">
                <MSelect
                  label={t('mx_exam')}
                  value={examId}
                  onChange={(v: string) => setParams({ class: classId, exam: v })}
                  options={exams.map((e) => ({
                    value: e.id,
                    label: `${e.name} · ${formatDmy(e.date)}`,
                  }))}
                />
                <IconButton
                  label={t('us_edit_named', { name: exam.name })}
                  onClick={() => setModal({ id: exam.id, name: exam.name, date: exam.date })}
                >
                  <MIcon name="edit" size={18} />
                </IconButton>
              </div>
            )}
          </div>
          {exam ? (
            // Keyed, so typing for one exam can never survive onto another's.
            <ResultsGrid key={examId} data={data} />
          ) : (
            <Card>
              <Empty icon="flag" title={t('mx_none')} sub={t('mx_none_sub')} />
              <div className="m-row" style={{ justifyContent: 'center' }}>
                {add}
              </div>
            </Card>
          )}
        </>
      )}
      {/* Out here, not inside either branch above: adding the first exam swaps them. */}
      {modal && (
        <SheetModal
          action="/mock-exams"
          kind="exam"
          createFields={{ classId }}
          initial={modal}
          onClose={() => setModal(null)}
        />
      )}
    </div>
  );
}

type Field = 'score' | 'comment';

function ResultsGrid({ data }: { data: MockExamsData }) {
  const { examId, results, roster } = data;
  const { t } = useLang();
  const saver = useFetcher<{ ok?: boolean }>();
  const [confirm, confirmNode] = useConfirm();

  /** What has been typed and not saved, keyed `studentId|field`. */
  const [edits, setEdits] = React.useState<Record<string, string>>({});
  const stored = React.useMemo(() => new Map(results.map((r) => [r.studentId, r])), [results]);
  const savedText = (id: string, f: Field) => String(stored.get(id)?.[f] ?? '');
  const textOf = (id: string, f: Field) => edits[`${id}|${f}`] ?? savedText(id, f);
  const type = (id: string, f: Field, text: string) =>
    setEdits((e) => {
      const next = { ...e, [`${id}|${f}`]: text };
      const same =
        f === 'score'
          ? parseScore(text) === (stored.get(id)?.score ?? null)
          : text.trim() === savedText(id, f);
      if (same) delete next[`${id}|${f}`];
      return next;
    });

  const pending = Object.entries(edits);
  const invalid = pending.some(([k, v]) => k.endsWith('|score') && parseScore(v) === undefined);
  useUnsavedGuard(pending.length, confirm);

  const sent = React.useRef<Record<string, string> | null>(null);
  const save = () => {
    sent.current = { ...edits };
    const rows = new Map<string, Record<string, unknown>>();
    for (const [k, text] of pending) {
      const [studentId, field] = k.split('|') as [string, Field];
      const row = rows.get(studentId) ?? { studentId };
      row[field] = field === 'score' ? parseScore(text) : text.trim() || null;
      rows.set(studentId, row);
    }
    const fd = new FormData();
    fd.set('intent', 'save-results');
    fd.set('payload', JSON.stringify({ examId, rows: [...rows.values()] }));
    saver.submit(fd, { action: '/mock-exams', method: 'post' });
  };
  // Same rule as the unit grid: once the page has reloaded, drop only what was actually sent.
  React.useEffect(() => {
    if (saver.state !== 'idle' || !sent.current) return;
    const was = sent.current;
    sent.current = null;
    if (!saver.data?.ok) return;
    setEdits((e) => Object.fromEntries(Object.entries(e).filter(([k, v]) => was[k] !== v)));
  }, [saver.state, saver.data]);
  const failed = saver.state === 'idle' && saver.data != null && !saver.data.ok;

  if (!roster.length) {
    return (
      <Card>
        <Empty icon="users" title={t('us_no_students')} />
      </Card>
    );
  }

  return (
    <>
      <div className="us-bar">
        <span className="m-muted" role="status">
          {failed
            ? t('us_save_failed')
            : invalid
              ? t('us_invalid')
              : pending.length
                ? t(pending.length === 1 ? 'mx_unsaved_one' : 'mx_unsaved', { n: pending.length })
                : t('mx_saved')}
        </span>
        <Button
          variant="primary"
          disabled={!pending.length || invalid || saver.state !== 'idle'}
          onClick={save}
        >
          {t('us_save')}
        </Button>
      </div>
      <div className="us-wrap">
        <table className="us-grid">
          <thead>
            <tr>
              <th className="us-name">{t('us_student')}</th>
              <th className="us-first">{t('mx_score')}</th>
              <th className="us-first us-wide">{t('mx_comment')}</th>
              <th className="us-first">{t('mx_report')}</th>
            </tr>
          </thead>
          <tbody>
            {roster.map((s, row) => {
              const score = textOf(s.id, 'score');
              return (
                <tr key={s.id}>
                  <th scope="row" className="us-name">
                    {s.name}
                    {s.left && <small>{t('us_left_class')}</small>}
                  </th>
                  <td className="us-first">
                    <input
                      className="us-input"
                      inputMode="decimal"
                      autoComplete="off"
                      aria-label={`${s.name}, ${t('mx_score')}`}
                      aria-invalid={parseScore(score) === undefined}
                      data-cell={`${row}:0`}
                      data-dirty={`${s.id}|score` in edits || undefined}
                      value={score}
                      onChange={(e) => type(s.id, 'score', e.target.value)}
                      onFocus={(e) => e.target.select()}
                      onKeyDown={moveDown}
                    />
                  </td>
                  <td className="us-first us-wide">
                    <textarea
                      className="us-input us-input--text"
                      rows={2}
                      maxLength={4000}
                      aria-label={`${s.name}, ${t('mx_comment')}`}
                      data-dirty={`${s.id}|comment` in edits || undefined}
                      value={textOf(s.id, 'comment')}
                      onChange={(e) => type(s.id, 'comment', e.target.value)}
                    />
                  </td>
                  <td className="us-first">
                    {stored.has(s.id) ? (
                      <a
                        className="m-textlink"
                        href={`/mock-exams/${examId}/${s.id}/report`}
                        target="_blank"
                        rel="noreferrer"
                        aria-label={t('mx_open_report', { name: s.name })}
                      >
                        {t('mx_report')}
                      </a>
                    ) : (
                      '—'
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <p className="m-muted" style={{ fontSize: 'var(--text-sm)' }}>
        {t('mx_hint')}
      </p>
      {confirmNode}
    </>
  );
}
