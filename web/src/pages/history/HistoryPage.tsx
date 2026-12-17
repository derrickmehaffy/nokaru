import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate, useSearch } from '@tanstack/react-router';
import { createColumnHelper, createSortedRowModel, rowSortingFeature, sortFns, tableFeatures, useTable } from '@tanstack/react-table';
import { useWindowVirtualizer } from '@tanstack/react-virtual';
import { addDays, formatMedium, formatMonth, relativeDay, toDate, weekStart, weekday } from '../../data/dates';
import { Icon } from '../../ui/Icon';
import { Card, PageHead, Seg, Stat, fmt1, fmtInt } from '../../ui/parts';
import { ACTIVITY_NAME, allDates, bodyWeight, emptyDay, kcalVsTarget, mean, minutesBetween, waterAmount, waterUnit, weekStats, weightUnit, type DayFacts, type Units } from './model';
import { useDays, useMedia } from './useDays';
import './history.css';

export interface HistorySearch {
  view?: 'calendar';
  show?: 'logged' | 'gym' | 'off';
  month?: string;
}

/** One row of the list: a day's figures, undefined where nothing was recorded. */
interface HRow {
  date: string;
  calories: number | undefined;
  proteinG: number | undefined;
  waterMl: number | undefined;
  steps: number | undefined;
  weightKg: number | undefined;
  workout: string;
  workouts: number;
  dayOff: boolean;
  kcalPending: boolean;
  meals: number;
}

/** "Gym 62 min", "Walk 30 min", joined. */
export function workoutSummary(d: DayFacts): string {
  const parts = [
    ...d.gym.map((s) => {
      const walk = (s.sets ?? []).length === 0;
      const m = minutesBetween(s.startedAt, s.endedAt);
      return `${walk ? 'Incline walk' : 'Gym'}${m ? ` ${m} min` : ''}`;
    }),
    ...d.activities.map((a) => `${ACTIVITY_NAME[a.type]} ${Math.max(1, Math.round(a.movingSeconds / 60))} min`),
  ];
  return parts.join(', ');
}

const toRow = (d: DayFacts): HRow => ({
  date: d.date,
  calories: d.calories,
  proteinG: d.proteinG,
  waterMl: d.waterMl,
  steps: d.steps,
  weightKg: d.weightKg,
  workout: workoutSummary(d),
  workouts: d.gym.length + d.activities.length,
  dayOff: d.dayOff != null,
  kcalPending: d.kcalPending,
  meals: d.meals.length,
});

const FILTERS = [
  { value: 'all', label: 'All days' },
  { value: 'logged', label: 'Logged' },
  { value: 'gym', label: 'Workout days' },
  { value: 'off', label: 'Days off' },
] as const;
type Filter = (typeof FILTERS)[number]['value'];

export function HistoryPage() {
  const search = useSearch({ from: '/history' });
  const navigate = useNavigate({ from: '/history' });
  const { today, profile, days, targets, units } = useDays();
  const view = search.view ?? 'list';
  const show: Filter = search.show ?? 'all';

  const all = useMemo(() => allDates(days, today, profile?.startDate).map((d) => toRow(days.get(d) ?? emptyDay(d))), [days, today, profile?.startDate]);
  const rows = useMemo(
    () => all.filter((r) => (show === 'all' ? true : show === 'gym' ? r.workouts > 0 : show === 'off' ? r.dayOff : r.meals > 0 || r.dayOff || r.workouts > 0)),
    [all, show],
  );

  return (
    <>
      <PageHead
        title="History"
        sub={`${fmtInt(all.length)} days, from ${formatMedium(all[all.length - 1]?.date ?? today)}`}
        actions={
          <Seg
            label="View"
            options={[
              { value: 'list', label: 'List' },
              { value: 'calendar', label: 'Calendar' },
            ]}
            value={view}
            onChange={(v) => void navigate({ search: (s: HistorySearch) => ({ ...s, view: v === 'calendar' ? 'calendar' : undefined }) })}
          />
        }
      />
      <div className="split">
        <div className="hist-main">
          {view === 'calendar' ? (
            <MonthView month={search.month ?? today.slice(0, 7)} today={today} days={days} units={units} />
          ) : (
            <>
              <div className="hist-filters">
                <Seg label="Show" options={[...FILTERS]} value={show} onChange={(v) => void navigate({ search: (s: HistorySearch) => ({ ...s, show: v === 'all' ? undefined : v }) })} />
                <span className="muted t-label" aria-live="polite">
                  {rows.length === all.length ? `${fmtInt(rows.length)} days` : `${fmtInt(rows.length)} of ${fmtInt(all.length)} days`}
                </span>
              </div>
              {rows.length === 0 ? <p className="empty">No days match this filter yet.</p> : <DayList rows={rows} today={today} units={units} target={targets?.calories ?? null} />}
            </>
          )}
        </div>
        <aside className="sticky hist-aside" aria-label="Summary">
          <WeekSummary days={days} today={today} units={units} proteinTarget={targets?.proteinG ?? null} />
        </aside>
      </div>
    </>
  );
}

