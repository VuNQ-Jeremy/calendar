import React from 'react';
import { useLoaderData } from 'react-router';
import { useLang } from '../lib/i18n.jsx';
import { colorOf } from '../lib/core.js';
import { monthLabel } from '../../shared/logic/month.js';
import {
  ATTENDANCE_META,
  ATTENDANCE_STATUSES,
  BEHAVIOR_META,
  scoreColorId,
} from '../../shared/logic/assess.js';
import type { BehaviorTypeId } from '../../shared/logic/assess.js';
import { fileSlug, SlipShare } from './slip-share.jsx';
import { UnitReport } from './unit-report.jsx';
import type { UnitSection } from '../../shared/logic/unit-report.js';

/**
 * Monthly report slip (phiếu nhận xét) — the parent-facing face of the assessments module.
 *
 * Same two constraints as the fee slip, for the same reason (it is rasterized by html-to-image and
 * pasted into Zalo): everything local — system fonts only, no remote images, decoration is inline
 * SVG — and a fixed 640px width, so the exported PNG does not change size with the window.
 *
 * Unlike the fee slip there is no theme picker. One report layout is enough; the fee slip has three
 * because it replaced a paper pad teachers already had opinions about.
 */

type ReportLoaderData = {
  month: string;
  student: { id: string; name: string };
  classNames: string[];
  remark: {
    id: string;
    /** remark_criteria id -> 1-5 rating. */
    ratings: Record<string, number>;
    comment: string | null;
  } | null;
  /** Active criteria in sort order — the rating rows the slip prints. */
  criteria: { id: string; name: string }[];
  stats: {
    average: number | null;
    testCount: number;
    incidents: Record<string, number>;
    praiseCount: number;
  };
  teacher: string | null;
  scoreLines: {
    className: string | null;
    subjectName: string | null;
    average: number;
    count: number;
  }[];
  attendance: {
    classId: string;
    className: string;
    counts: Record<string, number>;
    total: number;
  }[];
  homework: {
    id: string;
    topicName: string;
    className: string;
    deadline: string;
    requiredCount: number;
    done: number;
    completed: boolean;
  }[];
  /** The month's vocabulary garden, or null when there was no activity worth printing. */
  garden: {
    activeDays: number;
    playDays: number;
    stagesGained: number;
    fruits: number;
    /** 0 unless the reported month is still running. */
    streak: number;
  } | null;
  /** Túi mù (check-in) month tally, or null while the admin toggle is off. */
  tuiMu: { bags: number; misses: number } | null;
  /** Nhiệm vụ, or null when the student is in no Practice-enabled class. */
  practice: {
    summary: {
      doneTasks: number;
      totalTasks: number;
      excusedUsed: number;
      excusedQuota: number;
      unexcused: number;
      level: number;
      pendingMultiplier: number;
      pendingForDate: string | null;
    };
    feedback: { date: string; title: string; feedback: string }[];
  } | null;
  /** Scores by unit; non-empty prints the layout by unit instead of this one. */
  unitSections: UnitSection[];
};

