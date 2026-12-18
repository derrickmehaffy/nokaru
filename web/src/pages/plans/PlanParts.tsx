/**
 * Read-only pieces of a plan, used by the full view, the template preview and the editor's preview:
 * the week strip (sets per week), the week-by-week grid (desktop), the collapsible weeks (phone) and
 * each day's lifts in full.
 */
import { Fragment } from 'react';
import { setsInWeek, type PlanDay } from '../../data/plans/contract';
import {
  areaText,
  dayTotals,
  liftName,
  plural,
  PROGRESSION_LABEL,
  repsText,
  restText,
  setsText,
  startWeightText,
  WEEKDAYS,
  WEEKDAYS_SHORT,
  weekTotals,
  type PlanShape,
} from './planHelpers';
import './plans.css';

/** Total sets in each week as a row of bars, with a text alternative. Lighter weeks are hatched. */
export function WeekStrip({ plan, compact }: { plan: PlanShape; compact?: boolean }) {
  const totals = weekTotals(plan);
  const max = Math.max(1, ...totals.map((t) => t.required + t.optional));
  const label = `Sets per week: ${totals.map((t) => `week ${t.week} ${t.required}${t.optional ? ` plus ${t.optional} optional` : ''}${t.lighter ? ', lighter' : ''}`).join('; ')}.`;
  return (
    <figure className={`pl-strip${compact ? ' compact' : ''}`}>
      <div className="pl-strip-bars" role="img" aria-label={label}>
        {totals.map((t) => (
          <div key={t.week} className={`pl-strip-col${t.lighter ? ' lighter' : ''}`}>
            <div className="pl-strip-stack" style={{ height: `${((t.required + t.optional) / max) * 100}%` }}>
              {t.optional ? <span className="opt" style={{ flex: t.optional }} /> : null}
              <span className="req" style={{ flex: t.required }} />
            </div>
            {compact ? null : <span className="pl-strip-n num">{t.required}</span>}
          </div>
        ))}
      </div>
      <div className="pl-strip-axis" aria-hidden="true">
        {totals.map((t) => (
          <span key={t.week} className="num">
            {totals.length > 12 && t.week % 2 === 0 && t.week !== totals.length ? '' : t.week}
          </span>
        ))}
      </div>
      {compact ? null : (
        <figcaption className="legend">
          <span>
            <i style={{ background: 'var(--accent)' }} />
            Sets
          </span>
          <span>
            <i style={{ background: 'var(--accent-soft)' }} />
            Optional sets
          </span>
          {plan.lighterWeeks.length ? (
            <span>
              <i className="hatch" />
              Lighter week
            </span>
          ) : null}
        </figcaption>
      )}
    </figure>
  );
}

const cell = (r: number, o: number) => (
  <>
    <span className="num">{r}</span>
    {o ? <span className="pl-opt num">+{o}</span> : null}
  </>
);

