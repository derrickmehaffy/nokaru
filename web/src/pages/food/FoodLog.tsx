/**
 * /food: the food log by day. Desktop: the week's days on the left (calories and protein each, a
 * week average below), the chosen day's meals by slot on the right. Phone: the week as a strip of
 * seven days above the day. `?date=YYYY-MM-DD` picks the day; `?meal=<id>` opens a meal's panel.
 */
import { getRouteApi, useNavigate } from '@tanstack/react-router';
import { useMemo, useState } from 'react';
import { addDays, formatLong, formatMedium, formatShort, relativeDay, weekStart } from '../../data/dates';
import { useWrites } from '../../data/store';
import { Button, Empty, Input, useToast } from '../../ui/kit';
import { Icon } from '../../ui/Icon';
import { Meter, PageHead } from '../../ui/parts';
import { FoodNav } from './FoodNav';
import { useFood, useMealsByDate, usePendingRefresh } from './hooks';
import { LogMealPanel } from './LogMealPanel';
import { MealPanel } from './MealPanel';
import {
  copiedMeal,
  dayTotals,
  eatenText,
  gramsText,
  groupInt,
  guessCount,
  isLabelExact,
  mealStatus,
  SLOT_LABEL,
  SLOT_ONE,
  SLOTS,
  slotNow,
  timeText,
  toCheckText,
  zonedIso,
  nowWall,
  type MealRow,
  type Slot,
} from './logic';
import type { FoodSearch } from './routes';
import './food.css';

const route = getRouteApi('/food');

export function FoodLog() {
  const search = route.useSearch();
  const navigate = useNavigate();
  const f = useFood();
  usePendingRefresh(f.meals);
  const { today, tz } = f;
  const date = search.date && search.date <= today ? search.date : today;
  const byDate = useMealsByDate(f.meals);
  const [logFor, setLogFor] = useState<{ slot: Slot | null } | null>(null);

  const go = (d: string) => void navigate({ to: '/food', search: (s: FoodSearch) => ({ ...s, date: d >= today ? undefined : d, meal: undefined }) });
  const openMeal = (id: string) => void navigate({ to: '/food', search: (s: FoodSearch) => ({ ...s, meal: id }) });
  const closeMeal = () => void navigate({ to: '/food', search: (s: FoodSearch) => ({ ...s, meal: undefined }), replace: true });

  const meals = byDate.get(date) ?? [];
  const openRow = search.meal ? (f.meals.find((m) => m.documentId === search.meal) ?? null) : null;

  return (
    <>
      <PageHead
        title="Food"
        sub={date === today ? `Today, ${formatLong(date)}` : `${relativeDay(date, today) === 'Yesterday' ? 'Yesterday, ' : ''}${formatLong(date)}`}
        actions={
          <Button tone="primary" icon="plus" onClick={() => setLogFor({ slot: null })}>
            Log a meal
          </Button>
        }
      />
      <FoodNav myFoodsOn={f.myFoodsOn} />
      <div className="food-layout">
        <WeekColumn date={date} today={today} byDate={byDate} targets={f.targets} onPick={go} />
        <DayView date={date} today={today} tz={tz} meals={meals} targets={f.targets} amountQuestionsOn={f.amountQuestionsOn} onOpen={openMeal} onLog={(slot) => setLogFor({ slot })} />
      </div>
      <LogMealPanel open={logFor !== null} onClose={() => setLogFor(null)} date={date} today={today} initialSlot={logFor?.slot ?? null} tz={tz} saved={f.saved} foods={f.myFoodsOn ? f.foods : null} />
      <MealPanel meal={openRow} missing={Boolean(search.meal) && !openRow} onClose={closeMeal} tz={tz} today={today} saved={f.saved} foods={f.myFoodsOn ? f.foods : null} amountQuestionsOn={f.amountQuestionsOn} />
    </>
  );
}

type Targets = { calories: number | null; proteinG: number | null };

