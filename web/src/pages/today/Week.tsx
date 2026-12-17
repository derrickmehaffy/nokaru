/**
 * This week, Monday to Sunday: each day's calories as a bar against the target (no colours for
 * over or under), its protein, the gym days and the days off. Each past day opens History.
 */
import { Link } from '@tanstack/react-router';
import { formatLong, formatShort, toDate } from '../../data/dates';
import { Icon } from '../../ui/Icon';
import { group, type DailyTargets } from './logic';
import type { WeekDay } from './useToday';

const dayName = new Intl.DateTimeFormat('en-GB', { timeZone: 'UTC', weekday: 'short' });
/** Bars are scaled so the target sits at 80% of the column. */
const HEADROOM = 1.25;

function spoken(d: WeekDay, today: string): string {
  const parts = [d.date === today ? `Today, ${formatLong(d.date)}` : formatLong(d.date)];
  if (d.dayOff) parts.push('day off');
  parts.push(d.meals ? `${group(d.calories)} kcal, ${d.proteinG} g protein` : 'no meals logged');
  if (d.gym) parts.push('gym session');
  return parts.join(', ');
}

export function Week({ days, today, targets }: { days: WeekDay[]; today: string; targets: DailyTargets | null }) {
  const target = targets?.calories ?? null;
  const max = Math.max(target ?? 0, ...days.map((d) => d.calories), 1) * (target ? HEADROOM : 1.05);
  const gymCount = days.filter((d) => d.gym).length;
  return (
    <section className="card td-week" aria-labelledby="td-week-h">
      <div className="card-head">
        <h2 id="td-week-h">This week</h2>
        <span className="t-caption muted">
          {formatShort(days[0].date)} – {formatShort(days[6].date)} · {gymCount} {gymCount === 1 ? 'gym day' : 'gym days'}
        </span>
      </div>
      <ol className="td-days">
        {days.map((d) => {
          const inner = (
            <>
              <span className="td-day-name" aria-hidden="true">
                {dayName.format(toDate(d.date))} <span className="num">{toDate(d.date).getUTCDate()}</span>
              </span>
              <span className="td-day-col" aria-hidden="true">
                {target ? <span className="td-day-target" style={{ bottom: `${(target / max) * 100}%` }} /> : null}
                {!d.future && d.calories > 0 ? <span className={`td-day-bar${d.dayOff ? ' is-off' : ''}`} style={{ height: `${Math.min(100, (d.calories / max) * 100)}%` }} /> : null}
              </span>
              <span className="td-day-kcal num" aria-hidden="true">
                {d.future ? '' : d.meals ? group(d.calories) : '—'}
              </span>
              <span className="td-day-protein num" aria-hidden="true">
                {!d.future && d.meals ? `${d.proteinG} g` : ''}
              </span>
              <span className="td-day-marks" aria-hidden="true">
                {d.gym ? (
                  <span className="td-mark td-mark-gym">
                    <Icon name="gym" size={14} /> Gym
                  </span>
                ) : null}
                {d.dayOff ? <span className="td-mark">Off</span> : null}
              </span>
            </>
          );
          return (
            <li key={d.date} className={`td-day${d.date === today ? ' is-today' : ''}${d.future ? ' is-future' : ''}`}>
              {d.future ? (
                <div className="td-day-in">
                  {inner}
                  <span className="sr-only">{formatLong(d.date)}, still to come</span>
                </div>
              ) : (
                <Link to="/history/$date" params={{ date: d.date }} className="td-day-in" aria-current={d.date === today ? 'date' : undefined}>
                  {inner}
                  <span className="sr-only">{spoken(d, today)}</span>
                </Link>
              )}
            </li>
          );
        })}
      </ol>
      <div className="legend">
        <span>
          <i style={{ background: 'var(--accent)' }} />
          Calories
        </span>
        {target ? (
          <span>
            <i className="td-legend-target" />
            Target {group(target)}
          </span>
        ) : null}
        <span>
          <i style={{ background: 'var(--protein)' }} />
          Protein
        </span>
      </div>
    </section>
  );
}
