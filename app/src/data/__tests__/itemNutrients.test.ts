/**
 * My foods on meal items (docs/contracts/my-foods.md §3, §4, §6): `food` and `nutrients` come down
 * on pulls and are kept; they go up only to a server that announces `myFoods`; `perServing` is
 * server-owned and never sent; a hand edit to a label row drops its nutrients (§E).
 */
import { setClock } from '@/data/clock';
import { createDb, type Db } from '@/data/db';
import { enqueue } from '@/data/outbox';
import { mealEntries } from '@/data/schema';
import { pull, flush, resetSyncRuntime } from '@/data/sync';
import { createFakeServer } from '@/data/__tests__/fakeServer';
import { resetAppConfig, useAppConfig } from '@/features/appConfig/appConfig';
import { draftFrom, parseDraft } from '@/features/meal/logic';
import { useSession } from '@/state/session';

const BAR = {
  name: 'Protein bar',
  portion: '2 × 1 bar (40 g)',
  calories: 380,
  proteinG: 40,
  quantity: 2,
  unit: 'serving',
  fixed: 'label',
  food: 'food-doc-1',
  nutrients: { fatG: 14, carbsG: 46, sugarG: 6 },
  perServing: { kcal: 190, proteinG: 20, nutrients: { fatG: 7, carbsG: 23, sugarG: 3 } },
} as const;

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
    clientId: 'a5000000-0000-4000-8000-000000000001',
    op: 'create',
    payload: { eatenAt: '2026-12-01T17:00:00.000Z', localDate: '2026-12-01', slot: 'lunch', description: 'Bars', source: 'manual', items, calories: 380, proteinG: 40 },
  });
}
const sentItems = (server: ReturnType<typeof createFakeServer>) =>
  server.requests.filter((r) => r.method === 'POST' && r.path === '/api/meal-entries').map((r) => r.body?.data.items as Record<string, unknown>[])[0];

describe('meal items: My foods fields', () => {
  it("a server that announces myFoods gets food and nutrients; perServing never goes up", async () => {
    useAppConfig.setState({ myFoods: true });
    const server = createFakeServer();
    await logMeal([BAR]);
    await flush(db, server.api);
    const [item] = sentItems(server);
    expect(item).toMatchObject({ food: 'food-doc-1', nutrients: { fatG: 14, carbsG: 46, sugarG: 6 }, fixed: 'label' });
    expect(item).not.toHaveProperty('perServing');
  });

  it('a server without myFoods (older, or not announced yet) gets neither', async () => {
    const server = createFakeServer();
    await logMeal([BAR]);
    await flush(db, server.api);
    const [item] = sentItems(server);
    expect(item).toMatchObject({ name: 'Protein bar', calories: 380, fixed: 'label' });
    expect(item).not.toHaveProperty('food');
    expect(item).not.toHaveProperty('nutrients');
    expect(item).not.toHaveProperty('perServing');
    // The server's answer is what's kept: it holds no nutrients (the My foods UI only shows with myFoods)
    expect(db.select().from(mealEntries).get()?.items?.[0]).not.toHaveProperty('nutrients');
  });

  it('a pull keeps food, nutrients and perServing on the items (they are the user’s own data, §4)', async () => {
    const server = createFakeServer();
    server.seed('meal-entries', {
      clientId: 'a5000000-0000-4000-8000-000000000002',
      eatenAt: '2026-12-01T17:00:00.000Z',
      localDate: '2026-12-01',
      slot: 'lunch',
      description: 'Bars',
      source: 'manual',
      items: [BAR],
      calories: 380,
      proteinG: 40,
      estimateStatus: 'done',
    });
    await pull(db, server.api, 'meal_entries');
    expect(db.select().from(mealEntries).get()?.items?.[0]).toMatchObject({ food: 'food-doc-1', nutrients: BAR.nutrients, perServing: BAR.perServing });
  });

  it('an edit keeps a label row’s fields; a hand edit drops nutrients and perServing, keeps food (§E)', () => {
    const meal = { slot: 'lunch' as const, items: [{ ...BAR }], calories: 380, proteinG: 40 };
    const kept = parseDraft(draftFrom(meal as never));
    expect(kept.ok && kept.items?.[0]).toMatchObject({ fixed: 'label', food: 'food-doc-1', nutrients: BAR.nutrients, perServing: BAR.perServing });
    const d = draftFrom(meal as never);
    d.items[0] = { ...d.items[0], calories: '300', fixed: 'hand' };
    const hand = parseDraft(d);
    expect(hand.ok && hand.items?.[0]).toMatchObject({ fixed: 'hand', food: 'food-doc-1', calories: 300 });
    expect(hand.ok && hand.items?.[0]).not.toHaveProperty('nutrients');
    expect(hand.ok && hand.items?.[0]).not.toHaveProperty('perServing');
  });
});