/* ---------- the list: a sortable, virtualized table on wide screens, rows on a phone ---------- */

const features = tableFeatures({ rowSortingFeature, sortedRowModel: createSortedRowModel(), sortFns });
const helper = createColumnHelper<typeof features, HRow>();

function useColumns(units: Units, today: string) {
  return useMemo(
    () =>
      helper.columns([
        helper.accessor('date', {
          header: 'Date',
          sortDescFirst: true,
          cell: (c) => (
            <Link to="/history/$date" params={{ date: c.getValue() }} className="hist-date">
              {relativeDay(c.getValue(), today)}
            </Link>
          ),
        }),
        helper.accessor('calories', {
          header: 'Calories',
          sortUndefined: 'last',
          sortDescFirst: true,
          cell: (c) => {
            const v = c.getValue();
            const r = c.row.original;
            if (v == null) return <span className="muted">–</span>;
            return (
              <span>
                <span className="num">{fmtInt(v)}</span>
                {r.kcalPending ? <span className="muted cell-note"> + estimating</span> : null}
              </span>
            );
          },
        }),
        helper.accessor('proteinG', { header: 'Protein', sortUndefined: 'last', sortDescFirst: true, cell: (c) => numCell(c.getValue(), (v) => `${Math.round(v)} g`) }),
        helper.accessor('waterMl', { header: 'Water', sortUndefined: 'last', sortDescFirst: true, cell: (c) => numCell(c.getValue(), (v) => `${fmtInt(waterAmount(v, units))} ${waterUnit(units)}`) }),
        helper.accessor('steps', { header: 'Steps', sortUndefined: 'last', sortDescFirst: true, cell: (c) => numCell(c.getValue(), fmtInt) }),
        helper.accessor('weightKg', { header: 'Weight', sortUndefined: 'last', sortDescFirst: true, cell: (c) => numCell(c.getValue(), (v) => `${fmt1(bodyWeight(v, units))} ${weightUnit(units)}`) }),
        helper.accessor('workout', { header: 'Workout', enableSorting: false, cell: (c) => (c.getValue() ? <span className="chip">{c.getValue()}</span> : null) }),
        helper.accessor('dayOff', { header: 'Off', enableSorting: false, cell: (c) => (c.getValue() ? <span className="chip">Day off</span> : null) }),
      ]),
    [units, today],
  );
}

const numCell = (v: number | undefined, f: (n: number) => string) => (v == null ? <span className="muted">–</span> : <span className="num">{f(v)}</span>);

const RIGHT = new Set(['calories', 'proteinG', 'waterMl', 'steps', 'weightKg']);

