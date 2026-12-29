import React from 'react';
import { createPortal } from 'react-dom';
import { Link } from 'react-router';
import { DS } from './ds/index.js';
import { MIcon } from './icons.jsx';
import { PALETTE, iso, addDays, schoolToday } from './lib/core.js';
import { useLang, getCal } from './lib/i18n.jsx';
import { startOfWeek, parseISO, toMin, fmtTime } from './calendar/utils.js';

const { Button, IconButton } = DS;

interface ModalProps {
  open: boolean;
  onClose?: () => void;
  /** Runs on Enter. Only for confirm dialogs: a form has fields where Enter means something else. */
  onEnter?: () => void;
  title: React.ReactNode;
  subtitle?: React.ReactNode;
  children: React.ReactNode;
  footer?: React.ReactNode;
  width?: number;
  size?: 'default' | 'full';
}

/**
 * Every open dialog, innermost last. The Escape handler has to live on `window` (a dialog holds no
 * focus of its own), so without this every open Modal would answer the same keypress: pressing
 * Escape in a dialog opened from inside another dialog closed BOTH, discarding the outer one's
 * work. Only the entry on top acts.
 */
const openDialogs: object[] = [];

function Modal({
  open,
  onClose,
  onEnter,
  title,
  subtitle,
  children,
  footer,
  width = 520,
  size = 'default',
}: ModalProps) {
  const { t } = useLang();

  // `onClose` is nearly always an inline arrow, so it changes identity on every parent render.
  // Reading it through a ref keeps it out of the effect's deps — otherwise the effect would
  // re-run constantly, popping and re-pushing this dialog and scrambling the stack order.
  const closeRef = React.useRef(onClose);
  closeRef.current = onClose;
  const enterRef = React.useRef(onEnter);
  enterRef.current = onEnter;
  const dialogRef = React.useRef<HTMLDivElement>(null);

  React.useEffect(() => {
    if (!open) return;
    const token = {};
    openDialogs.push(token);
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      if (openDialogs[openDialogs.length - 1] !== token) return; // a dialog is open above this one
      closeRef.current?.();
    };
    // Focus is usually still on the button that opened the dialog, so Enter has to be taken in the
    // capture phase and cancelled, or it would also press that button again behind the overlay.
    const onEnterKey = (e: KeyboardEvent) => {
      if (e.key !== 'Enter' || e.isComposing || !enterRef.current) return;
      if (openDialogs[openDialogs.length - 1] !== token) return;
      // Tabbing to Cancel (or the X) and pressing Enter must press that button, not confirm.
      const btn = (e.target as Element | null)?.closest?.('button, a');
      if (btn && dialogRef.current?.contains(btn)) return;
      e.preventDefault();
      e.stopPropagation();
      // A held key: the Enter that opened this dialog must not go on to answer it.
      if (!e.repeat) enterRef.current();
    };
    window.addEventListener('keydown', onKey);
    window.addEventListener('keydown', onEnterKey, true);
    return () => {
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('keydown', onEnterKey, true);
      const i = openDialogs.indexOf(token);
      if (i >= 0) openDialogs.splice(i, 1);
    };
  }, [open]);

  if (!open) return null;

  return (
    <div
      className="m-overlay"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose && onClose();
      }}
    >
      <div
        ref={dialogRef}
        className={'m-dialog' + (size === 'full' ? ' m-dialog--full' : '')}
        style={size === 'full' ? undefined : { maxWidth: width }}
        role="dialog"
        aria-modal="true"
      >
        <div className="m-dialog__head">
          <div style={{ flex: 1, minWidth: 0 }}>
            <h3 className="m-dialog__title">{title}</h3>
            {subtitle && (
              <div className="m-muted" style={{ fontSize: 'var(--text-sm)', marginTop: 2 }}>
                {subtitle}
              </div>
            )}
          </div>
          <IconButton label={t('close')} size="sm" onClick={onClose}>
            <MIcon name="x" size={18} />
          </IconButton>
        </div>
        <div className="m-dialog__body">{children}</div>
        {footer && <div className="m-dialog__foot">{footer}</div>}
      </div>
    </div>
  );
}

interface SelectOption {
  value: string;
  label: string;
}

interface SelectProps {
  label?: string;
  value: string;
  onChange: (v: string) => void;
  options: (string | SelectOption)[];
  hint?: string;
}

