/**
 * History reads and row maths (phase 3 PR 2): one GROUP BY over a page's meals, range reads of
 * days off, weigh-ins, sessions and steps; the row states and the "Last 7 days" maths, where days
 * off and unlogged days are neutral and never counted.
 */
import { logWater, removeWater } from '@/features/water/data';
import { formatAmount } from '@/features/water/units';
import { setClock } from '@/data/clock';
import { createDb, type Db } from '@/data/db';
import { enqueue } from '@/data/outbox';
import { mealEntries } from '@/data/schema';
import { dailySteps } from '@/features/health/schema';
import { workoutSessions } from '@/features/gym/schema';
import { markDayOff, unmarkDayOff } from '@/features/dayoff/data';
import { dayRow, datesDesc, kcalLine, mondayOf, pageBounds, weekHeader, weekStats } from '../logic';
import { historyRange, mealDays, weighInOn } from '../queries';

let db: Db;
let n = 0;
const cid = () => `c0000000-0000-4000-8000-${String(++n).padStart(12, '0')}`;

async function meal(date: string, calories: number | null, proteinG: number | null = 30, time = '12:00') {
  await enqueue(db, {
    entity: 'meal_entries',
    clientId: cid(),
    op: 'create',
    payload: {
      eatenAt: `${date}T${time}:00.000Z`,
      localDate: date,
      slot: 'lunch',
      description: 'x',
      calories,
      proteinG,
      source: calories == null ? 'ai' : 'manual',
    },
  });
}
async function weigh(date: string, kg: number, time = '07:00') {
  await enqueue(db, {
    entity: 'weight_entries',
    clientId: cid(),
    op: 'create',
    payload: { measuredAt: `${date}T${time}:00.000Z`, localDate: date, weightKg: kg, source: 'manual', externalId: null },
  });
}
const steps = (date: string, value: number) =>
  db.insert(dailySteps).values({ clientId: cid(), updatedAt: 'x', localDate: date, steps: value, source: 'health_connect' as never }).run();
const session = (date: string) =>
  db
    .insert(workoutSessions)
    .values({ clientId: cid(), updatedAt: 'x', localDate: date, startedAt: `${date}T18:00:00Z`, sequenceNo: n, planWeek: 1, sets: [], cardio: [] })
    .run();

beforeEach(() => {
  setClock(() => Date.parse('2026-11-28T18:00:00Z'));
  db = createDb('memory');
});
afterEach(() => setClock(null));

describe('mealDays', () => {
  it('totals each date in one aggregate, in eaten order, skipping tombstones and outside dates', async () => {
    await meal('2026-11-25', 900, 64, '19:10');
    await meal('2026-11-25', 1180, 48, '12:30');
    await meal('2026-11-24', 500, 40);
    await meal('2026-11-20', 700, 50); // outside
    const gone = cid();
    await enqueue(db, {
      entity: 'meal_entries',
      clientId: gone,
      op: 'create',
      payload: { eatenAt: '2026-11-25T08:00:00.000Z', localDate: '2026-11-25', slot: 'breakfast', description: 'y', calories: 300, proteinG: 10, source: 'manual' },
    });
    await enqueue(db, { entity: 'meal_entries', clientId: gone, op: 'delete' });

    expect(mealDays(db, '2026-11-21', '2026-11-28')).toEqual([
      { localDate: '2026-11-24', meals: 1, kcal: 500, proteinG: 40, kcalKnown: true, estimating: false, segments: [500] },
      { localDate: '2026-11-25', meals: 2, kcal: 2080, proteinG: 112, kcalKnown: true, estimating: false, segments: [1180, 900] },
    ]);
  });

  it('marks a day with a meal still estimating as not known', async () => {
    await meal('2026-11-25', 400, 30);
    await meal('2026-11-25', null, null);
    expect(mealDays(db, '2026-11-25', '2026-11-25')[0]).toMatchObject({
      meals: 2,
      kcal: 400,
      kcalKnown: false,
      estimating: true,
      segments: [400],
    });
  });

  it('a day whose unknown meal failed to estimate is not "estimating": its row asks for numbers (QA on #106)', async () => {
    await meal('2026-11-27', null, null);
    // The server answered: the estimate failed (as a pull would write it)
    db.update(mealEntries).set({ estimateStatus: 'failed' }).run();
    const r = historyRange(db, '2026-11-27', '2026-11-27');
    expect(r.meals.get('2026-11-27')).toMatchObject({ kcalKnown: false, estimating: false });
    expect(dayRow('2026-11-27', '2026-11-28', r, () => 1860).main).toBe('0 so far · add numbers');
    // Another meal still estimating on the same day: "estimating" again
    await meal('2026-11-27', null, null, '19:00');
    const r2 = historyRange(db, '2026-11-27', '2026-11-27');
    expect(dayRow('2026-11-27', '2026-11-28', r2, () => 1860).main).toBe('0 so far · estimating');
  });
});

