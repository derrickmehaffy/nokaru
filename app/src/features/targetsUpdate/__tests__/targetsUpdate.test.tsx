/**
 * "Update my targets?" (targets-v2.md §3, PM 2026-12-02): offered to version-1 users only while the
 * server announces `targetsVersion`; old → new, the user chooses; one offline patch; a first
 * "Not now" asks again after 30 days, a second never; Settings keeps the row. The fictional sample
 * user only (#542): version 1 is 1,550 kcal / 125 g, version 2 is 1,890 kcal / 140 g.
 */
import { Stack } from 'expo-router';
import { act, fireEvent, renderRouter, screen } from 'expo-router/testing-library';
import Storage from 'expo-sqlite/kv-store';
import type { Profile } from '@nokaru/shared';

import { setClock } from '@/data/clock';
import type { Db } from '@/data/db';
import { createMemoryDb, memoryChangeSource } from '@/data/db.memory';
import { DbProvider } from '@/data/DbProvider';
import { setDbChangeSource } from '@/data/live';
import { resetSyncRuntime } from '@/data/sync';
import { useAppConfig } from '@/features/appConfig/appConfig';
import { TodayScreen } from '@/features/today/TodayScreen';
import { useNetwork } from '@/state/network';
import { useProfile } from '@/state/profile';
import { clearProfilePatch, useProfilePatch } from '@/state/profilePatch';
import { useSession } from '@/state/session';
import { ThemeProvider } from '@/theme/ThemeProvider';
import { SheetRoot } from '@/ui/AdaptiveSheet';
import { ASK_AGAIN_MS, noteNotNow, offerDue, resetTargetsOffer, TARGETS_OFFER_KEY, targetsUpdateFor, updatePatch } from '../model';

jest.mock('expo-network', () => ({
  getNetworkStateAsync: jest.fn(() => new Promise(() => undefined)),
  addNetworkStateListener: jest.fn(() => ({ remove: jest.fn() })),
}));

const SAM: Profile = {
  documentId: 'prof1',
  updatedAt: '2026-11-28T12:00:00.000Z',
  heightCm: 191,
  birthDate: '1968-11-23',
  formulaBasis: 'average',
  sex: 'average',
  activityLevel: 'sedentary',
  startWeightKg: 88,
  goalWeightKg: 70,
  startDate: '2026-11-28',
  calorieTarget: null,
  proteinTargetG: null,
  stepsTarget: null,
  units: 'imperial',
  timezone: 'UTC',
  theme: 'dark',
  favoriteRecipes: [],
};
const AS_OF = '2026-11-28';
const NOW = Date.parse('2026-11-28T10:00:00Z');

let db: Db;
let clockMs = NOW;
function Root() {
  return (
    <ThemeProvider>
      <SheetRoot>
        <DbProvider db={db}>
          <Stack screenOptions={{ headerShown: false }} />
        </DbProvider>
      </SheetRoot>
    </ThemeProvider>
  );
}
const renderToday = async () => {
  await renderRouter({ _layout: Root, index: TodayScreen }, { initialUrl: '/' });
  await act(async () => undefined);
};

beforeEach(() => {
  clockMs = NOW;
  setClock(() => clockMs);
  resetSyncRuntime();
  db = createMemoryDb();
  setDbChangeSource(memoryChangeSource(db));
  clearProfilePatch();
  resetTargetsOffer();
  useProfile.setState({ profile: SAM });
  // Offline: "Update" stays a queued patch, so no request is made here
  useNetwork.setState({ online: false });
  useSession.setState({ role: 'Member', expired: false });
  useAppConfig.setState({ targetsVersion: true });
});
afterEach(() => {
  setClock(null);
  useAppConfig.setState({ targetsVersion: false });
});

describe('the comparison', () => {
  it('version 1 now against version 2, for a user on version 1 only', () => {
    expect(targetsUpdateFor(SAM, AS_OF)).toEqual({ current: { calories: 1550, proteinG: 125 }, next: { calories: 1890, proteinG: 140 }, calorieOverride: null, proteinOverride: null });
    expect(targetsUpdateFor({ ...SAM, targetsVersion: 1 }, AS_OF)).not.toBeNull();
    expect(targetsUpdateFor({ ...SAM, targetsVersion: 2 }, AS_OF)).toBeNull();
    expect(targetsUpdateFor(null, AS_OF)).toBeNull();
  });

  it('an override is what applies now, and is kept unless the user drops it', () => {
    expect(targetsUpdateFor({ ...SAM, calorieTarget: 1700 }, AS_OF)).toMatchObject({ current: { calories: 1700, proteinG: 125 }, calorieOverride: 1700 });
    expect(updatePatch({ dropCalorieOverride: false, dropProteinOverride: false })).toEqual({ targetsVersion: 2 });
    expect(updatePatch({ dropCalorieOverride: true, dropProteinOverride: true })).toEqual({ targetsVersion: 2, calorieTarget: null, proteinTargetG: null });
  });
});