function Select({ label, value, onChange, options, hint }: SelectProps) {
  const norm = options.map((o) => (typeof o === 'string' ? { value: o, label: o } : o));
  const selected = norm.find((o) => o.value === value);
  const [open, setOpen] = React.useState(false);
  const [active, setActive] = React.useState(0);
  const [pos, setPos] = React.useState<{
    top: number;
    left: number;
    width: number;
    up: boolean;
  } | null>(null);
  const triggerRef = React.useRef<HTMLButtonElement>(null);
  const menuRef = React.useRef<HTMLDivElement>(null);
  const id = React.useId();

  const openMenu = () => {
    const r = triggerRef.current!.getBoundingClientRect();
    const menuH = Math.min(norm.length * 40 + 12, 280);
    const up = window.innerHeight - r.bottom < menuH + 8 && r.top > menuH + 8;
    setPos({ top: up ? r.top - menuH - 6 : r.bottom + 6, left: r.left, width: r.width, up });
    setActive(
      Math.max(
        0,
        norm.findIndex((o) => o.value === value),
      ),
    );
    setOpen(true);
  };
  const close = () => {
    setOpen(false);
    triggerRef.current?.focus();
  };
  const pick = (v: string) => {
    onChange(v);
    close();
  };

  React.useEffect(() => {
    if (!open) return;
    const onDown = (e: PointerEvent) => {
      if (
        !menuRef.current?.contains(e.target as Node) &&
        !triggerRef.current?.contains(e.target as Node)
      )
        setOpen(false);
    };
    const onScroll = (e: Event) => {
      // Ignore scrolling that happens inside the menu itself (e.g. a long
      // time-picker list), and scrolls of elements that do not contain the
      // trigger — e.g. a filled text input resetting its own scrollLeft when
      // the trigger click blurs it, which otherwise dismissed the menu the
      // instant it opened. Only a scrolling ancestor moves the anchored menu.
      const t = e.target as Node & { contains?: (n: Node | null) => boolean };
      if (menuRef.current?.contains(t)) return;
      if (!t.contains?.(triggerRef.current ?? null)) return;
      setOpen(false);
    };
    const onResize = () => setOpen(false);
    document.addEventListener('pointerdown', onDown);
    window.addEventListener('scroll', onScroll, true);
    window.addEventListener('resize', onResize);
    return () => {
      document.removeEventListener('pointerdown', onDown);
      window.removeEventListener('scroll', onScroll, true);
      window.removeEventListener('resize', onResize);
    };
  }, [open]);

  React.useEffect(() => {
    if (!open) return;
    // Scroll the menu directly instead of scrollIntoView(): the latter can
    // also scroll ancestor containers / the document (notably for fixed-
    // position menus in Chrome), which fires a page-level scroll event that
    // the close-on-scroll handler sees and instantly dismisses the menu.
    const menu = menuRef.current;
    const el = menu?.querySelector<HTMLElement>('.is-active');
    if (!menu || !el) return;
    const viewTop = menu.scrollTop;
    const viewBot = viewTop + menu.clientHeight;
    if (el.offsetTop < viewTop) menu.scrollTop = el.offsetTop;
    else if (el.offsetTop + el.offsetHeight > viewBot)
      menu.scrollTop = el.offsetTop + el.offsetHeight - menu.clientHeight;
  }, [open, active]);

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (!open) {
      if (['Enter', ' ', 'ArrowDown', 'ArrowUp'].includes(e.key)) {
        e.preventDefault();
        openMenu();
      }
      return;
    }
    switch (e.key) {
      case 'ArrowDown':
        e.preventDefault();
        setActive((i) => Math.min(i + 1, norm.length - 1));
        break;
      case 'ArrowUp':
        e.preventDefault();
        setActive((i) => Math.max(i - 1, 0));
        break;
      case 'Home':
        e.preventDefault();
        setActive(0);
        break;
      case 'End':
        e.preventDefault();
        setActive(norm.length - 1);
        break;
      case 'Enter':
      case ' ':
        e.preventDefault();
        pick(norm[active].value);
        break;
      case 'Escape':
        e.preventDefault();
        close();
        break;
      case 'Tab':
        setOpen(false);
        break;
    }
  };

  return (
    <div className="mochi-field">
      {label && <label className="mochi-field__label">{label}</label>}
      <button
        type="button"
        ref={triggerRef}
        className={'m-select__trigger' + (open ? ' is-open' : '')}
        role="combobox"
        aria-expanded={open}
        aria-haspopup="listbox"
        aria-controls={id}
        aria-activedescendant={open ? `${id}-${active}` : undefined}
        onClick={() => (open ? setOpen(false) : openMenu())}
        onKeyDown={onKeyDown}
      >
        <span className="m-select__value">{selected?.label ?? ''}</span>
        <MIcon name="chevronDown" size={16} className="m-select__chev" />
      </button>
      {hint && <span className="mochi-field__hint">{hint}</span>}
      {open &&
        pos &&
        createPortal(
          <div
            ref={menuRef}
            id={id}
            role="listbox"
            className={'m-select__menu' + (pos.up ? ' is-up' : '')}
            style={{ top: pos.top, left: pos.left, width: pos.width }}
          >
            {norm.map((o, i) => (
              <div
                key={o.value}
                id={`${id}-${i}`}
                role="option"
                aria-selected={o.value === value}
                className={
                  'm-select__option' +
                  (o.value === value ? ' is-selected' : '') +
                  (i === active ? ' is-active' : '')
                }
                onPointerEnter={() => setActive(i)}
                onClick={() => pick(o.value)}
              >
                <span>{o.label}</span>
                {o.value === value && <MIcon name="check" size={16} />}
              </div>
            ))}
          </div>,
          document.body,
        )}
    </div>
  );
}

