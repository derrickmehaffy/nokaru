import { Link } from 'react-router';
import { useMemo } from 'react';
import { useData } from '../data/DataContext';
import { addDays, formatLong, formatTime, formatWeekdayInitial, weekStart } from '../data/dates';
import { dayTotals, durationMin, exerciseName, streak, weeklyRate, weightTrend, workingSets } from '../data/select';
import { SLOTS } from '../data/types';
import { LineChart, Ring } from '../ui/charts';
import { Card, InTheApp, Meter, PageHead, Stat, fmt1, fmtInt } from '../ui/parts';

const SLOT_LABEL = { breakfast: 'Breakfast', lunch: 'Lunch', dinner: 'Dinner', snack: 'Snacks' } as const;

export function Today() {
  const { data } = useData();
  const { today, targets } = data;

  const m = useMemo(() => {
    const week0 = weekStart(today);
    const days = dayTotals(data, addDays(today, -60), today);
    const t = days[days.length - 1];
    const week = days.filter((d) => d.date >= week0);
    const trend = weightTrend(data);
    const recentTrend = trend.filter((p) => p.localDate >= addDays(today, -42));
    const recentPoints = data.weighIns.filter((w) => w.localDate >= addDays(today, -42)).map((w) => ({ date: w.localDate, value: w.weightKg }));
    const lastWorkout = [...data.workouts].filter((w) => !w.deletedAt).pop() ?? null;
    return { t, week, trend, recentTrend, recentPoints, streak: streak(days), rate: weeklyRate(trend, today), lastWorkout };
  }, [data, today]);

  const todaysMeals = data.meals.filter((x) => x.localDate === today);
  const left = targets.calories - m.t.calories;
  const latest = m.trend[m.trend.length - 1];

  return (
    <>
      <PageHead title={formatLong(today)} sub={`${m.streak} days logged in a row`} />

      <div className="grid">
        <Card title="Today" className="span-4 span-6-t">
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 20, flexWrap: 'wrap' }}>
            <Ring value={m.t.calories} max={targets.calories} label={`Calories: ${fmtInt(m.t.calories)} of ${fmtInt(targets.calories)}`}>
              <div>
                <div className="t-headline">{fmtInt(Math.abs(left))}</div>
                <div className="t-caption muted">{left >= 0 ? 'kcal left' : 'kcal over'}</div>
              </div>
            </Ring>
            <div style={{ flex: 1, minWidth: 140, display: 'grid', gap: 14 }}>
              <div>
                <div style={{ display: 'flex', justifyContent: 'space-between' }} className="t-label">
                  <span>Protein</span>
                  <span className="num">
                    {fmtInt(m.t.proteinG)} / {targets.proteinG} g
                  </span>
                </div>
                <Meter value={m.t.proteinG} max={targets.proteinG} kind="protein" label="Protein today" />
              </div>
              <div>
                <div style={{ display: 'flex', justifyContent: 'space-between' }} className="t-label">
                  <span>Steps</span>
                  <span className="num">{fmtInt(m.t.steps ?? 0)}</span>
                </div>
                <Meter value={m.t.steps ?? 0} max={targets.steps} kind="steps" label="Steps today" />
              </div>
              <div>
                <div style={{ display: 'flex', justifyContent: 'space-between' }} className="t-label">
                  <span>Water</span>
                  <span className="num">
                    {fmt1((m.t.waterMl ?? 0) / 1000)} / {fmt1(targets.waterMl / 1000)} l
                  </span>
                </div>
                <Meter value={m.t.waterMl ?? 0} max={targets.waterMl} kind="water" label="Water today" />
              </div>
            </div>
          </div>
        </Card>

        <Card title="Meals today" className="span-4 span-6-t" action={<Link to={`/food/${today}`}>Day detail</Link>}>
          {todaysMeals.length === 0 ? (
            <p className="empty">Nothing logged yet today.</p>
          ) : (
            <ul className="list">
              {SLOTS.flatMap((slot) =>
                todaysMeals
                  .filter((x) => x.slot === slot)
                  .map((x) => (
                    <li key={x.id}>
                      <div className="main-col">
                        <div className="title">{x.description}</div>
                        <div className="sub">
                          {SLOT_LABEL[slot]} · {formatTime(x.eatenAt)}
                        </div>
                      </div>
                      <div className="figure">
                        <div>{fmtInt(x.calories)} kcal</div>
                        <div className="sub" style={{ color: 'var(--protein)' }}>
                          {fmt1(x.proteinG)} g
                        </div>
                      </div>
                    </li>
                  )),
              )}
            </ul>
          )}
          <div style={{ marginTop: 12 }}>
            <InTheApp what="Logging a meal" />
          </div>
        </Card>

        <Card title="Weight" className="span-4 span-6-t" action={<Link to="/progress">Progress</Link>}>
          <div className="stat-row" style={{ gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', marginBottom: 8 }}>
            <Stat value={latest ? fmt1(latest.trendKg) : '–'} unit="kg" label="Trend" />
            <Stat
              value={m.rate === null ? '–' : `${m.rate > 0 ? '+' : m.rate < 0 ? '−' : ''}${fmt1(Math.abs(m.rate))}`}
              unit="kg/wk"
              label="Last 4 weeks"
              color={m.rate !== null && m.rate < 0 ? 'var(--accent)' : undefined}
            />
          </div>
          {m.recentTrend.length > 1 ? (
            <LineChart
              title="Weight trend, last six weeks"
              points={m.recentPoints}
              line={m.recentTrend.map((p) => ({ date: p.localDate, value: p.trendKg }))}
              from={addDays(today, -42)}
              to={today}
              height={150}
            />
          ) : (
            <p className="empty">Not enough weigh-ins yet.</p>
          )}
        </Card>

        <Card title="Last gym session" className="span-4 span-6-t" action={m.lastWorkout ? <Link to={`/gym/${m.lastWorkout.id}`}>Review</Link> : undefined}>
          {m.lastWorkout ? (
            <>
              <div className="t-title">
                Week {m.lastWorkout.planWeek} · session {m.lastWorkout.sequenceNo}
              </div>
              <div className="muted t-label" style={{ marginBottom: 12 }}>
                {formatLong(m.lastWorkout.localDate)} · {durationMin(m.lastWorkout)} min · {workingSets(m.lastWorkout)} working sets
              </div>
              <ul className="list">
                {[...new Set(m.lastWorkout.sets.map((s) => s.swapId ?? s.exerciseId))].slice(0, 4).map((id) => {
                  const top = m.lastWorkout!.sets.filter((s) => (s.swapId ?? s.exerciseId) === id && !s.warmup).sort((a, b) => b.weight - a.weight)[0];
                  return (
                    <li key={id} style={{ padding: '8px 0' }}>
                      <span>{exerciseName(id)}</span>
                      <span className="figure">{top ? `${fmt1(top.weight)} kg × ${top.reps}` : ''}</span>
                    </li>
                  );
                })}
              </ul>
            </>
          ) : (
            <p className="empty">No sessions yet.</p>
          )}
        </Card>
        <Card title="This week" className="span-8">
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(7, minmax(0, 1fr))', gap: 8 }}>
            {[...Array(7).keys()].map((i) => {
              const date = addDays(weekStart(today), i);
              const d = m.week.find((x) => x.date === date);
              const future = date > today;
              const pct = d && targets.calories ? Math.min(1.2, d.calories / targets.calories) : 0;
              return (
                <Link
                  key={date}
                  to={future ? '#' : `/food/${date}`}
                  aria-disabled={future}
                  className="row-link"
                  style={{ textAlign: 'center', pointerEvents: future ? 'none' : undefined }}
                  aria-label={future ? `${formatLong(date)}, not yet` : `${formatLong(date)}: ${fmtInt(d?.calories ?? 0)} kcal${d?.workout ? ', gym session' : ''}${d?.dayOff ? ', day off' : ''}`}
                >
                  <div className="t-caption muted" aria-hidden="true">
                    {formatWeekdayInitial(date)}
                  </div>
                  <div aria-hidden="true" style={{ height: 96, display: 'flex', alignItems: 'flex-end', justifyContent: 'center', margin: '6px 0', background: date === today ? 'var(--accent-wash)' : 'var(--surface2)', borderRadius: 'var(--r-sm)', position: 'relative' }}>
                    <div style={{ position: 'absolute', left: 4, right: 4, bottom: `${(1 / 1.2) * 100}%`, borderTop: '1px dashed var(--muted)', opacity: 0.6 }} />
                    {!future ? <div style={{ width: '56%', height: `${(pct / 1.2) * 100}%`, background: d?.dayOff ? 'var(--muted)' : 'var(--accent)', borderRadius: 6, opacity: d?.dayOff ? 0.5 : 1 }} /> : null}
                  </div>
                  <div className="t-caption num" aria-hidden="true">
                    {future ? '' : d?.dayOff ? 'Off' : fmtInt(d?.calories ?? 0)}
                  </div>
                  <div aria-hidden="true" style={{ height: 6, display: 'flex', justifyContent: 'center', marginTop: 4 }}>
                    {d?.workout ? <span style={{ width: 6, height: 6, borderRadius: 3, background: 'var(--steps)' }} /> : null}
                  </div>
                </Link>
              );
            })}
          </div>
          <div className="legend">
            <span>
              <i style={{ background: 'var(--accent)' }} />
              Calories
            </span>
            <span>
              <i style={{ border: '1px dashed var(--muted)', background: 'none' }} />
              Target {fmtInt(targets.calories)}
            </span>
            <span>
              <i style={{ background: 'var(--steps)', borderRadius: 5 }} />
              Gym session
            </span>
          </div>
        </Card>

      </div>
    </>
  );
}