describe('historyRange and weighInOn', () => {
  it('reads days off, the day\'s weigh-in by the shared pick (both manual: the earlier, #1036), sessions and steps for the range only', async () => {
    await markDayOff(db, '2026-11-26');
    await markDayOff(db, '2026-11-10');
    await weigh('2026-11-25', 71.2, '06:00');
    await weigh('2026-11-25', 71.0, '09:00');
    steps('2026-11-25', 5100);
    steps('2026-10-01', 1);
    session('2026-11-24');
    const r = historyRange(db, '2026-11-20', '2026-11-28');
    expect([...r.dayOffs]).toEqual(['2026-11-26']);
    expect([...r.weighIns]).toEqual([['2026-11-25', 71.2]]);
    expect([...r.steps]).toEqual([['2026-11-25', 5100]]);
    expect([...r.sessions]).toEqual(['2026-11-24']);
    expect(weighInOn(db, '2026-11-25')).toBe(71.2);
    expect(weighInOn(db, '2026-11-24')).toBeNull();
  });
});

describe('paging', () => {
  it('pages of 30 days, newest first, stopping at the start date', () => {
    expect(pageBounds('2026-11-28', '2026-09-01', 0)).toEqual({ from: '2026-10-30', to: '2026-11-28' });
    expect(pageBounds('2026-11-28', '2026-09-01', 1)).toEqual({ from: '2026-09-30', to: '2026-10-29' });
    expect(pageBounds('2026-11-28', '2026-09-01', 2)).toEqual({ from: '2026-09-01', to: '2026-09-29' });
    expect(pageBounds('2026-11-28', '2026-09-01', 3)).toBeNull();
    expect(pageBounds('2026-11-28', '2026-11-25', 0)).toEqual({ from: '2026-11-25', to: '2026-11-28' });
  });

  it('lists a range newest first across a month end, and finds the Monday', () => {
    expect(datesDesc('2026-11-29', '2026-12-02')).toEqual(['2026-12-02', '2026-12-01', '2026-11-30', '2026-11-29']);
    expect(mondayOf('2026-11-29')).toBe('2026-11-23'); // a Sunday
    expect(mondayOf('2026-11-23')).toBe('2026-11-23');
  });
});