/** Desktop: every lift of every day against every week, with each week's set count. */
export function WeekGrid({ plan }: { plan: PlanShape }) {
  const weeks = Array.from({ length: plan.weeks }, (_, i) => i + 1);
  const totals = weekTotals(plan);
  return (
    <div className="table-wrap pl-grid-wrap" tabIndex={0} role="region" aria-label="Sets for every lift, week by week">
      <table className="data pl-grid">
        <caption className="sr-only">Sets for every lift in each week. A plus sign marks optional sets.</caption>
        <thead>
          <tr>
            <th scope="col" className="pl-grid-lift">
              Lift
            </th>
            {weeks.map((w) => (
              <th key={w} scope="col" className={`r${plan.lighterWeeks.includes(w) ? ' lighter' : ''}`}>
                <span className="sr-only">Week </span>
                {w}
                {plan.lighterWeeks.includes(w) ? <span className="pl-grid-tag">lighter</span> : null}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {plan.days.map((d, di) => (
            <Fragment key={d.key}>
              <tr className="pl-grid-day">
                <th scope="colgroup" colSpan={weeks.length + 1}>
                  {d.name}
                  {plan.weekdays ? <span className="muted"> · {WEEKDAYS[plan.weekdays[di]]}</span> : null}
                </th>
              </tr>
              {d.lifts.map((l) => (
                <tr key={l.key}>
                  <th scope="row" className="pl-grid-lift">
                    {liftName(l.exerciseId)}
                  </th>
                  {weeks.map((w) => {
                    const s = setsInWeek(plan, l, w);
                    const changed = s.requiredSets !== l.sets || s.optionalSets !== l.optionalSets;
                    return (
                      <td key={w} className={`r${plan.lighterWeeks.includes(w) ? ' lighter' : ''}${changed ? ' changed' : ''}`}>
                        {cell(s.requiredSets, s.optionalSets)}
                      </td>
                    );
                  })}
                </tr>
              ))}
            </Fragment>
          ))}
        </tbody>
        <tfoot>
          <tr>
            <th scope="row" className="pl-grid-lift">
              Sets in the week
            </th>
            {totals.map((t) => (
              <td key={t.week} className={`r${t.lighter ? ' lighter' : ''}`}>
                {cell(t.required, t.optional)}
              </td>
            ))}
          </tr>
        </tfoot>
      </table>
    </div>
  );
}

/** Phone: one collapsible section per week, each day's lifts with that week's sets. */
export function WeekList({ plan }: { plan: PlanShape }) {
  const totals = weekTotals(plan);
  return (
    <div className="pl-weeks">
      {totals.map((t) => (
        <details key={t.week} className="pl-week" open={t.week === 1}>
          <summary>
            <span className="pl-week-title">Week {t.week}</span>
            <span className="muted">
              {setsText(t.required, t.optional)}
              {t.lighter ? ' · lighter' : ''}
            </span>
          </summary>
          {plan.days.map((d, di) => {
            const dt = dayTotals(plan, d, t.week);
            return (
              <section key={d.key} className="pl-week-day" aria-label={`Week ${t.week}, ${d.name}`}>
                <h3 className="pl-week-dayname">
                  {d.name}
                  <span className="muted">
                    {plan.weekdays ? ` · ${WEEKDAYS_SHORT[plan.weekdays[di]]}` : ''} · {setsText(dt.required, dt.optional)}
                  </span>
                </h3>
                <ul className="list">
                  {d.lifts.map((l) => {
                    const s = setsInWeek(plan, l, t.week);
                    return (
                      <li key={l.key}>
                        <span className="main-col">{liftName(l.exerciseId)}</span>
                        <span className="figure">
                          {setsText(s.requiredSets, s.optionalSets)} × {repsText(l)}
                        </span>
                      </li>
                    );
                  })}
                </ul>
              </section>
            );
          })}
        </details>
      ))}
    </div>
  );
}

/** One day's lifts in full: sets as written, reps, rest, warm-up, progression, start weight, note. */
export function DayDetail({ day, weekday, headingLevel = 3 }: { day: PlanDay; weekday: number | null; headingLevel?: 3 | 4 }) {
  const H = headingLevel === 3 ? 'h3' : 'h4';
  return (
    <section className="pl-day" aria-label={day.name}>
      <header className="pl-day-head">
        <H className="t-title">{day.name}</H>
        <span className="muted t-label">
          {weekday !== null ? `${WEEKDAYS[weekday]} · ` : ''}
          {plural(day.lifts.length, 'lift')}
          {day.warmupMin ? ` · ${day.warmupMin} min warm-up cardio` : ''}
          {day.finisherMin ? ` · ${day.finisherMin} min finisher` : ''}
        </span>
      </header>
      <ol className="pl-day-lifts">
        {day.lifts.map((l, i) => {
          const sw = startWeightText(l);
          return (
            <li key={l.key}>
              <span className="pl-idx num" aria-hidden="true">
                {i + 1}
              </span>
              <div className="pl-day-lift">
                <div className="pl-day-lift-top">
                  <span className="title">{liftName(l.exerciseId)}</span>
                  <span className="muted t-label">{areaText(l.exerciseId)}</span>
                </div>
                <dl className="pl-facts">
                  <div>
                    <dt>Sets</dt>
                    <dd className="num">
                      {l.sets}
                      {l.optionalSets ? <span className="pl-opt"> +{l.optionalSets} optional</span> : null}
                    </dd>
                  </div>
                  <div>
                    <dt>Reps</dt>
                    <dd className="num">{repsText(l)}</dd>
                  </div>
                  <div>
                    <dt>Rest</dt>
                    <dd className="num">{restText(l.restSec)}</dd>
                  </div>
                  <div>
                    <dt>Warm-up set</dt>
                    <dd>{l.warmup ? 'Yes' : 'No'}</dd>
                  </div>
                  <div>
                    <dt>Progression</dt>
                    <dd>{PROGRESSION_LABEL[l.progression]}</dd>
                  </div>
                  <div>
                    <dt>Start weight</dt>
                    <dd>{sw ?? <span className="muted">Not set</span>}</dd>
                  </div>
                </dl>
                {l.note ? <p className="pl-note">{l.note}</p> : null}
              </div>
            </li>
          );
        })}
      </ol>
    </section>
  );
}