function DayList({ rows, today, units, target }: { rows: HRow[]; today: string; units: Units; target: number | null }) {
  const wide = useMedia('(min-width: 760px)');
  const columns = useColumns(units, today);
  const table = useTable({ features, columns, data: rows, initialState: { sorting: [{ id: 'date', desc: true }] } });
  const sorted = table.getRowModel().rows;
  const ref = useRef<HTMLDivElement>(null);
  const [offset, setOffset] = useState(0);
  useLayoutEffect(() => {
    const el = ref.current;
    if (el) setOffset(el.getBoundingClientRect().top + window.scrollY);
  }, [wide]);
  const v = useWindowVirtualizer({ count: sorted.length, estimateSize: () => (wide ? 61 : 76), overscan: 12, scrollMargin: offset });
  const items = v.getVirtualItems();
  const before = items.length ? items[0].start - offset : 0;
  const after = items.length ? v.getTotalSize() - items[items.length - 1].end : 0;
  const navigate = useNavigate();

  if (!wide) {
    return (
      <div ref={ref}>
        <ul className="list hist-rows" style={{ paddingTop: before, paddingBottom: after }}>
          {items.map((it) => {
            const r = sorted[it.index].original;
            return (
              <li key={r.date} data-index={it.index} ref={v.measureElement}>
                <PhoneRow r={r} today={today} units={units} target={target} />
              </li>
            );
          })}
        </ul>
      </div>
    );
  }

  return (
    <div className="card hist-table-card" ref={ref}>
      <table className="data middle hist-table">
        <caption className="sr-only">Every day, {fmtInt(sorted.length)} rows. Sort by a column with its header button.</caption>
        <thead>
          {table.getHeaderGroups().map((hg) => (
            <tr key={hg.id}>
              {hg.headers.map((h) => {
                const s = h.column.getIsSorted();
                const can = h.column.getCanSort();
                return (
                  <th key={h.id} className={RIGHT.has(h.column.id) ? 'r' : undefined} aria-sort={s === 'asc' ? 'ascending' : s === 'desc' ? 'descending' : can ? 'none' : undefined} scope="col">
                    {can ? (
                      <button type="button" className="sort-btn" onClick={h.column.getToggleSortingHandler()}>
                        <table.FlexRender header={h} />
                        <span aria-hidden="true" className="sort-mark">
                          {s === 'asc' ? '↑' : s === 'desc' ? '↓' : ''}
                        </span>
                      </button>
                    ) : (
                      <table.FlexRender header={h} />
                    )}
                  </th>
                );
              })}
            </tr>
          ))}
        </thead>
        <tbody>
          {before > 0 ? (
            <tr aria-hidden="true" className="spacer">
              <td colSpan={8} style={{ height: before }} />
            </tr>
          ) : null}
          {items.map((it) => {
            const row = sorted[it.index];
            const r = row.original;
            return (
              <tr
                key={row.id}
                data-index={it.index}
                ref={v.measureElement}
                className={`hist-tr${r.dayOff ? ' is-off' : ''}${r.date === today ? ' is-today' : ''}`}
                onClick={(e) => {
                  if ((e.target as HTMLElement).closest('a,button')) return;
                  void navigate({ to: '/history/$date', params: { date: r.date } });
                }}
              >
                {row.getAllCells().map((c) => (
                  <td key={c.id} className={RIGHT.has(c.column.id) ? 'r' : undefined}>
                    <table.FlexRender cell={c} />
                  </td>
                ))}
              </tr>
            );
          })}
          {after > 0 ? (
            <tr aria-hidden="true" className="spacer">
              <td colSpan={8} style={{ height: after }} />
            </tr>
          ) : null}
        </tbody>
      </table>
    </div>
  );
}

function PhoneRow({ r, today, units, target }: { r: HRow; today: string; units: Units; target: number | null }) {
  const isToday = r.date === today;
  let main: string;
  if (r.dayOff) main = 'Day off';
  else if (r.calories == null) main = 'Nothing logged';
  else {
    const vs = isToday || r.kcalPending ? null : kcalVsTarget(r.calories, target);
    main = `${fmtInt(r.calories)} kcal${isToday ? ' so far' : ''}${r.kcalPending ? ' · estimating' : vs ? ` · ${vs}` : ''}`;
  }
  const sub = [
    r.dayOff ? 'Not counted' : null,
    r.proteinG != null ? `${Math.round(r.proteinG)} g protein` : null,
    r.workout || null,
    r.steps != null ? `${fmtInt(r.steps)} steps` : null,
    r.waterMl != null ? `${fmtInt(waterAmount(r.waterMl, units))} ${waterUnit(units)} water` : null,
    r.weightKg != null ? `${fmt1(bodyWeight(r.weightKg, units))} ${weightUnit(units)}` : null,
  ].filter(Boolean);
  const muted = r.dayOff || r.calories == null;
  return (
    <Link to="/history/$date" params={{ date: r.date }} className="row-link hist-phone-row">
      <span className="hist-phone-date t-label">{isToday ? `Today · ${formatMedium(r.date)}` : formatMedium(r.date)}</span>
      <span className={`title${muted ? ' muted' : ''}`}>{main}</span>
      {sub.length ? <span className="sub">{sub.join(' · ')}</span> : !isToday && !r.dayOff ? <span className="sub">Add anything you remember</span> : null}
    </Link>
  );
}

