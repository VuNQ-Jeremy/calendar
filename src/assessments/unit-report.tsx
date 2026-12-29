import React from 'react';
import { useLoaderData } from 'react-router';
import { useLang } from '../lib/i18n.jsx';
import { monthLabel } from '../../shared/logic/month.js';
import { formatDmy } from '../../shared/logic/dates.js';
import type { RankRow, UnitSection } from '../../shared/logic/unit-report.js';
import type { MockReport } from '../../server/services/mock-exams.js';
import { fileSlug, SlipShare } from './slip-share.jsx';

/**
 * The two reports with charts: the monthly one by unit and the mock exam one.
 *
 * Same constraints as the classic slip, because these are rasterized for Zalo too: system fonts,
 * inline SVG, nothing fetched, a fixed width per shape. The image cannot be hovered, so the values
 * that matter are printed on it.
 */

const INK = { vocab: '#D96B1C', grammar: '#8A6BD6', me: '#D96B1C', others: '#B8A893' };

const CSS = `
.nr {
  width: 900px; box-sizing: border-box; padding: 28px; background: #FFFCF8; color: #3A312A;
  font: 15px/1.5 'Segoe UI', system-ui, -apple-system, sans-serif;
}
.nr--tall { width: 440px; padding: 18px; }
.nr h1 { margin: 0; text-align: center; font-size: 27px; line-height: 1.2; color: #3A312A; }
.nr__who { margin: 4px 0 18px; text-align: center; color: #6E472C; }
.nr__section { margin: 20px 0 10px; font-size: 18px; font-weight: 700; }
.nr__grid { display: grid; grid-template-columns: minmax(0, 1.45fr) minmax(0, 1fr); gap: 14px; }
.nr--tall .nr__grid { grid-template-columns: minmax(0, 1fr); }
.nr__col { display: flex; flex-direction: column; gap: 14px; min-width: 0; }
.nr__panel { background: #fff; border: 1.5px solid #ECE0CF; border-radius: 12px; padding: 13px 15px; }
.nr__panel h2 { margin: 0 0 6px; font-size: 16px; color: #3A312A; }
.nr__panel--grow { flex: 1; }
.nr__key { display: flex; flex-wrap: wrap; gap: 4px 16px; font-size: 13.5px; margin-bottom: 4px; }
.nr__key i { display: inline-block; width: 11px; height: 11px; border-radius: 3px; margin-right: 6px; }
.nr svg { display: block; width: 100%; height: auto; }
.nr svg text { font: 13px 'Segoe UI', system-ui, -apple-system, sans-serif; fill: #5C4F42; }
.nr__rank { display: flex; align-items: center; gap: 10px; padding: 5px 9px; border-radius: 8px; }
.nr__rank b:first-child { width: 20px; }
.nr__rank span { flex: 1; min-width: 0; overflow-wrap: anywhere; }
.nr__rank u { display: block; width: 62%; height: 9px; border-radius: 5px; background: #ECE0CF; }
.nr__rank--me { background: #FFE7D1; box-shadow: inset 0 0 0 2px #D96B1C; font-weight: 700; }
.nr__comment { margin: 0; white-space: pre-wrap; overflow-wrap: anywhere; }
.nr__none { margin: 0; color: #8C7C68; }
.nr-shape[aria-pressed='true'] { background: #3B3226 !important; color: #fff !important; }
`;

type Shape = 'wide' | 'tall';
const SHAPE_KEY = 'mochi_report_shape';

/** Two columns or tall. Remembered, because a teacher makes a class's worth in one sitting. */
function useShape() {
  const { t } = useLang();
  const [shape, setShape] = React.useState<Shape>('wide');
  React.useEffect(() => {
    try {
      if (localStorage.getItem(SHAPE_KEY) === 'tall') setShape('tall');
    } catch {
      // No storage: the default is fine.
    }
  }, []);
  const pick = (s: Shape) => {
    setShape(s);
    try {
      localStorage.setItem(SHAPE_KEY, s);
    } catch {
      // As above.
    }
  };
  const controls = (['wide', 'tall'] as const).map((s) => (
    <button
      key={s}
      type="button"
      className="nr-shape"
      aria-pressed={shape === s}
      onClick={() => pick(s)}
    >
      {t(s === 'wide' ? 'ur_wide' : 'ur_tall')}
    </button>
  ));
  return { shape, controls };
}