interface DatePickerProps {
  label?: string;
  value: string;
  onChange: (v: string) => void;
  hint?: string;
  clearable?: boolean;
  /** Draws the required star (.is-required) on the label. */
  required?: boolean;
}

function DatePicker({ label, value, onChange, hint, clearable, required }: DatePickerProps) {
  const { t, lang } = useLang();
  const { months, monthsShort, dowMon } = getCal(lang);
  const [open, setOpen] = React.useState(false);
  const [pos, setPos] = React.useState<{ top: number; left: number; up: boolean } | null>(null);
  const [cursor, setCursor] = React.useState<Date>(() => schoolToday());
  const triggerRef = React.useRef<HTMLButtonElement>(null);
  const menuRef = React.useRef<HTMLDivElement>(null);

  // First-paint estimate only — the popover sizes itself to the 44px day grid,
  // and the layout effect below re-places it from the measured box.
  const MENU_W = 347;
  const MENU_H = 420;

  const place = (w: number, h: number) => {
    const r = triggerRef.current!.getBoundingClientRect();
    const up = window.innerHeight - r.bottom < h + 8 && r.top > h + 8;
    const top = up ? r.top - h - 6 : r.bottom + 6;
    return {
      top: Math.max(8, Math.min(top, Math.max(8, window.innerHeight - h - 8))),
      left: Math.max(8, Math.min(r.left, Math.max(8, window.innerWidth - w - 8))),
      up,
    };
  };

  const openMenu = () => {
    setPos(place(MENU_W, MENU_H));
    setCursor(value ? parseISO(value) : schoolToday());
    setOpen(true);
  };
  const close = () => {
    setOpen(false);
    triggerRef.current?.focus();
  };
  const pick = (d: Date) => {
    onChange(iso(d));
    close();
  };

  React.useEffect(() => {
    if (!open) return;
    const onDown = (e: PointerEvent) => {
      if (
        !menuRef.current?.contains(e.target as Node) &&
        !triggerRef.current?.contains(e.target as Node)
      )
        setOpen(false);
    };
    const onScroll = (e: Event) => {
      // Same guard as Select's menu: ignore scrolls inside the popover and
      // scrolls of elements that don't contain the trigger (a blurred input
      // resetting its scrollLeft must not dismiss the calendar).
      const t = e.target as Node & { contains?: (n: Node | null) => boolean };
      if (menuRef.current?.contains(t)) return;
      if (!t.contains?.(triggerRef.current ?? null)) return;
      setOpen(false);
    };
    const onResize = () => setOpen(false);
    document.addEventListener('pointerdown', onDown);
    window.addEventListener('scroll', onScroll, true);
    window.addEventListener('resize', onResize);
    return () => {
      document.removeEventListener('pointerdown', onDown);
      window.removeEventListener('scroll', onScroll, true);
      window.removeEventListener('resize', onResize);
    };
  }, [open]);

  React.useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') close();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open]);

  React.useLayoutEffect(() => {
    const el = menuRef.current;
    if (!open || !el) return;
    const next = place(el.offsetWidth, el.offsetHeight);
    setPos((p) => (p && p.top === next.top && p.left === next.left && p.up === next.up ? p : next));
  }, [open]);

  const cells = React.useMemo(() => {
    if (!open) return [];
    const first = new Date(cursor.getFullYear(), cursor.getMonth(), 1);
    const gridStart = startOfWeek(first);
    return Array.from({ length: 42 }, (_, i) => addDays(gridStart, i));
  }, [open, cursor]);
  const todayKey = iso(schoolToday());

  return (
    <div className="mochi-field">
      {label && (
        <label className={'mochi-field__label' + (required ? ' is-required' : '')}>{label}</label>
      )}
      <button
        type="button"
        ref={triggerRef}
        className={'m-select__trigger' + (open ? ' is-open' : '')}
        aria-haspopup="dialog"
        aria-expanded={open}
        onClick={() => (open ? close() : openMenu())}
      >
        <span
          className="m-select__value"
          style={!value ? { color: 'var(--text-muted)' } : undefined}
        >
          {value
            ? `${parseISO(value).getDate()} ${monthsShort[parseISO(value).getMonth()]} ${parseISO(value).getFullYear()}`
            : t('dp_pick_date')}
        </span>
        <MIcon name="calendar" size={16} className="m-select__chev" />
      </button>
      {hint && <span className="mochi-field__hint">{hint}</span>}
      {open &&
        pos &&
        createPortal(
          <div
            ref={menuRef}
            role="dialog"
            className={'m-datepicker__menu' + (pos.up ? ' is-up' : '')}
            style={{ top: pos.top, left: pos.left }}
          >
            <div className="m-datepicker__head">
              <button
                type="button"
                className="m-datepicker__nav"
                aria-label={t('dp_prev_month')}
                onClick={() => setCursor(new Date(cursor.getFullYear(), cursor.getMonth() - 1, 1))}
              >
                <MIcon name="chevronLeft" size={16} />
              </button>
              <span className="m-datepicker__title">
                {months[cursor.getMonth()]} {cursor.getFullYear()}
              </span>
              <button
                type="button"
                className="m-datepicker__nav"
                aria-label={t('dp_next_month')}
                onClick={() => setCursor(new Date(cursor.getFullYear(), cursor.getMonth() + 1, 1))}
              >
                <MIcon name="chevronRight" size={16} />
              </button>
            </div>
            <div className="m-datepicker__dow">
              {dowMon.map((d, i) => (
                <span key={i}>{d}</span>
              ))}
            </div>
            <div className="m-datepicker__grid">
              {cells.map((d, i) => {
                const dk = iso(d);
                const out = d.getMonth() !== cursor.getMonth();
                return (
                  <button
                    key={i}
                    type="button"
                    className={
                      'm-datepicker__day' +
                      (out ? ' is-out' : '') +
                      (dk === todayKey ? ' is-today' : '') +
                      (dk === value ? ' is-selected' : '')
                    }
                    aria-label={dk}
                    aria-pressed={dk === value}
                    onClick={() => pick(d)}
                  >
                    {d.getDate()}
                  </button>
                );
              })}
            </div>
            <div className="m-datepicker__foot">
              <button type="button" onClick={() => pick(schoolToday())}>
                {t('today')}
              </button>
              {clearable && (
                <button
                  type="button"
                  onClick={() => {
                    onChange('');
                    close();
                  }}
                >
                  {t('dp_clear')}
                </button>
              )}
            </div>
          </div>,
          document.body,
        )}
    </div>
  );
}