/* ---------- the calendar month ---------- */

const WEEKDAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
const WEEKDAYS_LONG = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];

const shiftMonth = (m: string, n: number) => {
  const d = toDate(`${m}-01`);
  d.setUTCMonth(d.getUTCMonth() + n);
  return d.toISOString().slice(0, 7);
};

function MonthView({ month, today, days, units }: { month: string; today: string; days: Map<string, DayFacts>; units: Units }) {
  const first = `${month}-01`;
  const last = addDays(`${shiftMonth(month, 1)}-01`, -1);
  const lead = weekday(first);
  const cells: (string | null)[] = [...Array(lead).fill(null)];
  for (let d = first; d <= last; d = addDays(d, 1)) cells.push(d);
  while (cells.length % 7) cells.push(null);
  const weeks = [...Array(cells.length / 7).keys()].map((i) => cells.slice(i * 7, i * 7 + 7));
  const inMonth = [...days.values()].filter((d) => d.date >= first && d.date <= last);
  const logged = inMonth.filter((d) => d.meals.length > 0).length;
  const workouts = inMonth.reduce((s, d) => s + d.gym.length + d.activities.length, 0);
  const off = inMonth.filter((d) => d.dayOff).length;
  const canNext = shiftMonth(month, 1) <= today.slice(0, 7);

  return (
    <div className="card cal-card">
      <div className="cal-head">
        <Link to="/history" search={(s: HistorySearch) => ({ ...s, view: 'calendar' as const, month: shiftMonth(month, -1) })} className="icon-btn cal-nav" aria-label={`Previous month, ${formatMonth(`${shiftMonth(month, -1)}-01`)}`}>
          <Icon name="back" size={20} />
        </Link>
        <h2 className="t-title" id="cal-title">
          {formatMonth(first)}
        </h2>
        {canNext ? (
          <Link to="/history" search={(s: HistorySearch) => ({ ...s, view: 'calendar' as const, month: shiftMonth(month, 1) })} className="icon-btn cal-nav" aria-label={`Next month, ${formatMonth(`${shiftMonth(month, 1)}-01`)}`}>
            <Icon name="chevron" size={20} />
          </Link>
        ) : (
          <span className="cal-nav" />
        )}
      </div>
      <p className="muted t-label cal-summary">
        {fmtInt(logged)} {logged === 1 ? 'day' : 'days'} with meals · {fmtInt(workouts)} {workouts === 1 ? 'workout' : 'workouts'} · {fmtInt(off)} {off === 1 ? 'day off' : 'days off'}
      </p>
      <table className="cal" aria-labelledby="cal-title">
        <thead>
          <tr>
            {WEEKDAYS.map((w, i) => (
              <th key={w} scope="col" abbr={WEEKDAYS_LONG[i]}>
                {w}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {weeks.map((wk, i) => (
            <tr key={i}>
              {wk.map((d, j) => (
                <td key={d ?? `x${j}`}>{d ? <CalCell d={d} today={today} day={days.get(d)} units={units} /> : null}</td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
      <div className="legend" aria-hidden="true">
        <span>
          <i className="cal-dot gym" />
          Workout
        </span>
        <span>
          <i className="cal-dot off" />
          Day off
        </span>
      </div>
    </div>
  );
}

function CalCell({ d, today, day, units }: { d: string; today: string; day: DayFacts | undefined; units: Units }) {
  const n = Number(d.slice(8));
  if (d > today) {
    return (
      <span className="cal-day is-future" aria-hidden="true">
        <span className="cal-n">{n}</span>
      </span>
    );
  }
  const workouts = (day?.gym.length ?? 0) + (day?.activities.length ?? 0);
  const rest = [
    day?.dayOff ? 'day off' : null,
    day?.calories == null ? 'nothing logged' : null,
    workouts ? `${workouts} ${workouts === 1 ? 'workout' : 'workouts'}` : null,
    day?.weightKg != null ? `weigh-in ${fmt1(bodyWeight(day.weightKg, units))} ${weightUnit(units)}` : null,
  ].filter(Boolean);
  const showKcal = day?.calories != null && !day.dayOff;
  return (
    <Link to="/history/$date" params={{ date: d }} className={`cal-day${d === today ? ' is-today' : ''}${day?.dayOff ? ' is-off' : ''}`}>
      <span className="cal-n">{n}</span>
      <span className="sr-only"> {formatMedium(d).replace(/^\S+ \d+ /, '')}, {formatMedium(d).split(' ')[0]}{showKcal ? ',' : ''}</span>
      {showKcal ? (
        <span className="cal-kcal num">
          {fmtInt(day!.calories!)}
          <span className="sr-only"> kcal</span>
        </span>
      ) : null}
      {rest.length ? <span className="sr-only">, {rest.join(', ')}</span> : null}
      <span className="cal-marks" aria-hidden="true">
        {workouts ? <i className="cal-dot gym" /> : null}
        {day?.dayOff ? <i className="cal-dot off" /> : null}
      </span>
    </Link>
  );
}

/* ---------- the aside: last 7 days and recent weeks ---------- */

function WeekSummary({ days, today, units, proteinTarget }: { days: Map<string, DayFacts>; today: string; units: Units; proteinTarget: number | null }) {
  const last7 = weekStats(addDays(today, -6), today, days, proteinTarget);
  const workouts7 = [...days.values()].filter((d) => d.date > addDays(today, -7)).reduce((s, d) => s + d.gym.length + d.activities.length, 0);
  const weeks = [...Array(6).keys()].map((i) => weekStats(weekStart(addDays(today, -7 * i)), today, days, proteinTarget));
  const water7 = mean([...Array(7).keys()].map((i) => days.get(addDays(today, -i))?.waterMl));
  return (
    <>
      <Card title="Last 7 days">
        <div className="hist-stats">
          <Stat value={last7.avgKcal == null ? '–' : fmtInt(last7.avgKcal)} unit="kcal" label="Average a day" />
          <Stat value={proteinTarget == null || last7.counted === 0 ? '–' : `${last7.proteinReached} of ${last7.counted}`} label="Protein days" color="var(--protein)" />
          <Stat value={last7.avgSteps == null ? '–' : fmtInt(last7.avgSteps)} label="Average steps" color="var(--steps)" />
          <Stat value={fmtInt(workouts7)} label={workouts7 === 1 ? 'Workout' : 'Workouts'} />
          {water7 != null ? <Stat value={fmtInt(waterAmount(water7, units))} unit={waterUnit(units)} label="Average water" color="var(--water)" /> : null}
        </div>
        <p className="muted t-caption hist-note">Days off and days with a meal still being estimated aren’t counted.</p>
      </Card>
      <Card title="Week by week" action={<Link to="/progress">Progress</Link>}>
        <table className="data middle hist-weeks">
          <caption className="sr-only">Averages for the last six weeks, Monday to Sunday</caption>
          <thead>
            <tr>
              <th scope="col">Week of</th>
              <th scope="col" className="r">
                Avg kcal
              </th>
              <th scope="col" className="r">
                Protein days
              </th>
            </tr>
          </thead>
          <tbody>
            {weeks.map((w) => (
              <tr key={w.week}>
                <td>{formatMedium(w.week)}</td>
                <td className="r">{w.avgKcal == null ? '–' : fmtInt(w.avgKcal)}</td>
                <td className="r">{proteinTarget == null || w.counted === 0 ? '–' : `${w.proteinReached} of ${w.counted}`}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </Card>
    </>
  );
}
