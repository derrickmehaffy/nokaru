/**
 * The quick-log widget's links through the router: nokaru://today?action=… lands on the Today tab
 * (app/today.tsx), keeping only a whitelisted action; "Log meal" focuses the log box once (the same
 * path as the "Log food" shortcut) and writes nothing; nokaru://move?action=start opens Move, or
 * the gym day to resume a session in progress, and never starts or saves one.
 */
import { Stack } from 'expo-router';
import { Pressable, Text } from 'react-native';
import { useState } from 'react';
import { act, fireEvent, renderRouter, screen, waitFor } from 'expo-router/testing-library';
import Storage from 'expo-sqlite/kv-store';
import type { Profile } from '@nokaru/shared';

import TodayLink from '@/app/today';
import Move from '@/app/(tabs)/move';
import { setClock } from '@/data/clock';
import type { Db } from '@/data/db';
import { createMemoryDb, memoryChangeSource } from '@/data/db.memory';
import { DbProvider } from '@/data/DbProvider';
import { setDbChangeSource } from '@/data/live';
import { outbox } from '@/data/schema';
import { resetSyncRuntime } from '@/data/sync';
import { createDraft, DRAFT_KEY, loadDraft, saveDraft, type GymDraft } from '@/features/gym/draft';
import type { SlotId } from '@/features/gym/library';
import { LogBox } from '@/features/today/LogBox';
import { TodayScreen } from '@/features/today/TodayScreen';
import { startLinkTarget } from '@/features/widget/startLink';
import { useLogDraft } from '@/state/draft';
import { useNetwork } from '@/state/network';
import { useProfile } from '@/state/profile';
import { useSession } from '@/state/session';
import { ThemeProvider } from '@/theme/ThemeProvider';

jest.mock('expo-network', () => ({
  getNetworkStateAsync: jest.fn(() => new Promise(() => undefined)),
  addNetworkStateListener: jest.fn(() => ({ remove: jest.fn() })),
}));
// The TextInput mock's instance methods (focus among them) are one shared jest.fn per method:
// count the imperative focuses through it.
// eslint-disable-next-line @typescript-eslint/no-require-imports
const MockNativeMethods = (require('@react-native/jest-preset/jest/MockNativeMethods') as { default: { focus: jest.Mock } })
  .default;
const focusSpy = MockNativeMethods.focus;

const PROFILE: Profile = {
  documentId: 'prof1',
  updatedAt: '2026-11-28T12:00:00.000Z',
  heightCm: 191,
  birthDate: '1968-11-23',
  formulaBasis: 'average',
  sex: 'average',
  activityLevel: 'sedentary',
  startWeightKg: 88,
  goalWeightKg: 70,
  startDate: '2026-11-01',
  calorieTarget: null,
  proteinTargetG: null,
  stepsTarget: null,
  units: 'imperial',
  timezone: 'America/Los_Angeles',
  theme: 'dark',
  favoriteRecipes: [],
};

let db: Db;
function Root() {
  return (
    <ThemeProvider>
      <DbProvider db={db}>
        <Stack screenOptions={{ headerShown: false }} />
      </DbProvider>
    </ThemeProvider>
  );
}
const GymDay = () => <Text>Gym day screen</Text>;
const routes = {
  _layout: Root,
  index: TodayScreen,
  today: TodayLink,
  progress: () => <Text>Progress screen</Text>,
  move: Move,
  'gym/day': GymDay,
};
const openDraft = (): GymDraft =>
  createDraft({
    clientId: 'e0000000-0000-4000-8000-000000000001',
    sequenceNo: 1,
    localDate: '2026-11-28',
    now: Date.parse('2026-11-28T09:30:00-08:00'),
    gym: null,
    lastUsed: {} as Record<SlotId, string | null>,
    last: {},
  });
