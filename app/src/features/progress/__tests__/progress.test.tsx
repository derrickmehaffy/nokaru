import { Stack } from 'expo-router';
import { act, fireEvent, renderRouter, screen, waitFor } from 'expo-router/testing-library';
import Storage from 'expo-sqlite/kv-store';
import { formatWeight, lbToKg, type Profile } from '@nokaru/shared';

import { setClock } from '@/data/clock';
import type { Db } from '@/data/db';
import { memoryChangeSource, createMemoryDb } from '@/data/db.memory';
import { DbProvider } from '@/data/DbProvider';
import { setDbChangeSource } from '@/data/live';
import { outbox, weightEntries } from '@/data/schema';
import { resetSyncRuntime, syncAll } from '@/data/sync';
import { createFakeServer } from '@/data/__tests__/fakeServer';
import { isUuidV4, stableClientId } from '@/data/ids';
import { USER_ID_KEY } from '@/auth/accountGuard';
import {
  logWeight,
  parseWeight,
  seedStartWeighIn,
  savedWeighInLine,
  START_SEEDED_KEY,
  trendSummary,
} from '@/features/progress/logic';
import { ProgressScreen } from '@/features/progress/ProgressScreen';
import { TodayScreen } from '@/features/today/TodayScreen';
import { useNetwork } from '@/state/network';
import { useAppConfig } from '@/features/appConfig/appConfig';
import { useProfile } from '@/state/profile';
import { useSession } from '@/state/session';
import { ThemeProvider } from '@/theme/ThemeProvider';

jest.mock('expo-network', () => ({
  getNetworkStateAsync: jest.fn(() => new Promise(() => undefined)),
  addNetworkStateListener: jest.fn(() => ({ remove: jest.fn() })),
}));

