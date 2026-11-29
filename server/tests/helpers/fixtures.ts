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
];