/* ── Charts ──────────────────────────────────────────────────────────────────────────────────── */

interface Series {
  color: string;
  name: string;
  values: (number | null)[];
}

const H = 160;
const LEFT = 30;
const yOf = (v: number) => H - 24 - (v / 10) * (H - 44);

function Axis({ w }: { w: number }) {
  return (
    <>
      {[0, 5, 10].map((v) => (
        <g key={v}>
          <line x1={LEFT} x2={w} y1={yOf(v)} y2={yOf(v)} stroke="#ECE0CF" />
          <text x={LEFT - 7} y={yOf(v) + 4} textAnchor="end">
            {v}
          </text>
        </g>
      ))}
    </>
  );
}

function Key({ series }: { series: Series[] }) {
  return (
    <div className="nr__key">
      {series.map((s) => (
        <span key={s.name}>
          <i style={{ background: s.color }} />
          {s.name}
        </span>
      ))}
    </div>
  );
}

function LineChart({
  w,
  labels,
  series,
  title,
}: {
  w: number;
  labels: string[];
  series: Series[];
  title: string;
}) {
  const n = labels.length;
  // Half a label of room at each end, and the last value printed to the right of its point.
  const x0 = LEFT + 34;
  const x1 = w - 46;
  const x = (i: number) => (n === 1 ? (x0 + x1) / 2 : x0 + (i * (x1 - x0)) / (n - 1));
  // Names get cut to the room they have; past that, only every k-th is printed.
  const step = n === 1 ? w : (x1 - x0) / (n - 1);
  const every = Math.max(1, Math.ceil(42 / step));
  const room = Math.floor((step * every) / 7.2);
  const cut = (s: string) => (s.length > room ? `${s.slice(0, Math.max(1, room - 1))}…` : s);

  const lines = series.map((s) => ({
    ...s,
    points: s.values.flatMap((v, i) => (v == null ? [] : [{ v, x: x(i), y: yOf(v) }])),
  }));
  // Two end values close together would print over each other: push them apart, keeping order.
  const ends = lines.map((l) => l.points.at(-1));
  const labelY = ends.map((p) => p?.y ?? 0);
  const [a, b] = ends;
  if (a && b && a.x === b.x && Math.abs(a.y - b.y) < 15) {
    const mid = (a.y + b.y) / 2;
    const up = a.y <= b.y ? -1 : 1;
    labelY[0] = mid + up * 7.5;
    labelY[1] = mid - up * 7.5;
  }
  return (
    <svg viewBox={`0 0 ${w} ${H}`} role="img" aria-label={title}>
      <Axis w={w} />
      {labels.map((l, i) =>
        (n - 1 - i) % every === 0 ? (
          <text key={i} x={x(i)} y={H - 5} textAnchor="middle">
            {cut(l)}
          </text>
        ) : null,
      )}
      {lines.map((l, k) => (
        <g key={l.name}>
          <polyline
            fill="none"
            stroke={l.color}
            strokeWidth="2.5"
            strokeLinejoin="round"
            points={l.points.map((p) => `${p.x},${p.y}`).join(' ')}
          />
          {l.points.map((p) => (
            <circle
              key={p.x}
              cx={p.x}
              cy={p.y}
              r="4"
              fill={l.color}
              stroke="#fff"
              strokeWidth="1.5"
            />
          ))}
          {ends[k] && (
            <text x={ends[k].x + 9} y={labelY[k]! + 4}>
              {ends[k].v.toFixed(1)}
            </text>
          )}
        </g>
      ))}
    </svg>
  );
}

