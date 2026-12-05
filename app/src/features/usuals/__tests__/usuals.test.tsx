import { Stack } from 'expo-router';
import { act, fireEvent, renderRouter, screen, waitFor, within } from 'expo-router/testing-library';
import { eq } from 'drizzle-orm';
import type { Profile } from '@nokaru/shared';

import UsualRoute from '@/app/usual/[clientId]';
import { setClock } from '@/data/clock';
import type { Db } from '@/data/db';
import { memoryChangeSource, createMemoryDb } from '@/data/db.memory';
import { DbProvider } from '@/data/DbProvider';
import { setDbChangeSource } from '@/data/live';
import { enqueue } from '@/data/outbox';
import { mealEntries, savedMeals } from '@/data/schema';
import { resetSyncRuntime, syncAll } from '@/data/sync';
import { createFakeServer, type FakeServer } from '@/data/__tests__/fakeServer';
import { UNDO_MS } from '@/features/today/UndoToast';
import { UsualsScreen } from '@/features/usuals/UsualsScreen';
import * as usualsLogic from '@/features/usuals/logic';
import { useNetwork } from '@/state/network';
import { useProfile } from '@/state/profile';
import { useSession } from '@/state/session';
import { ThemeProvider } from '@/theme/ThemeProvider';

jest.mock('expo-network', () => ({
  getNetworkStateAsync: jest.fn(() => new Promise(() => undefined)),
  addNetworkStateListener: jest.fn(() => ({ remove: jest.fn() })),
}));

const TZ = 'America/Los_Angeles';
const at = (hhmm: string) => Date.parse(`2026-11-28T${hhmm}:00-08:00`);

const PROFILE: Profile = {
  documentId: 'prof1',
  updatedAt: '2026-11-28T12:00:00.000Z',
  heightCm: 191,
  birthDate: '1968-11-23',
  formulaBasis: 'average',
  activityLevel: 'sedentary',
  startWeightKg: 88,
  goalWeightKg: 70,
  startDate: '2026-11-28',
  calorieTarget: null,
  proteinTargetG: null,
  stepsTarget: null,
  units: 'imperial',
  timezone: TZ,
  theme: 'dark',
  favoriteRecipes: [],
};

let db: Db;
let server: FakeServer;

function Root() {
  return (
    <ThemeProvider>
      <DbProvider db={db}>
        <Stack screenOptions={{ headerShown: false }} />
      </DbProvider>
    </ThemeProvider>
  );
}
const routes = { _layout: Root, index: UsualsScreen, 'usual/[clientId]': UsualRoute };

const OAT_BOWL = [
  { name: 'Rolled oats', portion: '1/2 cup', calories: 150, proteinG: 5 },
  { name: 'Milk', portion: '8 fl oz', calories: 120, proteinG: 8 },
];

async function seedUsual(name: string, items = OAT_BOWL) {
  const clientId = globalThis.crypto.randomUUID();
  await enqueue(db, {
    entity: 'saved_meals',
    clientId,
    op: 'create',
    payload: {
      name,
      description: name,
      items,
      calories: items.reduce((a, it) => a + it.calories, 0),
      proteinG: items.reduce((a, it) => a + it.proteinG, 0),
    },
  });
  return clientId;
}
const usual = (id: string) => db.select().from(savedMeals).where(eq(savedMeals.clientId, id)).get()!;

async function sync() {
  await act(async () => {
    await syncAll(db, server.api);
  });
}

beforeEach(() => {
  setClock(() => at('08:10'));
  resetSyncRuntime();
  db = createMemoryDb();
  setDbChangeSource(memoryChangeSource(db));
  server = createFakeServer();
  useProfile.setState({ profile: PROFILE });
  useNetwork.setState({ online: true });
  useSession.setState({ role: 'Member', expired: false });
});
afterEach(() => {
  setClock(null);
  setDbChangeSource(null);
});

