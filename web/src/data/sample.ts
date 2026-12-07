/**
 * Synthetic sample data for the prototype. Everything here is made up, seeded so every load and
 * every screenshot is the same, and deliberately unlike any real user: a metric, mostly vegetarian
 * profile on a three-day machine plan. No real person's figures, foods or habits.
 */
import { addDays, dateRange, weekday } from './dates';
import type { Dataset, Meal, MealItem, Slot, StepsDay, WaterDay, WeighIn, Workout, WorkoutSet } from './types';

/** mulberry32: a tiny seeded PRNG, so the sample is the same on every load. */
function rng(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

type Dish = { description: string; items: MealItem[]; source?: Meal['source'] };
const item = (name: string, portion: string, calories: number, proteinG: number): MealItem => ({ name, portion, calories, proteinG });

const DISHES: Record<Slot, Dish[]> = {
  breakfast: [
    { description: 'Porridge with blueberries and honey', items: [item('Rolled oats', '50 g', 190, 6.5), item('Semi-skimmed milk', '200 ml', 98, 7), item('Blueberries', '80 g', 46, 0.6), item('Honey', '1 tsp', 21, 0)] },
    { description: 'Muesli with milk and raspberries', items: [item('Swiss-style muesli', '55 g', 201, 5.5), item('Semi-skimmed milk', '150 ml', 74, 5.3), item('Raspberries', '60 g', 31, 0.8)] },
    { description: 'Rye toast with hummus and tomato', items: [item('Rye bread', '2 slices', 166, 5.4), item('Hummus', '40 g', 112, 3.1), item('Tomato', '1 medium', 22, 1.1)], source: 'saved' },
    { description: 'Buckwheat pancakes with plum compote', items: [item('Buckwheat pancakes', '3 small', 260, 8.4), item('Plum compote', '60 g', 58, 0.4), item('Natural kefir', '100 ml', 52, 3.4)], source: 'recipe' },
  ],
  lunch: [
    { description: 'Lentil and carrot soup with a bread roll', items: [item('Red lentil soup', '400 ml', 290, 17), item('Wholemeal roll', '1 roll', 160, 6.2)], source: 'recipe' },
    { description: 'Falafel wrap with tabbouleh', items: [item('Falafel', '4 pieces', 230, 9), item('Flatbread', '1 large', 190, 6), item('Tabbouleh', '80 g', 95, 2.2), item('Tahini dressing', '1 tbsp', 89, 2.6)] },
    { description: 'Halloumi and roasted vegetable couscous', items: [item('Halloumi', '60 g', 190, 13.2), item('Couscous', '60 g dry', 215, 7.2), item('Roasted peppers and courgette', '150 g', 85, 2)] },
    { description: 'Minestrone with wholemeal bread', items: [item('Minestrone', '400 ml', 210, 9.5), item('Wholemeal bread', '1 slice', 95, 4), item('Parmesan', '10 g', 39, 3.6)], source: 'saved' },
    { description: 'Chickpea and spinach curry with naan', items: [item('Chickpea and spinach curry', '300 g', 360, 14.5), item('Naan', '½ naan', 155, 4.6)], source: 'recipe' },
  ],
  dinner: [
    { description: 'Tofu and broccoli noodle stir-fry', items: [item('Firm tofu', '150 g', 215, 23), item('Egg-free noodles', '75 g dry', 265, 9), item('Broccoli and pak choi', '150 g', 50, 4.2), item('Soy and ginger sauce', '2 tbsp', 40, 1.5)] },
    { description: 'Bean chilli with a baked potato', items: [item('Three-bean chilli', '350 g', 330, 17.5), item('Baked potato', '1 medium', 160, 4.3), item('Grated cheddar', '25 g', 104, 6.3)], source: 'recipe' },
    { description: 'Vegetable lasagne with side salad', items: [item('Vegetable lasagne', '1 portion', 480, 20), item('Mixed leaf salad', '1 bowl', 35, 1.5)] },
    { description: 'Paneer tikka with lentil dal', items: [item('Paneer tikka', '120 g', 330, 22), item('Yellow lentil dal', '200 g', 230, 13), item('Cucumber raita', '60 g', 40, 2.4)] },
    { description: 'Pasta with tomato, aubergine and mozzarella', items: [item('Wholewheat penne', '80 g dry', 280, 11), item('Tomato and aubergine sauce', '200 g', 120, 3), item('Mozzarella', '40 g', 100, 7.4)], source: 'photo' },
  ],
  snack: [
    { description: 'A pear', items: [item('Pear', '1 medium', 96, 0.6)] },
    { description: 'Oatcakes with cheddar', items: [item('Oatcakes', '3', 135, 3.3), item('Cheddar', '20 g', 83, 5)], source: 'saved' },
    { description: 'Hummus and carrot sticks', items: [item('Hummus', '50 g', 140, 3.9), item('Carrot sticks', '100 g', 41, 0.9)] },
    { description: 'Kefir', items: [item('Natural kefir', '250 ml', 130, 8.5)], source: 'label' },
    { description: 'Dark chocolate, two squares', items: [item('Dark chocolate, 70%', '20 g', 120, 1.6)], source: 'label' },
  ],
};

const SLOT_HOURS: Record<Slot, number> = { breakfast: 8, lunch: 13, dinner: 19, snack: 16 };

/** The plan's six strength slots, with a starting weight (kg) and the step per increase. */
const LIFTS: { id: string; start: number; step: number }[] = [
  { id: 'leg-press', start: 45, step: 5 },
  { id: 'chest-press', start: 15, step: 2.5 },
  { id: 'seated-row', start: 20, step: 2.5 },
  { id: 'lat-pulldown', start: 22.5, step: 2.5 },
  { id: 'seated-leg-curl', start: 15, step: 2.5 },
  { id: 'shoulder-press', start: 10, step: 2.5 },
];

const HISTORY_DAYS = 200;
const PLAN_START_DAYS_AGO = 68; // about ten weeks of a three-day plan

/** A local wall-clock time on `date`, as an ISO instant (so 08:00 shows as 08:00 in the browser's zone). */
const iso = (date: string, hour: number, minute = 0) => {
  const [y, m, d] = date.split('-').map(Number);
  return new Date(y, m - 1, d, hour, minute).toISOString();
};

export function sampleDataset(today: string): Dataset {
  const r = rng(20261207);
  const pick = <T,>(xs: readonly T[]): T => xs[Math.floor(r() * xs.length)];
  const from = addDays(today, -HISTORY_DAYS + 1);
  const days = dateRange(from, today);

  const daysOff = days.filter((_d, i) => i % 23 === 11).map((localDate) => ({ localDate }));
  const off = new Set(daysOff.map((d) => d.localDate));

  // Meals: three a day plus a snack most days; today only up to lunch.
  const meals: Meal[] = [];
  for (const d of days) {
    if (off.has(d)) continue;
    const slots: Slot[] = d === today ? ['breakfast', 'lunch', 'snack'] : r() < 0.7 ? ['breakfast', 'lunch', 'snack', 'dinner'] : ['breakfast', 'lunch', 'dinner'];
    for (const slot of slots) {
      const dish = pick(DISHES[slot]);
      const scale = 1.05 + r() * 0.3;
      const items = dish.items.map((i) => ({ ...i, calories: Math.round(i.calories * scale), proteinG: Math.round(i.proteinG * scale * 10) / 10 }));
      meals.push({
        id: `meal-${d}-${slot}`,
        localDate: d,
        eatenAt: iso(d, SLOT_HOURS[slot], Math.floor(r() * 50)),
        slot,
        description: dish.description,
        items,
        calories: items.reduce((s, i) => s + i.calories, 0),
        proteinG: Math.round(items.reduce((s, i) => s + i.proteinG, 0) * 10) / 10,
        source: dish.source ?? 'ai',
        edited: r() < 0.08,
      });
    }
  }

  // Weigh-ins: a smart scale most mornings, a slow loss with day-to-day noise.
  const weighIns: WeighIn[] = [];
  days.forEach((d, i) => {
    if (r() < 0.28) return;
    const underlying = 74.2 - (i / HISTORY_DAYS) * 6.2 + Math.sin(i / 9) * 0.25;
    const weightKg = Math.round((underlying + (r() - 0.5) * 1.1) * 10) / 10;
    weighIns.push({ id: `w-${d}`, localDate: d, measuredAt: iso(d, 7, Math.floor(r() * 40)), weightKg, source: r() < 0.85 ? 'health_connect' : 'manual' });
  });

  const steps: StepsDay[] = days.map((d) => {
    const weekend = weekday(d) >= 5;
    const base = weekend ? 11_500 : 8_600;
    const n = d === today ? 4_120 : Math.max(1_800, Math.round(base + (r() - 0.5) * 6_000));
    return { localDate: d, steps: n, source: 'health_connect' };
  });

  const water: WaterDay[] = days.map((d) => {
    const drinks = d === today ? 3 : 4 + Math.floor(r() * 5);
    return { localDate: d, drinks, totalMl: d === today ? 750 : drinks * 250 + Math.round(r() * 2) * 125 };
  });

  // Workouts: Monday, Wednesday and Friday, from ten weeks ago, with a missed session now and then.
  const workouts: Workout[] = [];
  const reached = new Map(LIFTS.map((l) => [l.id, l.start]));
  const streak = new Map(LIFTS.map((l) => [l.id, 0]));
  let seq = 0;
  for (const d of dateRange(addDays(today, -PLAN_START_DAYS_AGO), addDays(today, -1))) {
    if (![0, 2, 4].includes(weekday(d)) || off.has(d) || r() < 0.08) continue;
    seq += 1;
    const planWeek = Math.min(12, Math.ceil(seq / 3));
    const sets: WorkoutSet[] = [];
    for (const lift of LIFTS) {
      const w = reached.get(lift.id)!;
      let i = 0;
      sets.push({ exerciseId: lift.id, swapId: null, setIndex: i++, warmup: true, weight: Math.round((w * 0.5) / 2.5) * 2.5, unit: 'kg', reps: 10, done: true });
      const working = planWeek === 1 ? 2 : lift.id === 'shoulder-press' ? 2 : r() < 0.4 ? 3 : 2;
      let allTop = true;
      for (let k = 0; k < working; k++) {
        const reps = Math.min(12, 9 + Math.floor(r() * 4) + (streak.get(lift.id)! > 0 ? 1 : 0));
        if (reps < 12) allTop = false;
        sets.push({ exerciseId: lift.id, swapId: null, setIndex: i++, warmup: false, weight: w, unit: 'kg', reps, done: true });
      }
      if (allTop) {
        reached.set(lift.id, w + lift.step);
        streak.set(lift.id, 0);
      } else streak.set(lift.id, streak.get(lift.id)! + 1);
    }
    const start = 17 + Math.floor(r() * 2);
    workouts.push({
      id: `gym-${d}`,
      localDate: d,
      startedAt: iso(d, start, 10),
      endedAt: iso(d, start + 1, 5 + Math.floor(r() * 20)),
      sequenceNo: seq,
      planWeek,
      gymName: 'Riverside leisure centre',
      sets,
      cardio: [
        { kind: 'warmup', equipment: 'Bike', minutes: 5 },
        { kind: 'finisher', equipment: planWeek >= 5 ? 'Incline walk' : 'Easy walk', minutes: planWeek >= 5 ? 15 : 10 },
      ],
      effort: 4 + Math.floor(r() * 4),
      notes: r() < 0.15 ? 'Felt strong today.' : null,
      deletedAt: null,
    });
  }

  return {
    origin: { kind: 'sample' },
    today,
    profile: { displayName: 'Sample user', email: 'sample@example.test', units: 'kg', timeZone: 'UTC' },
    targets: { calories: 1650, proteinG: 80, steps: 9000, waterMl: 2000, goalWeightKg: 66 },
    meals,
    weighIns,
    steps,
    water,
    workouts,
    daysOff,
  };
}

export interface CatalogueDish {
  id: string;
  slot: Slot;
  description: string;
  calories: number;
  proteinG: number;
  kind: 'usual' | 'recipe' | 'other';
}

/** The sample's dishes as menu building blocks: My usuals, recipes and other past meals. */
export function dishCatalogue(): CatalogueDish[] {
  return (Object.keys(DISHES) as Slot[]).flatMap((slot) =>
    DISHES[slot].map((d, i) => ({
      id: `${slot}-${i}`,
      slot,
      description: d.description,
      calories: d.items.reduce((s, x) => s + x.calories, 0),
      proteinG: Math.round(d.items.reduce((s, x) => s + x.proteinG, 0)),
      kind: d.source === 'saved' ? 'usual' : d.source === 'recipe' ? 'recipe' : 'other',
    })),
  );
}
