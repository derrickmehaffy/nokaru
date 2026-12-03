/**
 * "About how much?" on the wire (docs/contracts/portion-questions.md §3): a pull keeps the mark on
 * meal items; an edit sends `true` (keep) or `null` (answered) only to a server that announces
 * `amountQuestions`, and never the key to one that doesn't.
 */
import { setClock } from '@/data/clock';
import { createDb, type Db } from '@/data/db';
import { enqueue } from '@/data/outbox';
import { mealEntries } from '@/data/schema';
import { flush, pull, resetSyncRuntime } from '@/data/sync';
import { createFakeServer } from '@/data/__tests__/fakeServer';
import { resetAppConfig, useAppConfig } from '@/features/appConfig/appConfig';
import { useSession } from '@/state/session';

const CLIENT_ID = 'a5000000-0000-4000-8000-0000000000a1';
const RICE = { name: 'Rice', portion: '1 bowl, assumed medium', calories: 300, proteinG: 6.2 };

let db: Db;
beforeEach(() => {
  setClock(() => Date.parse('2026-12-01T17:00:00.000Z'));
  resetSyncRuntime();
  resetAppConfig();
  useSession.setState({ role: 'Member', expired: false });
  db = createDb('memory');
});
afterEach(() => setClock(null));

async function logMeal(items: unknown[]) {
  await enqueue(db, {
    entity: 'meal_entries',
    clientId: CLIENT_ID,
    op: 'create',
    payload: { eatenAt: '2026-12-01T17:00:00.000Z', localDate: '2026-12-01', slot: 'lunch', description: 'Rice', source: 'manual', items, calories: 300, proteinG: 6.2 },
  });
}
const sentItems = (server: ReturnType<typeof createFakeServer>) =>
  server.requests.filter((r) => r.method === 'POST' && r.path === '/api/meal-entries').map((r) => r.body?.data.items as Record<string, unknown>[])[0];

describe('amountGuess on meal items', () => {
  it('a pull keeps the mark', async () => {
    const server = createFakeServer();
    server.seed('meal-entries', {
      clientId: CLIENT_ID,
      eatenAt: '2026-12-01T17:00:00.000Z',
      localDate: '2026-12-01',
      slot: 'lunch',
      description: 'Rice',
      source: 'ai',
      items: [{ ...RICE, amountGuess: true }],
      calories: 300,
      proteinG: 6.2,
      estimateStatus: 'done',
    });
    await pull(db, server.api, 'meal_entries');
    expect(db.select().from(mealEntries).get()?.items?.[0]).toMatchObject({ amountGuess: true });
  });

  it('with amountQuestions, true and null go up as they are', async () => {
    useAppConfig.setState({ amountQuestions: true });
    const server = createFakeServer();
    await logMeal([{ ...RICE, amountGuess: true }, { ...RICE, name: 'Beans', amountGuess: null }]);
    await flush(db, server.api);
    const items = sentItems(server);
    expect(items[0]).toMatchObject({ amountGuess: true });
    expect(items[1]).toHaveProperty('amountGuess', null);
  });

  it('without it (an older server), the key never goes up', async () => {
    const server = createFakeServer();
    await logMeal([{ ...RICE, amountGuess: true }, { ...RICE, name: 'Beans', amountGuess: null }]);
    await flush(db, server.api);
    for (const it of sentItems(server)) expect(it).not.toHaveProperty('amountGuess');
  });
});
