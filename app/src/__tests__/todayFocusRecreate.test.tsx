/**
 * A launch link focuses Today once per launch intent, not once per mount (QA 1's pre-release pass,
 * follow-up 3): opened with ?focus=log or the widget's "Log meal", then a font size, dark mode or
 * display size change recreates the activity, the whole app remounts and expo-router reads the
 * same launch link again. That remount must not focus the box (the keyboard came back); a new
 * launch (a new intent: a new widget tap, the shortcut again) or another link still does. The
 * real app/+native-intent.tsx is in the routes, with the native module's launchKey mocked.
 */
import { useEffect } from 'react';
import { ExpoRoot, Stack, useRouter } from 'expo-router';
// The same context renderRouter builds from a routes map
import { getMockContext } from 'expo-router/build/testing-library/mock-config';
import { Text } from 'react-native';
import { act, renderRouter, screen } from 'expo-router/testing-library';
import type { Profile } from '@nokaru/shared';

import { setClock } from '@/data/clock';
import type { Db } from '@/data/db';
import { createMemoryDb, memoryChangeSource } from '@/data/db.memory';
import { DbProvider } from '@/data/DbProvider';
import { setDbChangeSource } from '@/data/live';
import { resetSyncRuntime } from '@/data/sync';
import { TodayScreen } from '@/features/today/TodayScreen';
import { useLogDraft } from '@/state/draft';
import { useNetwork } from '@/state/network';
import { useProfile } from '@/state/profile';
import { useSession } from '@/state/session';
import { ThemeProvider } from '@/theme/ThemeProvider';
import TodayLink from '@/app/today';
import * as nativeIntent from '@/app/+native-intent';
import { isBareRoot, launchPath, resetLaunchesForTests, withoutOneShotParams } from '@/features/widget/launchOnce';

// The activity's launch intent id (LaunchKeys.kt): the same across a recreate, new for a new launch.
let mockLaunchKey: string | null = 'launch-1';
// The launch intent's own nokaru:// link (LaunchUris.kt): null for a launch without one (the icon).
let mockLaunchUri: () => string | null = () => null;
jest.mock('../../modules/nokaru-widget-link', () => ({
  __esModule: true,
  default: {
    peekLaunch: () => null,
    clearLaunch: () => undefined,
    launchKey: () => mockLaunchKey,
    launchUri: () => mockLaunchUri(),
  },
}));

jest.mock('expo-network', () => ({
  getNetworkStateAsync: jest.fn(() => new Promise(() => undefined)),
  addNetworkStateListener: jest.fn(() => ({ remove: jest.fn() })),
}));

// A reactive stand-in for useWindowDimensions so the width can change mid-test (fold/unfold).
const mockDims = {
  value: { width: 360, height: 840, scale: 2, fontScale: 1 },
  listeners: new Set<() => void>(),
};
function setWidth(width: number) {
  mockDims.value = { ...mockDims.value, width };
  mockDims.listeners.forEach((l) => l());
}
jest.mock('react-native/Libraries/Utilities/useWindowDimensions', () => {
  const { useSyncExternalStore } = jest.requireActual<typeof import('react')>('react');
  return {
    __esModule: true,
    default: function useWindowDimensions() {
      return useSyncExternalStore(
        (l: () => void) => {
          mockDims.listeners.add(l);
          return () => mockDims.listeners.delete(l);
        },
        () => mockDims.value,
      );
    },
  };
});

// The TextInput mock's instance methods are one shared jest.fn each: count imperative focuses.
// eslint-disable-next-line @typescript-eslint/no-require-imports
const focusSpy = (require('@react-native/jest-preset/jest/MockNativeMethods') as { default: { focus: jest.Mock } }).default.focus;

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
let nav: ReturnType<typeof useRouter> | null = null;
function GrabRouter() {
  const router = useRouter();
  useEffect(() => {
    nav = router;
  }, [router]);
  return null;
}
function Root() {
  return (
    <ThemeProvider>
      <DbProvider db={db}>
        <GrabRouter />
        <Stack screenOptions={{ headerShown: false }} />
      </DbProvider>
    </ThemeProvider>
  );
}
const routes = {
  '+native-intent': nativeIntent,
  _layout: Root,
  index: TodayScreen,
  today: TodayLink,
  progress: () => <Text>Progress screen</Text>,
};

const box = () => screen.getByLabelText('What did you eat?');

