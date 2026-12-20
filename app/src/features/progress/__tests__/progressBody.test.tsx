/**
 * Progress › Body (P10, design 2026-12-02-p10-body-tracking §2): once in each layout, only with the
 * server's bodyMeasurements; Measure averages two readings (a third past 1 cm) and saves cm; the
 * user's unit; arm side asked once; no bands, targets or ratios in the copy.
 */
import { Stack } from 'expo-router';
import { fireEvent, renderRouter, screen, waitFor, within } from 'expo-router/testing-library';
import { sql } from 'drizzle-orm';
import { lbToKg, type Profile } from '@nokaru/shared';

import HistoryDayRoute from '@/app/history/[date]';
import HistoryRoute from '@/app/history/index';
import { setClock } from '@/data/clock';
import type { Db } from '@/data/db';
import { createMemoryDb, memoryChangeSource } from '@/data/db.memory';
import { DbProvider } from '@/data/DbProvider';
import { setDbChangeSource } from '@/data/live';
import { resetSyncRuntime } from '@/data/sync';
import { resetWaterSettingsForTests } from '@/features/water/settings';
import { ProgressScreen } from '@/features/progress/ProgressScreen';
import { useNetwork } from '@/state/network';
import { useProfile } from '@/state/profile';
import { useSession } from '@/state/session';
import { ThemeProvider } from '@/theme/ThemeProvider';
import { bodyCopy } from '@/features/progress/body/BodyCard';
import { measurementOn } from '@/features/progress/body/data';
import { resetAppConfig, useAppConfig } from '@/features/appConfig/appConfig';
import { WIDE_BREAKPOINT } from '@/ui/navItems';
import { activitySessions } from '@/features/activity/schema';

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
const PROFILE: Profile = {
  documentId: 'prof1',
  updatedAt: '2026-11-28T12:00:00.000Z',
  heightCm: 191,
  birthDate: '1968-11-23',
  formulaBasis: 'average',
  activityLevel: 'sedentary',
  startWeightKg: lbToKg(145),
  goalWeightKg: lbToKg(102),
  startDate: '2026-07-01',
  calorieTarget: null,
  proteinTargetG: null,
  stepsTarget: null,
  units: 'imperial',
  timezone: TZ,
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

async function renderProgress(tab = 'body') {
  await renderRouter(
    { _layout: Root, index: ProgressScreen, 'history/index': HistoryRoute, 'history/[date]': HistoryDayRoute },
    { initialUrl: '/' },
  );
  await screen.findByTestId('progress');
  await openTab(tab);
}

/** On the cover Progress shows one tab at a time (UX deep dive #10): open the one under test. */
async function openTab(tab: string) {
  const chip = screen.queryByTestId(`progress-chip-${tab}`);
  if (chip) await fireEvent.press(chip);
}


beforeEach(() => {
  setClock(() => at('08:00'));
  resetSyncRuntime();
  db = createMemoryDb();
  setDbChangeSource(memoryChangeSource(db));
  useProfile.setState({ profile: PROFILE });
  useNetwork.setState({ online: true });
  useSession.setState({ role: 'Member', expired: false });
  setDims({ width: 360, fontScale: 1 });
  resetWaterSettingsForTests();
});
afterEach(() => {
  resetAppConfig();
  setClock(null);
  setDbChangeSource(null);
});


const press = (id: string) => fireEvent.press(screen.getByTestId(id));
const type = (id: string, v: string) => fireEvent.changeText(screen.getByTestId(id), v);
const button = (name: string) => fireEvent.press(screen.getByRole('button', { name }));

describe('Progress › Body', () => {
  beforeEach(() => useAppConfig.setState({ bodyMeasurements: true }));

  it('hidden while the server does not announce bodyMeasurements', async () => {
    useAppConfig.setState({ bodyMeasurements: false });
    await renderProgress();
    expect(screen.queryByTestId('body-card')).toBeNull();
  });

  it('on the cover: once, with the how-to-start line before any measurement', async () => {
    await renderProgress();
    expect(screen.getAllByTestId('body-card')).toHaveLength(1);
    expect(screen.getByText(bodyCopy.empty)).toBeOnTheScreen();
  });

  it('unfolded: once', async () => {
    setDims({ width: WIDE_BREAKPOINT + 100 });
    await renderProgress();
    expect(screen.getAllByTestId('body-card')).toHaveLength(1);
  });

  it('Measure: the how-to card, two readings averaged; a third offered past 1 cm; saved in cm (inches shown)', async () => {
    await renderProgress();
    await button('Measure');
    expect(screen.getByTestId('body-how')).toBeOnTheScreen();
    await type('body-waistCm-0', '38');
    await type('body-waistCm-1', '38.5'); // 1.27 cm apart
    expect(screen.getByText(bodyCopy.third)).toBeOnTheScreen();
    await type('body-waistCm-2', '38.2');
    await button('Save');
    // (38 + 38.5 + 38.2) / 3 = 38.2 in = 97.0 cm
    await waitFor(() => expect(measurementOn(db, '2026-11-28')?.waistCm).toBe(97));
    expect(await screen.findByText('Waist: 1 measurement, latest 38.2 in, first 38.2 in')).toBeOnTheScreen();
  });

  it('an added arm asks the side once, and Save waits for it', async () => {
    await renderProgress();
    await button('Measure');
    await press('body-add-armCm');
    await type('body-armCm-0', '13.8');
    await type('body-armCm-1', '13.8');
    expect(screen.getByRole('button', { name: 'Save' })).toBeDisabled();
    await press('body-arm-left');
    await button('Save');
    await waitFor(() => expect(measurementOn(db, '2026-11-28')).toMatchObject({ armCm: 35.1, armSide: 'left', waistCm: null }));
  });

  // QA 2 on #469: the sheet was drawn inside the card, so Save was out of reach on the cover
  it.each([
    ['cover, font 1.0', 360, 1],
    ['cover, font 2.0', 360, 2],
    ['unfolded, font 1.0', WIDE_BREAKPOINT + 100, 1],
    ['unfolded, font 2.0', WIDE_BREAKPOINT + 100, 2],
  ])('%s: Measure opens at screen level, outside the Body card, with Save and Cancel in it', async (_name, width, fontScale) => {
    setDims({ width, fontScale });
    await renderProgress();
    await button('Measure');
    const card = screen.getByTestId('body-card');
    const sheet = screen.getByTestId('body-measure-sheet-panel');
    const inside = (node: { parent: unknown } | null, root: unknown): boolean => (node ? node === root || inside(node.parent as { parent: unknown } | null, root) : false);
    expect(inside(sheet as never, card)).toBe(false);
    expect(within(sheet).getByRole('button', { name: 'Save' })).toBeOnTheScreen();
    expect(within(sheet).getByRole('button', { name: 'Cancel' })).toBeOnTheScreen();
    await button('Cancel');
    expect(screen.queryByTestId('body-measure-sheet-panel')).toBeNull();
  });

  // QA 2 on #910: the share sheet was drawn inside the consistency card, so Share was cut off
  it.each([
    ['cover, font 1.0', 360, 1],
    ['cover, font 2.0', 360, 2],
  ])('%s: Share on Month in review opens at screen level, outside the card, with its Share button', async (_name, width, fontScale) => {
    setDims({ width, fontScale });
    db.insert(activitySessions)
      .values({ clientId: 'walk-1', updatedAt: '2026-11-20T08:30:00.000Z', localDate: '2026-11-20', type: 'walk', startedAt: '2026-11-20T08:00:00.000Z', endedAt: '2026-11-20T08:30:00.000Z', movingSeconds: 1800, pauses: [], source: 'nokaru' } as never)
      .run();
    // The consistency calendar sits on the Food tab on the cover
    await renderProgress('food');
    await fireEvent.press(await screen.findByTestId('month-review-row'));
    await fireEvent.press(await screen.findByTestId('month-review-share'));
    const card = screen.getByTestId('consistency');
    const sheet = await screen.findByTestId('share-month-panel');
    const inside = (node: { parent: unknown } | null, root: unknown): boolean => (node ? node === root || inside(node.parent as { parent: unknown } | null, root) : false);
    expect(inside(sheet as never, card)).toBe(false);
    expect(within(sheet).getByTestId('share-month-go')).toBeOnTheScreen();
    expect(within(sheet).getByTestId('share-card')).toHaveTextContent(/November in review/);
  });

  it('a third reading hidden again (the two now agree) is not averaged in', async () => {
    setDims({ width: 360, fontScale: 1 });
    useProfile.setState({ profile: { ...PROFILE, units: 'metric' } });
    await renderProgress();
    await button('Measure');
    await type('body-waistCm-0', '96');
    await type('body-waistCm-1', '98');
    await type('body-waistCm-2', '97');
    await type('body-waistCm-1', '96.2');
    expect(screen.queryByTestId('body-waistCm-2')).toBeNull();
    await button('Save');
    await waitFor(() => expect(measurementOn(db, '2026-11-28')?.waistCm).toBe(96.1));
  });

  it('a site with one reading holds Save and says so, never dropped silently', async () => {
    useProfile.setState({ profile: { ...PROFILE, units: 'metric' } });
    await renderProgress();
    await button('Measure');
    await type('body-waistCm-0', '96');
    await type('body-waistCm-1', '96.4');
    await press('body-add-hipsCm');
    await type('body-hipsCm-0', '104');
    expect(screen.getByRole('button', { name: 'Save' })).toBeDisabled();
    expect(screen.getByText('Add a second Hips reading to save it.')).toBeOnTheScreen();
    await type('body-hipsCm-1', '104.4');
    await button('Save');
    await waitFor(() => expect(measurementOn(db, '2026-11-28')).toMatchObject({ waistCm: 96.2, hipsCm: 104.2 }));
  });

  it('one measurement is said in the singular', async () => {
    useProfile.setState({ profile: { ...PROFILE, units: 'metric' } });
    db.run(sql`insert into body_measurements (clientId, updatedAt, localDate, measuredAt, waistCm) values ('c0000000-0000-4000-8000-000000000001', 'x', '2026-11-27', '2026-11-27T08:00:00.000Z', 96.5)`);
    await renderProgress();
    expect(screen.getByLabelText('Waist: 1 measurement, latest 96.5 cm, first 96.5 cm')).toBeOnTheScreen();
  });

  it('copy: no bands, ratios, targets, ideal values or body fat', () => {
    const all = JSON.stringify(bodyCopy).toLowerCase();
    expect(all).not.toMatch(/target|goal|ideal|healthy|risk|ratio|body fat|bmi|should|too /);
  });
});
