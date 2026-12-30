import React from 'react';
import { useFetcher, useRevalidator } from 'react-router';
import { DS } from '../ds/index.js';
import { MIcon } from '../icons.jsx';
import { ColorPicker, Empty, Modal, useConfirm } from '../ui.jsx';
import { colorOf } from '../lib/core.js';
import { useLang, locale } from '../lib/i18n.jsx';
import {
  ALWAYS_ACTIVE_BEHAVIOR_KEYS,
  PROTECTED_BEHAVIOR_KEYS,
  behaviorView,
} from '../lib/assess.js';
import type { BehaviorTypeRow } from '../../server/services/behavior-types.js';
import { useDragOrder } from './use-drag-order.js';

const { Button, IconButton, Badge } = DS;

export type BehaviorTypeConfigRow = BehaviorTypeRow & { used: boolean };

type Draft = {
  /** Which opening of the form this is, so a late refusal cannot land on another one. */
  seq: number;
  id?: string;
  name: string;
  points: string;
  color: string;
  /** The translated name of a built-in nobody renamed. Saving it back unchanged keeps it translated. */
  defaultName?: string;
};

const ERROR_KEYS: Record<string, string> = {
  duplicate: 'cfg_duplicate',
  protected: 'bt_protected',
  in_use: 'bt_in_use',
  name_required: 'bt_name_required',
  unknown_type: 'bt_gone',
};

const validPoints = (s: string) => {
  const n = Number(s);
  return s.trim() !== '' && n >= -10 && n <= 10 && Math.abs(n * 10 - Math.round(n * 10)) < 1e-9;
};

