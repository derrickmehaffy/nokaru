import { randomUUID } from 'node:crypto';

/** Per-user collection types under test, with a valid fictional input for each. */
export type TypeCase = { name: string; path: string; input: () => Record<string, unknown>; update: Record<string, unknown> };

export const uuid = (): string => randomUUID();

export const TYPES: TypeCase[] = [
  {
    name: 'meal-entry',
    path: '/api/meal-entries',
    input: () => ({
      clientId: uuid(),
      eatenAt: '2026-11-28T18:30:00.000Z',
      localDate: '2026-11-28',
      slot: 'lunch',
      description: 'Pasta with tomato sauce and peas',
      items: [{ name: 'Pasta with tomato sauce and peas', portion: '1 cup', calories: 150, proteinG: 23 }],
      calories: 150,
      proteinG: 23,
      source: 'manual',
      servings: 1,
    }),
    update: { description: 'Pasta with tomato sauce, peas and cheese' },
  },
  {
    name: 'weight-entry',
    path: '/api/weight-entries',
    input: () => ({
      clientId: uuid(),
      measuredAt: '2026-11-28T13:00:00.000Z',
      localDate: '2026-11-28',
      weightKg: 64.3,
      source: 'manual',
    }),
    update: { weightKg: 63.957 },
  },
  {
    name: 'saved-meal',
    path: '/api/saved-meals',
    input: () => ({
      clientId: uuid(),
      name: 'Bean chili',
      description: 'Kidney beans, tomato',
      items: [{ name: 'Kidney beans and tomato', portion: '1 cup', calories: 150, proteinG: 23 }],
      calories: 150,
      proteinG: 23,
    }),
    update: { name: 'Big bean chili' },
  },
  {
    name: 'day-off',
    path: '/api/day-offs',
    input: () => ({ clientId: uuid(), localDate: '2026-11-28', note: 'Travel day' }),
    update: { note: 'Travel day, airport food' },
  },
  {
    // day-tags.md §2: the date and key are fixed at create, so the only update is the untag
    name: 'day-tag',
    path: '/api/day-tags',
    input: () => ({ clientId: uuid(), localDate: '2026-11-28', tag: 'travel' }),
    update: { deletedAt: '2026-11-29T10:00:00.000Z' },
  },
  {
    name: 'sleep-night',
    path: '/api/sleep-nights',
    input: () => ({ clientId: uuid(), localDate: '2026-11-28', minutesAsleep: 410, minutesInBed: 455, sleepStart: '2026-11-27T23:05:00.000-05:00', staged: true, source: 'health_connect', timeZone: 'America/New_York' }),
    update: { minutesAsleep: 395 },
  },
  {
    name: 'body-measurement',
    path: '/api/body-measurements',
    input: () => ({ clientId: uuid(), localDate: '2026-11-28', measuredAt: '2026-11-28T07:15:00.000-05:00', waistCm: 96.5, hipsCm: null, chestCm: null, armCm: 34.2, thighCm: null, armSide: 'left' }),
    update: { waistCm: 95.8 },
  },
  {
    name: 'workout-session',
    path: '/api/workout-sessions',
    input: () => ({
      clientId: uuid(),
      localDate: '2026-11-29',
      startedAt: '2026-11-29T17:00:00.000Z',
      endedAt: null,
      sequenceNo: 1,
      planWeek: 1,
      sets: [{ exerciseId: 'goblet-squat', setIndex: 0, warmup: false, weight: 35, unit: 'lb', reps: 10, done: true }],
      cardio: [{ kind: 'incline_walk', minutes: 15, inclinePct: 6, speed: 3 }],
      notes: 'First session',
    }),
    update: { endedAt: '2026-11-29T18:05:00.000Z' },
  },
  {
    name: 'gym',
    path: '/api/gyms',
    input: () => ({
      clientId: uuid(),
      name: 'Downtown Gym',
      location: 'Downtown',
      hours: { mon: [{ open: '05:00', close: '23:00' }] },
      equipment: { dumbbells: { maxLb: 50 }, bench: { adjustable: false }, bike: {} },
      preset: 'hotel',
    }),
    update: { name: 'Downtown Gym (new floor)' },
  },
  {
    name: 'check-in',
    path: '/api/check-ins',
    input: () => ({
      clientId: uuid(),
      weekOf: '2027-01-04',
      weekNo: 4,
      stats: { lossPctPerWeek: 0.5, proteinDays: 3, loggedDays: 6 },
      safety: [],
      suggestion: { area: 'protein' },
      suggestionResponse: null,
      ifThenEvents: [{ type: 'checkIn', week: 4 }, { type: 'tryIt', week: 4, area: 'protein', kind: 'plan', cue: 'After breakfast', action: 'Add a glass of milk' }],
      adjustmentOffered: null,
      adjustmentResponse: null,
      stepsChange: { action: 'raise', from: 4600, to: 5600, undone: false },
      completedAt: '2027-01-04T08:10:00.000Z',
    }),
    update: { stepsChange: { action: 'raise', from: 4600, to: 5600, undone: true } },
  },
  {
    name: 'daily-step',
    path: '/api/daily-steps',
    input: () => ({ clientId: uuid(), localDate: '2026-11-28', steps: 6500, source: 'health_connect' }),
    update: { steps: 7200 },
  },
  {
    name: 'water-entry',
    path: '/api/water-entries',
    input: () => ({ clientId: uuid(), loggedAt: '2026-11-28T15:00:00.000Z', localDate: '2026-11-28', amountMl: 250, source: 'manual' }),
    update: { amountMl: 330.5 },
  },
  {
    name: 'my-food',
    path: '/api/my-foods',
    input: () => ({ clientId: uuid(), name: 'Protein bar', servingSize: '1 bar (40 g)', kcalPerServing: 190, proteinPerServing: 20, source: 'label', nutrients: { fatG: 7, carbsG: 22, sugarG: 3 } }),
    update: { name: 'Protein bar, chocolate' },
  },
  {
    name: 'activity-session',
    path: '/api/activity-sessions',
    input: () => ({
      clientId: uuid(),
      localDate: '2026-11-28',
      type: 'walk',
      startedAt: '2026-11-28T14:00:00.000Z',
      endedAt: '2026-11-28T14:40:00.000Z',
      movingSeconds: 2280,
      pauses: [{ from: '2026-11-28T14:20:00.000Z', to: '2026-11-28T14:22:00.000Z' }],
      source: 'nokaru',
    }),
    update: { feel: 'easy' },
  },
  {
    name: 'user-recipe',
    path: '/api/user-recipes',
    input: () => ({
      clientId: uuid(),
      title: 'Bean and cheese quesadilla',
      ingredients: [
        { qty: '2', name: 'tortillas' },
        { qty: '150 g', name: 'black beans' },
        { qty: '1 cup', name: 'cheddar' },
      ],
      steps: ['Cook.', 'Serve.'],
      servings: 2,
      prepMinutes: 25,
      tags: ['lunch'],
      caloriesPerServing: 520,
      proteinPerServing: 42,
    }),
    update: { title: 'Bean and cheese quesadilla, extra cheese' },
  },
];