function WeekColumn({ date, today, byDate, targets, onPick }: { date: string; today: string; byDate: Map<string, MealRow[]>; targets: Targets; onPick: (d: string) => void }) {
  const start = weekStart(date);
  const days = Array.from({ length: 7 }, (_, i) => addDays(start, i));
  const rows = days.map((d) => {
    const ms = byDate.get(d) ?? [];
    return { date: d, n: ms.length, ...dayTotals(ms) };
  });
  const logged = rows.filter((r) => r.n > 0 && r.date <= today);
  const avg = (k: 'calories' | 'proteinG') => (logged.length ? logged.reduce((a, r) => a + r[k], 0) / logged.length : null);
  const scale = Math.max(targets.calories ?? 0, ...rows.map((r) => r.calories), 1);
  const nextWeek = addDays(start, 7);
  return (
    <aside className="card week-col" aria-label="Week">
      <div className="week-head">
        <button type="button" className="icon-btn" aria-label="Previous week" onClick={() => onPick(addDays(date, -7))}>
          <Icon name="chevronLeft" size={20} />
        </button>
        <h2 className="week-title">
          {formatShort(start)} – {formatShort(addDays(start, 6))}
        </h2>
        <button type="button" className="icon-btn" aria-label="Next week" onClick={() => onPick(addDays(date, 7) > today ? today : addDays(date, 7))} disabled={nextWeek > today}>
          <Icon name="chevronRight" size={20} />
        </button>
      </div>
      <ol className="week-days">
        {rows.map((r) => {
          const future = r.date > today;
          const current = r.date === date;
          return (
            <li key={r.date}>
              <button type="button" className="day-btn" aria-current={current ? 'date' : undefined} disabled={future} onClick={() => onPick(r.date)}>
                <span className="d-name">
                  <span className="d-wd" aria-hidden="true">
                    {formatMedium(r.date).split(' ')[0].replace(',', '')}
                  </span>
                  <span className="d-num num" aria-hidden="true">
                    {Number(r.date.slice(8))}
                  </span>
                  <span className="sr-only">{r.date === today ? `Today, ${formatLong(r.date)}` : formatLong(r.date)}</span>
                </span>
                <span className="d-figs num">
                  {r.n ? (
                    <>
                      <span className="d-kcal">
                        {groupInt(r.calories)}
                        <span className="unit"> kcal</span>
                      </span>
                      <span className="d-protein">
                        {Math.round(r.proteinG)}
                        <span className="unit"> g protein</span>
                      </span>
                    </>
                  ) : (
                    <span className="d-none">{future ? '' : 'Nothing logged'}</span>
                  )}
                </span>
                <span className="d-bar" aria-hidden="true">
                  <span style={{ width: `${Math.min(100, (r.calories / scale) * 100)}%` }} />
                </span>
              </button>
            </li>
          );
        })}
      </ol>
      <div className="week-foot">
        <label className="go-day">
          <span className="t-label muted">Go to a day</span>
          <Input type="date" value={date} max={today} onChange={(e) => e.target.value && onPick(e.target.value)} />
        </label>
        {date !== today ? <Button onClick={() => onPick(today)}>Today</Button> : null}
      </div>
      <dl className="week-avg">
        <div>
          <dt>Average a logged day</dt>
          <dd className="num">{avg('calories') == null ? '–' : `${groupInt(avg('calories') as number)} kcal`}</dd>
        </div>
        <div>
          <dt>Protein a logged day</dt>
          <dd className="num">{avg('proteinG') == null ? '–' : `${Math.round(avg('proteinG') as number)} g`}</dd>
        </div>
        <div>
          <dt>Days logged</dt>
          <dd className="num">
            {logged.length} of {rows.filter((r) => r.date <= today).length}
          </dd>
        </div>
      </dl>
    </aside>
  );
}