const SLIP_CSS = `
.rslip {
  --frame: #BFD9C4;
  --frame-soft: #E8F2E9;
  --accent: #4B8B5B;
  --ink: #3B3226;
  --muted: #7A6A55;
  width: 640px;
  box-sizing: border-box;
  background: #fff;
  color: var(--ink);
  font-family: 'Segoe UI', system-ui, -apple-system, sans-serif;
  font-size: 15px;
  line-height: 1.5;
  padding: 14px;
}
/* Nested boxes rather than a border image, so the frame survives rasterization. */
.rslip__frame {
  border: 10px solid var(--frame);
  border-radius: 18px;
  padding: 20px 24px 16px;
  position: relative;
  overflow: hidden;
}
.rslip__blob { position: absolute; background: var(--frame-soft); border-radius: 50%; z-index: 0; }
.rslip__blob--tl { width: 120px; height: 120px; top: -46px; left: -40px; }
.rslip__blob--br { width: 150px; height: 150px; bottom: -60px; right: -50px; }
.rslip__body { position: relative; z-index: 1; }
.rslip__head { text-align: center; margin-bottom: 14px; }
.rslip__title {
  margin: 0;
  color: var(--accent);
  font-size: 24px;
  font-weight: 800;
  letter-spacing: 0.04em;
}
.rslip__month { margin: 2px 0 0; font-size: 14px; color: var(--muted); }
.rslip__field { display: flex; align-items: baseline; gap: 6px; margin: 0 0 9px; }
.rslip__label { font-weight: 700; white-space: nowrap; }
/* The written-on line of a paper form: a dotted rule that fills the row. */
.rslip__value {
  flex: 1;
  min-width: 0;
  border-bottom: 1.5px dotted #A9C3AF;
  padding: 0 2px 2px;
  word-break: break-word;
}
.rslip__stats {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  margin: 14px 0 0;
  border-top: 2px dashed var(--frame);
  padding-top: 12px;
}
.rslip__stat {
  border-radius: 10px;
  padding: 6px 12px;
  background: var(--frame-soft);
  font-size: 14px;
}
.rslip__stat b { font-size: 17px; }
.rslip__stat--garden { background: #E4F1E7; color: #2F5C3A; }
.rslip__section-title {
  margin: 16px 0 8px;
  font-size: 13px;
  font-weight: 800;
  letter-spacing: 0.08em;
  text-transform: uppercase;
  color: var(--muted);
}
.rslip__rating { display: flex; align-items: center; gap: 10px; margin: 0 0 7px; }
.rslip__rating-label { flex: 1; min-width: 0; }
.rslip__stars { display: flex; gap: 3px; flex: none; }
.rslip__comment {
  margin: 0;
  min-height: 66px;
  border: 1.5px dotted #A9C3AF;
  border-radius: 10px;
  padding: 9px 12px;
  white-space: pre-wrap;
  word-break: break-word;
}
.rslip__comment--empty { color: var(--muted); font-style: italic; }
.rslip__foot {
  display: flex;
  align-items: flex-end;
  justify-content: flex-end;
  margin-top: 18px;
}
.rslip__sign { text-align: center; min-width: 210px; }
.rslip__sign-role { font-weight: 700; font-size: 14px; }
.rslip__sign-hint { font-size: 12.5px; color: var(--muted); font-style: italic; }
.rslip__sign-rule { margin-top: 42px; border-bottom: 1.5px dotted #A9C3AF; }
.rslip__table { width: 100%; border-collapse: collapse; font-size: 14px; }
.rslip__table td, .rslip__table th { padding: 4px 6px; border-bottom: 1px dotted #A9C3AF; }
.rslip__table-h { font-size: 12px; color: var(--muted); font-weight: 700; text-align: center; white-space: nowrap; }
.rslip__table-name { text-align: left; font-weight: 600; }
.rslip__table-sub { color: var(--muted); font-weight: 400; font-size: 13px; }
.rslip__table-avg { text-align: center; font-size: 15px; }
.rslip__table-n { text-align: center; color: var(--muted); }
.rslip__hw { display: flex; justify-content: space-between; align-items: baseline; gap: 10px; padding: 3px 2px 4px; border-bottom: 1px dotted #A9C3AF; font-size: 14px; }
.rslip__hw-name { min-width: 0; word-break: break-word; }
.rslip__hw-count { font-weight: 700; color: #B3261E; white-space: nowrap; }
.rslip__hw-count--done { color: #2F5C3A; }
.rslip__hw-summary { font-weight: 400; text-transform: none; letter-spacing: 0; }
.rslip__sign-name { font-weight: 700; font-size: 15px; margin-top: 2px; }
`;

/** The garden mark on the practice tile. Inline, like every other glyph on the slip. */
function Sprout() {
  return (
    <svg
      width="15"
      height="15"
      viewBox="0 0 24 24"
      aria-hidden="true"
      style={{ verticalAlign: '-2px', marginRight: 4 }}
    >
      <path d="M12 21v-7" stroke="#4B8B5B" strokeWidth="2" strokeLinecap="round" fill="none" />
      <path
        d="M12 14C12 10.5 9.5 8 6 8c0 3.5 2.5 6 6 6Zm0 0c0-3.5 2.5-6 6-6 0 3.5-2.5 6-6 6Z"
        fill="#7FB98A"
        stroke="#4B8B5B"
        strokeWidth="1.3"
        strokeLinejoin="round"
      />
    </svg>
  );
}

