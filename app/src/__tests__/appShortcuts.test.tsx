/**
 * The app shortcuts' deep links (plugins/withAppShortcuts.js): "Log food" focuses Today's log box,
 * "Log weight" focuses Progress's weight field, "Start workout" opens the gym day route. Any app
 * can fire nokaru:// links, so a link only focuses or opens: it never writes anything.
 */
import fs from 'node:fs';
import path from 'node:path';
import { Stack } from 'expo-router';
import { renderRouter, screen } from 'expo-router/testing-library';
import { TextInput } from 'react-native';
import type { Profile } from '@nokaru/shared';

import { setClock } from '@/data/clock';
import type { Db } from '@/data/db';
import { createMemoryDb, memoryChangeSource } from '@/data/db.memory';
import { DbProvider } from '@/data/DbProvider';
import { setDbChangeSource } from '@/data/live';
import { outbox } from '@/data/schema';
import { resetSyncRuntime } from '@/data/sync';
import { ProgressScreen } from '@/features/progress/ProgressScreen';
import { TodayScreen } from '@/features/today/TodayScreen';
import { useLogDraft } from '@/state/draft';
import { useNetwork } from '@/state/network';
import { useProfile } from '@/state/profile';
import { useSession } from '@/state/session';
import { ThemeProvider } from '@/theme/ThemeProvider';

// eslint-disable-next-line @typescript-eslint/no-require-imports
const { SHORTCUTS } = require('../../plugins/withAppShortcuts');

// The retrying focus has its own tests (ui/__tests__/focusUntilKeyboard.test.ts); here it focuses once
jest.mock('@/ui/focusUntilKeyboard', () => ({
  focusUntilKeyboard: jest.fn((f: { current: { focus: () => void } | null }) => {
    f.current?.focus();
    return () => undefined;
  }),
}));

jest.mock('expo-network', () => ({
  getNetworkStateAsync: jest.fn(() => new Promise(() => undefined)),
  addNetworkStateListener: jest.fn(() => ({ remove: jest.fn() })),
}));

const PROFILE: Profile = {
  documentId: 'prof1',
  updatedAt: '2026-11-28T12:00:00.000Z',
  heightCm: 191,
  birthDate: '2003-11-23',
  formulaBasis: 'average',
  sex: 'average',
  activityLevel: 'sedentary',
  startWeightKg: 72,
  goalWeightKg: 54,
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
const routes = { _layout: Root, index: TodayScreen, progress: ProgressScreen };
/** Strip "nokaru://" the way expo-router's linking does: the path and query are the route. */
const routeOf = (url: string) => url.replace(/^nokaru:\/\//, '');

beforeEach(() => {
  setClock(() => Date.parse('2026-11-28T10:00:00-08:00'));
  resetSyncRuntime();
  db = createMemoryDb();
  setDbChangeSource(memoryChangeSource(db));
  useProfile.setState({ profile: PROFILE });
  useLogDraft.getState().reset();
  useNetwork.setState({ online: true });
  useSession.setState({ role: 'Member', expired: false });
});
afterEach(() => {
  setClock(null);
  setDbChangeSource(null);
});

describe('app shortcut links', () => {
  it('"Log food" opens Today with the log box focused, and writes nothing', async () => {
    await renderRouter(routes, { initialUrl: routeOf(SHORTCUTS[0].url) });
    await screen.findByTestId('today');
    expect(screen.getByLabelText('What did you eat?')).toHaveProp('autoFocus', true);
    expect(db.select().from(outbox).all()).toEqual([]);
  });

  it('plain Today does not grab the keyboard', async () => {
    await renderRouter(routes, { initialUrl: '/' });
    await screen.findByTestId('today');
    expect(screen.getByLabelText('What did you eat?')).toHaveProp('autoFocus', false);
  });

  it('"Log weight" opens Progress with the weight field focused, and writes nothing', async () => {
    const focus = (TextInput.prototype as unknown as { focus: jest.Mock }).focus;
    focus.mockClear();
    await renderRouter(routes, { initialUrl: routeOf(SHORTCUTS[1].url) });
    await screen.findByTestId('progress');
    // A cold launch focuses by autoFocus: a mount effect's focus() is too early on Android (QA 2 on #779)
    expect(screen.getByLabelText('Weight in pounds')).toHaveProp('autoFocus', true);
    expect(db.select().from(outbox).all()).toEqual([]);
  });

  it('other query values do nothing: no focus, no write', async () => {
    const focus = (TextInput.prototype as unknown as { focus: jest.Mock }).focus;
    for (const url of ['/?focus=weight', '/?focus=log&text=pizza&send=1', '/progress?focus=log&weight=999']) {
      focus.mockClear();
      await renderRouter(routes, { initialUrl: url });
      await screen.findByTestId(url.startsWith('/progress') ? 'progress' : 'today');
      const field = url.startsWith('/progress') ? 'Weight in pounds' : 'What did you eat?';
      const focused = url === '/?focus=log&text=pizza&send=1';
      if (url.startsWith('/progress')) {
        expect(screen.getByLabelText(field).props.autoFocus).toBeFalsy();
        expect(focus).not.toHaveBeenCalled();
      } else {
        expect(screen.getByLabelText(field)).toHaveProp('autoFocus', focused);
      }
      expect(useLogDraft.getState().text).toBe('');
      expect(db.select().from(outbox).all()).toEqual([]);
    }
  });

  it('"Start workout" opens the gym day route, which exists', () => {
    expect(routeOf(SHORTCUTS[2].url)).toBe('/gym/day');
    expect(fs.existsSync(path.join(__dirname, '../app/gym/day.tsx'))).toBe(true);
  });
});
