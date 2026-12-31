/**
 * Scoring one test for a whole class: pick the class, a unit card and a test, then type down the
 * column.
 *
 * The cards are the units of the books taught in the class's grade. A unit has any number of tests,
 * each either vocabulary or grammar, and a score is filed under its test's date. There is no Save
 * button: typed scores save themselves.
 *
 * The typed-but-unsaved scores live in `useScoreSheet`, which the screen itself mounts, so moving
 * to another tab or to the one-student view and back does not lose them. They are kept per test,
 * so switching class, unit or test mid-way keeps each test's scores apart.
 */
import React from 'react';
import { Link, useBlocker, useFetcher, useFetchers, useSubmit } from 'react-router';
import { DS } from '../ds/index.js';
import { MIcon } from '../icons.jsx';
import { Empty, MSelect, useConfirm } from '../ui.jsx';
import { colorOf } from '../lib/core.js';
import { useLang } from '../lib/i18n.jsx';
import { ProgressLineChart } from '../components/charts.jsx';
import {
  SCORE_BANDS,
  classTestAverages,
  inOrder,
  moveId,
  parsePastedColumn,
  parseQuestionCount,
  scoreBandId,
  scoreColorId,
  nextTestName,
  scoresForTest,
  TEST_KINDS,
  unitGroups,
  type ScoreBandId,
  type ScoreBook,
  type ScoreTest,
  type ScoreTestKind,
  type ScoreUnit,
} from '../lib/assess.js';
import { AVERAGE_VIEW, TestPicker, UnitAverages } from './unit-tests.js';
import { SheetModal, type SheetDraft as TestDraft } from '../components/score-sheet.js';
import { useRowDrag, type useStudentOrder } from './student-order.js';
import { parseScore } from '../../shared/logic/unit-scores.js';
import type { ClassScoresInput } from '../../shared/schemas.js';
import type { ScoreRow } from '../../server/services/assessments.js';
import type { StudentRow } from '../../server/services/people.js';
import type { ClassLite } from '../../server/services/classes.js';
import type { AssessmentTypeRow } from '../../server/services/assessment-types.js';

const { Card, Button, Avatar, IconButton } = DS;

/** How many tests the class-average chart shows before the oldest drop off. */
const TREND_TESTS = 6;

/** `saved`: stored already, and only kept because the row is still being typed in. */
type Cell = { score: string; questions: string; notes: string; saved?: boolean };
/** student id -> what was typed. */
type SheetDraft = Record<string, Cell>;
type SaveState = 'idle' | 'saved' | 'failed';

/** How long after the last keystroke the typed scores are saved. */
const SAVE_DELAY_MS = 800;

const BAND_COLOR: Record<ScoreBandId, string> = {
  '9': 'var(--green-500)',
  '7': 'var(--green-300)',
  '5': 'var(--orange-400)',
  '0': 'var(--rose-400)',
};

const sameCell = (a: Cell, b: Cell) =>
  a.score === b.score && a.questions === b.questions && a.notes === b.notes;

/** What a typed row comes to, next to the record it already has. */
function readCell(cell: Cell, was: ScoreRow | undefined) {
  const parsed = parseScore(cell.score);
  const questions = parseQuestionCount(cell.questions);
  const badScore = parsed === undefined;
  const badQuestions = questions === undefined;
  const bad = badScore || badQuestions;
  const value = parsed ?? null;
  // A note or a question count with no score has nothing to be stored on. Ask for the score, don't
  // drop the rest.
  const orphan = !bad && value === null && !was && (cell.notes.trim() !== '' || questions !== null);
  const changed =
    !cell.saved &&
    !bad &&
    !orphan &&
    (was
      ? value !== was.score ||
        questions !== was.questionCount ||
        cell.notes.trim() !== (was.notes ?? '').trim()
      : value !== null);
  return { value, questions, badScore, badQuestions, bad, orphan, changed };
}

