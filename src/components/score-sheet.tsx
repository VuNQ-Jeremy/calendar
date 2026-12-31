import React from 'react';
import { useBlocker, useFetcher } from 'react-router';
import { DS } from '../ds/index.js';
import { MDatePicker, MSelect, Modal, useConfirm } from '../ui.jsx';
import { useLang } from '../lib/i18n.jsx';

const { Button } = DS;

/** What the score-entry pages (/unit-scores and /mock-exams) share. */

type Confirm = ReturnType<typeof useConfirm>[0];

/** Ask before leaving with `count` unsaved values, inside the app and on closing the browser tab. */
export function useUnsavedGuard(count: number, confirm: Confirm) {
  const { t } = useLang();
  const dirty = count > 0;
  const blocker = useBlocker(dirty);
  React.useEffect(() => {
    if (blocker.state !== 'blocked') return;
    void confirm({
      title: t('us_leave_q'),
      message: t('us_leave_msg', { n: count }),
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
}

/**
 * Enter goes down the column (Shift+Enter up), the way a marked pile of papers is typed in. Inputs
 * carry `data-cell="row:col"` and sit in one <table>.
 */
export function moveDown(e: React.KeyboardEvent<HTMLInputElement>) {
  if (e.key !== 'Enter') return;
  e.preventDefault();
  const [row, col] = e.currentTarget.dataset.cell!.split(':').map(Number);
  const next = e.currentTarget
    .closest('table')
    ?.querySelector<HTMLInputElement>(`input[data-cell="${row! + (e.shiftKey ? -1 : 1)}:${col}"]`);
  next?.focus();
  next?.select();
}

/** `kind` only where tests have a type: '' until one is picked. */
export type SheetDraft = { id?: string; name: string; date: string; kind?: string };

const COPY = {
  test: {
    add: 'us_add_test',
    edit: 'us_edit_test',
    name: 'us_test_name',
    deleteQ: 'us_delete_q',
    deleteMsg: 'us_delete_msg',
    failed: 'us_test_failed',
  },
  exam: {
    add: 'mx_add',
    edit: 'mx_edit',
    name: 'mx_name',
    deleteQ: 'mx_delete_q',
    deleteMsg: 'mx_delete_msg',
    failed: 'mx_failed',
  },
} as const;

/**
 * Create, rename, re-date or delete a unit test or a mock exam. Posts `<kind>-create`, `-update` or
 * `-delete` and closes only once the server says yes, handing over the id of one just created.
 */
export function SheetModal({
  action,
  kind,
  createFields,
  initial,
  title,
  kinds,
  onClose,
}: {
  action: string;
  kind: 'test' | 'exam';
  /** What a new one belongs to, e.g. `{ classId, unitId }`. */
  createFields: Record<string, string>;
  initial: SheetDraft;
  /** In place of the usual title. */
  title?: string;
  /** The types to choose from when editing. */
  kinds?: { value: string; label: string }[];
  onClose: (createdId?: string) => void;
}) {
  const { t } = useLang();
  const copy = COPY[kind];
  const fetcher = useFetcher<{ ok?: boolean; id?: string }>();
  const [d, setD] = React.useState(initial);
  const [confirm, confirmNode] = useConfirm();
  const busy = fetcher.state !== 'idle';
  const done = !busy && fetcher.data?.ok;
  React.useEffect(() => {
    if (done) onClose(fetcher.data?.id);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- onClose is a fresh arrow every render
  }, [done]);

  const send = (verb: string, fields: Record<string, string>) => {
    const fd = new FormData();
    fd.set('intent', `${kind}-${verb}`);
    for (const [k, v] of Object.entries(fields)) fd.set(k, v);
    fetcher.submit(fd, { action, method: 'post' });
  };
  const save = () => {
    const base = {
      name: d.name.trim(),
      date: d.date,
      ...(d.kind === undefined ? {} : { kind: d.kind }),
    };
    if (d.id) send('update', { id: d.id, ...base });
    else send('create', { ...createFields, ...base });
  };
  const del = async () => {
    const ok = await confirm({
      title: t(copy.deleteQ),
      message: t(copy.deleteMsg, { name: initial.name }),
      confirmLabel: t('delete'),
      danger: true,
    });
    if (ok && d.id) send('delete', { id: d.id });
  };

  return (
    <Modal
      open
      title={title ?? t(d.id ? copy.edit : copy.add)}
      width={440}
      onClose={() => onClose()}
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
            <Button variant="secondary" onClick={() => onClose()}>
              {t('cancel')}
            </Button>
            <Button
              variant="primary"
              onClick={save}
              disabled={busy || !d.name.trim() || !d.date || d.kind === ''}
            >
              {t('save')}
            </Button>
          </div>
        </div>
      }
    >
      <div className="m-stack">
        {kinds && (
          <MSelect
            label={t('assess_test_kind')}
            value={d.kind ?? ''}
            onChange={(v) => setD((x) => ({ ...x, kind: v }))}
            options={kinds}
          />
        )}
        <div className="mochi-field">
          <label className="mochi-field__label">{t(copy.name)}</label>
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
            {t(copy.failed)}
          </p>
        )}
      </div>
      {confirmNode}
    </Modal>
  );
}