const routeOf = (url: string) => url.replace(/^nokaru:\/\//, '/');

beforeEach(() => {
  setClock(() => Date.parse('2026-11-28T10:00:00-08:00'));
  resetSyncRuntime();
  db = createMemoryDb();
  setDbChangeSource(memoryChangeSource(db));
  useProfile.setState({ profile: PROFILE });
  useLogDraft.getState().reset();
  useNetwork.setState({ online: true });
  useSession.setState({ role: 'Member', expired: false });
  Storage.removeItemSync(DRAFT_KEY);
  focusSpy.mockClear();
});
afterEach(() => {
  setClock(null);
  setDbChangeSource(null);
});

describe('nokaru://today', () => {
  it('expo-router reads the host as the path: /today', () => {
    expect(routeOf('nokaru://today?action=water')).toBe('/today?action=water');
  });

  it('each Today action lands on the Today tab with only its action', async () => {
    for (const action of ['water', 'weight']) {
      await renderRouter(routes, { initialUrl: `/today?action=${action}&amount=999&token=abc` });
      await screen.findByTestId('today');
      expect(screen).toHavePathname('/');
      expect(screen).toHaveSearchParams({ action });
      // These handlers are App 2's: the screen just opens, nothing written
      expect(db.select().from(outbox).all()).toEqual([]);
    }
  });

  it('an unknown action, or none, opens Today with no params', async () => {
    for (const url of ['/today', '/today?action=delete&x=1', '/today?action=start']) {
      await renderRouter(routes, { initialUrl: url });
      await screen.findByTestId('today');
      expect(screen).toHavePathname('/');
      expect(screen).toHaveSearchParams({});
    }
  });

  it('existing links still work: the shortcut\'s /?focus=log focuses the box', async () => {
    await renderRouter(routes, { initialUrl: '/?focus=log' });
    await screen.findByTestId('today');
    expect(screen.getByLabelText('What did you eat?')).toHaveProp('autoFocus', true);
  });
});

describe('"Log meal": action=meal', () => {
  it('focuses the log box once, ignores every other param, and writes nothing', async () => {
    await renderRouter(routes, { initialUrl: '/today?action=meal&text=pizza&send=1' });
    await screen.findByTestId('today');
    expect(screen.getByLabelText('What did you eat?')).toHaveProp('autoFocus', true);
    expect(focusSpy).toHaveBeenCalledTimes(1);
    // Cleared once handled
    expect(screen).toHaveSearchParams({});
    expect(useLogDraft.getState().text).toBe('');
    expect(screen.getByLabelText('What did you eat?')).toHaveProp('value', '');
    expect(db.select().from(outbox).all()).toEqual([]);
  });

  it('a re-render after clearing does not refocus', async () => {
    await renderRouter(routes, { initialUrl: '/today?action=meal' });
    await screen.findByTestId('today');
    expect(focusSpy).toHaveBeenCalledTimes(1);
    // Typing re-renders Today: the cleared action never focuses again
    await act(async () => useLogDraft.getState().setText('soup'));
    await act(async () => useLogDraft.getState().setText('soup and bread'));
    await waitFor(() => expect(screen.getByLabelText('What did you eat?')).toHaveProp('value', 'soup and bread'));
    expect(screen).toHaveSearchParams({});
    expect(focusSpy).toHaveBeenCalledTimes(1);
  });

  it('while Today is already open, a new request focuses the box again, once per request', async () => {
    // LogBox inside a route (its voice button needs the router), with a request counter to bump
    function Harness() {
      const [req, setReq] = useState(0);
      const [, rerender] = useState(0);
      return (
        <>
          <Pressable accessibilityRole="button" accessibilityLabel="bump" onPress={() => setReq((n) => n + 1)} />
          <Pressable accessibilityRole="button" accessibilityLabel="rerender" onPress={() => rerender((n) => n + 1)} />
          <LogBox tz="America/Los_Angeles" onSend={jest.fn()} focusRequest={req} />
        </>
      );
    }
    await renderRouter({ _layout: Root, index: Harness }, { initialUrl: '/' });
    await screen.findByLabelText('What did you eat?');
    expect(focusSpy).not.toHaveBeenCalled();
    await act(async () => fireEvent.press(screen.getByLabelText('bump')));
    await waitFor(() => expect(focusSpy).toHaveBeenCalledTimes(1));
    await act(async () => fireEvent.press(screen.getByLabelText('rerender')));
    expect(focusSpy).toHaveBeenCalledTimes(1);
    await act(async () => fireEvent.press(screen.getByLabelText('bump')));
    await waitFor(() => expect(focusSpy).toHaveBeenCalledTimes(2));
  });
});

describe('"Start workout": nokaru://move?action=start', () => {
  it('opens Move, and stays there when no session is in progress: nothing started or saved', async () => {
    await renderRouter(routes, { initialUrl: routeOf('nokaru://move?action=start') });
    await screen.findByText('Move');
    expect(screen).toHavePathname('/move');
    await waitFor(() => expect(screen).toHaveSearchParams({}));
    expect(screen.queryByText('Gym day screen')).toBeNull();
    expect(Storage.getItemSync(DRAFT_KEY)).toBeNull();
    expect(db.select().from(outbox).all()).toEqual([]);
  });

  it('resumes the gym day when a session is in progress, and changes nothing', () => {
    expect(startLinkTarget({ sequenceNo: 3 }, 3)).toBe('/gym/day');
    expect(startLinkTarget({ sequenceNo: 2 }, 3)).toBeNull();
    expect(startLinkTarget(null, 1)).toBeNull();
  });

  it('with an open draft, the link opens the gym day on it (resume)', async () => {
    // A draft for the next session (1 on an empty database): what Move's card shows as Resume.
    const draft = openDraft();
    saveDraft(draft);
    await renderRouter(routes, { initialUrl: '/move?action=start' });
    await screen.findByText('Gym day screen');
    expect(screen).toHavePathname('/gym/day');
    // The draft is the same one: not replaced, not saved
    expect(loadDraft()).toEqual(draft);
    // The link is used up: Move's param is cleared, so a return to Move doesn't reopen it
    await waitFor(() => expect(screen).toHavePathname('/gym/day'));
    expect(db.select().from(outbox).all()).toEqual([]);
  });

  it('other values do nothing', async () => {
    saveDraft(openDraft());
    await renderRouter(routes, { initialUrl: '/move?action=go' });
    await screen.findByText('Move');
    expect(screen.queryByText('Gym day screen')).toBeNull();
  });
});
