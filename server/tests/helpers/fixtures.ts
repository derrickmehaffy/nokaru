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
      description: 'Greek yogurt with berries',
      items: [{ name: 'Greek yogurt', portion: '1 cup', calories: 150, proteinG: 23 }],
      calories: 150,
      proteinG: 23,
      source: 'manual',
      servings: 1,
    }),
    update: { description: 'Greek yogurt with honey' },
  },
  {
    name: 'weight-entry',
    path: '/api/weight-entries',
    input: () => ({
      clientId: uuid(),
      measuredAt: '2026-11-28T13:00:00.000Z',
      localDate: '2026-11-28',
      weightKg: 90.9,
      source: 'manual',
    }),
    update: { weightKg: 90.718 },
  },
  {
    name: 'saved-meal',
    path: '/api/saved-meals',
    input: () => ({
      clientId: uuid(),
      name: 'Yogurt bowl',
      description: 'Greek yogurt, vanilla protein, berries',
      items: [{ name: 'Greek yogurt', portion: '1 cup', calories: 150, proteinG: 23 }],
      calories: 150,
      proteinG: 23,
    }),
    update: { name: 'Big yogurt bowl' },
  },
  {
    name: 'day-off',
    path: '/api/day-offs',
    input: () => ({ clientId: uuid(), localDate: '2026-11-28', note: 'Travel day' }),
    update: { note: 'Travel day, airport food' },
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
      ifThenEvents: [{ type: 'checkIn', week: 4 }, { type: 'tryIt', week: 4, area: 'protein', kind: 'plan', cue: 'After breakfast', action: 'Add a yogurt' }],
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
];
