import { Link, useParams } from 'react-router';
import { useMemo, useState } from 'react';
import { weeklySetsByMuscle } from '@nokaru/shared/gym/muscles';
import { useData } from '../data/DataContext';
import { addDays, dateRange, formatLong, formatMedium, formatMonth, formatTime, toDate, weekday } from '../data/dates';
import { durationMin, exerciseName, liftHistory, sessionsPerWeek, workingSets } from '../data/select';
import type { Workout } from '../data/types';
import { LineChart } from '../ui/charts';
import { Icon } from '../ui/Icon';
import { Card, InTheApp, Meter, PageHead, Stat, fmt1, fmtInt } from '../ui/parts';

export const MUSCLE_LABEL: Record<string, string> = {
  back: 'Back',
  chest: 'Chest',
  front_shoulders: 'Front shoulders',
  rear_shoulders: 'Rear shoulders',
  biceps: 'Biceps',
  triceps: 'Triceps',
  quads: 'Quads',
  glutes: 'Glutes',
  hamstrings: 'Hamstrings',
  inner_thighs: 'Inner thighs',
};

export function Gym() {
  const { data } = useData();
  const { today } = data;
  const workouts = useMemo(() => data.workouts.filter((w) => !w.deletedAt), [data]);
  const lifts = useMemo(() => liftHistory(workouts), [workouts]);
  const liftIds = [...lifts.keys()];
  const [lift, setLift] = useState(liftIds[0] ?? '');
  const [month, setMonth] = useState(today.slice(0, 7));

  const recent = workouts.filter((w) => w.localDate >= addDays(today, -27));
  const perWeek = sessionsPerWeek(workouts, today, 8);
  const muscles = weeklySetsByMuscle(
    workouts.map((w) => ({ localDate: w.localDate, deletedAt: w.deletedAt, sets: w.sets })),
    addDays(today, -6),
    today,
  );
  const maxMuscle = Math.max(10, ...muscles.groups.map((g) => g.sets));
  const hist = lifts.get(lift) ?? [];
  const first = hist[0];
  const last = hist[hist.length - 1];

  return (
    <>
      <PageHead title="Gym" sub={`${workouts.length} sessions logged · plan week ${workouts[workouts.length - 1]?.planWeek ?? 1} of 12`} />
      <div className="grid">
        <Card className="span-12">
          <div className="stat-row">
            <Stat value={recent.length} unit="sessions" label="Last 4 weeks" />
            <Stat value={recent.length ? fmtInt(recent.reduce((s, w) => s + (durationMin(w) ?? 0), 0) / recent.length) : '–'} unit="min" label="Average session" />
            <Stat value={recent.length ? fmt1(recent.reduce((s, w) => s + workingSets(w), 0) / 4) : '–'} unit="sets" label="Working sets a week" />
            <Stat value={recent.length ? fmt1(recent.reduce((s, w) => s + (w.effort ?? 0), 0) / recent.length) : '–'} unit="/ 10" label="How hard, on average" />
          </div>
        </Card>

        <Card title="Calendar" className="span-6 span-6-t">
          <MonthCalendar month={month} setMonth={setMonth} workouts={workouts} today={today} />
          <div className="legend">
            <span>
              <i style={{ background: 'var(--accent)' }} />
              Gym session
            </span>
            <span>
              <i style={{ background: 'var(--surface-hi)', border: '1px solid var(--accent)' }} />
              Today
            </span>
          </div>
        </Card>

        <Card title="This week by muscle" className="span-6 span-6-t">
          <p className="t-caption muted" style={{ margin: '0 0 12px' }}>
            Hard sets in the last 7 days: a full set for the main muscle, half for helpers. The same count as the app.
          </p>
          <ul className="list">
            {muscles.groups
              .filter((g) => g.sets > 0)
              .map((g) => (
                <li key={g.group} style={{ padding: '6px 0', alignItems: 'center' }}>
                  <span style={{ width: 128, flex: 'none' }} className="t-label">
                    {MUSCLE_LABEL[g.group]}
                  </span>
                  <span style={{ flex: 1 }}>
                    <Meter value={g.sets} max={maxMuscle} label={`${MUSCLE_LABEL[g.group]}: ${g.sets} sets`} />
                  </span>
                  <span className="figure" style={{ width: 40 }}>
                    {fmt1(g.sets)}
                  </span>
                </li>
              ))}
          </ul>
        </Card>

        <Card title="Lift progress" className="span-8">
          <div className="field" style={{ maxWidth: 320, marginBottom: 12 }}>
            <label htmlFor="lift">Exercise</label>
            <select id="lift" value={lift} onChange={(e) => setLift(e.target.value)}>
              {liftIds.map((id) => (
                <option key={id} value={id}>
                  {exerciseName(id)}
                </option>
              ))}
            </select>
          </div>
          {hist.length > 1 ? (
            <>
              <div className="stat-row" style={{ gridTemplateColumns: 'repeat(3, minmax(0, 1fr))', marginBottom: 8 }}>
                <Stat value={fmt1(last.topWeight)} unit="kg" label={`Top set now, ×${last.topReps}`} />
                <Stat value={`+${fmt1(last.topWeight - first.topWeight)}`} unit="kg" label={`Since ${formatMedium(first.date)}`} color="var(--accent)" />
                <Stat value={fmtInt(last.volume)} unit="kg" label="Last session’s volume" />
              </div>
              <LineChart
                title={`${exerciseName(lift)}: top working weight per session`}
                points={[]}
                line={hist.map((p) => ({ date: p.date, value: p.topWeight }))}
                from={hist[0].date}
                to={hist[hist.length - 1].date}
                height={200}
                format={(n) => `${Math.round(n * 10) / 10}`}
              />
            </>
          ) : (
            <p className="empty">Log this lift twice to see a line.</p>
          )}
        </Card>

        <Card title="Sessions a week" className="span-4">
          <div style={{ display: 'flex', alignItems: 'flex-end', gap: 6, height: 140 }} role="img" aria-label={`Sessions per week for the last 8 weeks: ${perWeek.map((w) => w.count).join(', ')}`}>
            {perWeek.map((w) => (
              <div key={w.week} style={{ flex: 1, textAlign: 'center' }}>
                <div style={{ height: (w.count / 3) * 100, background: w.count >= 3 ? 'var(--accent)' : 'var(--seg3)', borderRadius: 6, opacity: w.count ? 1 : 0.2, minHeight: 4 }} />
                <div className="t-caption muted" style={{ marginTop: 6 }}>
                  {w.count}
                </div>
              </div>
            ))}
          </div>
          <p className="t-caption muted" style={{ margin: '8px 0 0' }}>
            Last 8 weeks. The plan asks for 3.
          </p>
        </Card>

        <Card title="All sessions" className="span-12">
          <div className="table-wrap" tabIndex={0}>
            <table className="data">
              <caption className="sr-only">Every gym session, newest first</caption>
              <thead>
                <tr>
                  <th scope="col">Day</th>
                  <th scope="col">Session</th>
                  <th scope="col" className="r">
                    Time
                  </th>
                  <th scope="col" className="r">
                    Working sets
                  </th>
                  <th scope="col" className="r">
                    How hard
                  </th>
                </tr>
              </thead>
              <tbody>
                {[...workouts].reverse().map((w) => (
                  <tr key={w.id}>
                    <td>
                      <Link to={`/gym/${w.id}`}>{formatMedium(w.localDate)}</Link>
                    </td>
                    <td>
                      Week {w.planWeek} · #{w.sequenceNo}
                    </td>
                    <td className="r">{durationMin(w) ?? '–'} min</td>
                    <td className="r">{workingSets(w)}</td>
                    <td className="r">{w.effort ?? '–'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
      </div>
    </>
  );
}

function MonthCalendar({ month, setMonth, workouts, today }: { month: string; setMonth: (m: string) => void; workouts: Workout[]; today: string }) {
  const first = `${month}-01`;
  const d = toDate(first);
  const last = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).toISOString().slice(0, 10);
  const lead = weekday(first);
  const byDate = new Map(workouts.map((w) => [w.localDate, w]));
  const shift = (n: number) => {
    const x = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + n, 1)).toISOString().slice(0, 7);
    setMonth(x);
  };
  return (
    <div>
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 8 }}>
        <button type="button" className="icon-btn" onClick={() => shift(-1)} aria-label="Previous month">
          <Icon name="chevronLeft" />
        </button>
        <div className="t-title" aria-live="polite">
          {formatMonth(first)}
        </div>
        <button type="button" className="icon-btn" onClick={() => shift(1)} disabled={month >= today.slice(0, 7)} aria-label="Next month">
          <Icon name="chevronRight" />
        </button>
      </div>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(7, minmax(0, 1fr))', gap: 4, textAlign: 'center' }}>
        {['M', 'T', 'W', 'T', 'F', 'S', 'S'].map((x, i) => (
          <div key={i} className="t-caption muted" aria-hidden="true">
            {x}
          </div>
        ))}
        {[...Array(lead).keys()].map((i) => (
          <div key={`l${i}`} />
        ))}
        {dateRange(first, last).map((date) => {
          const w = byDate.get(date);
          const isToday = date === today;
          const style = {
            display: 'grid',
            placeItems: 'center',
            aspectRatio: '1',
            borderRadius: 'var(--r-sm)',
            fontSize: 13,
            fontWeight: w ? 600 : 400,
            background: w ? 'var(--accent)' : isToday ? 'var(--surface-hi)' : 'var(--surface2)',
            color: w ? 'var(--on-accent)' : date > today ? 'var(--muted)' : 'var(--text)',
            border: isToday ? '1px solid var(--accent)' : '1px solid transparent',
            textDecoration: 'none',
          } as const;
          const n = Number(date.slice(8));
          return w ? (
            <Link key={date} to={`/gym/${w.id}`} style={style} aria-label={`${formatLong(date)}: gym session, week ${w.planWeek}`}>
              {n}
            </Link>
          ) : (
            <div key={date} style={style} aria-label={formatLong(date)}>
              {n}
            </div>
          );
        })}
      </div>
    </div>
  );
}