let generation = 0;
/** Starts the app at `url` (a launch). */
async function launch(url: string) {
  await renderRouter(routes, { initialUrl: url });
  await screen.findByTestId('today');
}
/**
 * The activity is recreated (or a new one starts) with `url`: the whole app tree unmounts and
 * mounts again, and expo-router reads its initial link afresh.
 */
async function remount(url: string) {
  generation += 1;
  await act(async () => {
    screen.rerender(<ExpoRoot key={generation} context={getMockContext(routes)} location={url} />);
  });
  await screen.findByTestId('today');
}

beforeEach(() => {
  setClock(() => Date.parse('2026-11-28T10:00:00-08:00'));
  resetSyncRuntime();
  db = createMemoryDb();
  setDbChangeSource(memoryChangeSource(db));
  useProfile.setState({ profile: PROFILE });
  useLogDraft.getState().reset();
  useNetwork.setState({ online: true });
  useSession.setState({ role: 'Member', expired: false });
  focusSpy.mockClear();
  setWidth(360);
  // A new process: no launch seen yet
  resetLaunchesForTests();
  mockLaunchKey = 'launch-1';
  mockLaunchUri = () => null;
});
afterEach(() => {
  setClock(null);
  setDbChangeSource(null);
});

describe.each([
  ['the "Log food" shortcut', '/?focus=log'],
  ['the widget\'s "Log meal"', '/today?action=meal'],
])('%s, then a recreate', (_name, url) => {
  it('focuses on launch; the remount for the same launch intent does not refocus', async () => {
    await launch(url);
    expect(box()).toHaveProp('autoFocus', true);
    expect(focusSpy).toHaveBeenCalledTimes(1);
    // The font size changes: the activity is recreated, the whole tree remounts with the same link
    await remount(url);
    expect(box()).toHaveProp('autoFocus', false);
    expect(focusSpy).toHaveBeenCalledTimes(1);
    expect(useLogDraft.getState().text).toBe('');
  });

  it('a new launch (a new intent: the widget tapped again, the shortcut again) focuses', async () => {
    await launch(url);
    mockLaunchKey = 'launch-2';
    await remount(url);
    expect(box()).toHaveProp('autoFocus', true);
    expect(focusSpy).toHaveBeenCalledTimes(2);
  });

  it('a new process (the JS runtime starts again) focuses', async () => {
    await launch(url);
    resetLaunchesForTests();
    await remount(url);
    expect(focusSpy).toHaveBeenCalledTimes(2);
  });
});

it('another link on the next mount focuses (a test-only case: one intent carries one link)', async () => {
  await launch('/?focus=log');
  await remount('/today?action=meal');
  expect(focusSpy).toHaveBeenCalledTimes(2);
});

it('opened from the icon: a recreate opens Today without focus, as before', async () => {
  await launch('/');
  expect(box()).toHaveProp('autoFocus', false);
  await remount('/');
  expect(focusSpy).not.toHaveBeenCalled();
});

it('without the native launchKey (older dev client, iOS) every mount reads the link as before', async () => {
  mockLaunchKey = null;
  await launch('/?focus=log');
  await remount('/?focus=log');
  expect(focusSpy).toHaveBeenCalledTimes(2);
});

it('after a recreate the app still follows a new link and in-app focus links', async () => {
  await launch('/?focus=log');
  await remount('/?focus=log');
  expect(focusSpy).toHaveBeenCalledTimes(1);
  // The widget's "Log meal" while the app is open (a new intent, routed in place)
  await act(async () => nav!.push('/today?action=meal'));
  await screen.findByTestId('today');
  expect(focusSpy).toHaveBeenCalledTimes(2);
});

describe('the first widget tap after an app update (expo-router timed out and fell back to the root)', () => {
  it('"Log meal" still focuses, once per launch intent', async () => {
    mockLaunchUri = () => 'nokaru://today?action=meal';
    await launch('/');
    expect(box()).toHaveProp('autoFocus', true);
    expect(focusSpy).toHaveBeenCalledTimes(1);
    // A recreate for the same launch intent that times out again doesn't refocus (one read in time
    // gets the same full nokaru:// link: launchPath's tests below)
    await remount('/');
    expect(box()).toHaveProp('autoFocus', false);
    expect(focusSpy).toHaveBeenCalledTimes(1);
  });

  it('a launch without a link (the icon) still opens Today without focus', async () => {
    mockLaunchUri = () => null;
    await launch('/');
    expect(box()).toHaveProp('autoFocus', false);
    expect(focusSpy).not.toHaveBeenCalled();
  });
});