function BarChart({
  w,
  labels,
  series,
  title,
}: {
  w: number;
  labels: string[];
  series: Series[];
  title: string;
}) {
  const band = (w - LEFT - 4) / labels.length;
  const bw = Math.min(28, band * 0.4);
  // Values shrink a little with the bars, and go once they would run into each other.
  const numbers = bw >= 16;
  const fontSize = Math.min(13, bw * 0.58);
  return (
    <svg viewBox={`0 0 ${w} ${H}`} role="img" aria-label={title}>
      <Axis w={w} />
      {labels.map((l, i) => {
        const c = LEFT + 2 + band * (i + 0.5);
        return (
          <g key={l}>
            <text x={c} y={H - 5} textAnchor="middle">
              {l}
            </text>
            {series.map((s, k) => {
              const v = s.values[i];
              if (v == null) return null;
              const x = c + (k ? 1 : -bw - 1);
              const y = yOf(v);
              // Rounded on the data end only; a zero still shows as a hairline.
              const r = Math.min(4, yOf(0) - y);
              return (
                <g key={s.name}>
                  <path
                    fill={s.color}
                    d={`M${x},${yOf(0) + 0.5}V${y + r}q0,${-r} ${r},${-r}h${bw - 2 * r}q${r},0 ${r},${r}V${yOf(0) + 0.5}z`}
                  />
                  {numbers && (
                    <text x={x + bw / 2} y={y - 5} style={{ fontSize }} textAnchor="middle">
                      {v.toFixed(1)}
                    </text>
                  )}
                </g>
              );
            })}
          </g>
        );
      })}
    </svg>
  );
}

/* ── Panels ──────────────────────────────────────────────────────────────────────────────────── */

function Panel({
  title,
  grow,
  children,
}: {
  title: string;
  grow?: boolean;
  children: React.ReactNode;
}) {
  return (
    <section className={`nr__panel${grow ? ' nr__panel--grow' : ''}`}>
      <h2>{title}</h2>
      {children}
    </section>
  );
}

/** Other students are a rank, a grey bar and a score. Their names never reach this page at all. */
function Ranking({ rows, name }: { rows: RankRow[]; name: string }) {
  return (
    <>
      {rows.map((r, i) => (
        <div key={i} className={`nr__rank${r.me ? ' nr__rank--me' : ''}`}>
          <b>{r.rank}</b>
          <span>{r.me ? name : <u />}</span>
          <b>{r.score.toFixed(1)}</b>
        </div>
      ))}
    </>
  );
}

function Comment({ text, none }: { text: string | null | undefined; none: string }) {
  return text ? <p className="nr__comment">{text}</p> : <p className="nr__none">{none}</p>;
}

/** Drawing width inside a left-column panel, so chart text prints at its real size in both shapes. */
const chartWidth = (shape: Shape) => (shape === 'wide' ? 460 : 371);

/* ── Monthly report, by unit ─────────────────────────────────────────────────────────────────── */

