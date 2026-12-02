/**
 * awaitInFlight (services/ledger.ts): one waiter per type and clientId in a process (security, Low on
 * #394). Retries of the same in-flight clientId share the first one's poll and its answer.
 */
import type { Core } from '@strapi/strapi';

import { awaitInFlight } from '../../src/services/ledger';

const MEAL = 'api::meal-entry.meal-entry';

/** A database whose findOne counts its calls and finds a row once `savedAfter` calls have run. */
const fakeStrapi = (savedAfter = Infinity) => {
  const calls: string[] = [];
  const strapi = {
    db: {
      query: (uid: string) => ({
        findOne: async ({ where }: { where: { clientId: string } }) => {
          calls.push(`${uid}:${where.clientId}`);
          return calls.length > savedAfter ? { id: 1 } : null;
        },
      }),
    },
  } as unknown as Core.Strapi;
  return { strapi, calls };
};

beforeAll(() => {
  process.env.IN_FLIGHT_WAIT_MS = '600';
});
afterAll(() => {
  delete process.env.IN_FLIGHT_WAIT_MS;
});

it('twenty retries of one clientId poll once between them and all get its answer', async () => {
  const { strapi, calls } = fakeStrapi();
  const answers = await Promise.all(Array.from({ length: 20 }, () => awaitInFlight(strapi, MEAL, 'c-1')));
  expect(answers).toEqual(Array(20).fill('unsaved'));
  // One poll: about 600 / 250 + 1 lookups, not twenty times that
  expect(calls.length).toBeLessThanOrEqual(4);
});

it('a saved row answers every waiter saved', async () => {
  const { strapi, calls } = fakeStrapi(1);
  const answers = await Promise.all(Array.from({ length: 5 }, () => awaitInFlight(strapi, MEAL, 'c-2')));
  expect(answers).toEqual(Array(5).fill('saved'));
  expect(calls).toHaveLength(2);
});

it('another clientId, or another type, waits on its own', async () => {
  const { strapi, calls } = fakeStrapi();
  await Promise.all([awaitInFlight(strapi, MEAL, 'c-3'), awaitInFlight(strapi, MEAL, 'c-4'), awaitInFlight(strapi, 'api::other.other', 'c-3')]);
  expect(new Set(calls)).toEqual(new Set([`${MEAL}:c-3`, `${MEAL}:c-4`, 'api::other.other:c-3']));
});

it('once a wait has answered, the next retry starts a fresh one', async () => {
  const { strapi, calls } = fakeStrapi();
  await awaitInFlight(strapi, MEAL, 'c-5');
  const first = calls.length;
  await awaitInFlight(strapi, MEAL, 'c-5');
  expect(calls.length).toBeGreaterThan(first);
});

it('a failed lookup rejects every waiter and frees the key', async () => {
  let fail = true;
  const strapi = {
    db: { query: () => ({ findOne: async () => { if (fail) throw new Error('db down'); return { id: 1 }; } }) },
  } as unknown as Core.Strapi;
  await expect(Promise.all([awaitInFlight(strapi, MEAL, 'c-6'), awaitInFlight(strapi, MEAL, 'c-6')])).rejects.toThrow('db down');
  fail = false;
  await expect(awaitInFlight(strapi, MEAL, 'c-6')).resolves.toBe('saved');
});