describe('rows', () => {
  const target = () => 1860;

  it('kcal lines: on target within 50, "~" and rounded to 10 when over, under otherwise', () => {
    expect(kcalLine(1880, 1860, true)).toBe('1,880 · on target');
    expect(kcalLine(2070, 1860, true)).toBe('2,070 · ~210 over');
    expect(kcalLine(1720, 1860, true)).toBe('1,720 · 140 under');
    expect(kcalLine(900, 1860, false)).toBe('900 so far · estimating');
    expect(kcalLine(900, 1860, false, false)).toBe('900 so far · add numbers');
  });

  it('a logged day, a day off, an empty day and today', async () => {
    await meal('2026-11-25', 1180, 48);
    await meal('2026-11-25', 890, 64, '19:10');
    await meal('2026-11-28', 620, 40);
    await markDayOff(db, '2026-11-26');
    steps('2026-11-25', 5100);
    session('2026-11-25');
    const r = historyRange(db, '2026-11-20', '2026-11-28');

    expect(dayRow('2026-11-25', '2026-11-28', r, target)).toMatchObject({
      kind: 'logged',
      icon: 'radio_button_unchecked',
      label: 'Wed 25',
      main: '2,070 · ~210 over',
      sub: '112 g protein · workout · 5,100 steps',
      muted: false,
      segments: [1180, 890],
      target: 1860,
      workout: true,
    });
    expect(dayRow('2026-11-26', '2026-11-28', r, target)).toMatchObject({
      kind: 'off',
      icon: 'beach_access',
      main: 'Day off',
      sub: 'Not counted',
      muted: true,
      segments: [],
      target: null,
    });
    expect(dayRow('2026-11-23', '2026-11-28', r, target)).toMatchObject({
      kind: 'empty',
      main: 'Nothing logged',
      sub: 'Tap to add anything you remember',
      muted: true,
    });
    expect(dayRow('2026-11-28', '2026-11-28', r, target)).toMatchObject({ kind: 'today', label: 'Today · Sat 28', main: '620 so far' });
  });

  it("water: each day's live total, shown in the row when a formatter is given", async () => {
    await meal('2026-11-25', 1180, 48);
    const a = await logWater(db, { ml: 473.2, tz: 'America/Los_Angeles', at: Date.parse('2026-11-25T09:00:00-08:00') });
    await logWater(db, { ml: 236.6, tz: 'America/Los_Angeles', at: Date.parse('2026-11-25T12:00:00-08:00') });
    await logWater(db, { ml: 500, tz: 'America/Los_Angeles', at: Date.parse('2026-11-24T12:00:00-08:00') });
    await removeWater(db, a);
    const r = historyRange(db, '2026-11-20', '2026-11-28');
    expect([...(r.water ?? new Map())]).toEqual([
      ['2026-11-24', 500],
      ['2026-11-25', 236.6],
    ]);
    const oz = (ml: number) => formatAmount(ml, 'oz');
    expect(dayRow('2026-11-25', '2026-11-28', r, target, oz).sub).toBe('48 g protein · 8 fl oz water');
    expect(dayRow('2026-11-24', '2026-11-28', r, target, oz).sub).toBe('17 fl oz water');
    // Without a formatter (older callers): no water
    expect(dayRow('2026-11-25', '2026-11-28', r, target).sub).toBe('48 g protein');
  });

  it('a day off wins over meals logged on it (it is not counted)', async () => {
    await meal('2026-11-26', 3000, 20);
    await markDayOff(db, '2026-11-26');
    const r = historyRange(db, '2026-11-26', '2026-11-26');
    expect(dayRow('2026-11-26', '2026-11-28', r, target).kind).toBe('off');
  });
});

describe('weekStats', () => {
  it('leaves days off, unlogged and still-estimating days out of every average', async () => {
    const week = datesDesc('2026-11-21', '2026-11-27');
    await meal('2026-11-21', 1800, 140);
    await meal('2026-11-22', 1900, 100);
    await meal('2026-11-24', 1700, 130);
    await meal('2026-11-25', 3600, 60); // marked a day off below
    await meal('2026-11-26', 500, 20);
    await meal('2026-11-26', null, null); // still estimating
    await markDayOff(db, '2026-11-25');
    steps('2026-11-21', 6000);
    steps('2026-11-22', 8000);
    steps('2026-11-25', 20000); // a day off: not counted
    const r = historyRange(db, '2026-11-21', '2026-11-27');

    const s = weekStats(week, r, 145);
    expect(s.avgKcal).toBe((1800 + 1900 + 1700) / 3);
    // proteinDayFor(145) = 120 g: 140 and 130 reach it, 100 doesn't; the day off and the
    // estimating day are out of both numbers
    expect(s.protein).toEqual({ reached: 2, of: 3 });
    expect(s.avgSteps).toBe(7000);
    expect(s.logged).toBe(5);
    expect(weekHeader('2026-11-23', s)).toBe('Week of Nov 23 · avg 1,800 · protein 2 of 3');
  });

  it('unmarking a day off brings the day back into the averages', async () => {
    const week = datesDesc('2026-11-24', '2026-11-25');
    await meal('2026-11-24', 1000, 100);
    await meal('2026-11-25', 3000, 100);
    await markDayOff(db, '2026-11-25');
    expect(weekStats(week, historyRange(db, '2026-11-24', '2026-11-25'), 145).avgKcal).toBe(1000);
    await unmarkDayOff(db, '2026-11-25');
    expect(weekStats(week, historyRange(db, '2026-11-24', '2026-11-25'), 145).avgKcal).toBe(2000);
  });

  it('no counted days: no averages, and no header numbers', () => {
    const s = weekStats(['2026-11-24'], historyRange(db, '2026-11-24', '2026-11-24'), 145);
    expect(s).toEqual({ avgKcal: null, protein: { reached: 0, of: 0 }, avgProteinG: null, avgSteps: null, logged: 0 });
    expect(weekHeader('2026-11-23', s)).toBe('Week of Nov 23');
  });
});