interface TimePickerProps {
  label?: string;
  value: string;
  onChange: (v: string) => void;
  hint?: string;
  /** Minutes between blocks. 15 for the calendar; 30 where a coarser list is easier to scan. */
  step?: number;
  /** When set, the list opens with a `''` option under this label — "no time chosen". */
  emptyLabel?: string;
}

function TimePicker({ label, value, onChange, hint, step = 15, emptyLabel }: TimePickerProps) {
  const options = React.useMemo(() => {
    const opts: { value: string; label: string }[] = [];
    for (let m = 0; m < 24 * 60; m += step) {
      const v = `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
      opts.push({ value: v, label: fmtTime(v, true) });
    }
    // A saved time off the grid (a 10-minute slot, or a 15-minute one in a 30-minute list) still
    // has to be selectable, or reopening the dialog would silently move it.
    if (value && !opts.some((o) => o.value === value)) {
      opts.push({ value, label: fmtTime(value, true) });
      opts.sort((a, b) => toMin(a.value) - toMin(b.value));
    }
    // Unshifted after the sort: '' has no minute-of-day to sort by.
    if (emptyLabel) opts.unshift({ value: '', label: emptyLabel });
    return opts;
  }, [value, step, emptyLabel]);
  return <Select label={label} value={value} onChange={onChange} options={options} hint={hint} />;
}

interface ColorPickerProps {
  value: string;
  onChange: (v: string) => void;
  label?: string;
}

function ColorPicker({ value, onChange, label }: ColorPickerProps) {
  return (
    <div className="mochi-field">
      {label && <label className="mochi-field__label">{label}</label>}
      <div className="m-swatches">
        {PALETTE.map((p) => (
          <button
            key={p.id}
            type="button"
            title={p.label}
            className={'m-swatch' + (value === p.id ? ' is-active' : '')}
            style={{ background: p.base }}
            onClick={() => onChange(p.id)}
          >
            {value === p.id && <MIcon name="check" size={16} style={{ color: '#fff' }} />}
          </button>
        ))}
      </div>
    </div>
  );
}

/** One step of a breadcrumb trail. `to` is omitted on the last crumb — you are already there. */
export interface Crumb {
  label: React.ReactNode;
  to?: string;
}

/**
 * The trail above a page title, for pages you arrive at FROM another page.
 *
 * The sidebar highlights a section, not a path, so a page two levels in (a class's practice week,
 * a month's ledger) otherwise has no way back but the browser button. A trail beats a lone Back
 * arrow here because these pages fan out: the ledger is reachable from the week and from the
 * landing list, and a trail says which parent it means instead of guessing at history.
 *
 * The last crumb never links — it is rendered as the current page even if a `to` is passed.
 */
function Breadcrumbs({ items }: { items: Crumb[] }) {
  return (
    <nav className="m-crumbs" aria-label="Breadcrumb">
      {items.map((c, i) => {
        const last = i === items.length - 1;
        return (
          <React.Fragment key={i}>
            {i > 0 && <MIcon name="chevronRight" size={14} className="m-crumbs__sep" />}
            {c.to && !last ? (
              <Link className="m-crumbs__link" to={c.to}>
                {c.label}
              </Link>
            ) : (
              <span className="m-crumbs__current" aria-current={last ? 'page' : undefined}>
                {c.label}
              </span>
            )}
          </React.Fragment>
        );
      })}
    </nav>
  );
}

interface PageHeaderProps {
  title: React.ReactNode;
  subtitle?: React.ReactNode;
  actions?: React.ReactNode;
  /** Trail shown above the title. Omit on a page the sidebar links to directly. */
  breadcrumbs?: Crumb[];
}

function PageHeader({ title, subtitle, actions, breadcrumbs }: PageHeaderProps) {
  return (
    <div className="m-pagehead">
      <div>
        {breadcrumbs && breadcrumbs.length > 0 && <Breadcrumbs items={breadcrumbs} />}
        <h1 className="m-pagehead__title">{title}</h1>
        {subtitle && <div className="m-pagehead__sub">{subtitle}</div>}
      </div>
      {actions && <div className="m-pagehead__actions">{actions}</div>}
    </div>
  );
}

interface EmptyProps {
  icon?: import('./icons.jsx').IconName;
  title: React.ReactNode;
  sub?: React.ReactNode;
  action?: React.ReactNode;
}

function Empty({ icon = 'sparkle', title, sub, action }: EmptyProps) {
  return (
    <div className="m-empty">
      <div className="m-empty__icon">
        <MIcon name={icon} size={28} />
      </div>
      <div className="m-empty__title">{title}</div>
      {sub && <div className="m-empty__sub">{sub}</div>}
      {action && <div style={{ marginTop: 16 }}>{action}</div>}
    </div>
  );
}

interface ConfirmOpts {
  title: string;
  message: string;
  confirmLabel?: string;
  danger?: boolean;
}

function useConfirm(): [(opts: ConfirmOpts) => Promise<boolean>, React.ReactElement | null] {
  const { t } = useLang();
  const [state, setState] = React.useState<
    (ConfirmOpts & { resolve: (v: boolean) => void }) | null
  >(null);
  const confirm = (opts: ConfirmOpts) =>
    new Promise<boolean>((resolve) => {
      setState({ ...opts, resolve });
    });
  const answer = (v: boolean) => {
    state?.resolve(v);
    setState(null);
  };
  const node = state ? (
    <Modal
      open={true}
      onClose={() => answer(false)}
      onEnter={() => answer(true)}
      title={state.title}
      width={420}
      footer={
        <>
          <Button variant="secondary" onClick={() => answer(false)}>
            {t('cancel')}
          </Button>
          <Button variant={state.danger ? 'danger' : 'primary'} onClick={() => answer(true)}>
            {state.confirmLabel || t('confirm')}
          </Button>
        </>
      }
    >
      <p style={{ margin: 0, color: 'var(--text-body)' }}>{state.message}</p>
    </Modal>
  ) : null;
  return [confirm, node];
}

export {
  Modal,
  Select as MSelect,
  DatePicker as MDatePicker,
  TimePicker as MTimePicker,
  ColorPicker,
  Breadcrumbs,
  PageHeader,
  Empty,
  useConfirm,
};
