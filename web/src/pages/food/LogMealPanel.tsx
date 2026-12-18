/**
 * Log a meal: describe it (the server estimates), or log one of My usuals, a leftover, or foods from
 * My foods with their servings. The slot and time are set once, above the ways to log.
 */
import { useEffect, useMemo, useState } from 'react';
import { useWrites } from '../../data/store';
import { formatLong } from '../../data/dates';
import { Button, Field, Input, Panel, Select, Stepper, TextArea, useToast } from '../../ui/kit';
import { Seg } from '../../ui/parts';
import {
  expiryText,
  filterFoods,
  foodNumbers,
  foodsRanked,
  gramsText,
  groupInt,
  itemFromFood,
  leftoverTitle,
  liveLeftovers,
  MAX_DESCRIPTION,
  mealFromSaved,
  nowWall,
  SLOT_LABEL,
  SLOT_ONE,
  SLOTS,
  slotNow,
  totalsOf,
  usesText,
  usualsOf,
  zonedIso,
  type FoodRow,
  type SavedRow,
  type Slot,
} from './logic';

type Way = 'describe' | 'usuals' | 'leftovers' | 'foods';

export function LogMealPanel({
  open,
  onClose,
  date,
  today,
  initialSlot,
  tz,
  saved,
  foods,
}: {
  open: boolean;
  onClose: () => void;
  date: string;
  today: string;
  initialSlot: Slot | null;
  tz: string;
  saved: SavedRow[];
  foods: FoodRow[] | null;
}) {
  const { create, remove, reload } = useWrites();
  const { toast, fail } = useToast();
  const [way, setWay] = useState<Way>('describe');
  const [slot, setSlot] = useState<Slot>('lunch');
  const [time, setTime] = useState('12:00');
  const [text, setText] = useState('');
  const [restaurant, setRestaurant] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [query, setQuery] = useState('');
  const [basket, setBasket] = useState<{ food: FoodRow; servings: number }[]>([]);
  const [foodsName, setFoodsName] = useState('');

  const usuals = useMemo(() => usualsOf(saved), [saved]);
  const leftovers = useMemo(() => liveLeftovers(saved), [saved]);

  // Fresh each time it opens: the slot asked for, or the one for now; the time now on today, noon-ish on another day.
  useEffect(() => {
    if (!open) return;
    const isToday = date === today;
    const t = isToday ? nowWall(tz) : initialSlot ? SLOT_TIME[initialSlot] : '12:00';
    setTime(t);
    setSlot(initialSlot ?? (isToday ? slotNow(tz) : 'lunch'));
    setText('');
    setRestaurant(false);
    setError(null);
    setBasket([]);
    setFoodsName('');
    setQuery('');
    setWay('describe');
  }, [open, date, today, initialSlot, tz]);

  const when = () => ({ eatenAt: zonedIso(date, time || '12:00', tz), localDate: date, slot });

  /** One create, a toast with Undo, the panel closed. */
  async function log(key: string, data: Record<string, unknown>, said: string, after?: () => void) {
    setBusy(key);
    try {
      const row = await create('meal-entries', { ...when(), ...data });
      after?.();
      onClose();
      toast(said, {
        label: 'Undo',
        run: () =>
          void remove('meal-entries', row.documentId)
            .then(() => after?.())
            .catch(fail),
      });
    } catch (e) {
      fail(e);
    } finally {
      setBusy(null);
    }
  }

  const ways: { value: Way; label: string }[] = [
    { value: 'describe', label: 'Describe' },
    { value: 'usuals', label: 'My usuals' },
    ...(leftovers.length ? [{ value: 'leftovers' as const, label: 'Leftovers' }] : []),
    ...(foods ? [{ value: 'foods' as const, label: 'My foods' }] : []),
  ];

  const ranked = useMemo(() => (foods ? foodsRanked(foods) : []), [foods]);
  const basketItems = basket.map((b) => itemFromFood(b.food, b.servings));
  const basketTotal = totalsOf(basketItems);

  return (
    <Panel open={open} onClose={onClose} title="Log a meal" wide>
      <p className="muted">{date === today ? `Today, ${formatLong(date)}` : formatLong(date)}</p>
      <div className="form-row">
        <Field label="Meal">
          {(p) => (
            <Select {...p} value={slot} onChange={(e) => setSlot(e.target.value as Slot)}>
              {SLOTS.map((s) => (
                <option key={s} value={s}>
                  {SLOT_ONE[s]}
                </option>
              ))}
            </Select>
          )}
        </Field>
        <Field label="Time">{(p) => <Input {...p} type="time" value={time} onChange={(e) => setTime(e.target.value)} required />}</Field>
      </div>

      <Seg label="How to log it" options={ways} value={way} onChange={setWay} />

      {way === 'describe' ? (
        <form
          className="stack"
          onSubmit={(e) => {
            e.preventDefault();
            const t = text.trim();
            if (!t) return setError('Say what you ate, in a few words.');
            void log('describe', { description: t.slice(0, MAX_DESCRIPTION), calories: null, proteinG: null, source: 'ai', ...(restaurant ? { restaurantPortion: true } : {}) }, 'Meal logged');
          }}
        >
          <Field label="What did you eat?" hint="Nokaru estimates the calories and protein. Amounts help: “2 eggs, 1 slice toast”." error={error}>
            {(p) => (
              <TextArea
                {...p}
                value={text}
                maxLength={MAX_DESCRIPTION}
                rows={3}
                onChange={(e) => {
                  setText(e.target.value);
                  setError(null);
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && !e.shiftKey) {
                    e.preventDefault();
                    e.currentTarget.form?.requestSubmit();
                  }
                }}
              />
            )}
          </Field>
          <label className="check">
            <input type="checkbox" checked={restaurant} onChange={(e) => setRestaurant(e.target.checked)} />
            <span>
              Restaurant portion
              <span className="field-hint">On for restaurant and takeout meals. They’re usually bigger than home portions.</span>
            </span>
          </label>
          <div className="toolbar">
            <Button type="submit" tone="primary" busy={busy === 'describe'}>
              Log meal
            </Button>
          </div>
        </form>
      ) : null}

      {way === 'usuals' ? (
        usuals.length ? (
          <ul className="list pick-rows">
            {usuals.map((u) => (
              <li key={u.documentId}>
                <div className="main-col">
                  <div className="title">{u.name}</div>
                  <div className="sub num">
                    {groupInt(u.calories)} kcal · {gramsText(u.proteinG)} g protein · {usesText(u.useCount)}
                  </div>
                </div>
                <Button onClick={() => void log(u.documentId, mealFromSaved(u), `Added ${u.name} to ${SLOT_LABEL[slot]}`, () => void reload('saved-meals'))} busy={busy === u.documentId} aria-label={`Log ${u.name}`}>
                  Log
                </Button>
              </li>
            ))}
          </ul>
        ) : (
          <p className="muted">No usuals yet. Open a meal you eat often and save it to My usuals.</p>
        )
      ) : null}

      {way === 'leftovers' ? (
        <ul className="list pick-rows">
          {leftovers.map((l) => (
            <li key={l.documentId}>
              <div className="main-col">
                <div className="title">{leftoverTitle(l.name)}</div>
                <div className="sub num">
                  {groupInt(l.calories)} kcal · {gramsText(l.proteinG)} g protein{l.expiresAt ? ` · until ${expiryText(l.expiresAt, tz)}` : ''}
                </div>
              </div>
              <Button onClick={() => void log(l.documentId, mealFromSaved(l), `Added ${l.name} to ${SLOT_LABEL[slot]}`, () => void reload('saved-meals'))} busy={busy === l.documentId} aria-label={`Log ${leftoverTitle(l.name)}`}>
                Log
              </Button>
            </li>
          ))}
        </ul>
      ) : null}

      {way === 'foods' && foods ? (
        <div className="stack">
          {foods.length === 0 ? <p className="muted">No foods yet. Add the ones you buy often in My foods.</p> : null}
          {foods.length ? <Input type="search" aria-label="Search my foods" placeholder="Search my foods" value={query} onChange={(e) => setQuery(e.target.value)} /> : null}
          <ul className="list pick-rows">
            {filterFoods(ranked, query)
              .slice(0, 12)
              .map((f) => {
                const inBasket = basket.find((b) => b.food.documentId === f.documentId);
                return (
                  <li key={f.documentId}>
                    <div className="main-col">
                      <div className="title">
                        {f.name}
                        {f.brand ? <span className="muted"> · {f.brand}</span> : null}
                      </div>
                      <div className="sub">{foodNumbers(f)}</div>
                    </div>
                    {inBasket ? (
                      <Stepper
                        label={`Servings of ${f.name}`}
                        value={inBasket.servings}
                        min={0}
                        max={20}
                        step={0.5}
                        decimals={2}
                        onChange={(v) => setBasket((b) => (v <= 0 ? b.filter((x) => x.food !== f) : b.map((x) => (x.food === f ? { ...x, servings: v } : x))))}
                      />
                    ) : (
                      <Button icon="plus" onClick={() => setBasket((b) => [...b, { food: f, servings: 1 }])} aria-label={`Add ${f.name}`}>
                        Add
                      </Button>
                    )}
                  </li>
                );
              })}
          </ul>
          {basket.length ? (
            <form
              className="stack basket"
              onSubmit={(e) => {
                e.preventDefault();
                const description = (foodsName.trim() || basket.map((b) => b.food.name).join(', ')).slice(0, MAX_DESCRIPTION);
                void log('foods', { description, items: basketItems, ...basketTotal, source: 'manual' }, 'Meal logged', () => void reload('my-foods'));
              }}
            >
              <p className="num">
                <strong>{basket.length === 1 ? '1 food' : `${basket.length} foods`}</strong> · {groupInt(basketTotal.calories)} kcal · {gramsText(basketTotal.proteinG)} g protein
              </p>
              <Field label="Meal name, optional" hint="Left empty, the foods’ names are used.">
                {(p) => <Input {...p} value={foodsName} maxLength={MAX_DESCRIPTION} onChange={(e) => setFoodsName(e.target.value)} />}
              </Field>
              <div className="toolbar">
                <Button type="submit" tone="primary" busy={busy === 'foods'}>
                  Log meal
                </Button>
              </div>
            </form>
          ) : null}
        </div>
      ) : null}
    </Panel>
  );
}

/** A plausible time for a slot on another day. */
const SLOT_TIME: Record<Slot, string> = { breakfast: '08:00', lunch: '12:30', dinner: '19:00', snack: '15:30' };
