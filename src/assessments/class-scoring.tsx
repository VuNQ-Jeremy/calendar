/**
 * Scoring one test for a whole class: pick class, type and date once, then type down the column.
 *
 * The typed-but-unsaved scores live in `useScoreSheet`, which the screen itself mounts, so moving
 * to another tab or to the one-student view and back does not lose them. They are kept per test,
 * so switching class, type or date mid-way keeps each test's scores apart.
 */
import React from 'react';
import { useBlocker, useFetcher } from 'react-router';
import { DS } from '../ds/index.js';
import { Empty, MSelect, MDatePicker, useConfirm } from '../ui.jsx';
import { colorOf } from '../lib/core.js';
import { useLang } from '../lib/i18n.jsx';
import { ProgressLineChart } from '../components/charts.jsx';
import {
  SCORE_BANDS,
  classTestAverages,
  parsePastedColumn,
  scoreBandId,
  scoreColorId,
  scoresForTest,
  type ScoreBandId,
} from '../lib/assess.js';
import { parseScore } from '../../shared/logic/unit-scores.js';
import type { ClassScoresInput } from '../../shared/schemas.js';
import type { ScoreRow } from '../../server/services/assessments.js';
import type { StudentRow } from '../../server/services/people.js';
import type { ClassLite } from '../../server/services/classes.js';
import type { AssessmentTypeRow } from '../../server/services/assessment-types.js';

const { Card, Button, Avatar } = DS;

/** How many tests the class-average chart shows before the oldest drop off. */
const TREND_TESTS = 6;

type Cell = { score: string; notes: string };
/** student id -> what was typed. */
type SheetDraft = Record<string, Cell>;
type SaveState = 'idle' | 'saved' | 'failed';

const BAND_COLOR: Record<ScoreBandId, string> = {
  '9': 'var(--green-500)',
  '7': 'var(--green-300)',
  '5': 'var(--orange-400)',
  '0': 'var(--rose-400)',
};

const sameCell = (a: Cell, b: Cell) => a.score === b.score && a.notes === b.notes;