let keySeq = 0;
const plusDays = (base: string, days: number) => new Date(Date.parse(`${base}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);

/**
 * Overrides that give a type's input a key no other row uses, for types with one live row per owner
 * and key (middlewares/document/live-key-unique.ts): a fresh `localDate` (day-off), `weekOf` (a
 * Monday, check-in) or `externalId` (weight entry). Empty for the other types.
 */
export const freshKey = (name: string): Record<string, unknown> => {
  keySeq += 1;
  // Inside the record-date window around the pinned test today (NOKARU_TEST_TODAY, 2026-12-01),
  // and clear of the fixed test dates. 2026-01-05 is a Monday.
  if (name === 'day-off') return { localDate: plusDays('2026-01-05', keySeq) };
  // day-tags.md §2: one live row per date and tag
  if (name === 'day-tag') return { localDate: plusDays('2026-01-05', keySeq) };
  if (name === 'check-in') return { weekOf: plusDays('2026-01-05', 7 * keySeq) };
  if (name === 'weight-entry') return { externalId: `hc-fresh-${keySeq}-${uuid()}` };
  if (name === 'activity-session') return { hcRecordId: `hc-fresh-${keySeq}-${uuid()}` };
  // body-measurements.md §1: one row per date, dates not in the future, measuredAt on that day
  if (name === 'body-measurement') {
    const localDate = plusDays('2025-12-01', keySeq);
    return { localDate, measuredAt: `${localDate}T08:00:00.000Z` };
  }
  // sleep.md §1: one night per date, and dates can't be in the future, so past ones (with their start)
  if (name === 'sleep-night') {
    const localDate = plusDays('2025-12-01', keySeq);
    return { localDate, sleepStart: `${localDate}T03:00:00.000Z` };
  }
  return {};
};
