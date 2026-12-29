import React from 'react';
import { Link, useBlocker, useFetcher, useLoaderData, useSearchParams } from 'react-router';
import { DS } from './ds/index.js';
import { MIcon } from './icons.jsx';
import { Empty, MDatePicker, Modal, MSelect, PageHeader, useConfirm } from './ui.jsx';
import { iso, schoolToday } from './lib/core.js';
import { useLang } from './lib/i18n.jsx';
import { formatDmy } from '../shared/logic/dates.js';
import { parseScore, unitAverage } from '../shared/logic/unit-scores.js';
import type { UnitTestRow, UnitTestScoreRow } from '../server/services/unit-scores.js';

const { Card, Button, IconButton } = DS;

type Skill = 'vocab' | 'grammar';
const SKILLS: Skill[] = ['vocab', 'grammar'];

interface UnitScoresData {
  classes: { id: string; name: string }[];
  books: { id: string; name: string }[];
  units: { id: string; unitNo: number; name: string }[];
  classId: string;
  bookId: string;
  unitId: string;
  tests: UnitTestRow[];
  scores: UnitTestScoreRow[];
  roster: { id: string; name: string; color: string; left: boolean }[];
}

export function UnitScoresScreen() {
  const data = useLoaderData() as UnitScoresData;
  const { classes, books, units, classId, bookId, unitId } = data;
  const { t } = useLang();
  const [, setParams] = useSearchParams();

  return (
    <div className="content">
      <PageHeader title={t('us_title')} subtitle={t('us_sub')} />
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
            {books.length > 0 && (
              <MSelect
                label={t('us_book')}
                value={bookId}
                onChange={(v: string) => setParams({ class: classId, book: v })}
                options={books.map((b) => ({ value: b.id, label: b.name }))}
              />
            )}
            {units.length > 0 && (
              <MSelect
                label={t('us_unit')}
                value={unitId}
                onChange={(v: string) => setParams({ class: classId, book: bookId, unit: v })}
                options={units.map((u) => ({
                  value: u.id,
                  label: `${t('vc_unit_badge', { n: u.unitNo })} · ${u.name}`,
                }))}
              />
            )}
          </div>
          {!unitId ? (
            <Card>
              <Empty
                icon="book"
                title={t(books.length ? 'us_no_units' : 'us_no_books')}
                sub={t(books.length ? 'us_no_units_sub' : 'us_no_books_sub')}
              />
              <p style={{ textAlign: 'center', marginTop: 0 }}>
                <Link className="m-textlink" to={books.length ? '/vocabulary' : '/classes'}>
                  {t(books.length ? 'us_go_vocabulary' : 'us_go_classes')}
                </Link>
              </p>
            </Card>
          ) : (
            // Keyed, so typing for one unit can never survive onto another's grid.
            <ScoreGrid key={`${classId}|${unitId}`} data={data} />
          )}
        </>
      )}
    </div>
  );
}

type TestDraft = { id?: string; name: string; date: string };