/** Five stars, `value` of them filled. Inline SVG so nothing is fetched during rasterization. */
function Stars({ value }: { value: number }) {
  return (
    <span className="rslip__stars" aria-label={`${value}/5`}>
      {[1, 2, 3, 4, 5].map((i) => (
        <svg key={i} width="19" height="19" viewBox="0 0 24 24" aria-hidden="true">
          <path
            d="M12 2.6l2.9 5.9 6.5.95-4.7 4.58 1.11 6.47L12 17.45 6.19 20.5l1.11-6.47L2.6 9.45l6.5-.95L12 2.6Z"
            fill={i <= value ? '#F5A524' : '#EFEAE0'}
            stroke={i <= value ? '#D98A0B' : '#D9D2C4'}
            strokeWidth="1.4"
            strokeLinejoin="round"
          />
        </svg>
      ))}
    </span>
  );
}

/** The monthly report: by unit when the month has unit scores, otherwise the original slip. */
export function ReportSlipView() {
  const data = useLoaderData() as ReportLoaderData;
  return data.unitSections.length ? <UnitReport {...data} /> : <ClassicSlip data={data} />;
}

function ClassicSlip({ data }: { data: ReportLoaderData }) {
  const {
    month,
    student,
    classNames,
    remark,
    criteria,
    stats,
    scoreLines,
    attendance,
    homework,
    garden,
    tuiMu,
    practice,
    teacher,
  } = data;
  const { t, lang } = useLang();
  const avgColor = stats.average == null ? null : colorOf(scoreColorId(stats.average));

  return (
    <SlipShare
      fileName={`nhan-xet-${month}-${fileSlug(student.name)}.png`}
      studentId={student.id}
      caption={`${t('rslip_title')} ${month} · ${student.name}`}
      remarkId={remark?.id}
    >
      <style dangerouslySetInnerHTML={{ __html: SLIP_CSS }} />
      <div className="rslip">
        <div className="rslip__frame">
          <span className="rslip__blob rslip__blob--tl" aria-hidden="true" />
          <span className="rslip__blob rslip__blob--br" aria-hidden="true" />

          <div className="rslip__body">
            <div className="rslip__head">
              <h1 className="rslip__title">{t('rslip_title')}</h1>
              <p className="rslip__month">{monthLabel(month, lang)}</p>
            </div>

            <p className="rslip__field">
              <span className="rslip__label">{t('rslip_student')}:</span>
              <span className="rslip__value">{student.name}</span>
            </p>
            <p className="rslip__field">
              <span className="rslip__label">{t('rslip_class')}:</span>
              <span className="rslip__value">{classNames.join(' · ') || '—'}</span>
            </p>

            <div className="rslip__stats">
              <span
                className="rslip__stat"
                style={avgColor ? { background: avgColor.soft, color: avgColor.ink } : undefined}
              >
                {t('assess_avg')}: <b>{stats.average ?? '—'}</b>
              </span>
              <span className="rslip__stat">
                {t('remark_stat_tests')}: <b>{stats.testCount}</b>
              </span>
              {Object.entries(stats.incidents).map(([ty, n]) => (
                <span key={ty} className="rslip__stat">
                  {t(BEHAVIOR_META[ty as BehaviorTypeId].tk)}: <b>{n}</b>
                </span>
              ))}
              {stats.praiseCount > 0 && (
                <span className="rslip__stat">
                  {t('bh_praise')}: <b>{stats.praiseCount}</b>
                </span>
              )}
              {/* Garden tiles carry their own green so the practice numbers read as the good news
                    they are, next to the neutral academic ones. */}
              {garden && (
                <>
                  <span className="rslip__stat rslip__stat--garden">
                    <Sprout />
                    {t('rslip_garden_days')}: <b>{garden.activeDays}</b>
                  </span>
                  <span className="rslip__stat rslip__stat--garden">
                    {t('remark_garden_plays')}: <b>{garden.playDays}</b>
                  </span>
                  {garden.stagesGained > 0 && (
                    <span className="rslip__stat rslip__stat--garden">
                      {t('remark_garden_stages')}: <b>{garden.stagesGained}</b>
                    </span>
                  )}
                  {garden.fruits > 0 && (
                    <span className="rslip__stat rslip__stat--garden">
                      {t('rslip_garden_fruit')}: <b>{garden.fruits}</b>
                    </span>
                  )}
                  {garden.streak > 1 && (
                    <span className="rslip__stat rslip__stat--garden">
                      {t('garden_streak', { n: garden.streak })}
                    </span>
                  )}
                </>
              )}
              {tuiMu && (tuiMu.bags > 0 || tuiMu.misses > 0) && (
                <span className="rslip__stat rslip__stat--garden">
                  🎁 {t('rep_tm_line', { bags: tuiMu.bags, misses: tuiMu.misses })}
                </span>
              )}
            </div>

            {scoreLines.length > 0 && (
              <>
                <p className="rslip__section-title">{t('rslip_scores_by_class')}</p>
                <table className="rslip__table">
                  <tbody>
                    {scoreLines.map((l, i) => {
                      const c = colorOf(scoreColorId(l.average));
                      return (
                        <tr key={i}>
                          <td className="rslip__table-name">
                            {l.className ?? t('assess_no_class')}
                            {l.subjectName && (
                              <span className="rslip__table-sub"> · {l.subjectName}</span>
                            )}
                          </td>
                          <td className="rslip__table-avg">
                            <b style={{ color: c.ink }}>{l.average}</b>
                          </td>
                          <td className="rslip__table-n">
                            {l.count === 1
                              ? t('rslip_score_count_one')
                              : t('rslip_score_count', { n: l.count })}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </>
            )}

            {attendance.length > 0 && (
              <>
                <p className="rslip__section-title">{t('rslip_attendance')}</p>
                <table className="rslip__table">
                  <thead>
                    <tr>
                      <th />
                      {ATTENDANCE_STATUSES.map((s) => (
                        <th key={s} className="rslip__table-h">
                          {t(ATTENDANCE_META[s].tk)}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {attendance.map((a) => (
                      <tr key={a.classId}>
                        <td className="rslip__table-name">{a.className}</td>
                        {ATTENDANCE_STATUSES.map((s) => (
                          <td key={s} className="rslip__table-n">
                            {a.counts[s] ?? 0}
                          </td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </>
            )}

            <p className="rslip__section-title">{t('remark_title')}</p>
            {criteria.map((c) => (
              <div key={c.id} className="rslip__rating">
                <span className="rslip__rating-label">{c.name}</span>
                <Stars value={remark?.ratings[c.id] ?? 0} />
              </div>
            ))}

            <p className="rslip__section-title">{t('remark_comment')}</p>
            <p className={`rslip__comment${remark?.comment ? '' : ' rslip__comment--empty'}`}>
              {remark?.comment || t('remark_none')}
            </p>

            {homework.length > 0 && (
              <>
                <p className="rslip__section-title">
                  {t('rslip_homework')}
                  {' — '}
                  <span className="rslip__hw-summary">
                    {t('rslip_homework_done', {
                      done: homework.filter((h) => h.completed).length,
                      total: homework.length,
                    })}
                  </span>
                </p>
                {homework.map((h) => (
                  <div key={h.id} className="rslip__hw">
                    <span className="rslip__hw-name">
                      {h.topicName} · {h.className}
                    </span>
                    <span
                      className={`rslip__hw-count${h.completed ? ' rslip__hw-count--done' : ''}`}
                    >
                      {h.done}/{h.requiredCount} {h.completed ? '✓' : ''}
                    </span>
                  </div>
                ))}
              </>
            )}

            {practice && practice.summary.totalTasks > 0 && (
              <>
                <p className="rslip__section-title">
                  {t('pr_slip_title')}
                  {' — '}
                  <span className="rslip__hw-summary">
                    {t('pr_slip_done', {
                      done: practice.summary.doneTasks,
                      total: practice.summary.totalTasks,
                    })}
                  </span>
                </p>
                <div className="rslip__hw">
                  <span className="rslip__hw-name">
                    {t('pr_slip_misses', {
                      excused: practice.summary.excusedUsed,
                      unexcused: practice.summary.unexcused,
                    })}
                  </span>
                  {practice.summary.level > 0 && (
                    <span className="rslip__hw-count">
                      {t('pr_slip_warning', { n: practice.summary.level })}
                    </span>
                  )}
                </div>
                {practice.feedback.map((f) => (
                  <div key={`${f.date}-${f.title}`} className="rslip__hw">
                    <span className="rslip__hw-name">
                      {f.date.slice(8, 10)}/{f.date.slice(5, 7)} · {f.title}
                    </span>
                    <span className="rslip__hw-count">{f.feedback}</span>
                  </div>
                ))}
              </>
            )}

            <div className="rslip__foot">
              <div className="rslip__sign">
                <div className="rslip__sign-role">{t('rslip_teacher_sign')}</div>
                {teacher && <div className="rslip__sign-name">{teacher}</div>}
                <div className="rslip__sign-hint">{t('rslip_signature')}</div>
                <div className="rslip__sign-rule" />
              </div>
            </div>
          </div>
        </div>
      </div>
    </SlipShare>
  );
}