export function GymSession() {
  const { id = '' } = useParams();
  const { data } = useData();
  const w = data.workouts.find((x) => x.id === id);
  if (!w) return <p className="empty">That session isn’t here.</p>;
  const ids = [...new Set(w.sets.map((s) => s.swapId ?? s.exerciseId))];
  const lifts = liftHistory(data.workouts.filter((x) => x.localDate < w.localDate));

  return (
    <>
      <PageHead
        title={`Week ${w.planWeek} · session ${w.sequenceNo}`}
        sub={
          <>
            <Link to="/gym">Gym</Link> · {formatLong(w.localDate)} · {formatTime(w.startedAt)}
            {w.endedAt ? `–${formatTime(w.endedAt)}` : ''} · {w.gymName}
          </>
        }
      />
      <div className="split">
        <div style={{ display: 'grid', gap: 'var(--gap)' }}>
          {ids.map((eid) => {
            const sets = w.sets.filter((s) => (s.swapId ?? s.exerciseId) === eid);
            const prev = lifts.get(eid)?.slice(-1)[0];
            const top = Math.max(...sets.filter((s) => !s.warmup).map((s) => s.weight));
            const up = prev && top > prev.topWeight;
            return (
              <Card key={eid} title={exerciseName(eid)} action={up ? <span className="chip accent">Up from {fmt1(prev!.topWeight)} kg</span> : prev ? <span className="chip">Same as last time</span> : undefined}>
                <div className="table-wrap" tabIndex={0}>
                  <table className="data">
                    <caption className="sr-only">Sets of {exerciseName(eid)}</caption>
                    <thead>
                      <tr>
                        <th scope="col">Set</th>
                        <th scope="col" className="r">
                          Weight
                        </th>
                        <th scope="col" className="r">
                          Reps
                        </th>
                      </tr>
                    </thead>
                    <tbody>
                      {sets.map((s) => (
                        <tr key={s.setIndex}>
                          <td className={s.warmup ? 'muted' : ''}>{s.warmup ? 'Warm-up' : `Set ${sets.filter((x) => !x.warmup).indexOf(s) + 1}`}</td>
                          <td className="r">
                            {fmt1(s.weight)} {s.unit}
                          </td>
                          <td className="r">{s.reps ?? '–'}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </Card>
            );
          })}
        </div>
        <div className="sticky" style={{ display: 'grid', gap: 'var(--gap)' }}>
          <Card title="Summary">
            <div className="stat-row" style={{ gridTemplateColumns: 'repeat(2, minmax(0, 1fr))' }}>
              <Stat value={durationMin(w) ?? '–'} unit="min" label="Time" />
              <Stat value={workingSets(w)} unit="sets" label="Working sets" />
              <Stat value={w.effort ?? '–'} unit="/ 10" label="How hard" />
              <Stat value={fmtInt(w.sets.filter((s) => !s.warmup).reduce((t, s) => t + s.weight * (s.reps ?? 0), 0))} unit="kg" label="Volume" />
            </div>
          </Card>
          <Card title="Cardio">
            <ul className="list">
              {w.cardio.map((c) => (
                <li key={c.kind} style={{ padding: '8px 0' }}>
                  <span>
                    {c.kind === 'warmup' ? 'Warm-up' : 'Finisher'}
                    {c.equipment ? ` · ${c.equipment}` : ''}
                  </span>
                  <span className="figure">{c.minutes} min</span>
                </li>
              ))}
              {w.cardio.length === 0 ? <li className="muted">None logged.</li> : null}
            </ul>
          </Card>
          {w.notes ? (
            <Card title="Your note">
              <p style={{ margin: 0 }}>{w.notes}</p>
            </Card>
          ) : null}
          <InTheApp what="Live workout tracking" />
        </div>
      </div>
    </>
  );
}
