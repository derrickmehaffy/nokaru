import { useState } from 'react';
import { Link, useParams } from '@tanstack/react-router';
import type { MealEntry, WorkoutSession } from '@nokaru/shared/schemas';
import { addDays, formatLong, formatMedium, formatTime, relativeDay } from '../../data/dates';
import { useWrites } from '../../data/store';
import { Icon } from '../../ui/Icon';
import { Button, Empty, useToast } from '../../ui/kit';
import { Card, PageHead, fmtInt } from '../../ui/parts';
import { ACTIVITY_NAME, bodyWeightText, distanceText, emptyDay, kcalVsTarget, minutesBetween, plural, waterText, type Units } from './model';
import { buildReview, personalBests } from './review';
import { useDays } from './useDays';
import './history.css';

const SLOT_LABEL: Record<MealEntry['slot'], string> = { breakfast: 'Breakfast', lunch: 'Lunch', dinner: 'Dinner', snack: 'Snack' };
const SLOTS: MealEntry['slot'][] = ['breakfast', 'lunch', 'dinner', 'snack'];

/** How far back a day can be added to (history/logic.ts BACKFILL_DAYS: the server's one-year rule). */
const BACKFILL_DAYS = 365;

export function DayPage() {
  const { date } = useParams({ from: '/history/$date' });
  const { today, days, targets, units, rows } = useDays();
  const valid = /^\d{4}-\d{2}-\d{2}$/.test(date) && !Number.isNaN(Date.parse(`${date}T00:00:00Z`));
  if (!valid) {
    return (
      <>
        <PageHead title="History" />
        <Empty title="That isn’t a date" action={<Link to="/history">Back to history</Link>} />
      </>
    );
  }
  const day = days.get(date) ?? emptyDay(date);
  const future = date > today;
  const pbs = personalBests(rows.sessions);

  return (
    <>
      <Link to="/history" className="back-link">
        <Icon name="back" size={18} /> History
      </Link>
      <PageHead
        title={formatLong(date)}
        sub={[date === today ? 'Today' : relativeDay(date, today) === 'Yesterday' ? 'Yesterday' : null, day.dayOff ? 'Day off, not counted in averages' : null].filter(Boolean).join(' · ') || undefined}
        actions={
          <nav className="day-nav" aria-label="Other days">
            <Link to="/history/$date" params={{ date: addDays(date, -1) }} className="btn btn-quiet" aria-label={`Previous day, ${formatMedium(addDays(date, -1))}`}>
              <Icon name="back" size={18} /> Previous
            </Link>
            {addDays(date, 1) <= today ? (
              <Link to="/history/$date" params={{ date: addDays(date, 1) }} className="btn btn-quiet" aria-label={`Next day, ${formatMedium(addDays(date, 1))}`}>
                Next <Icon name="chevron" size={18} />
              </Link>
            ) : null}
          </nav>
        }
      />
      {future ? (
        <Empty title="This day hasn’t happened yet" action={<Link to="/history">Back to history</Link>} />
      ) : (
        <div className="split">
          <div className="stack">
            <Card
              title="Meals"
              id="meals"
              action={
                <Link to="/food" search={{ date }} className="t-label">
                  {day.meals.length ? 'Edit in Food' : 'Add in Food'}
                </Link>
              }
            >
              {day.meals.length === 0 ? (
                <p className="muted">Nothing logged on {date === today ? 'today' : formatMedium(date)}.</p>
              ) : (
                SLOTS.filter((s) => day.meals.some((m) => m.slot === s)).map((s) => (
                  <section key={s} aria-labelledby={`slot-${s}`}>
                    <h3 id={`slot-${s}`} className="t-label muted slot-head">
                      {SLOT_LABEL[s]}
                    </h3>
                    <ul className="list">
                      {day.meals
                        .filter((m) => m.slot === s)
                        .map((m) => (
                          <MealRow key={m.clientId} m={m as MealEntry & { documentId: string }} />
                        ))}
                    </ul>
                  </section>
                ))
              )}
            </Card>
            <Card title="Workouts" id="workouts">
              {day.gym.length + day.activities.length === 0 ? (
                <p className="muted">No workouts on this day.</p>
              ) : (
                <ul className="list">
                  {day.gym.map((s) => (
                    <GymRow key={s.clientId} s={s} pb={pbs.has((s as { documentId?: string }).documentId ?? s.clientId)} />
                  ))}
                  {day.activities.map((a) => {
                    const id = (a as { documentId?: string }).documentId ?? a.clientId;
                    const min = Math.max(1, Math.round(a.movingSeconds / 60));
                    const sub = [`${min} min moving`, a.distanceM ? distanceText(a.distanceM, units) : null, a.effort != null ? `Effort ${a.effort}` : null, a.source === 'health_connect' ? 'from Health Connect' : null].filter(Boolean).join(' · ');
                    return (
                      <li key={a.clientId}>
                        <Link to="/history/activity/$id" params={{ id }} className="row-link main-col">
                          <span className="title">{ACTIVITY_NAME[a.type]}</span>
                          <span className="sub" style={{ display: 'block' }}>
                            {formatTime(a.startedAt)} · {sub}
                          </span>
                        </Link>
                        <Icon name="chevron" size={18} />
                      </li>
                    );
                  })}
                </ul>
              )}
            </Card>
          </div>
          <aside className="stack sticky" aria-label="The day in numbers">
            <DayFactsCard date={date} units={units} calorieTarget={targets?.calories ?? null} proteinTarget={targets?.proteinG ?? null} day={day} today={today} />
            <DayOffCard date={date} today={today} dayOff={day.dayOff} />
          </aside>
        </div>
      )}
    </>
  );
}