export function useScoreSheet(today: string, types: AssessmentTypeRow[]) {
  const { t } = useLang();
  const fetcher = useFetcher<{ ok?: boolean }>();
  const [confirm, confirmNode] = useConfirm();
  const [typeId, setTypeId] = React.useState(() => types.find((tp) => tp.active)?.id ?? '');
  const [date, setDate] = React.useState(today);
  const [drafts, setDrafts] = React.useState<Record<string, SheetDraft>>({});
  const [saveState, setSaveState] = React.useState<SaveState>('idle');
  // `reply` is the fetcher's data from BEFORE this save, so the previous save's answer, still
  // sitting on the fetcher for a render or two, is never read as this one's.
  const [sent, setSent] = React.useState<{
    key: string;
    cells: SheetDraft;
    reply: unknown;
  } | null>(null);

  // Settled once the fetcher is idle again, i.e. after the reload: dropping the draft any earlier
  // would flash the old scores.
  React.useEffect(() => {
    if (!sent || fetcher.state !== 'idle' || fetcher.data === sent.reply) return;
    setSent(null);
    if (!fetcher.data?.ok) {
      setSaveState('failed');
      return;
    }
    setSaveState('saved');
    // Only what was sent: a score typed while the save was in flight is still unsaved.
    setDrafts((all) => {
      const rest = Object.entries(all[sent.key] ?? {}).filter(
        ([id, cell]) => !sent.cells[id] || !sameCell(sent.cells[id], cell),
      );
      return { ...all, [sent.key]: Object.fromEntries(rest) };
    });
  }, [sent, fetcher.state, fetcher.data]);

  const dirty = Object.values(drafts).some((d) => Object.keys(d).length > 0);
  React.useEffect(() => {
    if (!dirty) return;
    const warn = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [dirty]);

  const blocker = useBlocker(
    ({ currentLocation, nextLocation }) =>
      dirty && currentLocation.pathname !== nextLocation.pathname,
  );
  // Ask once per blocked navigation. Closing the dialog re-renders while the blocker still reads
  // 'blocked', so a plain "is it open" flag would open it straight back up.
  const askedFor = React.useRef<unknown>(null);
  React.useEffect(() => {
    if (blocker.state !== 'blocked' || askedFor.current === blocker.location) return;
    askedFor.current = blocker.location;
    void confirm({
      title: t('assess_leave_title'),
      message: t('assess_leave_msg'),
      confirmLabel: t('assess_leave_ok'),
      danger: true,
    }).then((ok) => {
      if (ok) blocker.proceed();
      else blocker.reset();
    });
  }, [blocker, confirm, t]);

  return {
    typeId,
    setTypeId,
    date,
    setDate,
    drafts,
    saveState,
    saving: sent !== null,
    confirmNode,
    /** Replace a test's draft cells; `undefined` drops one, i.e. it is back to what is saved. */
    edit(key: string, cells: Record<string, Cell | undefined>) {
      setSaveState('idle');
      setDrafts((all) => {
        const next = { ...all[key] };
        for (const [id, cell] of Object.entries(cells)) {
          if (cell) next[id] = cell;
          else delete next[id];
        }
        return { ...all, [key]: next };
      });
    },
    save(key: string, payload: ClassScoresInput) {
      const fd = new FormData();
      fd.set('intent', 'save-class-scores');
      fd.set('payload', JSON.stringify(payload));
      setSaveState('idle');
      setSent({ key, cells: drafts[key] ?? {}, reply: fetcher.data });
      void fetcher.submit(fd, { action: '/assessments', method: 'post' });
    },
  };
}

export function ClassScoring({
  sheet,
  classes,
  students,
  scores,
  types,
  classId,
  onClass,
  formatDate,
}: {
  sheet: ReturnType<typeof useScoreSheet>;
  classes: ClassLite[];
  students: StudentRow[];
  scores: ScoreRow[];
  types: AssessmentTypeRow[];
  classId: string;
  onClass: (id: string) => void;
  formatDate: (iso: string) => string;
}) {
  const { t } = useLang();
  const tableRef = React.useRef<HTMLTableElement>(null);
  const [leftOver, setLeftOver] = React.useState(0);
  const { date } = sheet;
  const typeId = sheet.typeId || null;
  const key = `${classId}|${sheet.typeId}|${date}`;
  const draft = sheet.drafts[key] ?? {};
  const typeName = (id: string | null) =>
    types.find((tp) => tp.id === id)?.name ?? t('assess_type_none');

  const roster = React.useMemo(
    () => students.filter((s) => s.classIds.includes(classId)),
    [students, classId],
  );
  const saved = React.useMemo(
    () => scoresForTest(scores, classId, typeId, date),
    [scores, classId, typeId, date],
  );
  // The student's most recent score in this class up to this test, whatever the type.
  const lastScore = React.useMemo(() => {
    const out = new Map<string, number>();
    for (const r of scores) {
      const isThisTest = r.date === date && (r.assessmentTypeId ?? null) === typeId;
      if (r.classId === classId && r.date <= date && !isThisTest) out.set(r.studentId, r.score);
    }
    return out;
  }, [scores, classId, typeId, date]);
  const past = React.useMemo(
    () => classTestAverages(scores, classId, new Set(roster.map((s) => s.id)), { typeId, date }),
    [scores, classId, roster, typeId, date],
  );

  const savedCell = (studentId: string): Cell => {
    const r = saved.get(studentId);
    return { score: r ? String(r.score) : '', notes: r?.notes ?? '' };
  };
  const rows = roster.map((student) => {
    const was = saved.get(student.id);
    const cell = draft[student.id] ?? savedCell(student.id);
    const parsed = parseScore(cell.score);
    const bad = parsed === undefined;
    const value = parsed ?? null;
    // A note with no score has nothing to be stored on. Ask for the score, don't drop the note.
    const orphan = !bad && value === null && !was && cell.notes.trim() !== '';
    const changed =
      !bad &&
      !orphan &&
      (was
        ? value !== was.score || cell.notes.trim() !== (was.notes ?? '').trim()
        : value !== null);
    return { student, was, cell, value, bad, orphan, changed };
  });

  const scored = rows.filter((r) => r.value !== null) as ((typeof rows)[number] & {
    value: number;
  })[];
  const average = scored.length
    ? Math.round((scored.reduce((a, r) => a + r.value, 0) / scored.length) * 10) / 10
    : null;
  const changes = rows.filter((r) => r.changed);
  const deletes = changes.some((r) => r.value === null);
  const blocked = rows.some((r) => r.bad || r.orphan);

  const put = (cells: Record<string, Partial<Cell>>) => {
    setLeftOver(0);
    const next: Record<string, Cell | undefined> = {};
    for (const [id, patch] of Object.entries(cells)) {
      const cell = { ...(draft[id] ?? savedCell(id)), ...patch };
      next[id] = sameCell(cell, savedCell(id)) ? undefined : cell;
    }
    sheet.edit(key, next);
  };

  const focusRow = (i: number) => {
    const el = tableRef.current?.querySelectorAll<HTMLInputElement>('[data-score]')[i];
    el?.focus();
    el?.select();
  };

  const onPaste = (e: React.ClipboardEvent, i: number) => {
    const values = parsePastedColumn(e.clipboardData.getData('text'));
    if (values.length < 2) return; // a single value pastes like ordinary text
    e.preventDefault();
    const cells: Record<string, Partial<Cell>> = {};
    values.forEach((score, j) => {
      const student = roster[i + j];
      // A blank cell leaves the row alone; it must not wipe a score that is already saved.
      if (student && score !== '') cells[student.id] = { score };
    });
    put(cells);
    setLeftOver(values.slice(roster.length - i).filter((v) => v !== '').length);
  };

  const save = () =>
    sheet.save(key, {
      classId,
      date,
      assessmentTypeId: typeId,
      entries: changes.map((r) => ({
        id: r.was?.id ?? null,
        studentId: r.student.id,
        score: r.value,
        notes: r.cell.notes.trim() || null,
      })),
    });

  let message = '';
  let tone = '';
  if (blocked) [message, tone] = [t('assess_sheet_fix'), 'is-bad'];
  else if (sheet.saveState === 'failed') [message, tone] = [t('assess_sheet_failed'), 'is-bad'];
  else if (leftOver) message = t('assess_paste_extra', { n: leftOver });
  else if (sheet.saveState === 'saved' && !changes.length)
    [message, tone] = [t('assess_sheet_saved'), 'is-good'];
  else if (changes.length && scored.length < rows.length) message = t('assess_sheet_blank');

  const trend = [...past, ...(average == null ? [] : [{ date, typeId, average }])].slice(
    -TREND_TESTS,
  );

  const status = (r: (typeof rows)[number]) => {
    if (r.bad) return { text: t('assess_row_bad'), tone: 'is-bad' };
    if (r.orphan) return { text: t('assess_row_orphan'), tone: 'is-bad' };
    if (r.changed && r.value === null) return { text: t('assess_row_delete'), tone: 'is-bad' };
    if (r.changed) return { text: t('assess_row_unsaved'), tone: 'is-pending' };
    return r.was ? { text: t('assess_row_saved'), tone: 'is-good' } : { text: '', tone: '' };
  };

  return (
    <div className="assess-class">
      <Card style={{ padding: 14 }}>
        <div className="assess-filters">
          <MSelect
            label={t('assess_class')}
            value={classId}
            onChange={onClass}
            options={classes.map((c) => ({ value: c.id, label: c.name }))}
          />
          <MSelect
            label={t('assess_score_label')}
            value={sheet.typeId}
            onChange={sheet.setTypeId}
            options={[
              ...types
                .filter((tp) => tp.active || tp.id === sheet.typeId)
                .map((tp) => ({ value: tp.id, label: tp.name })),
              { value: '', label: t('assess_type_none') },
            ]}
          />
          <MDatePicker label={t('assess_date')} value={date} onChange={sheet.setDate} />
        </div>
      </Card>

      {!roster.length ? (
        <Card>
          <Empty icon="users" title={t('assess_class_empty')} sub={t('assess_class_empty_sub')} />
        </Card>
      ) : (
        <>
          <div className="assess-class__body">
            <Card className="assess-class__sheet" style={{ padding: 0 }}>
              <div className="assess-class__head">
                <h2>
                  {t('assess_sheet_title', {
                    name: classes.find((c) => c.id === classId)?.name ?? '',
                    n: roster.length,
                  })}
                </h2>
                <span>
                  <kbd>Enter</kbd> {t('assess_sheet_enter')}
                </span>
                <span>{t('assess_sheet_paste')}</span>
              </div>
              <div className="assess-class__scroll">
                <table ref={tableRef} className="assess-class__table">
                  <thead>
                    <tr>
                      <th scope="col">{t('assess_student')}</th>
                      <th scope="col">{t('assess_score')}</th>
                      <th scope="col">{t('assess_last_score')}</th>
                      <th scope="col">{t('assess_notes')}</th>
                      <th scope="col">{t('assess_status')}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {rows.map((r, i) => {
                      const { student, cell } = r;
                      const c = r.bad
                        ? colorOf('rose')
                        : r.value === null
                          ? null
                          : colorOf(scoreColorId(r.value));
                      const st = status(r);
                      return (
                        <tr key={student.id}>
                          <th scope="row">
                            <span className="assess-class__student">
                              <Avatar name={student.name} color={student.color} size="sm" />
                              {student.name}
                            </span>
                          </th>
                          <td>
                            <input
                              data-score
                              className="mochi-input assess-class__score"
                              inputMode="decimal"
                              autoComplete="off"
                              aria-label={t('assess_score_for', { name: student.name })}
                              aria-invalid={r.bad}
                              value={cell.score}
                              style={
                                c
                                  ? { background: c.soft, color: c.ink, borderColor: c.base }
                                  : undefined
                              }
                              onChange={(e) => put({ [student.id]: { score: e.target.value } })}
                              onPaste={(e) => onPaste(e, i)}
                              onKeyDown={(e) => {
                                if (e.key === 'Enter' || e.key === 'ArrowDown') {
                                  e.preventDefault();
                                  focusRow(i + 1);
                                } else if (e.key === 'ArrowUp' && i > 0) {
                                  e.preventDefault();
                                  focusRow(i - 1);
                                }
                              }}
                            />
                          </td>
                          <td>{lastScore.get(student.id) ?? '-'}</td>
                          <td>
                            <input
                              className="mochi-input assess-class__note"
                              aria-label={t('assess_note_for', { name: student.name })}
                              placeholder={t('assess_note_ph')}
                              maxLength={2000}
                              value={cell.notes}
                              onChange={(e) => put({ [student.id]: { notes: e.target.value } })}
                            />
                          </td>
                          <td className={`assess-class__status ${st.tone}`}>{st.text}</td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </Card>

            <div className="assess-class__rail">
              <Card style={{ padding: 16 }}>
                <h2>{t('assess_spread')}</h2>
                <p>{t('assess_spread_sub')}</p>
                {SCORE_BANDS.map((b) => {
                  const who = scored.filter((r) => scoreBandId(r.value) === b.id);
                  return (
                    <div
                      key={b.id}
                      className="assess-class__band"
                      title={who.map((r) => r.student.name).join(', ')}
                    >
                      <span>{t(`assess_band_${b.id}`)}</span>
                      <span className="assess-class__bar">
                        <span
                          style={{
                            width: `${(who.length / rows.length) * 100}%`,
                            background: BAND_COLOR[b.id],
                          }}
                        />
                      </span>
                      <strong>{who.length}</strong>
                    </div>
                  );
                })}
              </Card>
              <Card style={{ padding: 16 }}>
                <h2>{t('assess_class_avg')}</h2>
                <p>{t('assess_class_avg_sub')}</p>
                <ProgressLineChart
                  points={trend.map((p) => ({
                    x: p.date,
                    y: p.average,
                    label: typeName(p.typeId),
                  }))}
                  width={290}
                  height={200}
                  color="var(--blue-500)"
                  formatX={formatDate}
                  ariaLabel={`${t('assess_class_avg')}: ${trend
                    .map((p) => `${formatDate(p.date)} ${p.average}`)
                    .join(', ')}`}
                  emptyLabel={t('assess_no_scores')}
                />
              </Card>
            </div>
          </div>

          <div className="assess-class__foot">
            <strong>{t('assess_scored', { n: scored.length, total: rows.length })}</strong>
            <span>
              {t('assess_class_avg')} <strong>{average ?? '-'}</strong>
            </span>
            <span>
              {t('assess_below_5')} <strong>{scored.filter((r) => r.value < 5).length}</strong>
            </span>
            <span role="status" className={`assess-class__msg ${tone}`}>
              {message}
            </span>
            <Button
              variant="primary"
              disabled={blocked || !changes.length || sheet.saving}
              onClick={save}
            >
              {sheet.saving
                ? t('assess_saving')
                : !changes.length
                  ? t('assess_save_scores')
                  : t(deletes ? 'assess_save_changes_n' : 'assess_save_scores_n', {
                      n: changes.length,
                    })}
            </Button>
          </div>
        </>
      )}
    </div>
  );
}