/**
 * The typed scores, saved on their own shortly after the typing stops.
 *
 * Saving lives here and not in the sheet, so what was typed for one test still gets saved after the
 * teacher moves to another test, class or view. One save runs at a time; the rest wait their turn.
 */
export function useScoreSheet(scores: ScoreRow[], tests: ScoreTest[]) {
  const { t } = useLang();
  const fetcher = useFetcher<{ ok?: boolean }>();
  const [confirm, confirmNode] = useConfirm();
  /** class id -> the unit picked for it. */
  const [units, setUnits] = React.useState<Record<string, string>>({});
  /** unit key -> what is open under it: a test, or the averages. */
  const [views, setViews] = React.useState<Record<string, string>>({});
  /** test id -> what was typed for it. */
  const [drafts, setDrafts] = React.useState<Record<string, SheetDraft>>({});
  /** The row being typed in. */
  const [editing, setEditing] = React.useState<{ key: string; studentId: string } | null>(null);
  const [saveState, setSaveState] = React.useState<SaveState>('idle');
  // `reply` is the fetcher's data from BEFORE this save, so the previous save's answer, still
  // sitting on the fetcher for a render or two, is never read as this one's.
  const [sent, setSent] = React.useState<{
    key: string;
    cells: SheetDraft;
    reply: unknown;
  } | null>(null);

  const isEditing = (key: string, studentId: string) =>
    editing?.key === key && editing.studentId === studentId;

  // Settled once the fetcher is idle again, i.e. after the reload: dropping the draft any earlier
  // would flash the old scores.
  React.useEffect(() => {
    if (!sent || fetcher.state !== 'idle' || fetcher.data === sent.reply) return;
    setSent(null);
    if (!fetcher.data?.ok) {
      // Refused because the test was deleted meanwhile: nothing to try again.
      setSaveState(tests.some((x) => x.id === sent.key) ? 'failed' : 'idle');
      return;
    }
    setSaveState('saved');
    // Only what was sent: a score typed while the save was in flight is still unsaved. The row being
    // typed in keeps its text ("8." must not turn into "8" before the 5 arrives), marked as saved.
    setDrafts((all) => {
      const next = { ...all[sent.key] };
      for (const [id, cell] of Object.entries(sent.cells)) {
        if (!next[id] || !sameCell(next[id], cell)) continue;
        if (isEditing(sent.key, id)) next[id] = { ...cell, saved: true };
        else delete next[id];
      }
      return { ...all, [sent.key]: next };
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps -- runs once per reply
  }, [sent, fetcher.state, fetcher.data]);

  const typed = Object.entries(drafts).flatMap(([key, cells]) => {
    // Its test was deleted, here or by someone else: there is nothing left to save it to.
    if (!tests.some((x) => x.id === key)) return [];
    const saved = scoresForTest(scores, key);
    return Object.entries(cells).map(([studentId, cell]) => {
      const was = saved.get(studentId);
      return { key, studentId, cell, was, ...readCell(cell, was) };
    });
  });
  const dirty = sent !== null || typed.some((r) => r.changed || r.bad || r.orphan);

  const blocker = useBlocker(
    ({ currentLocation, nextLocation }) =>
      dirty && currentLocation.pathname !== nextLocation.pathname,
  );
  const leaving = blocker.state === 'blocked';
  // A cleared box is a deletion only once the teacher leaves the row: before that they are usually
  // about to type the new score.
  const ready = typed.filter(
    (r) => r.changed && (leaving || r.value !== null || !isEditing(r.key, r.studentId)),
  );

  React.useEffect(() => {
    if (sent || saveState === 'failed' || !ready.length) return;
    const { key } = ready[0]!;
    const rows = ready.filter((r) => r.key === key);
    const save = () => {
      const payload: ClassScoresInput = {
        testId: key,
        entries: rows.map((r) => ({
          id: r.was?.id ?? null,
          studentId: r.studentId,
          score: r.value,
          questionCount: r.questions ?? null,
          notes: r.cell.notes.trim() || null,
        })),
      };
      const fd = new FormData();
      fd.set('intent', 'save-class-scores');
      fd.set('payload', JSON.stringify(payload));
      setSent({
        key,
        cells: Object.fromEntries(rows.map((r) => [r.studentId, r.cell])),
        reply: fetcher.data,
      });
      void fetcher.submit(fd, { action: '/assessments', method: 'post' });
    };
    const timer = setTimeout(save, leaving ? 0 : SAVE_DELAY_MS);
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `ready` comes from these
  }, [drafts, editing, scores, tests, sent, saveState, leaving]);

  // Rows that ended up as they are stored ("8,0" over 8) go back to showing the record. Not during a
  // save: "back to 8" typed while a 7 is on its way is a change once the 7 lands.
  React.useEffect(() => {
    if (sent) return;
    const done = typed.filter(
      (r) => !r.changed && !r.bad && !r.orphan && !isEditing(r.key, r.studentId),
    );
    if (!done.length) return;
    setDrafts((all) => {
      const next = { ...all };
      for (const r of done) {
        next[r.key] = { ...next[r.key] };
        delete next[r.key]![r.studentId];
      }
      return next;
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `typed` comes from these
  }, [drafts, editing, scores, sent]);

  React.useEffect(() => {
    if (!dirty) return;
    const warn = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [dirty]);

  // Leaving the page waits for the save, and only asks about what cannot be saved. Ask once per
  // blocked navigation: closing the dialog re-renders while the blocker still reads 'blocked', so a
  // plain "is it open" flag would open it straight back up.
  const askedFor = React.useRef<unknown>(null);
  const stuck = saveState === 'failed' || (!sent && !ready.length);
  React.useEffect(() => {
    if (blocker.state !== 'blocked' || askedFor.current === blocker.location) return;
    if (!dirty) {
      askedFor.current = blocker.location;
      blocker.proceed();
      return;
    }
    if (!stuck) return;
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
  }, [blocker, confirm, t, dirty, stuck]);

  return {
    units,
    pickUnit(classId: string, unitId: string) {
      setUnits((all) => (all[classId] === unitId ? all : { ...all, [classId]: unitId }));
    },
    views,
    openView(unitKey: string, view: string) {
      setViews((all) => (all[unitKey] === view ? all : { ...all, [unitKey]: view }));
    },
    drafts,
    saveState,
    saving: sent !== null,
    confirmNode,
    setEditing,
    /** Take typed cells. The save follows by itself. */
    edit(key: string, cells: Record<string, Cell>) {
      setSaveState('idle');
      setDrafts((all) => ({ ...all, [key]: { ...all[key], ...cells } }));
    },
    retry: () => setSaveState('idle'),
  };
}

export function ClassScoring({
  sheet,
  classes,
  students,
  scores,
  types,
  books,
  units,
  tests,
  hidden,
  order,
  today,
  classId,
  onClass,
  formatDate,
}: {
  sheet: ReturnType<typeof useScoreSheet>;
  classes: ClassLite[];
  students: StudentRow[];
  scores: ScoreRow[];
  types: AssessmentTypeRow[];
  books: ScoreBook[];
  units: ScoreUnit[];
  /** Every class's tests, oldest first. */
  tests: ScoreTest[];
  /** Who is left off which class's sheet. */
  hidden: { classId: string; studentId: string }[];
  order: ReturnType<typeof useStudentOrder>;
  today: string;
  classId: string;
  onClass: (id: string) => void;
  formatDate: (iso: string) => string;
}) {
  const { t } = useLang();
  const tableRef = React.useRef<HTMLTableElement>(null);
  const [leftOver, setLeftOver] = React.useState(0);
  const cls = classes.find((c) => c.id === classId);
  const groups = React.useMemo(
    () => (cls ? unitGroups(cls, books, units, tests) : []),
    [cls, books, units, tests],
  );
  const offered = groups.flatMap((g) => g.units);
  // The unit picked, or the one being marked: the last with a test, else the first of the book.
  const testedUnits = new Set(tests.filter((x) => x.classId === classId).map((x) => x.unitId));
  const unitId =
    (
      offered.find((u) => u.id === sheet.units[classId]) ??
      offered.filter((u) => testedUnits.has(u.id)).at(-1) ??
      offered[0]
    )?.id ?? '';
  // The list of cards scrolls when it is long, so bring the current one into view.
  const cardsRef = React.useRef<HTMLDivElement>(null);
  React.useEffect(() => {
    const box = cardsRef.current;
    const card = box?.querySelector<HTMLElement>('[aria-pressed="true"]');
    if (!box || !card) return;
    const top = card.offsetTop - box.offsetTop;
    if (top < box.scrollTop || top + card.offsetHeight > box.scrollTop + box.clientHeight)
      box.scrollTop = top - 8;
  }, [classId, unitId]);
  const unit = units.find((u) => u.id === unitId);
  const unitKey = `${classId}|${unitId}`;
  const testsOf = (id: string) => tests.filter((x) => x.classId === classId && x.unitId === id);
  const unitTests = testsOf(unitId);
  const averages = sheet.views[unitKey] === AVERAGE_VIEW && unitTests.length > 0;
  // The test picked, else the newest.
  const test = averages
    ? undefined
    : (unitTests.find((x) => x.id === sheet.views[unitKey]) ?? unitTests.at(-1));
  const key = test?.id ?? '';
  const [testModal, setTestModal] = React.useState<TestDraft | null>(null);
  const draft = sheet.drafts[key] ?? {};
  const titleOf = (x: ScoreTest) => (x.kind ? `${t(`us_${x.kind}`)} · ${x.name}` : x.name);
  const testName = (p: { typeId: string | null; testId: string | null }) => {
    if (!p.testId) return types.find((tp) => tp.id === p.typeId)?.name ?? t('assess_type_none');
    const x = tests.find((y) => y.id === p.testId);
    const u = units.find((y) => y.id === x?.unitId);
    return x && u ? `${t('vc_unit_badge', { n: u.unitNo })} · ${titleOf(x)}` : '';
  };

  const submit = useSubmit();
  // Who is hidden right now, counting the clicks still on their way to the server.
  const hiddenIds = new Set(hidden.filter((h) => h.classId === classId).map((h) => h.studentId));
  for (const { formData: fd } of useFetchers()) {
    if (fd?.get('intent') !== 'set-score-hidden' || fd.get('classId') !== classId) continue;
    if (fd.get('hidden') === 'true') hiddenIds.add(String(fd.get('studentId')));
    else hiddenIds.delete(String(fd.get('studentId')));
  }
  const setHidden = (studentId: string, hide: boolean) => {
    // The row goes away with the focus still in it, so no blur will say it was left.
    sheet.setEditing(null);
    setLeftOver(0);
    void submit(
      { intent: 'set-score-hidden', classId, studentId, hidden: String(hide) },
      {
        action: '/assessments',
        method: 'post',
        navigate: false,
        // One per student: a second click must not cancel the first.
        fetcherKey: `score-hidden|${classId}|${studentId}`,
      },
    );
  };
  const orderKey = order.of(classId).join('|');
  const inClass = React.useMemo(
    () =>
      inOrder(
        students.filter((s) => s.classIds.includes(classId)),
        order.of(classId),
      ),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `orderKey` is the order by value
    [students, classId, orderKey],
  );
  const away = inClass.filter((s) => hiddenIds.has(s.id));
  const hiddenKey = [...hiddenIds].sort().join('|');
  const roster = React.useMemo(
    () => inClass.filter((s) => !hiddenIds.has(s.id)),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `hiddenKey` is `hiddenIds` by value
    [inClass, hiddenKey],
  );

  // The hidden students keep a place in the order too, so one who comes back returns to it.
  const move = (id: string, overId: string) => {
    setLeftOver(0);
    order.save(
      classId,
      moveId(
        inClass.map((s) => s.id),
        id,
        overId,
      ),
    );
  };
  const drag = useRowDrag(
    tableRef,
    roster.map((s) => s.id),
    move,
  );
  // A row moved with its buttons keeps the focus, so pressing again moves the same student on. At
  // either end that button is off, and the other one takes it.
  const moveFocus = React.useRef<{ id: string; dir: 'up' | 'down' } | null>(null);
  const step = (i: number, dir: 'up' | 'down') => {
    const over = roster[dir === 'up' ? i - 1 : i + 1];
    if (!over) return;
    moveFocus.current = { id: roster[i]!.id, dir };
    move(roster[i]!.id, over.id);
  };
  React.useLayoutEffect(() => {
    const want = moveFocus.current;
    if (!want) return;
    moveFocus.current = null;
    const row = tableRef.current?.tBodies[0]?.rows[roster.findIndex((s) => s.id === want.id)];
    const button =
      row?.querySelector<HTMLElement>(`[data-move="${want.dir}"]:not(:disabled)`) ??
      row?.querySelector<HTMLElement>('[data-move]:not(:disabled)');
    button?.focus();
  }, [roster]);
  const saved = React.useMemo(() => scoresForTest(scores, key), [scores, key]);
  const date = test?.date ?? today;
  // The student's score on the class's test before this one, in any unit. Only tests of the same type:
  // a grammar score says little next to a vocabulary one.
  const kind = test?.kind ?? null;
  const lastScore = React.useMemo(() => {
    const out = new Map<string, number>();
    const same = tests.filter((x) => x.classId === classId && x.kind === kind);
    for (const x of same.slice(
      0,
      same.findIndex((y) => y.id === key),
    )) {
      for (const [id, r] of scoresForTest(scores, x.id)) out.set(id, r.score);
    }
    return out;
  }, [scores, tests, classId, key, kind]);
  const past = React.useMemo(
    () =>
      classTestAverages(scores, classId, new Set(roster.map((s) => s.id)), { testId: key, date }),
    [scores, classId, roster, key, date],
  );

  const savedCell = (studentId: string): Cell => {
    const r = saved.get(studentId);
    return {
      score: r ? String(r.score) : '',
      questions: r?.questionCount ? String(r.questionCount) : '',
      notes: r?.notes ?? '',
    };
  };
  const rows = roster.map((student) => {
    const was = saved.get(student.id);
    const cell = draft[student.id] ?? savedCell(student.id);
    return { student, was, cell, ...readCell(cell, was) };
  });

  const scored = rows.filter((r) => r.value !== null) as ((typeof rows)[number] & {
    value: number;
  })[];
  const average = scored.length
    ? Math.round((scored.reduce((a, r) => a + r.value, 0) / scored.length) * 10) / 10
    : null;

  const put = (cells: Record<string, Partial<Cell>>) => {
    setLeftOver(0);
    // Typing settles the test, so one added elsewhere can't move the default underneath it.
    sheet.pickUnit(classId, unitId);
    sheet.openView(unitKey, key);
    const next: Record<string, Cell> = {};
    for (const [id, patch] of Object.entries(cells)) {
      next[id] = { ...(draft[id] ?? savedCell(id)), ...patch, saved: false };
    }
    sheet.edit(key, next);
  };

  /**
   * The question count a new score starts with: the one on the nearest row above, else below. A class
   * nearly always sits the same test, so typing it once is enough.
   */
  const usualCount = (i: number) => {
    const has = (r: (typeof rows)[number]) => r.value !== null && r.questions;
    const near = rows.slice(0, i).toReversed().find(has) ?? rows.slice(i + 1).find(has);
    return near ? String(near.questions) : '';
  };
  const scorePatch = (i: number, score: string): Partial<Cell> => {
    const { cell, was } = rows[i]!;
    if (was) return { score };
    const usual = usualCount(i);
    if (cell.score === '' && cell.questions === '') return { score, questions: usual };
    // Taken back: the count that was filled in for it goes too.
    if (score === '' && cell.questions === usual) return { score, questions: '' };
    return { score };
  };

  const focusRow = (i: number, field: 'score' | 'questions') => {
    const el = tableRef.current?.querySelectorAll<HTMLInputElement>(`[data-${field}]`)[i];
    el?.focus();
    el?.select();
  };

  const onMove = (e: React.KeyboardEvent, i: number, field: 'score' | 'questions') => {
    if (e.key === 'Enter' || e.key === 'ArrowDown') {
      e.preventDefault();
      focusRow(i + 1, field);
    } else if (e.key === 'ArrowUp' && i > 0) {
      e.preventDefault();
      focusRow(i - 1, field);
    }
  };

  const onPaste = (e: React.ClipboardEvent, i: number, field: 'score' | 'questions') => {
    const values = parsePastedColumn(e.clipboardData.getData('text'));
    if (values.length < 2) return; // a single value pastes like ordinary text
    e.preventDefault();
    const cells: Record<string, Partial<Cell>> = {};
    values.forEach((value, j) => {
      const student = roster[i + j];
      // A blank cell leaves the row alone; it must not wipe a score that is already saved.
      if (student && value !== '')
        cells[student.id] = field === 'score' ? scorePatch(i + j, value) : { questions: value };
    });
    put(cells);
    setLeftOver(values.slice(roster.length - i).filter((v) => v !== '').length);
  };

  let message = '';
  let tone = '';
  if (sheet.saveState === 'failed') [message, tone] = [t('assess_sheet_failed'), 'is-bad'];
  else if (order.failed) [message, tone] = [t('assess_order_failed'), 'is-bad'];
  else if (leftOver) message = t('assess_paste_extra', { n: leftOver });

  const trend = [
    ...past,
    ...(average == null ? [] : [{ date, typeId: null, testId: key, average }]),
  ].slice(-TREND_TESTS);

  const status = (r: (typeof rows)[number]) => {
    if (r.badScore) return { text: t('assess_row_bad'), tone: 'is-bad' };
    if (r.badQuestions) return { text: t('assess_row_bad_questions'), tone: 'is-bad' };
    if (r.orphan) return { text: t('assess_row_orphan'), tone: 'is-bad' };
    if (r.changed && sheet.saving) return { text: t('assess_saving'), tone: 'is-pending' };
    if (r.changed && r.value === null) return { text: t('assess_row_delete'), tone: 'is-bad' };
    if (r.changed) return { text: t('assess_row_unsaved'), tone: 'is-pending' };
    return r.was ? { text: t('assess_row_saved'), tone: 'is-good' } : { text: '', tone: '' };
  };

  return (
    <div className="assess-class">
      <Card style={{ padding: '10px 14px' }}>
        <div className="assess-pick">
          <MSelect
            label={t('assess_class')}
            value={classId}
            onChange={onClass}
            options={classes.map((c) => ({ value: c.id, label: c.name }))}
          />
          {groups.length > 0 && (
            <div ref={cardsRef} className="assess-units" role="group" aria-label={t('us_unit')}>
              {groups.map(({ book, units: inBook }) => (
                <div key={book.id}>
                  <h2>{book.name}</h2>
                  <div className="assess-units__grid">
                    {inBook.map((u) => {
                      const n = testsOf(u.id).length;
                      const no = t('vc_unit_badge', { n: u.unitNo });
                      const count = t(
                        n === 0
                          ? 'assess_unit_tests_none'
                          : n === 1
                            ? 'assess_unit_tests_one'
                            : 'assess_unit_tests',
                        { n },
                      );
                      return (
                        <button
                          key={u.id}
                          type="button"
                          aria-pressed={u.id === unitId}
                          aria-label={`${no} · ${u.name}, ${count}`}
                          title={u.name}
                          onClick={() => {
                            setLeftOver(0);
                            sheet.pickUnit(classId, u.id);
                          }}
                        >
                          <strong>{no}</strong>
                          <small>{count}</small>
                        </button>
                      );
                    })}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </Card>

      {!unitId ? (
        <Card>
          <Empty
            icon="book"
            title={t(cls?.gradeLevelId ? 'assess_no_units' : 'assess_no_grade')}
            sub={t(cls?.gradeLevelId ? 'assess_no_units_sub' : 'assess_no_grade_sub')}
          />
          <p style={{ textAlign: 'center', marginTop: 0 }}>
            <Link className="m-textlink" to={cls?.gradeLevelId ? '/vocabulary' : '/classes'}>
              {t(cls?.gradeLevelId ? 'us_go_vocabulary' : 'us_go_classes')}
            </Link>
          </p>
        </Card>
      ) : !inClass.length ? (
        <Card>
          <Empty icon="users" title={t('assess_class_empty')} sub={t('assess_class_empty_sub')} />
        </Card>
      ) : (
        <>
          <div className="assess-class__body">
            <Card className="assess-class__sheet" style={{ padding: 0 }}>
              <TestPicker
                tests={unitTests}
                scores={scores}
                roster={roster}
                open={averages ? AVERAGE_VIEW : key}
                onOpen={(view) => {
                  setLeftOver(0);
                  sheet.openView(unitKey, view);
                }}
                onAdd={(newKind) =>
                  setTestModal({
                    name: nextTestName(
                      unitTests.filter((x) => x.kind === newKind).map((x) => x.name),
                      (n) => t('us_test_default', { n }),
                    ),
                    date: today,
                    kind: newKind,
                  })
                }
              />
              <div className="assess-class__head">
                <h2>{test ? titleOf(test) : averages ? t('us_average') : null}</h2>
                <span>
                  {unit && `${t('vc_unit_badge', { n: unit.unitNo })} · ${unit.name}`}
                  {test && ` · ${formatDate(test.date)}`}
                </span>
                {test && (
                  <Button
                    variant={test.kind ? 'ghost' : 'secondary'}
                    size="sm"
                    onClick={() =>
                      setTestModal({
                        id: test.id,
                        name: test.name,
                        date: test.date,
                        kind: test.kind ?? '',
                      })
                    }
                  >
                    {t(test.kind ? 'us_edit_test' : 'assess_choose_kind')}
                  </Button>
                )}
                {message && (
                  <span role="status" className={tone}>
                    {message}
                  </span>
                )}
                {sheet.saveState === 'failed' && (
                  <Button variant="secondary" size="sm" onClick={sheet.retry}>
                    {t('m_retry')}
                  </Button>
                )}
                {test && (
                  <>
                    <span>
                      <kbd>Enter</kbd> {t('assess_sheet_enter')}
                    </span>
                    <span>{t('assess_sheet_paste')}</span>
                  </>
                )}
              </div>
              {away.length > 0 && (
                <div className="assess-class__hidden" role="group" aria-label={t('assess_hidden')}>
                  <span>{t('assess_hidden')}</span>
                  {away.map((s) => (
                    <button
                      key={s.id}
                      type="button"
                      aria-label={t('assess_unhide', { name: s.name })}
                      title={t('assess_unhide', { name: s.name })}
                      onClick={() => setHidden(s.id, false)}
                    >
                      {s.name}
                      <MIcon name="eye" size={14} />
                    </button>
                  ))}
                </div>
              )}
              {!test && !averages && (
                <Empty icon="clipboard" title={t('us_no_tests')} sub={t('assess_no_tests_sub')} />
              )}
              {averages && (
                <div className="assess-class__scroll">
                  <UnitAverages tests={unitTests} scores={scores} roster={roster} />
                </div>
              )}
              {test && (
                <div className="assess-class__scroll">
                  <table ref={tableRef} className="assess-class__table">
                    <thead>
                      <tr>
                        <th scope="col">{t('assess_student')}</th>
                        <th scope="col">{t('assess_score')}</th>
                        <th scope="col">{t('assess_questions')}</th>
                        <th scope="col">{t(kind ? `assess_last_${kind}` : 'assess_last_score')}</th>
                        <th scope="col">{t('assess_notes')}</th>
                        <th scope="col">{t('assess_status')}</th>
                      </tr>
                    </thead>
                    <tbody>
                      {rows.map((r, i) => {
                        const { student, cell } = r;
                        const c = r.badScore
                          ? colorOf('rose')
                          : r.value === null
                            ? null
                            : colorOf(scoreColorId(r.value));
                        const st = status(r);
                        return (
                          <tr
                            key={student.id}
                            className={drag.rowClass(i)}
                            onFocus={() => sheet.setEditing({ key, studentId: student.id })}
                            onBlur={() => sheet.setEditing(null)}
                          >
                            <th scope="row">
                              <span className="assess-class__student">
                                <span
                                  className="assess-class__grip"
                                  title={t('cfg_drag_reorder')}
                                  aria-hidden
                                  {...drag.gripProps(student.id)}
                                >
                                  <MIcon name="grip" size={16} />
                                </span>
                                <Avatar name={student.name} color={student.color} size="sm" />
                                <span className="assess-class__name">{student.name}</span>
                                <IconButton
                                  data-move="up"
                                  label={t('assess_move_up', { name: student.name })}
                                  size="sm"
                                  disabled={i === 0}
                                  onClick={() => step(i, 'up')}
                                >
                                  <MIcon name="chevronDown" size={15} />
                                </IconButton>
                                <IconButton
                                  data-move="down"
                                  label={t('assess_move_down', { name: student.name })}
                                  size="sm"
                                  disabled={i === rows.length - 1}
                                  onClick={() => step(i, 'down')}
                                >
                                  <MIcon name="chevronDown" size={15} />
                                </IconButton>
                                <IconButton
                                  label={t('assess_hide', { name: student.name })}
                                  size="sm"
                                  onClick={() => setHidden(student.id, true)}
                                >
                                  <MIcon name="eyeOff" size={15} />
                                </IconButton>
                              </span>
                            </th>
                            <td>
                              <input
                                data-score
                                className="mochi-input assess-class__score"
                                inputMode="decimal"
                                autoComplete="off"
                                aria-label={t('assess_score_for', { name: student.name })}
                                aria-invalid={r.badScore}
                                value={cell.score}
                                style={
                                  c
                                    ? { background: c.soft, color: c.ink, borderColor: c.base }
                                    : undefined
                                }
                                onChange={(e) =>
                                  put({ [student.id]: scorePatch(i, e.target.value) })
                                }
                                onPaste={(e) => onPaste(e, i, 'score')}
                                onKeyDown={(e) => onMove(e, i, 'score')}
                              />
                            </td>
                            <td>
                              <input
                                data-questions
                                className="mochi-input assess-class__score"
                                inputMode="numeric"
                                autoComplete="off"
                                aria-label={t('assess_questions_for', { name: student.name })}
                                aria-invalid={r.badQuestions}
                                value={cell.questions}
                                onChange={(e) =>
                                  put({ [student.id]: { questions: e.target.value } })
                                }
                                onPaste={(e) => onPaste(e, i, 'questions')}
                                onKeyDown={(e) => onMove(e, i, 'questions')}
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
              )}
            </Card>

            {test && (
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
                      label: testName(p),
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
            )}
          </div>
        </>
      )}
      {testModal && (
        <SheetModal
          action="/assessments"
          kind="test"
          createFields={{ classId, unitId }}
          initial={testModal}
          title={testModal.id ? undefined : t(`assess_add_${testModal.kind as ScoreTestKind}`)}
          kinds={
            testModal.id
              ? TEST_KINDS.map((value) => ({ value, label: t(`us_${value}`) }))
              : undefined
          }
          onClose={(createdId) => {
            setTestModal(null);
            if (createdId) sheet.openView(unitKey, createdId);
          }}
        />
      )}
    </div>
  );
}