export function UnitReport({
  month,
  student,
  classNames,
  remark,
  unitSections,
}: {
  month: string;
  student: { id: string; name: string };
  classNames: string[];
  remark: { id: string; comment: string | null } | null;
  unitSections: UnitSection[];
}) {
  const { t, lang } = useLang();
  const { shape, controls } = useShape();
  const w = chartWidth(shape);
  const one = unitSections.length === 1 ? unitSections[0]! : null;
  // Mid-sentence in Vietnamese, so "Nhận xét tháng 12", not "Nhận xét Tháng 12".
  const label = monthLabel(month, lang);
  const title = t('ur_title', { month: lang === 'vi' ? label.toLowerCase() : label });
  const unitList = (s: UnitSection) => s.units.map((u) => t('ur_unit', { n: u.unitNo })).join(', ');
  const comment = (
    <Panel title={t('ur_comment')} grow>
      <Comment text={remark?.comment} none={t('remark_none')} />
    </Panel>
  );
  const pair = (rows: { vocab: number | null; grammar: number | null }[]): Series[] => [
    { color: INK.vocab, name: t('us_vocab'), values: rows.map((r) => r.vocab) },
    { color: INK.grammar, name: t('us_grammar'), values: rows.map((r) => r.grammar) },
  ];

  return (
    <SlipShare
      fileName={`nhan-xet-${month}-${fileSlug(student.name)}.png`}
      studentId={student.id}
      caption={`${title} · ${student.name}`}
      remarkId={remark?.id}
      controls={controls}
    >
      <style dangerouslySetInnerHTML={{ __html: CSS }} />
      <div className={`nr nr--${shape}`}>
        <h1>{title}</h1>
        <p className="nr__who">
          {one
            ? [student.name, one.className, unitList(one)].join(' · ')
            : [student.name, ...classNames].join(' · ')}
        </p>
        {unitSections.map((s) => (
          <React.Fragment key={`${s.className}|${s.bookName}`}>
            {!one && (
              <p className="nr__section">{[s.className, s.bookName, unitList(s)].join(' · ')}</p>
            )}
            <div className="nr__grid">
              <div className="nr__col">
                {s.units.map((u) => (
                  <Panel key={u.unitNo} title={t('ur_tests', { n: u.unitNo })}>
                    <Key series={pair(u.tests)} />
                    <LineChart
                      w={w}
                      title={t('ur_line_label')}
                      labels={u.tests.map((x) => x.name)}
                      series={pair(u.tests)}
                    />
                  </Panel>
                ))}
                <Panel title={t('ur_compare')}>
                  <Key series={pair(s.bars)} />
                  <BarChart
                    w={w}
                    title={t('ur_bar_label')}
                    labels={s.bars.map((b) => `U${b.unitNo}`)}
                    series={pair(s.bars)}
                  />
                </Panel>
              </div>
              <div className="nr__col">
                {s.units.map((u) => (
                  <Panel key={u.unitNo} title={t('ur_rank', { n: u.unitNo })}>
                    <Ranking rows={u.ranking} name={student.name} />
                  </Panel>
                ))}
                {one && comment}
              </div>
            </div>
          </React.Fragment>
        ))}
        {!one && <div style={{ marginTop: 14 }}>{comment}</div>}
      </div>
    </SlipShare>
  );
}

/* ── Mock exam report ────────────────────────────────────────────────────────────────────────── */

export function MockReportView() {
  const { exam, student, className, history, ranking, comment } = useLoaderData() as MockReport;
  const { t } = useLang();
  const { shape, controls } = useShape();
  const series: Series[] = [
    { color: INK.me, name: student.name, values: history.map((p) => p.score) },
    { color: INK.others, name: t('ur_class_avg'), values: history.map((p) => p.classAverage) },
  ];
  return (
    <SlipShare
      fileName={`thi-thu-${exam.date}-${fileSlug(student.name)}.png`}
      studentId={student.id}
      caption={`${t('mr_title')} ${formatDmy(exam.date)} · ${student.name}`}
      controls={controls}
    >
      <style dangerouslySetInnerHTML={{ __html: CSS }} />
      <div className={`nr nr--${shape}`}>
        <h1>{t('mr_title')}</h1>
        <p className="nr__who">
          {[student.name, className, exam.name, t('mr_date', { date: formatDmy(exam.date) })].join(
            ' · ',
          )}
        </p>
        <div className="nr__grid">
          <div className="nr__col">
            <Panel title={t('mr_history')}>
              <Key series={series} />
              <LineChart
                w={chartWidth(shape)}
                title={t('mr_history')}
                labels={history.map((p) => formatDmy(p.date).slice(0, 5))}
                series={series}
              />
            </Panel>
          </div>
          <div className="nr__col">
            <Panel title={t('mr_rank')}>
              {ranking.length ? (
                <Ranking rows={ranking} name={student.name} />
              ) : (
                <p className="nr__none">{t('mr_no_score')}</p>
              )}
            </Panel>
            <Panel title={t('mr_comment')} grow>
              <Comment text={comment} none={t('mr_no_comment')} />
            </Panel>
          </div>
        </div>
      </div>
    </SlipShare>
  );
}
