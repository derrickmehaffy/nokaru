import { useMemo, useState } from 'react';
import { useData } from '../data/DataContext';
import { addDays, formatMedium, weekStart } from '../data/dates';
import { average, dayTotals, weeklyRate, weightTrend } from '../data/select';
import { BarChart, LineChart } from '../ui/charts';
import { Card, PageHead, Seg, Stat, fmt1, fmtInt } from '../ui/parts';

const RANGES = [
  { value: '30', label: '30 days' },
  { value: '90', label: '90 days' },
  { value: '180', label: '6 months' },
] as const;
type Range = (typeof RANGES)[number]['value'];

export function Progress() {
  const { data } = useData();
  const [range, setRange] = useState<Range>('90');
  const { today, targets } = data;
  const from = addDays(today, -Number(range) + 1);

  const m = useMemo(() => {
    const trend = weightTrend(data);
    const inRange = trend.filter((p) => p.localDate >= from);
    const first = inRange[0];
    const last = inRange[inRange.length - 1];
    const days = dayTotals(data, from, today);
    // Weekly table: the trend at the end of each week.
    const weeks: { week: string; trend: number | null; steps: number | null; water: number | null }[] = [];
    for (let w = weekStart(from); w <= today; w = addDays(w, 7)) {
      const end = addDays(w, 6);
      const inWeek = days.filter((d) => d.date >= w && d.date <= end);
      const tp = trend.filter((p) => p.localDate <= end).pop();
      weeks.push({ week: w, trend: tp?.trendKg ?? null, steps: average(inWeek.map((d) => d.steps)), water: average(inWeek.map((d) => d.waterMl)) });
    }
    return {
      trend,
      line: inRange.map((p) => ({ date: p.localDate, value: p.trendKg })),
      points: data.weighIns.filter((w) => w.localDate >= from).map((w) => ({ date: w.localDate, value: w.weightKg })),
      change: first && last ? last.trendKg - first.trendKg : null,
      latest: last?.trendKg ?? null,
      rate: weeklyRate(trend, today),
      days,
      avgSteps: average(days.filter((d) => d.date !== today).map((d) => d.steps)),
      avgWater: average(days.filter((d) => d.date !== today).map((d) => d.waterMl)),
      weeks: weeks.reverse(),
    };
  }, [data, from, today]);

  const toGoal = m.latest !== null && targets.goalWeightKg ? m.latest - targets.goalWeightKg : null;
  const weeksToGoal = toGoal !== null && m.rate !== null && m.rate < 0 ? Math.ceil(toGoal / -m.rate) : null;

  return (
    <>
      <PageHead title="Progress" sub={`${formatMedium(from)} – ${formatMedium(today)}`} actions={<Seg label="Range" options={[...RANGES]} value={range} onChange={setRange} />} />
      <div className="grid">
        <Card title="Weight" className="span-12">
          <div className="stat-row" style={{ marginBottom: 12 }}>
            <Stat value={m.latest === null ? '–' : fmt1(m.latest)} unit="kg" label="Trend now" />
            <Stat value={m.change === null ? '–' : `${m.change > 0 ? '+' : m.change < 0 ? '−' : ''}${fmt1(Math.abs(m.change))}`} unit="kg" label="Over this range" color={m.change !== null && m.change < 0 ? 'var(--accent)' : undefined} />
            <Stat value={m.rate === null ? '–' : `${m.rate > 0 ? '+' : m.rate < 0 ? '−' : ''}${fmt1(Math.abs(m.rate))}`} unit="kg/wk" label="Last 4 weeks" />
            <Stat value={toGoal === null ? '–' : fmt1(Math.max(0, toGoal))} unit="kg" label={weeksToGoal ? `To goal · about ${weeksToGoal} weeks at this rate` : 'To goal'} color="var(--gold)" />
          </div>
          {m.line.length > 1 ? (
            <LineChart title={`Weight trend and weigh-ins, ${RANGES.find((r) => r.value === range)!.label}`} points={m.points} line={m.line} goal={targets.goalWeightKg || undefined} from={from} to={today} height={280} />
          ) : (
            <p className="empty">Not enough weigh-ins in this range.</p>
          )}
          <div className="legend">
            <span>
              <i style={{ background: 'var(--accent)' }} />
              Trend (the app’s smoothing)
            </span>
            <span>
              <i style={{ background: 'var(--muted)', borderRadius: 5, opacity: 0.6 }} />
              Weigh-ins
            </span>
            <span>
              <i style={{ border: '1px dashed var(--gold)' }} />
              Goal
            </span>
          </div>
          <p className="t-caption muted" style={{ margin: '10px 0 0' }}>
            The trend smooths out day-to-day swings from water and food, so one heavy morning doesn’t move it much. It’s the same calculation the app uses.
          </p>
        </Card>

        <Card title="Steps" className="span-6 span-6-t">
          <div style={{ marginBottom: 8 }}>
            <Stat value={m.avgSteps === null ? '–' : fmtInt(m.avgSteps)} label={`Average a day · target ${fmtInt(targets.steps)}`} color="var(--steps)" />
          </div>
          <BarChart title="Steps a day" data={m.days.map((d) => ({ date: d.date, value: d.steps, muted: d.date === today }))} target={targets.steps} color="var(--steps)" format={(n) => (n >= 1000 ? `${Math.round(n / 1000)}k` : `${n}`)} />
          <p className="t-caption muted" style={{ margin: '8px 0 0' }}>
            From Health Connect, counted on your phone.
          </p>
        </Card>
        <Card title="Water" className="span-6 span-6-t">
          <div style={{ marginBottom: 8 }}>
            <Stat value={m.avgWater === null ? '–' : fmt1(m.avgWater / 1000)} unit="l" label={`Average a day · goal ${fmt1(targets.waterMl / 1000)} l`} color="var(--water)" />
          </div>
          <BarChart title="Water a day" data={m.days.map((d) => ({ date: d.date, value: d.waterMl, muted: d.date === today }))} target={targets.waterMl} color="var(--water)" format={(n) => fmt1(n / 1000)} />
        </Card>

        <Card title="Week by week" className="span-12">
          <div className="table-wrap" tabIndex={0}>
            <table className="data">
              <caption className="sr-only">Weight trend at the end of each week, and average steps and water</caption>
              <thead>
                <tr>
                  <th scope="col">Week of</th>
                  <th scope="col" className="r">
                    Trend
                  </th>
                  <th scope="col" className="r">
                    Change
                  </th>
                  <th scope="col" className="r">
                    Steps a day
                  </th>
                  <th scope="col" className="r">
                    Water a day
                  </th>
                </tr>
              </thead>
              <tbody>
                {m.weeks.map((w, i) => {
                  const prev = m.weeks[i + 1]?.trend ?? null;
                  const ch = w.trend !== null && prev !== null ? w.trend - prev : null;
                  return (
                    <tr key={w.week}>
                      <td>{formatMedium(w.week)}</td>
                      <td className="r">{w.trend === null ? '–' : `${fmt1(w.trend)} kg`}</td>
                      <td className="r" style={{ color: ch !== null && ch < 0 ? 'var(--accent)' : 'var(--muted)' }}>
                        {ch === null ? '–' : `${ch > 0 ? '+' : ch < 0 ? '−' : ''}${fmt1(Math.abs(ch))}`}
                      </td>
                      <td className="r">{w.steps === null ? '–' : fmtInt(w.steps)}</td>
                      <td className="r">{w.water === null ? '–' : `${fmt1(w.water / 1000)} l`}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </Card>
      </div>
    </>
  );
}
