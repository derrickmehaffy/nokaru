/**
 * End to end (G2 carry-in, D4): a session started at a gym records that gym in its draft,
 * so deleting the gym mid-session asks gyms.delete.inUse, and the session still saves at it.
 */
import { Stack, router } from 'expo-router';
import { act, fireEvent, renderRouter, screen, within } from 'expo-router/testing-library';
import Storage from 'expo-sqlite/kv-store';
import { eq } from 'drizzle-orm';
import { PRESETS } from '@nokaru/shared';

import TabsLayout from '@/app/(tabs)/_layout';
import Move from '@/app/(tabs)/move';
import GymDayRoute from '@/app/gym/day';
import GymDetailRoute from '@/app/settings/gyms/[clientId]';
import GymsLayout from '@/app/settings/gyms/_layout';
import GymsIndex from '@/app/settings/gyms/index';
import { setClock } from '@/data/clock';
import type { Db } from '@/data/db';
import { createMemoryDb, memoryChangeSource } from '@/data/db.memory';
import { DbProvider } from '@/data/DbProvider';
import { setDbChangeSource } from '@/data/live';
import { syncState } from '@/data/schema';
import { DRAFT_KEY, loadDraft } from '@/features/gym/draft';
import { TRIP_KEY } from '@/features/gym/gymToday';
import { resetReadinessCache, setReadiness, STOP_SIGNS_SEEN_KEY } from '@/features/gym/readiness';
import { createGym } from '@/features/gyms/data';
import { gyms } from '@/features/gyms/schema';
import { useGymChoice } from '@/state/gymChoice';
import { ThemeProvider } from '@/theme/ThemeProvider';
import { SheetRoot } from '@/ui/AdaptiveSheet';

jest.mock('@/auth/client', () => ({
  getMe: jest.fn(() => Promise.reject(new Error('offline'))),
  signOut: jest.fn(async () => undefined),
}));
jest.mock('expo-localization', () => ({
  getLocales: () => [{ currencyCode: 'USD' }],
  getCalendars: () => [{ firstWeekday: 1, uses24hourClock: false }],
}));
jest.mock('expo-keep-awake', () => ({
  activateKeepAwakeAsync: jest.fn(async () => undefined),
  deactivateKeepAwake: jest.fn(async () => undefined),
}));
jest.mock('expo-crypto', () => ({ randomUUID: jest.fn(() => 'c0000000-0000-4000-8000-000000000001') }));
jest.mock('expo-notifications', () => ({
  getPermissionsAsync: jest.fn(async () => ({ granted: true, canAskAgain: true })),
  requestPermissionsAsync: jest.fn(async () => ({ granted: true })),
  setNotificationChannelAsync: jest.fn(async () => null),
  scheduleNotificationAsync: jest.fn(async () => 'notif-1'),
  cancelScheduledNotificationAsync: jest.fn(async () => undefined),
  setNotificationHandler: jest.fn(),
  AndroidImportance: { HIGH: 4 },
  AndroidNotificationVisibility: { PRIVATE: 2 },
  SchedulableTriggerInputTypes: { DATE: 'date' },
}));

let db: Db;

function Root() {
  return (
    <ThemeProvider>
      <DbProvider db={db}>
        <SheetRoot>
          <Stack screenOptions={{ headerShown: false }} />
        </SheetRoot>
      </DbProvider>
    </ThemeProvider>
  );
}

const routes = {
  _layout: Root,
  '(tabs)/_layout': TabsLayout,
  '(tabs)/move': Move,
  'gym/day': GymDayRoute,
  'settings/gyms/_layout': GymsLayout,
  'settings/gyms/index': GymsIndex,
  'settings/gyms/[clientId]': GymDetailRoute,
};

beforeEach(() => {
  // Local noon, so "today" is Nov 29 in every zone.
  setClock(() => new Date(2026, 10, 29, 12).getTime());
  db = createMemoryDb();
  setDbChangeSource(memoryChangeSource(db));
  db.insert(syncState).values({ entity: 'gyms', pulledAt: '2026-11-29T11:00:00.000Z' }).run();
  for (const k of [DRAFT_KEY, TRIP_KEY]) Storage.removeItemSync(k);
  Storage.setItemSync(STOP_SIGNS_SEEN_KEY, '1');
  useGymChoice.getState().clear();
  resetReadinessCache();
  setReadiness({ tier: 'start', date: '2026-11-29', cleared: false, notes: { disease: false, joint: false } });
});

afterEach(() => {
  setClock(null);
  setDbChangeSource(null);
  Storage.removeItemSync(DRAFT_KEY);
});

describe('a session open at a gym', () => {
  it('open session at gym X → deleting X shows the in-use copy', async () => {
    const x = createGym(db, { name: 'Hotel', preset: 'hotel', isDefault: true });
    db.update(gyms).set({ documentId: 'doc-hotel' }).where(eq(gyms.clientId, x.clientId)).run();
    createGym(db, { name: 'Office', preset: 'big-box', isDefault: false });

    await renderRouter(routes, { initialUrl: '/move' });
    await fireEvent.press(screen.getByTestId('move-start'));
    expect(screen).toHavePathname('/gym/day');
    // The started session is at the default gym, with its equipment frozen in.
    expect(loadDraft()).toMatchObject({ gymClientId: x.clientId, equipment: PRESETS.hotel });
    // Chest press is a collapsed row here (gym density A): its row names the swap.
    expect(screen.getByTestId('machine-chest-press')).toHaveTextContent(/Dumbbell bench press/);

    await act(async () => router.push(`/settings/gyms/${x.clientId}`));
    expect(await screen.findByTestId(`gym-detail-${x.clientId}`)).toBeOnTheScreen();
    await fireEvent.press(screen.getByRole('button', { name: 'Delete gym' }));
    const confirm = screen.getByTestId('gym-delete-panel');
    expect(within(confirm).getByText("You're in a session at Hotel. It'll still save. Delete anyway?")).toBeOnTheScreen();
    await fireEvent.press(within(confirm).getByRole('button', { name: 'Delete' }));
    // The open session keeps its gym (brief §6.1).
    expect(loadDraft()?.gymClientId).toBe(x.clientId);
  });

  it('a "This session" pick is the session\'s gym, and is consumed when it starts', async () => {
    createGym(db, { name: 'Home', preset: 'big-box', isDefault: true });
    const office = createGym(db, { name: 'Office', preset: 'bodyweight', isDefault: false });
    useGymChoice.getState().set(office.clientId, '2026-11-29');

    await renderRouter(routes, { initialUrl: '/move' });
    await fireEvent.press(screen.getByTestId('move-start'));
    expect(loadDraft()).toMatchObject({ gymClientId: office.clientId, equipment: {} });
    expect(useGymChoice.getState().gymClientId).toBeUndefined();
    // Slots the gym can't do aren't shown as machines (G3 adds their row).
    expect(screen.queryByTestId('machine-seated-row')).toBeNull();
    expect(screen.getByTestId('machine-leg-press')).toBeOnTheScreen();
  });
});