/** Behavior types with their ranking points. Renders its body only, like every /config section. */
export function BehaviorTypesSection({ rows }: { rows: BehaviorTypeConfigRow[] }) {
  const fetcher = useFetcher<{ ok?: boolean; error?: string; errors?: unknown }>();
  const { t, lang } = useLang();
  const [confirm, confirmNode] = useConfirm();
  const [draft, setDraft] = React.useState<Draft | null>(null);
  const savingDraft = React.useRef(false);
  const openings = React.useRef(0);
  /** The form the last submission came from; null for a row action or a reorder. */
  const sentFrom = React.useRef<number | null>(null);

  const send = (intent: string, fields: Record<string, string>, from: number | null = null) => {
    sentFrom.current = from;
    const fd = new FormData();
    fd.set('intent', intent);
    for (const [k, v] of Object.entries(fields)) fd.set(k, v);
    fetcher.submit(fd, { action: '/config', method: 'post' });
  };

  const { ordered, rowProps } = useDragOrder(rows, fetcher.state !== 'idle', (ids) =>
    send('reorder-behavior-types', { ids: JSON.stringify(ids) }),
  );

  // Stay open on a refusal, so "that name is taken" lands next to the name.
  React.useEffect(() => {
    if (fetcher.state !== 'idle' || !savingDraft.current) return;
    savingDraft.current = false;
    if (fetcher.data?.ok) setDraft(null);
  }, [fetcher.state, fetcher.data]);

  // React Router does not revalidate after a 4xx action, so ask for it, once per response: the
  // refusal means this list is out of date.
  const revalidator = useRevalidator();
  const refused = Boolean(fetcher.data?.error || fetcher.data?.errors);
  const revalidatedFor = React.useRef<unknown>(null);
  React.useEffect(() => {
    if (!refused || fetcher.state !== 'idle' || revalidatedFor.current === fetcher.data) return;
    revalidatedFor.current = fetcher.data;
    void revalidator.revalidate();
  }, [refused, fetcher.state, fetcher.data, revalidator]);

  /** A refusal belongs to the form or action that caused it, not to the next one. */
  const showDraft = (next: Omit<Draft, 'seq'> | null) => {
    savingDraft.current = false;
    // Resetting a busy fetcher would abort its request.
    if (fetcher.state === 'idle') fetcher.reset();
    setDraft(next && { ...next, seq: ++openings.current });
  };

  const failed = fetcher.state === 'idle' && refused && sentFrom.current === (draft?.seq ?? null);
  const errorNode = failed ? (
    <div role="alert" style={{ color: 'var(--danger)', fontSize: 'var(--text-sm)' }}>
      {t(ERROR_KEYS[fetcher.data?.error ?? ''] ?? 'err_generic_msg')}
    </div>
  ) : null;

  const save = (d: Draft) => {
    const name = d.name.trim();
    savingDraft.current = true;
    send(
      d.id ? 'update-behavior-type' : 'create-behavior-type',
      {
        ...(d.id ? { id: d.id } : {}),
        name: name === d.defaultName ? '' : name,
        points: d.points,
        color: d.color,
      },
      d.seq,
    );
  };

  const toggleActive = async (row: BehaviorTypeConfigRow, label: string) => {
    if (row.active) {
      const ok = await confirm({ title: t('cfg_deactivate'), message: `${label}?`, danger: true });
      if (!ok) return;
    }
    send('update-behavior-type', { id: row.id, active: String(!row.active) });
  };

  const del = async (row: BehaviorTypeConfigRow, label: string) => {
    const ok = await confirm({
      title: t('bt_delete_q'),
      message: `${label}?`,
      confirmLabel: t('delete'),
      danger: true,
    });
    if (ok) send('delete-behavior-type', { id: row.id });
  };

  const fmtPoints = (n: number) =>
    (n > 0 ? '+' : '') + n.toLocaleString(locale(lang), { maximumFractionDigits: 1 });
  const pointsOk = draft ? validPoints(draft.points) : false;
  // A blank name is allowed only where it means "back to the default name".
  const nameOk = draft ? draft.name.trim() !== '' || draft.defaultName !== undefined : false;

  return (
    <>
      <div className="m-spread" style={{ gap: 12, marginBottom: 12 }}>
        <span className="m-muted" style={{ fontSize: 'var(--text-sm)' }}>
          {t('bt_history_hint')}
        </span>
        <Button
          variant="primary"
          iconLeft={<MIcon name="plus" size={18} />}
          onClick={() => showDraft({ name: '', points: '-1', color: 'orange' })}
        >
          {t('bt_add')}
        </Button>
      </div>
      {!draft && errorNode}
      {ordered.length ? (
        <div className="m-stack">
          {ordered.map((row) => {
            const { label } = behaviorView(rows, row.key, t);
            const c = colorOf(row.color);
            const isProtected = PROTECTED_BEHAVIOR_KEYS.includes(row.key);
            const why = isProtected ? t('bt_protected') : row.used ? t('bt_in_use') : null;
            return (
              <div key={row.id} {...rowProps(row.id)}>
                <span className="lrow__grip" title={t('cfg_drag_reorder')} aria-hidden="true">
                  <MIcon name="grip" size={16} />
                </span>
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div className="m-row" style={{ gap: 10, flexWrap: 'wrap' }}>
                    <span className="lrow__title">{label}</span>
                    <span
                      className="mchip"
                      style={{ background: c.soft, color: c.ink, fontWeight: 700 }}
                    >
                      {fmtPoints(row.points)}
                    </span>
                    <Badge color={row.active ? 'green' : 'neutral'}>
                      {row.active ? t('cfg_active') : t('cfg_inactive')}
                    </Badge>
                  </div>
                  {why && (
                    <div className="m-muted" style={{ fontSize: 'var(--text-xs)' }}>
                      {why}
                    </div>
                  )}
                  {ALWAYS_ACTIVE_BEHAVIOR_KEYS.includes(row.key) && (
                    <div className="m-muted" style={{ fontSize: 'var(--text-xs)' }}>
                      {t('bt_always_on')}
                    </div>
                  )}
                </div>
                <div className="lrow__actions">
                  <IconButton
                    label={t('edit')}
                    size="sm"
                    onClick={() =>
                      showDraft({
                        id: row.id,
                        name: label,
                        points: String(row.points),
                        color: row.color,
                        defaultName:
                          row.key === row.id ? undefined : behaviorView([], row.key, t).label,
                      })
                    }
                  >
                    <MIcon name="edit" size={16} />
                  </IconButton>
                  {!ALWAYS_ACTIVE_BEHAVIOR_KEYS.includes(row.key) && (
                    <Button
                      variant="secondary"
                      size="sm"
                      onClick={() => void toggleActive(row, label)}
                    >
                      {row.active ? t('cfg_deactivate') : t('cfg_activate')}
                    </Button>
                  )}
                  {!why && (
                    <IconButton label={t('delete')} size="sm" onClick={() => void del(row, label)}>
                      <MIcon name="trash" size={16} />
                    </IconButton>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      ) : (
        <Empty icon="flag" title={t('bt_empty')} />
      )}

      {draft && (
        <Modal
          open
          onClose={() => showDraft(null)}
          title={draft.id ? t('bt_edit') : t('bt_add')}
          width={460}
          footer={
            <>
              <Button variant="secondary" onClick={() => showDraft(null)}>
                {t('cancel')}
              </Button>
              <Button
                variant="primary"
                disabled={!nameOk || !pointsOk || fetcher.state !== 'idle'}
                onClick={() => save(draft)}
              >
                {t('save')}
              </Button>
            </>
          }
        >
          <div className="mochi-field">
            <label className="mochi-field__label">{t('bt_name')}</label>
            <input
              className="mochi-input"
              autoFocus
              maxLength={100}
              placeholder={draft.defaultName}
              value={draft.name}
              onChange={(e) => setDraft((d) => (d ? { ...d, name: e.target.value } : d))}
            />
          </div>
          <div className="mochi-field">
            <label className="mochi-field__label">{t('bt_points')}</label>
            <input
              className="mochi-input"
              type="number"
              min={-10}
              max={10}
              step={0.1}
              value={draft.points}
              onChange={(e) => setDraft((d) => (d ? { ...d, points: e.target.value } : d))}
            />
            <span className="mochi-field__hint">
              {pointsOk ? t('bt_points_hint') : t('bt_points_bad')}
            </span>
          </div>
          <ColorPicker
            label={t('bt_color')}
            value={draft.color}
            onChange={(v) => setDraft((d) => (d ? { ...d, color: v } : d))}
          />
          {errorNode}
        </Modal>
      )}
      {confirmNode}
    </>
  );
}