function MealRow({ m }: { m: MealEntry & { documentId: string } }) {
  const items = (m.items ?? []).map((i) => i.name).filter(Boolean);
  const pending = m.calories == null;
  return (
    <li className="meal-row">
      <div className="main-col">
        <Link to="/food" search={{ date: m.localDate, meal: m.documentId }} className="row-link title">
          {m.description}
        </Link>
        <div className="sub">
          {formatTime(m.eatenAt)}
          {items.length > 1 ? ` · ${items.slice(0, 4).join(', ')}${items.length > 4 ? ` and ${items.length - 4} more` : ''}` : ''}
          {m.servings && m.servings !== 1 ? ` · ${m.servings} servings` : ''}
        </div>
      </div>
      <div className="figure">
        {pending ? (
          <span className="muted">{m.estimateStatus === 'failed' ? 'Add numbers' : 'Estimating'}</span>
        ) : (
          <>
            {fmtInt(m.calories ?? 0)} kcal
            <small>{Math.round(m.proteinG ?? 0)} g protein</small>
          </>
        )}
      </div>
    </li>
  );
}

function GymRow({ s, pb }: { s: WorkoutSession; pb: boolean }) {
  const r = buildReview(s);
  const min = minutesBetween(s.startedAt, s.endedAt);
  const detail = [min ? `${min} min` : 'not finished', r.walkOnly ? null : plural(r.totals.setsDone, 'set'), s.effort != null ? `Effort ${s.effort}` : null].filter(Boolean).join(' · ');
  const id = (s as { documentId?: string }).documentId ?? s.clientId;
  return (
    <li>
      <Link to="/history/session/$id" params={{ id }} className="row-link main-col">
        <span className="title">{r.walkOnly ? 'Incline walk' : 'Gym session'}</span>
        <span className="sub" style={{ display: 'block' }}>
          {formatTime(s.startedAt)} · {detail}
        </span>
      </Link>
      {pb ? <span className="chip pb">Personal best</span> : <Icon name="chevron" size={18} />}
    </li>
  );
}

