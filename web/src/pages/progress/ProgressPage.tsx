import { useMemo, type ReactNode } from 'react';
import { Link, useNavigate, useSearch } from '@tanstack/react-router';
import { dailyWeighIns, emaTrend } from '@nokaru/shared/trend';
import { weeklySetsByMuscle } from '@nokaru/shared/gym/muscles';
import { BODY_SITES, type BodyMeasurement } from '@nokaru/shared/schemas';
import { addDays, dateRange, daysBetween, formatMedium, formatShort, weekStart } from '../../data/dates';
import { BarChart, LineChart } from '../../ui/charts';
import { Field, Select } from '../../ui/kit';
import { Card, PageHead, Seg, Stat, fmt1, fmtInt } from '../../ui/parts';
import { bodyWeight, emptyDay, mean, waterAmount, waterUnit, weekStats, weightUnit, type Units } from '../history/model';
import { MuscleBars } from '../history/MuscleBars';
import { useDays } from '../history/useDays';
import { liftSeries, sessionVolume } from './model';
import './progress.css';

export interface ProgressSearch {
  range?: '12w' | 'all';
  lift?: string;
}

const RANGES = [
  { value: '4w', label: '4 weeks' },
  { value: '12w', label: '12 weeks' },
  { value: 'all', label: 'All' },
] as const;
type Range = (typeof RANGES)[number]['value'];

const signed = (n: number, f: (n: number) => string) => `${n > 0 ? '+' : n < 0 ? '−' : ''}${f(Math.abs(n))}`;