function DayView({
  date,
  today,
  tz,
  meals,
  targets,
  amountQuestionsOn,
  onOpen,
  onLog,
}: {
  date: string;
  today: string;
  tz: string;
  meals: MealRow[];
  targets: Targets;
  amountQuestionsOn: boolean;
  onOpen: (id: string) => void;
  onLog: (slot: Slot) => void;
}) {
  const t = dayTotals(meals);
  const estimating = meals.filter((m) => mealStatus(m) === 'estimating').length;
  const bySlot = useMemo(() => new Map(SLOTS.map((s) => [s, meals.filter((m) => m.slot === s)])), [meals]);
  const { create, remove } = useWrites();
  const { toast, fail } = useToast();
  const [copying, setCopying] = useState(false);
  const copyable = meals.filter((m) => m.calories != null);

  async function copyDay() {
    setCopying(true);
    const made: string[] = [];
    try {
      const at = zonedIso(today, nowWall(tz), tz);
      for (const m of copyable) {
        const row = await create('meal-entries', { ...copiedMeal(m), slot: m.slot, localDate: today, eatenAt: at });
        made.push(row.documentId);
      }
      toast(made.length === 1 ? 'Copied 1 meal to today' : `Copied ${made.length} meals to today`, {
        label: 'Undo',
        run: () => void Promise.all(made.map((id) => remove('meal-entries', id))).catch(fail),
      });
    } catch (e) {
      fail(e);
    } finally {
      setCopying(false);
    }
  }

  const diff = targets.calories != null ? targets.calories - t.calories : null;
  return (
    <section className="day-view" aria-labelledby="day-h">
      <h2 id="day-h" className="sr-only">
        {date === today ? 'Today' : formatLong(date)}
      </h2>
      <div className="card day-totals">
        <div className="tot">
          <p className="tot-label">Calories</p>
          <p className="t-hero tot-value">
            {groupInt(t.calories)}
            <small> {targets.calories != null ? `of ${groupInt(targets.calories)} kcal` : 'kcal'}</small>
          </p>
          {targets.calories != null ? <Meter value={t.calories} max={targets.calories} label="Calories eaten against your target" /> : null}
          <p className="tot-sub">
            {diff == null || !meals.length ? (meals.length ? `${meals.length} ${meals.length === 1 ? 'meal' : 'meals'}` : 'Nothing logged yet') : Math.abs(diff) <= 50 ? 'Right around your target' : diff > 0 ? `${groupInt(diff)} kcal left` : `~${groupInt(Math.round(-diff / 10) * 10)} kcal more than your target`}
            {estimating ? ` · ${estimating} estimating` : ''}
          </p>
        </div>
        <div className="tot">
          <p className="tot-label">Protein</p>
          <p className="t-hero tot-value protein">
            {Math.round(t.proteinG)}
            <small> {targets.proteinG != null ? `of ${targets.proteinG} g` : 'g'}</small>
          </p>
          {targets.proteinG != null ? <Meter value={t.proteinG} max={targets.proteinG} kind="protein" label="Protein eaten against your target" /> : null}
          <p className="tot-sub">{meals.length ? `${gramsText(t.proteinG)} g across ${meals.length} ${meals.length === 1 ? 'meal' : 'meals'}` : ' '}</p>
        </div>
      </div>

      {meals.length === 0 ? (
        <Empty title={date === today ? 'Nothing logged today yet' : 'Nothing logged on this day'} action={<Button tone="primary" icon="plus" onClick={() => onLog(date === today ? slotNow(tz) : 'lunch')}>Log a meal</Button>}>
          Describe what you ate and Nokaru estimates it, or log one of your usuals.
        </Empty>
      ) : null}

      <div className="slots">
        {SLOTS.map((s) => {
          const ms = bySlot.get(s) ?? [];
          if (!ms.length && meals.length === 0) return null;
          const st = dayTotals(ms);
          return (
            <section key={s} className="card slot" aria-labelledby={`slot-${s}`}>
              <header className="slot-head">
                <h3 id={`slot-${s}`}>{SLOT_LABEL[s]}</h3>
                {ms.length ? (
                  <span className="muted num t-label">
                    {groupInt(st.calories)} kcal · {Math.round(st.proteinG)} g
                  </span>
                ) : null}
                <Button className="small" icon="plus" tone="ghost" onClick={() => onLog(s)} aria-label={`Add to ${SLOT_ONE[s].toLowerCase()}`}>
                  Add
                </Button>
              </header>
              {ms.length ? (
                <ul className="meal-list">
                  {ms.map((m) => (
                    <MealLine key={m.documentId} m={m} tz={tz} amountQuestionsOn={amountQuestionsOn} onOpen={onOpen} />
                  ))}
                </ul>
              ) : (
                <p className="muted slot-empty">Nothing logged</p>
              )}
            </section>
          );
        })}
      </div>

      {date !== today && copyable.length ? (
        <div className="toolbar day-foot">
          <Button icon="copy" onClick={() => void copyDay()} busy={copying}>
            Copy this day to today
          </Button>
          <span className="muted t-caption">The same numbers, as new meals. Nothing is estimated again.</span>
        </div>
      ) : null}
    </section>
  );
}

function MealLine({ m, tz, amountQuestionsOn, onOpen }: { m: MealRow; tz: string; amountQuestionsOn: boolean; onOpen: (id: string) => void }) {
  const status = mealStatus(m);
  const pending = m.documentId.startsWith('pending:');
  const eaten = eatenText(m.servings);
  const guesses = amountQuestionsOn ? guessCount(m.items) : 0;
  const approx = status === 'estimated' || status === 'low';
  return (
    <li>
      <button type="button" className="meal-line" onClick={() => onOpen(m.documentId)} disabled={pending}>
        <span className="ml-main">
          <span className="ml-title">{m.description}</span>
          <span className="ml-sub">
            <span className="num">{timeText(m.eatenAt, tz)}</span>
            {eaten ? <span> · {eaten}</span> : null}
            {isLabelExact(m) ? <span> · From label</span> : null}
            {m.correction ? <span> · Fixed</span> : null}
            {status === 'low' ? <span> · Check items</span> : null}
            {guesses ? <span> · {toCheckText(guesses)}</span> : null}
          </span>
        </span>
        <span className={`ml-figs num status-${status}`}>
          {status === 'estimating' || pending ? (
            <span className="ml-state">
              <span className="spinner" aria-hidden="true" />
              Estimating…
            </span>
          ) : status === 'failed' || status === 'limit' ? (
            <span className="ml-state">{status === 'limit' ? 'Estimates used up' : 'Couldn’t estimate'} · add numbers</span>
          ) : (
            <>
              <span className="ml-kcal">
                {approx ? '~' : ''}
                {groupInt(m.calories ?? 0)} kcal
              </span>
              <span className="ml-protein">{Math.round(m.proteinG ?? 0)} g protein</span>
            </>
          )}
        </span>
        <Icon name="chevron" size={18} />
      </button>
    </li>
  );
}