function DayFactsCard({ date, day, units, calorieTarget, proteinTarget, today }: { date: string; day: ReturnType<typeof emptyDay>; units: Units; calorieTarget: number | null; proteinTarget: number | null; today: string }) {
  const vs = day.calories != null && !day.kcalPending && date !== today && !day.dayOff ? kcalVsTarget(day.calories, calorieTarget) : null;
  return (
    <Card title="The day">
      <div className="hero-kcal">
        <span className="t-hero" style={{ color: day.calories != null ? 'var(--accent)' : undefined }}>
          {day.calories != null ? fmtInt(day.calories) : '–'}
        </span>
        <span className="muted">kcal{day.kcalPending ? ' so far, one still estimating' : ''}</span>
      </div>
      <p className="muted t-label" style={{ margin: '4px 0 8px' }}>
        {day.calories == null ? 'No meals logged' : [vs ? `${vs[0].toUpperCase()}${vs.slice(1)}` : null, calorieTarget ? `target ${fmtInt(calorieTarget)}` : null].filter(Boolean).join(' · ') || ' '}
      </p>
      <dl className="facts">
        <div>
          <dt>Protein</dt>
          <dd>
            {day.proteinG != null ? <span className="num">{Math.round(day.proteinG)} g</span> : '–'}
            {proteinTarget && day.proteinG != null ? <span className="muted"> of {proteinTarget} g</span> : null}
          </dd>
        </div>
        <div>
          <dt>Water</dt>
          <dd>{day.waterMl != null ? <span className="num">{waterText(day.waterMl, units)}</span> : '–'}</dd>
        </div>
        <div>
          <dt>Steps</dt>
          <dd>{day.steps != null ? <span className="num">{fmtInt(day.steps)}</span> : '–'}</dd>
        </div>
        <div>
          <dt>Weigh-in</dt>
          <dd>
            {day.weightKg != null ? <span className="num">{bodyWeightText(day.weightKg, units)}</span> : '–'}
            {day.weighIns.length > 1 ? <span className="muted"> ({day.weighIns.length} that day)</span> : null}
          </dd>
        </div>
      </dl>
    </Card>
  );
}

function DayOffCard({ date, today, dayOff }: { date: string; today: string; dayOff: ReturnType<typeof emptyDay>['dayOff'] }) {
  const { create, remove, restore } = useWrites();
  const { toast, fail } = useToast();
  const [busy, setBusy] = useState(false);
  const canAdd = date >= addDays(today, -BACKFILL_DAYS);
  const day = date === today ? 'today' : formatMedium(date);

  const mark = async () => {
    setBusy(true);
    try {
      const row = await create('day-offs', { localDate: date, note: null });
      toast('Marked as a day off', { label: 'Undo', run: () => void remove('day-offs', row.documentId).catch(fail) });
    } catch (e) {
      fail(e);
    } finally {
      setBusy(false);
    }
  };
  const unmark = async () => {
    if (!dayOff) return;
    const row = dayOff as typeof dayOff & { documentId: string; updatedAt: string };
    setBusy(true);
    try {
      await remove('day-offs', row.documentId);
      toast('Day off removed', { label: 'Undo', run: () => void restore('day-offs', row).catch(fail) });
    } catch (e) {
      fail(e);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Card title="Day off">
      {dayOff ? (
        <>
          <p style={{ margin: '0 0 12px' }}>{day[0].toUpperCase() + day.slice(1)} is a day off. It isn’t counted in your averages or the check-in.</p>
          {dayOff.note ? <p className="muted">{dayOff.note}</p> : null}
          <Button icon="undo" busy={busy} onClick={unmark}>
            Not a day off
          </Button>
        </>
      ) : (
        <>
          <p className="muted" style={{ margin: '0 0 12px' }}>
            A day off isn’t counted in your averages or the check-in.
          </p>
          {canAdd ? (
            <Button icon="off" busy={busy} onClick={mark}>
              Mark {day} as a day off
            </Button>
          ) : (
            <p className="muted t-label">Days more than a year ago can be looked at, but not added to.</p>
          )}
        </>
      )}
    </Card>
  );
}