describe('launchPath: the launch link when expo-router fell back to the root', () => {
  it('an initial bare root becomes the launch link, with its action once per launch', () => {
    mockLaunchUri = () => 'nokaru://today?action=meal';
    expect(launchPath('nokaru:///', true)).toBe('nokaru://today?action=meal');
    // A second mount for the same launchKey: the link without its one-shot params
    expect(launchPath('nokaru:///', true)).toBe('nokaru://today');
    expect(launchPath('nokaru://today?action=meal', true)).toBe('nokaru://today');
    // A new launch intent
    mockLaunchKey = 'launch-2';
    expect(launchPath('/', true)).toBe('nokaru://today?action=meal');
  });

  it('a bare root with no launch link stays the root', () => {
    mockLaunchUri = () => null;
    expect(launchPath('nokaru:///', true)).toBe('nokaru:///');
    expect(launchPath('/', true)).toBe('/');
  });

  it('a link that isn\'t the bare root ignores launchUri', () => {
    const uri = jest.fn(() => 'nokaru://today?action=meal');
    mockLaunchUri = uri;
    expect(launchPath('nokaru:///?focus=log', true)).toBe('nokaru:///?focus=log');
    expect(launchPath('nokaru://progress', true)).toBe('nokaru://progress');
    expect(launchPath('/progress', true)).toBe('/progress');
    expect(uri).not.toHaveBeenCalled();
  });

  it('a link while the app is open (not initial) is never swapped', () => {
    const uri = jest.fn(() => 'nokaru://today?action=meal');
    mockLaunchUri = uri;
    expect(launchPath('nokaru:///', false)).toBe('nokaru:///');
    expect(uri).not.toHaveBeenCalled();
  });

  it('a throwing or odd native launchUri falls back to the root', () => {
    mockLaunchUri = () => {
      throw new Error('native');
    };
    expect(launchPath('nokaru:///', true)).toBe('nokaru:///');
    expect(nativeIntent.redirectSystemPath({ path: '/', initial: true })).toBe('/');
    mockLaunchUri = () => '' as string;
    expect(launchPath('/', true)).toBe('/');
    mockLaunchUri = () => 42 as unknown as string;
    expect(launchPath('/', true)).toBe('/');
  });

  it('without the native launchUri (older dev client, iOS) the root stays the root', () => {
    const mod = jest.requireMock<{ default: { launchUri?: () => string | null } }>('../../modules/nokaru-widget-link').default;
    const saved = mod.launchUri;
    delete mod.launchUri;
    try {
      expect(launchPath('nokaru:///', true)).toBe('nokaru:///');
    } finally {
      mod.launchUri = saved;
    }
  });

  it('isBareRoot: no route, no query, no fragment', () => {
    for (const p of ['nokaru:///', 'nokaru://', 'nokaru:', '/', '', '//']) expect(isBareRoot(p)).toBe(true);
    for (const p of ['nokaru:///?focus=log', 'nokaru://today', 'nokaru:///#x', '/today', '/?a=1', 'nokaru://today?action=meal']) {
      expect(isBareRoot(p)).toBe(false);
    }
  });
});

describe('launchPath and withoutOneShotParams', () => {
  it('only an initial link of a launch already opened loses its one-shot params', () => {
    expect(launchPath('nokaru:///?focus=log', true)).toBe('nokaru:///?focus=log');
    expect(launchPath('nokaru:///?focus=log', true)).toBe('nokaru:///');
    // Links while the app is open are never changed
    expect(launchPath('nokaru:///?focus=log', false)).toBe('nokaru:///?focus=log');
    expect(launchPath('nokaru://today?action=meal', false)).toBe('nokaru://today?action=meal');
  });

  it('keeps the path and every other param', () => {
    expect(withoutOneShotParams('nokaru://today?action=meal')).toBe('nokaru://today');
    expect(withoutOneShotParams('nokaru://move?action=start')).toBe('nokaru://move');
    expect(withoutOneShotParams('/?focus=log&x=1')).toBe('/?x=1');
    expect(withoutOneShotParams('/nutrition?period=day')).toBe('/nutrition?period=day');
    expect(withoutOneShotParams('/a?b=1&action=meal&c=2#h')).toBe('/a?b=1&c=2#h');
    expect(withoutOneShotParams('/')).toBe('/');
  });

  it('the native-intent hook never throws', () => {
    mockLaunchKey = 'k';
    expect(nativeIntent.redirectSystemPath({ path: '/?focus=log', initial: true })).toBe('/?focus=log');
    expect(nativeIntent.redirectSystemPath({ path: '/?focus=log', initial: true })).toBe('/');
  });
});