const mockDims = {
  value: { width: 360, height: 840, scale: 2, fontScale: 1 },
  listeners: new Set<() => void>(),
};
function setDims(patch: Partial<typeof mockDims.value>) {
  mockDims.value = { ...mockDims.value, ...patch };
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

const TZ = 'America/Los_Angeles';
const at = (hhmm: string, date = '2026-11-28') => Date.parse(`${date}T${hhmm}:00-08:00`);

// A fictional sample user, started at 140.4 lb on Nov 21.
const SAM_PROFILE: Profile = {
  documentId: 'prof1',
  updatedAt: '2026-11-28T12:00:00.000Z',
  heightCm: 191,
  birthDate: '1968-11-23',
  formulaBasis: 'average',
  activityLevel: 'sedentary',
  startWeightKg: lbToKg(140.4),
  goalWeightKg: 70,
  startDate: '2026-11-21',
  calorieTarget: null,
  proteinTargetG: null,
  stepsTarget: null,
  units: 'imperial',
  timezone: TZ,
  theme: 'dark',
  favoriteRecipes: [],
};

let db: Db;
let clockMs: number;

function Root() {
  return (
    <ThemeProvider>
      <DbProvider db={db}>
        <Stack screenOptions={{ headerShown: false }} />
      </DbProvider>
    </ThemeProvider>
  );
}

async function renderProgress(tab = 'weight') {
  await renderRouter({ _layout: Root, index: ProgressScreen }, { initialUrl: '/' });
  await screen.findByTestId('progress');
  await openTab(tab);
}

/** On the cover Progress shows one tab at a time (UX deep dive #10): open the one under test. */
async function openTab(tab: string) {
  const chip = screen.queryByTestId(`progress-chip-${tab}`);
  if (chip) await fireEvent.press(chip);
}


const weighIn = (lb: number, date: string) => logWeight(db, { weightKg: lbToKg(lb), tz: TZ, at: at('07:00', date) });

async function logTyped(text: string) {
  await fireEvent.changeText(screen.getByLabelText('Weight in pounds'), text);
  await fireEvent.press(screen.getByRole('button', { name: 'Save weight' }));
}

beforeEach(() => {
  clockMs = at('08:00');
  setClock(() => clockMs);
  resetSyncRuntime();
  db = createMemoryDb();
  setDbChangeSource(memoryChangeSource(db));
  useProfile.setState({ profile: SAM_PROFILE });
  useNetwork.setState({ online: true });
  useSession.setState({ role: 'Member', expired: false });
  setDims({ width: 360, fontScale: 1 });
  Storage.removeItemSync(START_SEEDED_KEY);
});

afterEach(() => {
  setClock(null);
  setDbChangeSource(null);
});

describe('Progress: weight', () => {
  it('saving 120.4 stores lbToKg(120.4) kg and shows "120.4"', async () => {
    await renderProgress();
    await logTyped('120.4');
    const rows = db.select().from(weightEntries).all();
    expect(rows).toHaveLength(1);
    expect(rows[0].weightKg).toBe(lbToKg(120.4));
    expect(rows[0]).toMatchObject({ localDate: '2026-11-28', source: 'manual', externalId: null });
    expect(rows[0].measuredAt).toBe(new Date(clockMs).toISOString());
    await waitFor(() => expect(screen.getByTestId('weight-hero')).toHaveTextContent('120.4'));
    expect(screen.getByLabelText(/^Nov 28: 120\.4 pounds/)).toBeOnTheScreen();
    // The outbox create carries the same number.
    const op = db.select().from(outbox).get();
    expect(op).toMatchObject({ entity: 'weight_entries', op: 'create' });
    expect(op?.payload.weightKg).toBe(lbToKg(120.4));
    // The field clears after a save.
    expect(screen.getByLabelText('Weight in pounds')).toHaveDisplayValue('');
  });

  it('a save says so; a second the same day says the first one counts, and the hero keeps it (#1136)', async () => {
    await renderProgress();
    await logTyped('120.4');
    expect(await screen.findByTestId('weigh-in-saved')).toHaveTextContent(/Saved 120\.4 lb\.$/);
    expect(screen.getByLabelText('Saved 120.4 pounds.')).toBeOnTheScreen();
    // Typing again clears the line
    await fireEvent.changeText(screen.getByLabelText('Weight in pounds'), '1');
    expect(screen.queryByTestId('weigh-in-saved')).toBeNull();
    clockMs = at('19:00');
    await logTyped('119.8');
    expect(await screen.findByTestId('weigh-in-saved')).toHaveTextContent(/Saved 119\.8 lb\. Today's weigh-in stays 120\.4 lb, the first one you logged\.$/);
    expect(screen.getByLabelText("Saved 119.8 pounds. Today's weigh-in stays 120.4 pounds, the first one you logged.")).toBeOnTheScreen();
    await waitFor(() => expect(screen.getByTestId('weight-hero')).toHaveTextContent('120.4'));
    expect(screen.getByLabelText(/^Today's weigh-in 120\.4 pounds/)).toBeOnTheScreen();
  });

  it('a typed weigh-in after an imported one counts, and says so (#1136, A2 unchanged)', () => {
    const prefs = { units: 'imperial' as const, showBoth: false };
    const imported = { weightKg: lbToKg(121.0), measuredAt: '2026-11-28T14:00:00.000Z', manual: false };
    const typed = { weightKg: lbToKg(120.4), measuredAt: '2026-11-28T16:00:00.000Z', manual: true };
    expect(savedWeighInLine([typed], typed.measuredAt, prefs).text).toBe('Saved 120.4 lb.');
    expect(savedWeighInLine([imported, typed], typed.measuredAt, prefs).text).toBe("Saved 120.4 lb. It counts as today's weigh-in.");
    const later = { weightKg: lbToKg(119.8), measuredAt: '2026-11-28T20:00:00.000Z', manual: true };
    expect(savedWeighInLine([imported, typed, later], later.measuredAt, prefs).text).toBe(
      "Saved 119.8 lb. Today's weigh-in stays 120.4 lb, the first one you logged.",
    );
  });

  it('an earlier day\'s weigh-in is labelled with its date, never "latest" or "today" (#1136)', async () => {
    await weighIn(141.0, '2026-11-27');
    await renderProgress();
    expect(screen.getByText(/Weigh-in · Nov 27/)).toBeOnTheScreen();
    expect(screen.getByLabelText(/^Weigh-in on Nov 27 141(\.0)? pounds/)).toBeOnTheScreen();
    expect(screen.queryByText(/Today's weigh-in/)).toBeNull();
  });

  it('every tenth of a lb from 90.0 to 600.0 round-trips exactly', () => {
    for (let tenths = 900; tenths <= 6000; tenths++) {
      const typed = (tenths / 10).toFixed(1);
      const kg = parseWeight(typed, 'imperial');
      expect(kg).not.toBeNull();
      expect(kg).toBe(lbToKg(Number(typed)));
      const shown = formatWeight(kg!, 'imperial');
      if (shown !== `${typed} lb`) throw new Error(`${typed} lb came back as ${shown}`);
    }
  });

  it('one weigh-in: the hero says "Trend needs a few more weigh-ins", never "Trend weight", and shows the scale weight', async () => {
    await weighIn(121.6, '2026-11-28');
    await renderProgress();
    expect(screen.getByTestId('hero-label')).toHaveTextContent('Trend needs a few more weigh-ins');
    expect(screen.queryByText('Trend weight')).toBeNull();
    expect(screen.getByTestId('weight-hero')).toHaveTextContent('121.6');
    expect(screen.getByLabelText(/^Today's weigh-in 121\.6 pounds/)).toBeOnTheScreen();
    expect(screen.queryByLabelText(/^Trend weight/)).toBeNull();
  });

  it('two weigh-ins: still no "Trend weight"; the hero is the latest scale weight', async () => {
    await weighIn(141.0, '2026-11-27');
    await weighIn(139.2, '2026-11-28');
    await renderProgress();
    expect(screen.getByTestId('hero-label')).toHaveTextContent('Trend needs a few more weigh-ins');
    expect(screen.queryByText('Trend weight')).toBeNull();
    expect(screen.getByTestId('weight-hero')).toHaveTextContent('139.2');
    expect(screen.getByText(/Today's weigh-in/)).toBeOnTheScreen();
  });

  it('two weigh-ins today: the hero (no trend yet) shows the shared pick, the earlier, as the chart (#1036)', async () => {
    await weighIn(141.0, '2026-11-27');
    await logWeight(db, { weightKg: lbToKg(139.2), tz: TZ, at: at('07:00') });
    await logWeight(db, { weightKg: lbToKg(138.4), tz: TZ, at: at('19:00') });
    await renderProgress();
    expect(screen.getByTestId('weight-hero')).toHaveTextContent('139.2');
  });

  it('two weigh-ins today, with a trend: "Today\'s weigh-in" shows the shared pick, the earlier (#1036)', async () => {
    await weighIn(141.0, '2026-11-25');
    await weighIn(140.6, '2026-11-26');
    await weighIn(140.2, '2026-11-27');
    await logWeight(db, { weightKg: lbToKg(139.2), tz: TZ, at: at('07:00') });
    await logWeight(db, { weightKg: lbToKg(138.4), tz: TZ, at: at('19:00') });
    await renderProgress();
    expect(screen.getByText(/Today's weigh-in 139\.2/)).toBeOnTheScreen();
    expect(screen.queryByText(/Today's weigh-in 138\.4/)).toBeNull();
  });

  it('maintain mode: the steady range and where the trend is, no "since" line and no milestones (#958)', async () => {
    useAppConfig.setState({ maintenanceGoal: true });
    useProfile.setState({ profile: { ...SAM_PROFILE, goal: 'maintain', maintainWeightKg: lbToKg(139), goalWeightKg: lbToKg(139) } });
    await weighIn(140.0, '2026-11-26');
    await weighIn(139.0, '2026-11-27');
    await weighIn(138.0, '2026-11-28');
    await renderProgress();
    expect(screen.getByTestId('progress-steady')).toHaveTextContent(/^Steady range 135\.7 lb–142\.3 lb · trend in range$/);
    expect(screen.queryByText(/since Nov 21/)).toBeNull();
    useAppConfig.setState({ maintenanceGoal: false });
  });

  it('lose mode has no steady range (#958)', async () => {
    useAppConfig.setState({ maintenanceGoal: true });
    await weighIn(140.0, '2026-11-26');
    await weighIn(139.0, '2026-11-27');
    await weighIn(138.0, '2026-11-28');
    await renderProgress();
    expect(screen.queryByTestId('progress-steady')).toBeNull();
    useAppConfig.setState({ maintenanceGoal: false });
  });

  it('three weigh-ins show the trend and "Down X lb since <start>"', async () => {
    await weighIn(140.0, '2026-11-26');
    await weighIn(139.0, '2026-11-27');
    await weighIn(138.0, '2026-11-28');
    await renderProgress();
    expect(screen.queryByText('Trend needs a few more weigh-ins')).toBeNull();
    expect(screen.getByTestId('hero-label')).toHaveTextContent('Trend weight');
    // Mean of the first three: 139.0.
    expect(screen.getByTestId('weight-hero')).toHaveTextContent('139.0');
    expect(screen.getByText(/Down 1\.4 lb since Nov 21/)).toBeOnTheScreen();
    expect(screen.getByText(/Today's weigh-in 138\.0/)).toBeOnTheScreen();
  });

  it('started today: "since this morning", not "since Nov 28" on Nov 28 (UX deep dive, QA 2 C3)', async () => {
    useProfile.setState({ profile: { ...SAM_PROFILE, startDate: '2026-11-28' } });
    await weighIn(140.0, '2026-11-26');
    await weighIn(139.0, '2026-11-27');
    await weighIn(138.0, '2026-11-28');
    await renderProgress();
    expect(screen.getByText(/ since this morning$/)).toBeOnTheScreen();
    expect(screen.queryByText(/since Nov 28/)).toBeNull();
  });

  it('offline save updates trend locally', async () => {
    useNetwork.setState({ online: false });
    const server = createFakeServer();
    server.offline = true;
    await weighIn(141.0, '2026-11-26');
    await weighIn(140.0, '2026-11-27');
    await renderProgress();
    // Two weigh-ins: no trend yet, so the hero is the latest scale weight.
    expect(screen.getByTestId('weight-hero')).toHaveTextContent('140.0');
    expect(screen.getByTestId('hero-label')).toHaveTextContent('Trend needs a few more weigh-ins');
    await logTyped('139.0');
    await act(async () => {
      await syncAll(db, server.api).catch(() => undefined);
    });
    // The third weigh-in makes a trend: mean of 141, 140, 139.
    await waitFor(() => expect(screen.getByTestId('hero-label')).toHaveTextContent('Trend weight'));
    expect(screen.getByTestId('weight-hero')).toHaveTextContent('140.0');
    expect(screen.getAllByText('Not synced yet')).toHaveLength(3);
    expect(db.select().from(outbox).all()).toHaveLength(3);
    // Back online: they sync once, and the marks go.
    server.offline = false;
    useNetwork.setState({ online: true });
    await act(async () => {
      await syncAll(db, server.api);
    });
    expect(server.liveRows('weight-entries')).toHaveLength(3);
    await waitFor(() => expect(screen.queryByText('Not synced yet')).toBeNull());
  });

  it('lists the last 7 weigh-ins, newest first', async () => {
    for (let d = 18; d <= 27; d++) await weighIn(130 - d * 0.5, `2026-11-${d}`);
    await renderProgress();
    const rows = screen.getAllByTestId('weigh-in');
    expect(rows).toHaveLength(7);
    expect(rows[0]).toHaveProp('accessibilityLabel', expect.stringMatching(/^Nov 27: 116\.5 pounds/));
    expect(rows[6]).toHaveProp('accessibilityLabel', expect.stringMatching(/^Nov 21: 119\.5 pounds/));
  });

  it('a weigh-in from Health Connect is labelled as one (P3)', async () => {
    db.insert(weightEntries)
      .values({ clientId: 'hc1', documentId: 'w-hc1', updatedAt: '2026-11-27T15:00:00.000Z', measuredAt: '2026-11-27T15:00:00.000Z', localDate: '2026-11-27', weightKg: 63, source: 'health_connect', externalId: 'rec-1' })
      .run();
    await renderProgress();
    expect(screen.getByText('via Health Connect')).toBeOnTheScreen();
    expect(screen.getAllByTestId('weigh-in')[0]).toHaveProp('accessibilityLabel', expect.stringContaining('via Health Connect'));
  });

  it('refuses a weight that is not a number in range, and writes nothing', async () => {
    await renderProgress();
    await logTyped('12');
    expect(screen.getByText('Enter a weight in pounds.')).toBeOnTheScreen();
    expect(db.select().from(weightEntries).all()).toHaveLength(0);
  });

  it('metric profile: the field is in kg and shows kg', async () => {
    useProfile.setState({ profile: { ...SAM_PROFILE, units: 'metric' } });
    await renderProgress();
    await fireEvent.changeText(screen.getByLabelText('Weight in kilograms'), '60.9');
    await fireEvent.press(screen.getByRole('button', { name: 'Save weight' }));
    expect(db.select().from(weightEntries).get()?.weightKg).toBe(60.9);
    await waitFor(() => expect(screen.getByTestId('weight-hero')).toHaveTextContent('60.9'));
  });

  it('Progress v2: the chart, the staircase and the History preview are on (no feature flag)', async () => {
    await weighIn(140, '2026-11-28');
    await renderProgress();
    expect(screen.getByText('Last 30 days')).toBeOnTheScreen();
    expect(screen.getByText('Milestones')).toBeOnTheScreen();
    await openTab('history');
    expect(screen.getByTestId('history-preview')).toBeOnTheScreen();
  });

  it('inner screen: hero on the left, weigh-ins on the right; 200% font still shows Save', async () => {
    setDims({ width: 752, fontScale: 2 });
    await weighIn(140, '2026-11-28');
    await renderProgress();
    expect(screen.getByTestId('progress-wide')).toBeOnTheScreen();
    expect(screen.getByRole('button', { name: 'Save weight' })).toBeOnTheScreen();
  });

  it("Today's trend chip shows the trend from the same weigh-ins", async () => {
    await weighIn(122.0, '2026-11-26');
    await weighIn(121.0, '2026-11-27');
    await weighIn(120.0, '2026-11-28');
    await renderRouter({ _layout: Root, index: TodayScreen }, { initialUrl: '/' });
    await screen.findByTestId('today');
    expect(screen.getByLabelText('Trend weight: 121 pounds')).toBeOnTheScreen();
  });
});

describe('start weight as the first weigh-in', () => {
  it('logs it once; a second run (setup re-run) adds nothing', async () => {
    const p = { startWeightKg: lbToKg(140.4), timezone: TZ, at: at('08:00') };
    expect(await seedStartWeighIn(db, p)).toBe(true);
    expect(await seedStartWeighIn(db, p)).toBe(false);
    const rows = db.select().from(weightEntries).all();
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ weightKg: lbToKg(140.4), localDate: '2026-11-28', source: 'manual' });
    expect(formatWeight(rows[0].weightKg, 'imperial')).toBe('140.4 lb');
  });

  it('uses a clientId derived from the account: two seeds give the same id', async () => {
    const a = await stableClientId('start-weight:user-123');
    const b = await stableClientId('start-weight:user-123');
    expect(a).toBe(b);
    expect(isUuidV4(a)).toBe(true);
    expect(await stableClientId('start-weight:user-456')).not.toBe(a);

    Storage.setItemSync(USER_ID_KEY, 'user-123');
    try {
      await seedStartWeighIn(db, { startWeightKg: lbToKg(140.4), timezone: TZ, at: at('08:00') });
      const first = db.select().from(weightEntries).get()!.clientId;
      expect(first).toBe(a);
      // A reinstall (fresh local data, no mark) seeds the same clientId again.
      const db2 = createMemoryDb();
      Storage.removeItemSync(START_SEEDED_KEY);
      await seedStartWeighIn(db2, { startWeightKg: lbToKg(140.4), timezone: TZ, at: at('09:00') });
      expect(db2.select().from(weightEntries).get()!.clientId).toBe(first);
    } finally {
      Storage.removeItemSync(USER_ID_KEY);
    }
  });

  it('skips when weigh-ins already exist (pulled, or logged before)', async () => {
    await weighIn(139.6, '2026-11-27');
    expect(await seedStartWeighIn(db, { startWeightKg: lbToKg(140.4), timezone: TZ, at: at('08:00') })).toBe(false);
    expect(db.select().from(weightEntries).all()).toHaveLength(1);
  });
});

describe('trendSummary', () => {
  it('reads "No change" when the shown difference rounds to zero', () => {
    const s = trendSummary([{ localDate: '2026-11-28', weightKg: lbToKg(140.4) }], lbToKg(140.4), 'imperial');
    expect(s).toEqual({ trendKg: lbToKg(140.4), days: 1, change: 'No change' });
  });
  it('reads "Up" when the trend is above the start', () => {
    const s = trendSummary([{ localDate: '2026-11-28', weightKg: lbToKg(141.4) }], lbToKg(140.4), 'imperial');
    expect(s.change).toBe('Up 1.0 lb');
  });
});