describe('My usuals', () => {
  it('says how to add one when there are none', async () => {
    await renderRouter(routes, { initialUrl: '/' });
    expect(await screen.findByText(/Nothing here yet/)).toBeOnTheScreen();
  });

  it('ranks by how often each was logged, then by last use', async () => {
    await seedUsual('Turkey wrap');
    await seedUsual('Oat bowl');
    await seedUsual('Yogurt cup');
    // As a pull of the server's counts (#215) leaves them.
    const byName = Object.fromEntries(db.select().from(savedMeals).all().map((r) => [r.name, r.clientId]));
    const set = (name: string, useCount: number, lastUsedAt: string) =>
      db.update(savedMeals).set({ useCount, lastUsedAt }).where(eq(savedMeals.clientId, byName[name])).run();
    set('Oat bowl', 5, '2026-11-27T08:00:00.000Z');
    set('Yogurt cup', 2, '2026-11-27T15:00:00.000Z');
    set('Turkey wrap', 2, '2026-11-25T12:00:00.000Z');

    await renderRouter(routes, { initialUrl: '/' });
    await screen.findByTestId('usuals');
    const names = screen.getAllByRole('button', { name: /, \d+ kcal · .* g protein, Logged \d+×$/ }).map((b) => b.props.accessibilityLabel.split(',')[0]);
    expect(names).toEqual(['Oat bowl', 'Yogurt cup', 'Turkey wrap']);
  });

  it('lists usuals only, never leftovers', async () => {
    await seedUsual('Oat bowl');
    await enqueue(db, {
      entity: 'saved_meals',
      clientId: globalThis.crypto.randomUUID(),
      op: 'create',
      payload: {
        name: 'Burrito bowl (½)',
        description: 'Burrito bowl',
        items: [],
        calories: 400,
        proteinG: 20,
        kind: 'leftover',
        expiresAt: new Date(at('08:10') + 3600_000).toISOString(),
      },
    });
    await renderRouter(routes, { initialUrl: '/' });
    expect(await screen.findByRole('button', { name: 'Log Oat bowl' })).toBeOnTheScreen();
    expect(screen.queryByText('Burrito bowl (½)')).toBeNull();
  });

  it('Log adds the meal with its numbers, names the usual, and re-ranks at once', async () => {
    const id = await seedUsual('Oat bowl');
    await sync();
    await renderRouter(routes, { initialUrl: '/' });
    await fireEvent.press(await screen.findByRole('button', { name: 'Log Oat bowl' }));
    expect(await screen.findByText('Added Oat bowl to Breakfast')).toBeOnTheScreen();
    const meals = db.select().from(mealEntries).all();
    expect(meals).toHaveLength(1);
    expect(meals[0]).toMatchObject({
      description: 'Oat bowl',
      slot: 'breakfast',
      calories: 270,
      proteinG: 13,
      source: 'saved',
      savedMeal: usual(id).documentId,
      items: OAT_BOWL,
    });
    expect(usual(id)).toMatchObject({ useCount: 1, lastUsedAt: new Date(at('08:10')).toISOString() });
    expect(await screen.findByRole('button', { name: /^Oat bowl, 270 kcal · 13 g protein, Logged 1×$/ })).toBeOnTheScreen();
  });

  it('edit: a portion change rescales, a rename, Save sends name and numbers', async () => {
    const id = await seedUsual('Oat bowl');
    await sync();
    await renderRouter(routes, { initialUrl: `/usual/${id}` });
    await screen.findByTestId('usual-edit');
    const milk = screen.getByLabelText('Milk, portion');
    await fireEvent(milk, 'focus');
    await fireEvent.changeText(milk, '12 fl oz');
    await fireEvent(milk, 'blur');
    expect(screen.getByLabelText('Milk, calories')).toHaveDisplayValue('180');
    expect(screen.getByLabelText('Milk, protein in grams')).toHaveDisplayValue('12');
    expect(screen.getByTestId('usual-total-kcal')).toHaveTextContent('330');
    await fireEvent.changeText(screen.getByLabelText('Name'), 'Big oat bowl');
    await fireEvent.press(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(usual(id)).toMatchObject({ name: 'Big oat bowl', calories: 330, proteinG: 17 }));
    expect(usual(id).items?.[1]).toEqual({ name: 'Milk', portion: '12 fl oz', calories: 180, proteinG: 12, quantity: 12, unit: 'fl_oz' });
    server.clearRequests();
    await sync();
    const put = server.requests.find((r) => r.method === 'PUT')!;
    expect(Object.keys(put.body!.data).sort()).toEqual(['calories', 'items', 'name', 'proteinG']);
    expect(server.violations).toEqual([]);
  });

  it('a large rescale asks under its row and holds Save until answered (as on a meal, QA #228)', async () => {
    const id = await seedUsual('Oat bowl');
    await sync();
    await renderRouter(routes, { initialUrl: `/usual/${id}` });
    await screen.findByTestId('usual-edit');
    const oats = screen.getByLabelText('Rolled oats, portion');
    await fireEvent(oats, 'focus');
    await fireEvent.changeText(oats, '10 cups');
    await fireEvent(oats, 'submitEditing');
    expect(within(screen.getByTestId('rescale-confirm')).getByText(/^That's 20× the amount it was/)).toBeOnTheScreen();
    expect(screen.getByRole('button', { name: 'Save' })).toBeDisabled();
    await fireEvent.press(screen.getByRole('button', { name: 'Keep numbers' }));
    expect(screen.queryByTestId('rescale-confirm')).toBeNull();
    expect(screen.getByLabelText('Rolled oats, calories')).toHaveDisplayValue('150');
    expect(screen.getByRole('button', { name: 'Save' })).toBeEnabled();
  });

  it('Delete goes back to My usuals with Undo (QA #239): Undo keeps it', async () => {
    const id = await seedUsual('Turkey wrap');
    await sync();
    await renderRouter(routes, { initialUrl: '/' });
    await fireEvent.press(await screen.findByRole('button', { name: /^Turkey wrap,/ }));
    await fireEvent.press(await screen.findByRole('button', { name: 'Delete usual' }));
    // Back on the list: hidden at once, nothing tombstoned yet
    expect(await screen.findByText('Usual deleted')).toBeOnTheScreen();
    expect(screen.queryByRole('button', { name: 'Log Turkey wrap' })).toBeNull();
    expect(usual(id).deletedAt).toBeNull();
    await fireEvent.press(screen.getByRole('button', { name: /^Undo/ }));
    expect(await screen.findByRole('button', { name: 'Log Turkey wrap' })).toBeOnTheScreen();
    expect(usual(id).deletedAt).toBeNull();
  });

  it('Delete without Undo tombstones it when the toast goes', async () => {
    jest.useFakeTimers();
    try {
      const id = await seedUsual('Turkey wrap');
      await renderRouter(routes, { initialUrl: '/' });
      await fireEvent.press(await screen.findByRole('button', { name: /^Turkey wrap,/ }));
      await fireEvent.press(await screen.findByRole('button', { name: 'Delete usual' }));
      await screen.findByText('Usual deleted');
      await act(async () => {
        jest.advanceTimersByTime(UNDO_MS + 100);
      });
      await waitFor(() => expect(usual(id).deletedAt).not.toBeNull());
      expect(screen.queryByRole('button', { name: 'Log Turkey wrap' })).toBeNull();
    } finally {
      jest.useRealTimers();
    }
  });

  it('the total never breaks mid-number at 2×: capped like the cells, one line, shrinks to fit (QA #239)', async () => {
    const id = await seedUsual('Big plate', [{ name: 'Big plate', portion: '1 plate', calories: 1054, proteinG: 81.5 }]);
    await renderRouter(routes, { initialUrl: `/usual/${id}` });
    for (const testID of ['usual-total-kcal', 'usual-total-protein']) {
      const el = await screen.findByTestId(testID);
      expect(el).toHaveProp('maxFontSizeMultiplier', 1.3);
      expect(el).toHaveProp('numberOfLines', 1);
      expect(el).toHaveProp('adjustsFontSizeToFit', true);
    }
    expect(screen.getByTestId('usual-total-kcal')).toHaveTextContent('1,054');
    expect(screen.getByTestId('usual-total-protein')).toHaveTextContent('81.5');
  });

  it('the column heads scale like the cells (to 1.3), so "protein g" never breaks mid-word (QA #239)', async () => {
    const id = await seedUsual('Oat bowl');
    await renderRouter(routes, { initialUrl: `/usual/${id}` });
    expect(await screen.findByText('protein g')).toHaveProp('maxFontSizeMultiplier', 1.3);
    expect(screen.getByText('kcal')).toHaveProp('maxFontSizeMultiplier', 1.3);
  });

  it('a name is needed to save', async () => {
    const id = await seedUsual('Yogurt cup');
    await renderRouter(routes, { initialUrl: `/usual/${id}` });
    await fireEvent.changeText(await screen.findByLabelText('Name'), '  ');
    await fireEvent.press(screen.getByRole('button', { name: 'Save' }));
    expect(screen.getByText('Give it a name.')).toBeOnTheScreen();
  });
});

// QA 1's mutants on #660: the row stays hidden as the delete commits, and comes back if the delete fails
describe('a delete from the edit screen, when the Undo window ends (#660)', () => {
  async function deleteTurkeyWrap() {
    const id = await seedUsual('Turkey wrap');
    await renderRouter(routes, { initialUrl: '/' });
    await fireEvent.press(await screen.findByRole('button', { name: /^Turkey wrap,/ }));
    await fireEvent.press(await screen.findByRole('button', { name: 'Delete usual' }));
    expect(await screen.findByText('Usual deleted')).toBeOnTheScreen();
    expect(screen.queryByRole('button', { name: 'Log Turkey wrap' })).toBeNull();
    return id;
  }
  const endWindow = async () => {
    await act(async () => {
      jest.advanceTimersByTime(UNDO_MS + 100);
    });
    await act(async () => {
      await Promise.resolve();
    });
  };

  it('the row stays hidden while the delete commits (no flash back)', async () => {
    jest.useFakeTimers();
    try {
      const id = await deleteTurkeyWrap();
      // Hold the list as it is: an un-hide before the live read drops the row would show it again
      setDbChangeSource(() => () => undefined);
      await endWindow();
      expect(screen.queryByText('Usual deleted')).toBeNull();
      expect(usual(id).deletedAt).not.toBeNull();
      expect(screen.queryByRole('button', { name: 'Log Turkey wrap' })).toBeNull();
    } finally {
      jest.useRealTimers();
    }
  });

  it('a failed delete brings the row back', async () => {
    const del = jest.spyOn(usualsLogic, 'deleteUsual').mockRejectedValueOnce(new Error('disk full'));
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => undefined);
    jest.useFakeTimers();
    try {
      const id = await deleteTurkeyWrap();
      await endWindow();
      expect(del).toHaveBeenCalledWith(expect.anything(), id);
      expect(screen.getByRole('button', { name: 'Log Turkey wrap' })).toBeOnTheScreen();
      expect(usual(id).deletedAt).toBeNull();
    } finally {
      jest.useRealTimers();
      del.mockRestore();
      warn.mockRestore();
    }
  });
});