describe('when it asks', () => {
  it('first time; again 30 days after one "Not now"; never after a second', () => {
    expect(offerDue(NOW)).toBe(true);
    noteNotNow(NOW);
    expect(offerDue(NOW + ASK_AGAIN_MS - 1)).toBe(false);
    expect(offerDue(NOW + ASK_AGAIN_MS)).toBe(true);
    noteNotNow(NOW + ASK_AGAIN_MS);
    expect(offerDue(NOW + 10 * ASK_AGAIN_MS)).toBe(false);
    resetTargetsOffer();
    expect(offerDue(NOW)).toBe(true);
  });

  it('a bad stored value asks again (never throws)', () => {
    Storage.setItemSync(TARGETS_OFFER_KEY, '{not json');
    expect(offerDue(NOW)).toBe(true);
  });
});

describe('on Today', () => {
  it('without the server flag, or on version 2: no banner', async () => {
    useAppConfig.setState({ targetsVersion: false });
    await renderToday();
    expect(screen.queryByTestId('targets-update-banner')).toBeNull();
    useAppConfig.setState({ targetsVersion: true });
    await act(async () => useProfile.setState({ profile: { ...SAM, targetsVersion: 2 } }));
    expect(screen.queryByTestId('targets-update-banner')).toBeNull();
  });

  it('the banner opens old → new at screen level; Update queues one patch and the targets change at once', async () => {
    await renderToday();
    await fireEvent.press(screen.getByTestId('targets-update-banner'));
    const sheet = await screen.findByTestId('targets-update-sheet-panel');
    // The sheet is drawn at screen level, never inside the banner (COMMON §3)
    expect(screen.getByTestId('targets-update-banner', { includeHiddenElements: true })).not.toContainElement(sheet);
    expect(screen.getByLabelText('Calories: now 1,550, new estimate 1,890 kcal')).toBeOnTheScreen();
    expect(screen.getByLabelText('Protein: now 125, new estimate 140 g')).toBeOnTheScreen();
    expect(screen.getByText(/estimates the app tunes after 4 weeks/)).toBeOnTheScreen();
    await fireEvent.press(screen.getByText('Update'));
    await act(async () => undefined);
    expect(useProfilePatch.getState().record?.patch).toEqual({ targetsVersion: 2 });
    expect(useProfile.getState().profile?.targetsVersion).toBe(2);
    expect(screen.queryByTestId('targets-update-sheet-panel')).toBeNull();
    expect(screen.queryByTestId('targets-update-banner')).toBeNull();
  });

  it('"Not now" sends nothing and hides the banner until 30 days later', async () => {
    await renderToday();
    await fireEvent.press(screen.getByTestId('targets-update-banner'));
    await fireEvent.press(await screen.findByText('Not now'));
    expect(useProfilePatch.getState().record).toBeNull();
    expect(screen.queryByTestId('targets-update-banner')).toBeNull();
    expect(offerDue(NOW + ASK_AGAIN_MS)).toBe(true);
  });

  it('an override is kept by default; switching it drops it in the same patch', async () => {
    useProfile.setState({ profile: { ...SAM, calorieTarget: 1700 } });
    await renderToday();
    await fireEvent.press(screen.getByTestId('targets-update-banner'));
    await screen.findByTestId('targets-update-sheet-panel');
    expect(screen.getByLabelText('Calories: now 1,700, new estimate 1,700 kcal')).toBeOnTheScreen();
    await fireEvent.press(screen.getByTestId('targets-update-drop-calories'));
    expect(screen.getByLabelText('Calories: now 1,700, new estimate 1,890 kcal')).toBeOnTheScreen();
    await fireEvent.press(screen.getByText('Update'));
    await act(async () => undefined);
    expect(useProfilePatch.getState().record?.patch).toEqual({ targetsVersion: 2, calorieTarget: null });
  });
});