/** A chart's text alternative: a summary line and the numbers as a table on request. */
function AsTable({ caption, head, rows }: { caption: string; head: string[]; rows: (string | number)[][] }) {
  if (rows.length === 0) return null;
  return (
    <details className="as-table">
      <summary>Show as a table</summary>
      <div className="table-wrap">
        <table className="data">
          <caption className="sr-only">{caption}</caption>
          <thead>
            <tr>
              {head.map((h, i) => (
                <th key={h} scope="col" className={i ? 'r' : undefined}>
                  {h}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((r, i) => (
              <tr key={i}>
                {r.map((c, j) => (
                  <td key={j} className={j ? 'r' : undefined}>
                    {c}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </details>
  );
}

function Summary({ children }: { children: ReactNode }) {
  return <p className="chart-summary">{children}</p>;
}

export function ProgressPage() {
  const search = useSearch({ from: '/progress' });
  const navigate = useNavigate({ from: '/progress' });
  const { today, profile, rows, days, targets, units, body } = useDays();
  const range: Range = search.range ?? '4w';
  const first = useMemo(() => {
    let f = profile?.startDate && profile.startDate <= today ? profile.startDate : today;
    for (const d of days.keys()) if (d < f) f = d;
    return f;
  }, [days, profile?.startDate, today]);
  const from = range === '4w' ? addDays(today, -27) : range === '12w' ? addDays(today, -83) : first;
  const label = RANGES.find((r) => r.value === range)!.label;
  const rangeText = range === 'all' ? 'since you started' : `in the last ${label}`;

  return (
    <>
      <PageHead
        title="Progress"
        sub={`${formatMedium(from)} – ${formatMedium(today)}`}
        actions={<Seg label="Range" options={[...RANGES]} value={range} onChange={(v) => void navigate({ search: (s: ProgressSearch) => ({ ...s, range: v === '4w' ? undefined : v }) })} />}
      />
      <div className="grid">
        <WeightCard from={from} today={today} units={units} rows={rows.weights} goalKg={profile?.goalWeightKg ?? null} startKg={profile?.startWeightKg ?? null} label={label} />
        <NutritionCard from={from} today={today} days={days} calorieTarget={targets?.calories ?? null} proteinTarget={targets?.proteinG ?? null} units={units} rangeText={rangeText} />
        <GymCard from={from} today={today} sessions={rows.sessions} units={units} rangeText={rangeText} lift={search.lift} onLift={(lift) => void navigate({ search: (s: ProgressSearch) => ({ ...s, lift }), replace: true })} />
        <StepsCard from={from} today={today} days={days} rangeText={rangeText} />
        <Card title="Muscles worked" className="span-6">
          <MuscleBars data={weeklySetsByMuscle(rows.sessions.map((s) => ({ ...s, deletedAt: null })), from, today)} caption={`Working sets per muscle ${rangeText}`} />
          <p className="muted t-caption note-line">Working sets {rangeText}. A set counts fully for the muscles a lift mainly works, and as half for the ones it also works. Warm-ups don’t count.</p>
        </Card>
        <BodyCard rows={body} units={units} from={from} />
      </div>
    </>
  );
}

/* ---------- weight ---------- */

function WeightCard({ from, today, units, rows, goalKg, startKg, label }: { from: string; today: string; units: Units; rows: { localDate: string; weightKg: number; measuredAt: string; source: string }[]; goalKg: number | null; startKg: number | null; label: string }) {
  const u = weightUnit(units);
  const m = useMemo(() => {
    const trend = emaTrend(rows.map((w) => ({ localDate: w.localDate, weightKg: w.weightKg, measuredAt: w.measuredAt, manual: w.source !== 'health_connect' })));
    const inRange = trend.filter((p) => p.localDate >= from);
    const latest = trend[trend.length - 1] ?? null;
    const startOfRange = inRange[0] ?? null;
    const recent = trend.filter((p) => p.localDate >= addDays(today, -28));
    const rate = recent.length >= 2 && daysBetween(recent[0].localDate, recent[recent.length - 1].localDate) > 0 ? ((recent[recent.length - 1].trendKg - recent[0].trendKg) / daysBetween(recent[0].localDate, recent[recent.length - 1].localDate)) * 7 : null;
    // One weigh-in a day, the one the trend uses (weight-trend.md A2)
    const points = dailyWeighIns(rows.map((w) => ({ ...w, manual: w.source !== 'health_connect' })))
      .filter((w) => w.localDate >= from)
      .map((w) => ({ date: w.localDate, value: bodyWeight(w.weightKg, units) }));
    return { trend, inRange, latest, startOfRange, rate, points, count: trend.length };
  }, [rows, from, today, units]);
  const now = m.latest ? bodyWeight(m.latest.trendKg, units) : null;
  const change = m.latest && m.startOfRange ? bodyWeight(m.latest.trendKg, units) - bodyWeight(m.startOfRange.trendKg, units) : null;
  const sinceStart = m.latest && startKg != null ? bodyWeight(m.latest.trendKg, units) - bodyWeight(startKg, units) : null;
  const goal = goalKg != null ? bodyWeight(goalKg, units) : null;
  const toGoal = now != null && goal != null ? Math.round((now - goal) * 10) / 10 : null;
  const line = m.inRange.map((p) => ({ date: p.localDate, value: bodyWeight(p.trendKg, units) }));
  const words = (n: number) => (Math.abs(n) < 0.05 ? 'no change' : `${n < 0 ? 'down' : 'up'} ${fmt1(Math.abs(n))} ${u}`);

  return (
    <Card title="Weight" className="span-12 weight-card">
      <div className="weight-hero">
        <div>
          <div className="t-display" style={{ color: 'var(--accent)' }}>
            {now == null ? '–' : fmt1(now)}
            <span className="hero-unit">{u}</span>
          </div>
          <p className="muted" style={{ margin: 0 }}>
            {m.count === 0 ? 'No weigh-ins yet. Log one from Today.' : m.count < 3 ? `Your trend so far (${m.count} ${m.count === 1 ? 'weigh-in' : 'weigh-ins'}; it settles after 3)` : 'Your trend weight, smoothed over your weigh-ins'}
          </p>
        </div>
        <div className="stat-row weight-stats">
          <Stat value={change == null ? '–' : signed(change, fmt1)} unit={u} label={`Over ${label === 'All' ? 'all time' : `the last ${label}`}`} />
          <Stat value={m.rate == null ? '–' : signed(bodyWeight(m.rate, units), fmt1)} unit={`${u}/wk`} label="Last 4 weeks" />
          <Stat value={sinceStart == null ? '–' : signed(sinceStart, fmt1)} unit={u} label="Since you started" />
          <Stat value={goal == null ? '–' : fmt1(goal)} unit={u} label={toGoal == null ? 'Your goal' : Math.abs(toGoal) < 0.05 ? 'Your goal: you’re there' : `Your goal, ${fmt1(Math.abs(toGoal))} ${u} to go`} />
        </div>
      </div>
      {line.length > 1 ? (
        <>
          <LineChart title={`Weight trend and weigh-ins in ${u}, ${formatShort(from)} to ${formatShort(today)}`} points={m.points} line={line} goal={goal ?? undefined} from={from} to={today} height={260} format={(n) => n.toFixed(1)} />
          <div className="legend" aria-hidden="true">
            <span>
              <i style={{ background: 'var(--accent)' }} />
              Trend
            </span>
            <span>
              <i style={{ background: 'var(--muted)', borderRadius: 5, opacity: 0.6 }} />
              Weigh-ins
            </span>
            {goal != null ? (
              <span>
                <i style={{ border: '1px dashed var(--gold)' }} />
                Your goal
              </span>
            ) : null}
          </div>
        </>
      ) : (
        <p className="empty">Not enough weigh-ins in this range for a line yet.</p>
      )}
      <Summary>
        {line.length > 1 ? `From ${formatShort(line[0].date)} to ${formatShort(line[line.length - 1].date)} your trend went from ${fmt1(line[0].value)} to ${fmt1(line[line.length - 1].value)} ${u}: ${words(line[line.length - 1].value - line[0].value)}. ${m.points.length} ${m.points.length === 1 ? 'weigh-in' : 'weigh-ins'} in this range.` : ''}
      </Summary>
      <AsTable caption="Weigh-ins and trend" head={['Date', `Weigh-in (${u})`, `Trend (${u})`]} rows={[...m.points].reverse().map((p) => [formatMedium(p.date), fmt1(p.value), fmt1(line.find((l) => l.date === p.date)?.value ?? p.value)])} />
    </Card>
  );
}

/* ---------- calories, protein and water by week ---------- */

function weeksOf(from: string, today: string) {
  const out: string[] = [];
  for (let w = weekStart(from); w <= today; w = addDays(w, 7)) out.push(w);
  return out;
}

function NutritionCard({ from, today, days, calorieTarget, proteinTarget, units, rangeText }: { from: string; today: string; days: ReturnType<typeof useDays>['days']; calorieTarget: number | null; proteinTarget: number | null; units: Units; rangeText: string }) {
  const weeks = weeksOf(from, today).map((w) => weekStats(w < from ? from : w, today, days, proteinTarget));
  const kcal = mean(weeks.map((w) => w.avgKcal));
  const prot = mean(weeks.map((w) => w.avgProteinG));
  const reached = weeks.reduce((s, w) => s + w.proteinReached, 0);
  const counted = weeks.reduce((s, w) => s + w.counted, 0);
  return (
    <Card title="Calories and protein by week" className="span-12">
      <div className="stat-row" style={{ marginBottom: 12 }}>
        <Stat value={kcal == null ? '–' : fmtInt(kcal)} unit="kcal" label={calorieTarget ? `Average a day · target ${fmtInt(calorieTarget)}` : 'Average a day'} />
        <Stat value={prot == null ? '–' : fmtInt(prot)} unit="g" label={proteinTarget ? `Protein a day · target ${proteinTarget} g` : 'Protein a day'} color="var(--protein)" />
        <Stat value={proteinTarget == null || counted === 0 ? '–' : `${reached} of ${counted}`} label="Days protein reached" />
        <Stat value={fmtInt(counted)} label="Days counted" />
      </div>
      <div className="two-charts">
        <div>
          <h3 className="t-label muted chart-title">Average calories a day</h3>
          <BarChart title={`Average calories a day, by week, ${rangeText}`} color="var(--accent)" data={weeks.map((w) => ({ date: w.week, value: w.avgKcal, label: w.avgKcal == null ? 'nothing counted' : `${fmtInt(w.avgKcal)} kcal` }))} />
        </div>
        <div>
          <h3 className="t-label muted chart-title">Average protein a day</h3>
          <BarChart title={`Average protein a day in grams, by week, ${rangeText}`} color="var(--protein)" format={(n) => `${Math.round(n)}`} data={weeks.map((w) => ({ date: w.week, value: w.avgProteinG, label: w.avgProteinG == null ? 'nothing counted' : `${Math.round(w.avgProteinG)} g` }))} />
        </div>
      </div>
      <Summary>
        {kcal == null ? 'No days to count in this range yet.' : `${rangeText[0].toUpperCase()}${rangeText.slice(1)}, you averaged ${fmtInt(kcal)} kcal and ${fmtInt(prot ?? 0)} g protein a day, over ${counted} counted ${counted === 1 ? 'day' : 'days'}.`} Days off and days with a meal still being estimated aren’t counted.
      </Summary>
      <AsTable
        caption="Weekly averages"
        head={['Week of', 'Avg kcal', 'Avg protein', 'Protein days', `Avg water (${waterUnit(units)})`, 'Days counted']}
        rows={[...weeks].reverse().map((w) => [formatMedium(w.week), w.avgKcal == null ? '–' : fmtInt(w.avgKcal), w.avgProteinG == null ? '–' : `${Math.round(w.avgProteinG)} g`, proteinTarget == null || !w.counted ? '–' : `${w.proteinReached} of ${w.counted}`, w.avgWaterMl == null ? '–' : fmtInt(waterAmount(w.avgWaterMl, units)), w.counted])}
      />
    </Card>
  );
}

/* ---------- steps ---------- */

function StepsCard({ from, today, days, rangeText }: { from: string; today: string; days: ReturnType<typeof useDays>['days']; rangeText: string }) {
  const daily = dateRange(from, today).map((d) => days.get(d) ?? emptyDay(d));
  const weekly = daysBetween(from, today) > 120;
  const data = weekly
    ? weeksOf(from, today).map((w) => {
        const v = mean(dateRange(w < from ? from : w, addDays(w, 6) < today ? addDays(w, 6) : today).map((d) => days.get(d)?.steps));
        return { date: w, value: v, label: v == null ? 'no count' : `${fmtInt(v)} steps a day` };
      })
    : daily.map((d) => ({ date: d.date, value: d.steps ?? null, muted: d.dayOff != null, label: d.steps == null ? 'no count' : `${fmtInt(d.steps)} steps${d.dayOff ? ', day off' : ''}` }));
  const avg = mean(daily.filter((d) => !d.dayOff).map((d) => d.steps));
  const most = daily.reduce<{ date: string; steps: number } | null>((b, d) => (d.steps != null && (!b || d.steps > b.steps) ? { date: d.date, steps: d.steps } : b), null);
  const withCount = daily.filter((d) => d.steps != null).length;
  return (
    <Card title="Steps" className="span-6">
      <div className="stat-row two" style={{ marginBottom: 12 }}>
        <Stat value={avg == null ? '–' : fmtInt(avg)} label="Average a day" color="var(--steps)" />
        <Stat value={most ? fmtInt(most.steps) : '–'} label={most ? `Most, on ${formatShort(most.date)}` : 'Most in a day'} />
      </div>
      <BarChart title={`Steps ${weekly ? 'per day, averaged by week' : 'per day'}, ${rangeText}`} color="var(--steps)" data={data} />
      <Summary>{avg == null ? 'No step counts in this range.' : `${withCount} ${withCount === 1 ? 'day' : 'days'} with a step count ${rangeText}, ${fmtInt(avg)} a day on average (days off left out).`}</Summary>
      <AsTable caption="Steps" head={[weekly ? 'Week of' : 'Date', weekly ? 'Average steps' : 'Steps']} rows={[...data].reverse().map((d) => [formatMedium(d.date), d.value == null ? '–' : fmtInt(d.value)])} />
    </Card>
  );
}

/* ---------- gym: sessions, volume, strength per lift ---------- */

function GymCard({ from, today, sessions, units, rangeText, lift, onLift }: { from: string; today: string; sessions: ReturnType<typeof useDays>['rows']['sessions']; units: Units; rangeText: string; lift: string | undefined; onLift: (id: string) => void }) {
  const u = units === 'imperial' ? 'lb' : 'kg';
  const inRange = sessions.filter((s) => s.localDate >= from && s.localDate <= today && (s.sets ?? []).length > 0);
  const weeks = weeksOf(from, today).map((w) => {
    const end = addDays(w, 6);
    const ss = inRange.filter((s) => s.localDate >= w && s.localDate <= end);
    return { week: w, count: ss.length, volume: ss.reduce((v, s) => v + sessionVolume(s, u), 0) };
  });
  const series = useMemo(() => liftSeries(sessions).map((s) => ({ ...s, points: s.points.filter((p) => p.date >= from) })).filter((s) => s.points.length > 0), [sessions, from]);
  const picked = series.find((s) => s.exerciseId === lift) ?? series[0] ?? null;
  // The chart takes one point a day: the heavier top set when a day has two sessions
  const current = picked && { ...picked, points: picked.points.filter((p, i, all) => !all.some((q, j) => q.date === p.date && (q.value > p.value || (q.value === p.value && j > i)))) };
  const totalVolume = weeks.reduce((v, w) => v + w.volume, 0);
  const first = current?.points[0];
  const last = current?.points[current.points.length - 1];

  return (
    <Card title="Gym" className="span-12" action={<Link to="/move">Move</Link>}>
      <div className="stat-row" style={{ marginBottom: 12 }}>
        <Stat value={fmtInt(inRange.length)} label={`Gym ${inRange.length === 1 ? 'session' : 'sessions'}`} />
        <Stat value={weeks.length ? fmt1(inRange.length / weeks.length) : '–'} label="A week, on average" />
        <Stat value={fmtInt(totalVolume)} unit={u} label="Volume, weight × reps" />
        <Stat value={fmtInt(series.length)} label={series.length === 1 ? 'Lift with a weight' : 'Lifts with a weight'} />
      </div>
      <div className="two-charts">
        <div>
          <h3 className="t-label muted chart-title">Volume by week ({u})</h3>
          <BarChart title={`Gym volume by week in ${u}, ${rangeText}`} color="var(--seg3)" data={weeks.map((w) => ({ date: w.week, value: w.volume || null, label: `${fmtInt(w.volume)} ${u}, ${w.count} ${w.count === 1 ? 'session' : 'sessions'}` }))} />
          <Summary>{inRange.length ? `${inRange.length} ${inRange.length === 1 ? 'session' : 'sessions'} ${rangeText}, ${fmtInt(totalVolume)} ${u} lifted in working sets.` : `No gym sessions ${rangeText}.`}</Summary>
          <AsTable caption="Gym by week" head={['Week of', 'Sessions', `Volume (${u})`]} rows={[...weeks].reverse().map((w) => [formatMedium(w.week), w.count, fmtInt(w.volume)])} />
        </div>
        <div>
          <div className="lift-pick">
            <h3 className="t-label muted chart-title">Strength per lift</h3>
            {series.length ? (
              <Field label="Lift">
                {(p) => (
                  <Select {...p} value={current?.exerciseId} onChange={(e) => onLift(e.target.value)}>
                    {series.map((s) => (
                      <option key={s.exerciseId} value={s.exerciseId}>
                        {s.name}
                      </option>
                    ))}
                  </Select>
                )}
              </Field>
            ) : null}
          </div>
          {current && first && last ? (
            <>
              {current.points.length > 1 ? (
                <LineChart
                  title={`${current.name}: top working weight in each session, in ${current.unit}`}
                  points={current.points.map((p) => ({ date: p.date, value: p.value }))}
                  line={current.points.map((p) => ({ date: p.date, value: p.value }))}
                  from={first.date}
                  to={last.date === first.date ? addDays(first.date, 1) : last.date}
                  height={200}
                  format={(n) => (Number.isInteger(n) ? String(n) : n.toFixed(1))}
                />
              ) : (
                <p className="empty">One session so far: {fmt1(first.value)} {current.unit}.</p>
              )}
              <Summary>
                {current.name}: {first.value === last.value ? `${fmt1(last.value)} ${current.unit} at the top each time` : `top working weight from ${fmt1(first.value)} to ${fmt1(last.value)} ${current.unit}`} over {current.points.length} {current.points.length === 1 ? 'session' : 'sessions'}.
                {current.converted ? ` Some sessions were logged in ${current.unit === 'kg' ? 'lb' : 'kg'} and are shown in ${current.unit}.` : ''}
              </Summary>
              <AsTable caption={`${current.name} by session`} head={['Date', `Top set (${current.unit})`, 'Reps']} rows={[...current.points].reverse().map((p) => [formatMedium(p.date), fmt1(p.value), p.reps])} />
            </>
          ) : (
            <p className="muted">No lifts with a weight {rangeText}.</p>
          )}
        </div>
      </div>
      {series.length ? (
        <div className="table-wrap lift-table">
          <table className="data middle">
            <caption className="sr-only">Every lift with a weight {rangeText}: first and latest top working weight</caption>
            <thead>
              <tr>
                <th scope="col">Lift</th>
                <th scope="col" className="r">
                  Sessions
                </th>
                <th scope="col" className="r">
                  First
                </th>
                <th scope="col" className="r">
                  Latest
                </th>
                <th scope="col" className="r">
                  Change
                </th>
              </tr>
            </thead>
            <tbody>
              {series.map((s) => {
                const a = s.points[0];
                const b = s.points[s.points.length - 1];
                return (
                  <tr key={s.exerciseId}>
                    <td>
                      <button type="button" className="link-btn" aria-pressed={s.exerciseId === current?.exerciseId} onClick={() => onLift(s.exerciseId)}>
                        {s.name}
                      </button>
                    </td>
                    <td className="r">{s.points.length}</td>
                    <td className="r">
                      {fmt1(a.value)} {s.unit}
                    </td>
                    <td className="r">
                      {fmt1(b.value)} {s.unit}
                    </td>
                    <td className="r">{b.value === a.value ? '–' : `${signed(b.value - a.value, fmt1)} ${s.unit}`}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      ) : null}
    </Card>
  );
}

/* ---------- body measurements ---------- */

const SITE_LABEL: Record<(typeof BODY_SITES)[number], string> = { waist: 'Waist', hips: 'Hips', chest: 'Chest', arm: 'Arm', thigh: 'Thigh' };

function BodyCard({ rows, units, from }: { rows: BodyMeasurement[]; units: Units; from: string }) {
  const sorted = [...rows].sort((a, b) => b.localDate.localeCompare(a.localDate));
  const inch = units === 'imperial';
  const f = (cm: number | null | undefined) => (cm == null ? '–' : inch ? `${(cm / 2.54).toFixed(1)} in` : `${cm.toFixed(1)} cm`);
  const sites = BODY_SITES.filter((s) => sorted.some((r) => r[`${s}Cm`] != null));
  const inRange = sorted.filter((r) => r.localDate >= from);
  return (
    <Card title="Body measurements" className="span-12">
      {sorted.length === 0 ? (
        <p className="muted">No measurements yet. You can add them on your phone under Progress.</p>
      ) : (
        <>
          <p className="muted t-label" style={{ margin: '0 0 8px' }}>
            {inRange.length ? `${inRange.length} in this range, ${sorted.length} in all.` : `None in this range; ${sorted.length} in all.`}
          </p>
          <div className="table-wrap">
            <table className="data middle">
              <caption className="sr-only">Body measurements, newest first</caption>
              <thead>
                <tr>
                  <th scope="col">Date</th>
                  {sites.map((s) => (
                    <th key={s} scope="col" className="r">
                      {SITE_LABEL[s]}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {sorted.slice(0, 12).map((r) => (
                  <tr key={r.clientId}>
                    <td>{formatMedium(r.localDate)}</td>
                    {sites.map((s) => (
                      <td key={s} className="r">
                        {f(r[`${s}Cm`])}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
    </Card>
  );
}