function ScoreGrid({ data }: { data: UnitScoresData }) {
  const { classId, unitId, tests, scores, roster } = data;
  const { t } = useLang();
  const saver = useFetcher<{ ok?: boolean }>();
  const [modal, setModal] = React.useState<TestDraft | null>(null);
  const [confirm, confirmNode] = useConfirm();
  const gridRef = React.useRef<HTMLTableElement>(null);

  /** What has been typed and not saved, by cell. Everything else shows what the server has. */
  const [edits, setEdits] = React.useState<Record<string, string>>({});
  const cellKey = (testId: string, studentId: string, skill: Skill) =>
    `${testId}|${studentId}|${skill}`;

  const saved = React.useMemo(() => {
    const m = new Map<string, number>();
    for (const s of scores) {
      for (const skill of SKILLS) {
        const v = s[skill];
        if (v != null) m.set(`${s.testId}|${s.studentId}|${skill}`, v);
      }
    }
    return m;
  }, [scores]);

  const textOf = (k: string) => edits[k] ?? String(saved.get(k) ?? '');
  const type = (k: string, text: string) =>
    setEdits((e) => {
      const next = { ...e, [k]: text };
      // Typed back to what is stored: no longer a change.
      if (parseScore(text) === (saved.get(k) ?? null)) delete next[k];
      return next;
    });

  // Another tab may delete a test while this one holds typing for it; those cells can't be saved.
  const live = new Set(tests.map((x) => x.id));
  const pending = Object.entries(edits).filter(([k]) => live.has(k.split('|')[0]!));
  const invalid = pending.filter(([, text]) => parseScore(text) === undefined).length;
  const dirty = pending.length > 0;

  const sent = React.useRef<Record<string, string> | null>(null);
  const save = () => {
    sent.current = Object.fromEntries(pending);
    const cells = pending.map(([k, text]) => {
      const [testId, studentId, skill] = k.split('|');
      return { testId, studentId, skill, score: parseScore(text) };
    });
    const fd = new FormData();
    fd.set('intent', 'save-scores');
    fd.set('payload', JSON.stringify({ cells }));
    saver.submit(fd, { action: '/unit-scores', method: 'post' });
  };
  // Idle means the page has reloaded its numbers too, so dropping the edits shows no flicker. Only
  // what was SENT is dropped: a cell typed while the save was in flight is still unsaved.
  React.useEffect(() => {
    if (saver.state !== 'idle' || !sent.current) return;
    const was = sent.current;
    sent.current = null;
    if (!saver.data?.ok) return;
    setEdits((e) => Object.fromEntries(Object.entries(e).filter(([k, v]) => was[k] !== v)));
  }, [saver.state, saver.data]);
  const saveFailed = saver.state === 'idle' && saver.data != null && !saver.data.ok;

  // Leaving with unsaved scores asks first, in the app and in the browser.
  const blocker = useBlocker(dirty);
  React.useEffect(() => {
    if (blocker.state !== 'blocked') return;
    void confirm({
      title: t('us_leave_q'),
      message: t('us_leave_msg', { n: pending.length }),
      confirmLabel: t('us_leave'),
      danger: true,
    }).then((ok) => (ok ? blocker.proceed() : blocker.reset()));
    // eslint-disable-next-line react-hooks/exhaustive-deps -- asks once per blocked navigation
  }, [blocker.state]);
  React.useEffect(() => {
    if (!dirty) return;
    const warn = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [dirty]);

  // Enter goes down the column, the way a marked pile of papers is typed in.
  const onKeyDown = (e: React.KeyboardEvent<HTMLInputElement>, row: number, col: number) => {
    if (e.key !== 'Enter') return;
    e.preventDefault();
    const next = gridRef.current?.querySelector<HTMLInputElement>(
      `input[data-cell="${row + (e.shiftKey ? -1 : 1)}:${col}"]`,
    );
    next?.focus();
    next?.select();
  };

  const newTest = () =>
    setModal({ name: t('us_test_default', { n: tests.length + 1 }), date: iso(schoolToday()) });
  const valueOf = (testId: string, studentId: string, skill: Skill) =>
    parseScore(textOf(cellKey(testId, studentId, skill))) ?? null;

  const emptyState = (
    <Card>
      <Empty icon="clipboard" title={t('us_no_tests')} sub={t('us_no_tests_sub')} />
      <div className="m-row" style={{ justifyContent: 'center' }}>
        <Button variant="primary" iconLeft={<MIcon name="plus" size={18} />} onClick={newTest}>
          {t('us_add_test')}
        </Button>
      </div>
    </Card>
  );

  const grid = (
    <>
      <div className="us-bar">
        <span className="m-muted" role="status">
          {saveFailed
            ? t('us_save_failed')
            : invalid
              ? t('us_invalid')
              : dirty
                ? t(pending.length === 1 ? 'us_unsaved_one' : 'us_unsaved', { n: pending.length })
                : t('us_all_saved')}
        </span>
        <div className="m-row" style={{ gap: 8 }}>
          <Button variant="secondary" iconLeft={<MIcon name="plus" size={18} />} onClick={newTest}>
            {t('us_add_test')}
          </Button>
          <Button
            variant="primary"
            disabled={!dirty || invalid > 0 || saver.state !== 'idle'}
            onClick={save}
          >
            {t('us_save')}
          </Button>
        </div>
      </div>
      {roster.length === 0 ? (
        <Card>
          <Empty icon="users" title={t('us_no_students')} />
        </Card>
      ) : (
        <div className="us-wrap">
          <table className="us-grid" ref={gridRef}>
            <thead>
              <tr>
                <th rowSpan={2} className="us-name">
                  {t('us_student')}
                </th>
                {tests.map((x) => (
                  <th key={x.id} colSpan={2} className="us-first">
                    <span className="us-test">
                      <span>
                        {x.name}
                        <small>{formatDmy(x.date)}</small>
                      </span>
                      <IconButton
                        label={t('us_edit_named', { name: x.name })}
                        size="sm"
                        onClick={() => setModal({ id: x.id, name: x.name, date: x.date })}
                      >
                        <MIcon name="edit" size={14} />
                      </IconButton>
                    </span>
                  </th>
                ))}
                <th colSpan={3} className="us-first us-avg">
                  {t('us_average')}
                </th>
              </tr>
              <tr>
                {tests.map((x) => (
                  <React.Fragment key={x.id}>
                    <th className="us-first">{t('us_vocab')}</th>
                    <th>{t('us_grammar')}</th>
                  </React.Fragment>
                ))}
                <th className="us-first us-avg">{t('us_vocab')}</th>
                <th className="us-avg">{t('us_grammar')}</th>
                <th className="us-avg">{t('us_overall')}</th>
              </tr>
            </thead>
            <tbody>
              {roster.map((s, row) => {
                const avg = unitAverage(
                  tests.map((x) => ({
                    vocab: valueOf(x.id, s.id, 'vocab'),
                    grammar: valueOf(x.id, s.id, 'grammar'),
                  })),
                );
                return (
                  <tr key={s.id}>
                    <th scope="row" className="us-name">
                      {s.name}
                      {s.left && <small>{t('us_left_class')}</small>}
                    </th>
                    {tests.map((x, ti) =>
                      SKILLS.map((skill, si) => {
                        const k = cellKey(x.id, s.id, skill);
                        const text = textOf(k);
                        return (
                          <td key={k} className={si === 0 ? 'us-first' : undefined}>
                            <input
                              className="us-input"
                              inputMode="decimal"
                              autoComplete="off"
                              aria-label={`${s.name}, ${x.name}, ${t(`us_${skill}`)}`}
                              aria-invalid={parseScore(text) === undefined}
                              data-cell={`${row}:${ti * 2 + si}`}
                              data-dirty={k in edits || undefined}
                              value={text}
                              onChange={(e) => type(k, e.target.value)}
                              onFocus={(e) => e.target.select()}
                              onKeyDown={(e) => onKeyDown(e, row, ti * 2 + si)}
                            />
                          </td>
                        );
                      }),
                    )}
                    <td className="us-first us-avg">{avg.vocab?.toFixed(1) ?? '—'}</td>
                    <td className="us-avg">{avg.grammar?.toFixed(1) ?? '—'}</td>
                    <td className="us-avg">
                      <b>{avg.overall?.toFixed(1) ?? '—'}</b>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      <p className="m-muted" style={{ fontSize: 'var(--text-sm)' }}>
        {t('us_hint')}
      </p>
    </>
  );

  // The dialogs sit OUTSIDE the empty/grid switch. Adding the first test flips that switch, and a
  // dialog inside either branch would be remounted mid-save and never see its own reply.
  return (
    <>
      {tests.length ? grid : emptyState}
      {modal && (
        <TestModal
          classId={classId}
          unitId={unitId}
          initial={modal}
          onClose={() => setModal(null)}
        />
      )}
      {confirmNode}
    </>
  );
}

function TestModal({
  classId,
  unitId,
  initial,
  onClose,
}: {
  classId: string;
  unitId: string;
  initial: TestDraft;
  onClose: () => void;
}) {
  const { t } = useLang();
  const fetcher = useFetcher<{ ok?: boolean }>();
  const [d, setD] = React.useState(initial);
  const [confirm, confirmNode] = useConfirm();
  const busy = fetcher.state !== 'idle';
  const done = !busy && fetcher.data?.ok;
  React.useEffect(() => {
    if (done) onClose();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- onClose is a fresh arrow every render
  }, [done]);

  const send = (intent: string, fields: Record<string, string>) => {
    const fd = new FormData();
    fd.set('intent', intent);
    for (const [k, v] of Object.entries(fields)) fd.set(k, v);
    fetcher.submit(fd, { action: '/unit-scores', method: 'post' });
  };
  const save = () => {
    const base = { name: d.name.trim(), date: d.date };
    if (d.id) send('test-update', { id: d.id, ...base });
    else send('test-create', { classId, unitId, ...base });
  };
  const del = async () => {
    const ok = await confirm({
      title: t('us_delete_q'),
      message: t('us_delete_msg', { name: initial.name }),
      confirmLabel: t('delete'),
      danger: true,
    });
    if (ok && d.id) send('test-delete', { id: d.id });
  };

  return (
    <Modal
      open
      title={t(d.id ? 'us_edit_test' : 'us_add_test')}
      width={440}
      onClose={onClose}
      footer={
        <div className="m-row" style={{ justifyContent: 'space-between', width: '100%' }}>
          {d.id ? (
            <Button variant="danger" onClick={del} disabled={busy}>
              {t('delete')}
            </Button>
          ) : (
            <span />
          )}
          <div className="m-row" style={{ gap: 8 }}>
            <Button variant="secondary" onClick={onClose}>
              {t('cancel')}
            </Button>
            <Button variant="primary" onClick={save} disabled={busy || !d.name.trim() || !d.date}>
              {t('save')}
            </Button>
          </div>
        </div>
      }
    >
      <div className="m-stack">
        <div className="mochi-field">
          <label className="mochi-field__label">{t('us_test_name')}</label>
          <input
            className="mochi-input"
            autoFocus
            maxLength={100}
            value={d.name}
            onChange={(e) => setD((x) => ({ ...x, name: e.target.value }))}
          />
        </div>
        <MDatePicker
          label={t('assess_date')}
          value={d.date}
          onChange={(v) => setD((x) => ({ ...x, date: v }))}
        />
        {!busy && fetcher.data && !fetcher.data.ok && (
          <p role="alert" style={{ color: 'var(--danger)', margin: 0 }}>
            {t('us_test_failed')}
          </p>
        )}
      </div>
      {confirmNode}
    </Modal>
  );
}
