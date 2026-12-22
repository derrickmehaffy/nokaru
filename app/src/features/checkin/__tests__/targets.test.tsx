/**
 * K6 (PR 17): the steps target at the check-in. The baseline, the automatic raise with
 * "Keep {old}", the step-back offer and medication mode, each applied through the offline profile
 * patch with its `stepsChange` answer (recorded once the server has the profile).
 *
 * Dates are the profile's days (useProfileToday). The profile here is in the process zone (this
 * suite runs under UTC, Pacific/Auckland and America/New_York), so the local clocks below are its
 * days too; profileDay.test.tsx covers a profile and a phone in different zones.
 * Fictional sample user (constraints.md), started Monday 2026-11-02: Monday 2026-11-30 is the
 * week-4 check-in, and the steps baseline / ramp read weeks 3–4 (tracking days 15–28).
 */
import { Stack } from 'expo-router';
import Storage from 'expo-sqlite/kv-store';
import { act, fireEvent, renderRouter, screen, waitFor, within } from 'expo-router/testing-library';
import { dateOfTrackingDay, type Profile } from '@nokaru/shared';

import CheckInRoute from '@/app/checkin';
import { useAuth } from '@/auth/state';
import { setClock } from '@/data/clock';
import type { Db } from '@/data/db';
import { createMemoryDb, memoryChangeSource } from '@/data/db.memory';
import { DbProvider } from '@/data/DbProvider';
import { setDbChangeSource } from '@/data/live';
import { mealEntries, syncState, weightEntries } from '@/data/schema';
import * as syncModule from '@/data/sync';
import { resetSyncRuntime } from '@/data/sync';
import { checkinCopy } from '@/features/checkin/copy';
import { completeCheckIn, findCheckIn, saveCheckIn } from '@/features/checkin/data';
import { flushProfileNow } from '@/features/checkin/profileSync';
import { buildCheckInWeek, checkInStepsSource, resetCheckInWeekCache } from '@/features/checkin/model';
import { applyStepsAtCheckIn, canTryAutoSteps, clearStepsAutoMarks, resetStepsTries, stepsView } from '@/features/checkin/stepsTarget';
import { saveDaySteps } from '@/features/health/data';
import { deviceTimeZone } from '@/setup/profile';
import { TodayScreen } from '@/features/today/TodayScreen';
import { useLogDraft } from '@/state/draft';
import { useNetwork } from '@/state/network';
import { PROFILE_SERVER_AT_KEY, setProfile, useProfile } from '@/state/profile';
import { clearProfilePatch, PROFILE_PATCH_SEQ_KEY, queueProfilePatch, useProfilePatch } from '@/state/profilePatch';
import { setServerUrl } from '@/state/serverUrl';
import { useSession } from '@/state/session';
import { ThemeProvider } from '@/theme/ThemeProvider';

const mockFlags = { ui: true, med: false };
jest.mock('@/features/checkin/flags', () => ({
  get CHECKIN_UI_ENABLED() {
    return mockFlags.ui;
  },
  get MEDICATION_MODE_ENABLED() {
    return mockFlags.med;
  },
  DEV_SAMPLE_KEY: 'dev.checkin.sampleWeeks',
}));

jest.mock('expo-network', () => ({
  getNetworkStateAsync: jest.fn(() => new Promise(() => undefined)),
  addNetworkStateListener: jest.fn(() => ({ remove: jest.fn() })),
}));

jest.mock('expo-secure-store', () => ({
  getItemAsync: jest.fn(async () => 'test-token'),
  setItemAsync: jest.fn(async () => undefined),
  deleteItemAsync: jest.fn(async () => undefined),
}));

const local = (date: string, h = 12) => {
  const [y, mo, d] = date.split('-').map(Number);
  return new Date(y, mo - 1, d, h, 0).getTime();
};

const START = '2026-11-02';
const day = (n: number) => dateOfTrackingDay(START, n);
const MONDAY = '2026-11-30';

const SAM: Profile = {
  documentId: 'prof1',
  updatedAt: '2026-11-02T12:00:00.000Z',
  heightCm: 191,
  birthDate: '2003-11-23',
  formulaBasis: 'average',
  sex: 'average',
  activityLevel: 'sedentary',
  startWeightKg: 72,
  goalWeightKg: 54,
  startDate: START,
  calorieTarget: null,
  proteinTargetG: null,
  stepsTarget: null,
  units: 'imperial',
  // The profile's zone is the phone's here (profileDay.test.tsx splits them)
  timezone: deviceTimeZone(),
  theme: 'dark',
  favoriteRecipes: [],
};

let db: Db;
let seq = 0;
const uuid = () => `00000000-0000-4000-8000-${String(++seq).padStart(12, '0')}`;
const NOW_ISO = '2026-11-30T12:00:00.000Z';

/** Weeks 1…weeks of weigh-ins (slow, about 0.1 kg a week) and 6 logged days a week. */
function seedWeeks(weeks = 4) {
  for (let n = 1; n <= 7 * weeks; n++) {
    db.insert(weightEntries)
      .values({ clientId: uuid(), updatedAt: NOW_ISO, measuredAt: `${day(n)}T07:00:00.000Z`, localDate: day(n), weightKg: 72 - (0.1 * (n - 1)) / 7, source: 'manual' })
      .run();
    if ((n - 1) % 7 < 6) {
      db.insert(mealEntries)
        .values({ clientId: uuid(), updatedAt: NOW_ISO, eatenAt: `${day(n)}T12:00:00.000Z`, localDate: day(n), slot: 'lunch', description: 'a sample meal', calories: 1800, proteinG: 100, source: 'manual' })
        .run();
    }
  }
}
/** Steps on tracking days from…to. */
function steps(from: number, to: number, count: number) {
  for (let n = from; n <= to; n++) saveDaySteps(db, { localDate: day(n), steps: count, source: 'health_connect' });
}

// The fake server: GET /api/me and PUT /api/me/profile
let online = true;
let serverProfile: Profile | null;
let putStatus = 200;
let meHold: Promise<void> | null = null;
let syncSpy: jest.SpyInstance;
const calls: { method: string; path: string; body: unknown }[] = [];
const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
const fetchMock = jest.fn(async (input: RequestInfo | URL, init: RequestInit = {}) => {
  const url = new URL(typeof input === 'string' ? input : input.toString());
  const method = (init.method ?? 'GET').toUpperCase();
  const body = typeof init.body === 'string' && init.body ? JSON.parse(init.body) : undefined;
  calls.push({ method, path: url.pathname, body });
  if (!online) throw new TypeError('Network request failed');
  if (method === 'GET' && url.pathname === '/api/me') {
    if (meHold) await meHold;
    return json(200, { user: { documentId: 'user1', name: 'Sam Example', email: 'sam@example.com' }, role: 'Member', profile: serverProfile ?? useProfile.getState().profile });
  }
  if (method === 'PUT' && url.pathname === '/api/me/profile') {
    if (putStatus !== 200) {
      return json(putStatus, { error: { status: putStatus, name: 'ValidationError', message: 'Invalid', details: { issues: [{ path: ['stepsTarget'], message: 'Refused', code: 'custom' }] } } });
    }
    const data = (body as { data: Profile }).data;
    serverProfile = { ...data, documentId: 'prof1', updatedAt: NOW_ISO, favoriteRecipes: data.favoriteRecipes ?? [] };
    return json(200, serverProfile);
  }
  return new Promise<Response>(() => undefined);
});
const puts = () => calls.filter((c) => c.method === 'PUT' && c.path === '/api/me/profile').map((c) => (c.body as { data: Profile }).data);
const realFetch = globalThis.fetch;

function Root() {
  return (
    <ThemeProvider>
      <DbProvider db={db}>
        <Stack screenOptions={{ headerShown: false }} />
      </DbProvider>
    </ThemeProvider>
  );
}
const routes = { _layout: Root, index: TodayScreen, checkin: CheckInRoute };
async function openSheet() {
  await renderRouter(routes, { initialUrl: '/checkin' });
  return screen.findByTestId('checkin-sheet');
}
const press = (name: string | RegExp) => fireEvent.press(screen.getByRole('button', { name }));
const stepsCard = () => within(screen.getByTestId('card-steps'));
const row = () => findCheckIn(db, MONDAY);

beforeEach(() => {
  mockFlags.ui = true;
  mockFlags.med = false;
  seq = 0;
  setClock(() => local(MONDAY));
  resetSyncRuntime();
  resetCheckInWeekCache();
  clearStepsAutoMarks();
  Storage.removeItemSync(PROFILE_SERVER_AT_KEY);
  db = createMemoryDb();
  setDbChangeSource(memoryChangeSource(db));
  clearProfilePatch();
  useProfile.setState({ profile: SAM });
  useLogDraft.getState().reset();
  useNetwork.setState({ online: true });
  useSession.setState({ role: 'Member', expired: false });
  useAuth.setState({ status: 'member' });
  setServerUrl('http://localhost:1337');
  calls.length = 0;
  online = true;
  putStatus = 200;
  meHold = null;
  serverProfile = null;
  syncSpy = jest.spyOn(syncModule, 'syncAll').mockResolvedValue({ sent: 0, remaining: 0 });
  globalThis.fetch = fetchMock as unknown as typeof fetch;
  seedWeeks();
});

afterEach(() => {
  syncSpy.mockRestore();
  setClock(null);
  setDbChangeSource(null);
  globalThis.fetch = realFetch;
});

describe('applyStepsAtCheckIn', () => {
  const weekAt = (monday: string, profile: Profile) =>
    buildCheckInWeek(db, { today: monday, profile, steps: checkInStepsSource(db), medicationMode: profile.medicationMode === true })!;

  it('the first check-in after week 2 sets the baseline from the own average', () => {
    steps(1, 14, 5240);
    const week = weekAt(day(15), SAM);
    expect(week.weekNo).toBe(2);
    expect(applyStepsAtCheckIn({ inputs: week.inputs.steps })).toEqual({ kind: 'baselineSet', stepsTarget: 5200 });
  });

  it('week 1 has nothing to say yet', () => {
    steps(1, 7, 5000);
    expect(applyStepsAtCheckIn({ inputs: weekAt(day(8), SAM).inputs.steps })).toEqual({ kind: 'hold', reason: 'noSteps' });
  });

  it('under 7 days of data is baselineShort', () => {
    steps(9, 14, 5000);
    expect(applyStepsAtCheckIn({ inputs: weekAt(day(15), SAM).inputs.steps })).toEqual({ kind: 'baselineShort' });
  });

  it('meeting the target raises it by 1,000; well under it offers a step back', () => {
    steps(15, 28, 6500);
    expect(applyStepsAtCheckIn({ inputs: weekAt(MONDAY, { ...SAM, stepsTarget: 6000 }).inputs.steps })).toEqual({ kind: 'raised', from: 6000, to: 7000 });
    expect(applyStepsAtCheckIn({ inputs: weekAt(MONDAY, { ...SAM, stepsTarget: 8100 }).inputs.steps })).toEqual({ kind: 'stepBackOffer', from: 8100, to: 7100 });
  });

  it('the eating-disorder setting holds the automatic raise; a step back still works (#1049)', () => {
    steps(15, 28, 6500);
    const ed = { ...SAM, eatingDisorderSafe: true };
    expect(weekAt(MONDAY, { ...ed, stepsTarget: 6000 }).inputs.steps.ramp).toMatchObject({ eatingDisorderSafe: true });
    expect(applyStepsAtCheckIn({ inputs: weekAt(MONDAY, { ...ed, stepsTarget: 6000 }).inputs.steps })).toEqual({ kind: 'hold', reason: 'eatingDisorderSafe' });
    expect(applyStepsAtCheckIn({ inputs: weekAt(MONDAY, { ...ed, stepsTarget: 8100 }).inputs.steps })).toEqual({ kind: 'stepBackOffer', from: 8100, to: 7100 });
    // Off (left out or false): the raise, as before
    expect(weekAt(MONDAY, { ...SAM, stepsTarget: 6000 }).inputs.steps.ramp).toMatchObject({ eatingDisorderSafe: false });
  });

  it('the user\'s step ceiling (Research #522 S3): raises stop there; lowering it below the target only holds', () => {
    steps(15, 28, 11_000);
    // Default 8,000: 7,500 rises only to 8,000, and 8,000 holds at the ceiling
    expect(applyStepsAtCheckIn({ inputs: weekAt(MONDAY, { ...SAM, stepsTarget: 7500 }).inputs.steps })).toEqual({ kind: 'raised', from: 7500, to: 8000 });
    expect(applyStepsAtCheckIn({ inputs: weekAt(MONDAY, { ...SAM, stepsTarget: 8000 }).inputs.steps })).toEqual({ kind: 'hold', reason: 'atCap', cap: 8000 });
    // 10,000 chosen: 8,000 keeps rising
    expect(applyStepsAtCheckIn({ inputs: weekAt(MONDAY, { ...SAM, stepsTarget: 8000, stepRampCap: 10_000 }).inputs.steps })).toEqual({ kind: 'raised', from: 8000, to: 9000 });
    // 6,000 chosen with the target at 9,000: it holds (never lowered), and the card names the ceiling
    const held = applyStepsAtCheckIn({ inputs: weekAt(MONDAY, { ...SAM, stepsTarget: 9000, stepRampCap: 6000 }).inputs.steps });
    expect(held).toEqual({ kind: 'hold', reason: 'atCap', cap: 6000 });
    expect(stepsView(held, null)).toEqual({ kind: 'atCap', cap: 6000 });
  });

  it('medication mode never raises (A19) but can offer a step back', () => {
    steps(15, 28, 6500);
    expect(applyStepsAtCheckIn({ inputs: weekAt(MONDAY, { ...SAM, stepsTarget: 6000, medicationMode: true }).inputs.steps })).toEqual({ kind: 'hold', reason: 'medicationMode' });
    expect(applyStepsAtCheckIn({ inputs: weekAt(MONDAY, { ...SAM, stepsTarget: 8100, medicationMode: true }).inputs.steps })).toEqual({ kind: 'stepBackOffer', from: 8100, to: 7100 });
  });

  it('a recorded change wins over the live decision; the slow offer’s steps change is not the steps card’s', () => {
    const live = { kind: 'raised', from: 6000, to: 7000 } as const;
    expect(stepsView(live, null)).toEqual({ kind: 'raised', from: 6000, to: 7000, apply: true });
    expect(stepsView({ kind: 'hold', reason: 'tooSoon' }, { action: 'raise', from: 6000, to: 7000, undone: false })).toEqual({ kind: 'raised', from: 6000, to: 7000, apply: false });
    expect(stepsView(live, { action: 'raise', from: 6000, to: 7000, undone: true })).toEqual({ kind: 'kept', old: 6000 });
    expect(stepsView(live, { action: 'offer', from: 6000, to: 9000, undone: false })).toBeNull();
  });
});

/** check_ins has been pulled completely (sync_state.pulledAt), now. */
function pulled(at = new Date(local(MONDAY) + 60_000).toISOString()) {
  db.insert(syncState).values({ entity: 'check_ins', pulledAt: at }).onConflictDoUpdate({ target: syncState.entity, set: { pulledAt: at } }).run();
}

describe('the steps card at the check-in', () => {
  beforeEach(() => pulled());

  it('the first check-in after week 2 sets the baseline and shows "Your steps target starts at {n}, your own average."', async () => {
    steps(15, 28, 6040);
    await openSheet();
    expect(await stepsCard().findByText('Your steps target starts at 6,000, your own average.')).toBeOnTheScreen();
    await waitFor(() => expect(row()?.stepsChange).toEqual({ action: 'baseline', from: 0, to: 6000, undone: false }));
    expect(puts()).toHaveLength(1);
    expect(puts()[0].stepsTarget).toBe(6000);
    expect(useProfile.getState().profile?.stepsTarget).toBe(6000);
    expect(stepsCard().queryByRole('button')).toBeNull();
  });

  it('under 7 days of data shows steps.baseline.short and sets nothing', async () => {
    steps(23, 28, 6000);
    await openSheet();
    expect(stepsCard().getByText(checkinCopy['steps.baseline.short'])).toBeOnTheScreen();
    await act(async () => undefined);
    expect(puts()).toHaveLength(0);
    expect(useProfilePatch.getState().record).toBeNull();
    expect(useProfile.getState().profile?.stepsTarget).toBeNull();
    expect(row()).toBeUndefined();
  });

  it('a raise is applied with "Keep {old}"; Keep restores it, shows steps.raise.undone, and holds for 2 weeks', async () => {
    useProfile.setState({ profile: { ...SAM, stepsTarget: 6000 } });
    steps(15, 42, 6500);
    await openSheet();
    expect(await stepsCard().findByText("You've been meeting 6,000 steps, so your target is now 7,000.")).toBeOnTheScreen();
    await waitFor(() => expect(row()?.stepsChange).toEqual({ action: 'raise', from: 6000, to: 7000, undone: false }));
    expect(puts().map((p) => p.stepsTarget)).toEqual([7000]);
    expect(useProfile.getState().profile?.stepsTarget).toBe(7000);

    await press('Keep 6,000');
    expect(await stepsCard().findByText("Kept at 6,000. Nokaru won't raise it for 2 weeks.")).toBeOnTheScreen();
    await waitFor(() => expect(row()?.stepsChange).toEqual({ action: 'raise', from: 6000, to: 7000, undone: true }));
    expect(puts().map((p) => p.stepsTarget)).toEqual([7000, 6000]);
    expect(useProfile.getState().profile?.stepsTarget).toBe(6000);
    await press('Done');

    // The 2-week hold: week 5 holds (too soon), week 6 may raise again
    const profile = useProfile.getState().profile!;
    const week5 = buildCheckInWeek(db, { today: day(36), profile, steps: checkInStepsSource(db) })!;
    expect(applyStepsAtCheckIn({ inputs: week5.inputs.steps })).toEqual({ kind: 'hold', reason: 'tooSoon' });
    completeCheckIn(db, { weekOf: day(36), weekNo: 5 });
    const week6 = buildCheckInWeek(db, { today: day(43), profile, steps: checkInStepsSource(db) })!;
    expect(applyStepsAtCheckIn({ inputs: week6.inputs.steps })).toEqual({ kind: 'raised', from: 6000, to: 7000 });
  });

  it('the raise is applied once: reopening the sheet shows it from the row and sends nothing more', async () => {
    useProfile.setState({ profile: { ...SAM, stepsTarget: 6000 } });
    steps(15, 28, 6500);
    await openSheet();
    await waitFor(() => expect(row()?.stepsChange?.undone).toBe(false));
    await press('Later');
    await act(async () => screen.unmount());
    resetCheckInWeekCache();
    // A restart: the memory of this run is gone, the row and the week's marker are not
    resetStepsTries();
    await openSheet();
    expect(stepsCard().getByText("You've been meeting 6,000 steps, so your target is now 7,000.")).toBeOnTheScreen();
    expect(stepsCard().getByRole('button', { name: 'Keep 6,000' })).toBeOnTheScreen();
    await act(async () => undefined);
    expect(puts()).toHaveLength(1);
  });

  it('offline the raise waits in the profile patch with Keep still one tap; both are sent together and recorded in order', async () => {
    useProfile.setState({ profile: { ...SAM, stepsTarget: 6000 } });
    steps(15, 28, 6500);
    useNetwork.setState({ online: false });
    await openSheet();
    expect(await stepsCard().findByText(checkinCopy['checkin.savePending'])).toBeOnTheScreen();
    expect(useProfile.getState().profile?.stepsTarget).toBe(7000);
    await press('Keep 6,000');
    expect(await stepsCard().findByText("Kept at 6,000. Nokaru won't raise it for 2 weeks.")).toBeOnTheScreen();
    expect(useProfile.getState().profile?.stepsTarget).toBe(6000);
    expect(puts()).toHaveLength(0);
    expect(row()).toBeUndefined();

    useNetwork.setState({ online: true });
    await act(async () => {
      await flushProfileNow(db);
    });
    expect(puts().map((p) => p.stepsTarget)).toEqual([6000]);
    expect(row()?.stepsChange).toEqual({ action: 'raise', from: 6000, to: 7000, undone: true });
  });

  it('the step-back is an offer: "Set to {n}" / "Keep {old}"', async () => {
    useProfile.setState({ profile: { ...SAM, stepsTarget: 8100 } });
    steps(15, 28, 5000);
    await openSheet();
    const card = stepsCard();
    expect(card.getByText('Steps have been well under 8,100 for 2 weeks. Set the target to 7,100?')).toBeOnTheScreen();
    await act(async () => undefined);
    expect(puts()).toHaveLength(0);
    await press('Set to 7,100');
    expect(await stepsCard().findByText('Steps target is now 7,100.')).toBeOnTheScreen();
    await waitFor(() => expect(row()?.stepsChange).toEqual({ action: 'stepBack', from: 8100, to: 7100, undone: false }));
    expect(puts().map((p) => p.stepsTarget)).toEqual([7100]);
  });

  it('Keep {old} on the step-back changes nothing and records nothing', async () => {
    useProfile.setState({ profile: { ...SAM, stepsTarget: 8100 } });
    steps(15, 28, 5000);
    await openSheet();
    await press('Keep 8,100');
    expect(screen.queryByTestId('card-steps')).toBeNull();
    await act(async () => undefined);
    expect(puts()).toHaveLength(0);
    expect(row()).toBeUndefined();
    expect(useProfile.getState().profile?.stepsTarget).toBe(8100);
  });

  it('medication mode never raises (A19) but can offer a step-back', async () => {
    mockFlags.med = true;
    useProfile.setState({ profile: { ...SAM, stepsTarget: 6000, medicationMode: true } });
    steps(15, 28, 6500);
    await openSheet();
    await act(async () => undefined);
    expect(screen.queryByTestId('card-steps')).toBeNull();
    expect(puts()).toHaveLength(0);
    await act(async () => screen.unmount());

    resetCheckInWeekCache();
    useProfile.setState({ profile: { ...SAM, stepsTarget: 8100, medicationMode: true } });
    db = createMemoryDb();
    setDbChangeSource(memoryChangeSource(db));
    seedWeeks();
    pulled();
    steps(15, 28, 5000);
    await openSheet();
    expect(stepsCard().getByRole('button', { name: 'Set to 7,100' })).toBeOnTheScreen();
  });

  it('a refused change (400) shows checkin.saveFailed and is not applied again in that sheet', async () => {
    putStatus = 400;
    serverProfile = { ...SAM, stepsTarget: 6000 };
    useProfile.setState({ profile: { ...SAM, stepsTarget: 6000 } });
    steps(15, 28, 6500);
    await openSheet();
    expect(await stepsCard().findByText(checkinCopy['checkin.saveFailed'])).toBeOnTheScreen();
    expect(useProfile.getState().profile?.stepsTarget).toBe(6000);
    await act(async () => undefined);
    expect(puts()).toHaveLength(1);
    expect(row()).toBeUndefined();
  });

  it('a refused change is not sent again after a restart either (the week is marked on the device)', async () => {
    putStatus = 400;
    serverProfile = { ...SAM, stepsTarget: 6000 };
    useProfile.setState({ profile: { ...SAM, stepsTarget: 6000 } });
    steps(15, 28, 6500);
    await openSheet();
    expect(await stepsCard().findByText(checkinCopy['checkin.saveFailed'])).toBeOnTheScreen();
    await press('Later');
    await act(async () => screen.unmount());
    resetCheckInWeekCache();
    resetStepsTries();
    // A relaunch: the refusal lives in memory only (profilePatch.ts `rejected`)
    useProfilePatch.setState({ rejected: null });
    putStatus = 200;
    await openSheet();
    await act(async () => undefined);
    expect(puts()).toHaveLength(1);
    // Nothing was applied, so the sheet doesn't claim the raise (#104 QA)
    expect(screen.queryByTestId('card-steps')).toBeNull();
    expect(screen.queryByText(/your target is now 7,000/)).toBeNull();
    expect(useProfile.getState().profile?.stepsTarget).toBe(6000);
  });

  it('no completed check_ins pull yet (a fresh sign-in, a second device): no steps card, nothing applied, a sync is asked for', async () => {
    db.delete(syncState).run();
    // Another device already set the baseline: the profile has it, this week's row isn't here yet
    useProfile.setState({ profile: { ...SAM, stepsTarget: 6000 } });
    steps(15, 28, 6500);
    await openSheet();
    expect(screen.queryByTestId('card-steps')).toBeNull();
    expect(screen.queryByText(/your target is now/)).toBeNull();
    await act(async () => undefined);
    expect(puts()).toHaveLength(0);
    expect(useProfilePatch.getState().record).toBeNull();
    // Asked when the sheet mounts (the deep link re-anchors it, and syncAll shares one run anyway)
    expect(syncSpy).toHaveBeenCalled();
  });

  it('the sync asked for completes the pull while the sheet is open: the card appears and the change applies', async () => {
    db.delete(syncState).run();
    useProfile.setState({ profile: { ...SAM, stepsTarget: 6000 } });
    steps(15, 28, 6500);
    syncSpy.mockImplementation(async () => {
      pulled();
      return { sent: 0, remaining: 0 };
    });
    await openSheet();
    expect(await stepsCard().findByText("You've been meeting 6,000 steps, so your target is now 7,000.")).toBeOnTheScreen();
    await waitFor(() => expect(puts().map((p) => p.stepsTarget)).toEqual([7000]));
  });

  it('offline while waiting: no sync is asked for; Done records no stepsChange', async () => {
    db.delete(syncState).run();
    useNetwork.setState({ online: false });
    useProfile.setState({ profile: { ...SAM, stepsTarget: 6000 } });
    steps(15, 28, 6500);
    await openSheet();
    expect(syncSpy).not.toHaveBeenCalled();
    await press('Done');
    expect(row()?.completedAt).not.toBeNull();
    expect(row()?.stepsChange ?? null).toBeNull();
    expect(useProfilePatch.getState().record).toBeNull();
  });

  it('a pull older than the profile is not enough: the profile may carry a change whose row is not pulled yet', async () => {
    db.delete(syncState).run();
    pulled('2026-11-01T00:00:00.000Z');
    setProfile({ ...SAM, stepsTarget: 6000 }, { fromServer: true }); // the server's copy, loaded at 12:00
    steps(15, 28, 6500);
    await openSheet();
    await act(async () => undefined);
    expect(puts()).toHaveLength(0);
  });

  it('a second device with the new target and the pulled row raises nothing more', async () => {
    useProfile.setState({ profile: { ...SAM, stepsTarget: 7000 } });
    steps(15, 28, 7600);
    // The first device's answer, pulled: the raise 6,000 → 7,000 this week
    saveCheckIn(db, { weekOf: MONDAY, weekNo: 4, stepsChange: { action: 'raise', from: 6000, to: 7000, undone: false } });
    await openSheet();
    expect(stepsCard().getByText("You've been meeting 6,000 steps, so your target is now 7,000.")).toBeOnTheScreen();
    await act(async () => undefined);
    expect(puts()).toHaveLength(0);
  });

  it('the automatic change waits for a save already in flight, and is not used up by it', async () => {
    db.delete(syncState).run();
    useProfile.setState({ profile: { ...SAM, stepsTarget: 6000 } });
    steps(15, 28, 6500);
    let release: () => void = () => undefined;
    meHold = new Promise<void>((r) => (release = r));
    await openSheet();
    // A slow offer Accept is on the wire (its GET held)
    await press('Accept');
    // The pull completes meanwhile: the raise may now apply, but a save is in flight
    await act(async () => {
      pulled();
      await Promise.resolve();
    });
    await act(async () => {
      release();
      meHold = null;
    });
    await waitFor(() => expect(puts().map((p) => p.stepsTarget)).toContain(7000));
  });

  it('a local save after the pull (our own queued change) does not re-block the automatic change', async () => {
    // Pulled at T (beforeEach); a calorie change is queued here at T+2 min, offline
    setClock(() => local(MONDAY) + 120_000);
    useNetwork.setState({ online: false });
    queueProfilePatch({ calorieTarget: 1700 });
    useNetwork.setState({ online: true });
    steps(15, 28, 6040);
    await openSheet();
    await waitFor(() => expect(puts().some((p) => p.stepsTarget === 6000)).toBe(true));
  });

  it("a change that can't even be stored (kv write fails) is tried once this run, not on every render", async () => {
    const realSet = Storage.setItemSync.bind(Storage);
    let attempts = 0;
    const kv = jest.spyOn(Storage, 'setItemSync').mockImplementation((key: string, value: Parameters<typeof Storage.setItemSync>[1]) => {
      if (key === PROFILE_PATCH_SEQ_KEY) {
        attempts += 1;
        throw new Error('disk full');
      }
      realSet(key, value);
    });
    try {
      useProfile.setState({ profile: { ...SAM, stepsTarget: 6000 } });
      steps(15, 28, 6500);
      await openSheet();
      await waitFor(() => expect(attempts).toBe(1));
      // More renders: new data for the week, twice
      for (const n of [29, 30]) {
        await act(async () => {
          saveDaySteps(db, { localDate: day(n), steps: 100, source: 'manual' });
          await Promise.resolve();
        });
      }
      expect(attempts).toBe(1);
      expect(puts()).toHaveLength(0);
      // Nothing was queued, so the week's device marker isn't set: a restart tries again
      expect(canTryAutoSteps(MONDAY)).toBe(false);
      resetStepsTries();
      expect(canTryAutoSteps(MONDAY)).toBe(true);
    } finally {
      kv.mockRestore();
    }
  });
});

describe('the slow offer gets the step ramp (shared A33)', () => {
  beforeEach(() => pulled());
  const offerOf = (profile: Profile) =>
    buildCheckInWeek(db, { today: MONDAY, profile, steps: checkInStepsSource(db) })!.decision.offer?.options.map((o) => o.kind) ?? [];

  it('the decision input carries the ramp action and the 2-week average', () => {
    steps(15, 28, 8500);
    const week = buildCheckInWeek(db, { today: MONDAY, profile: { ...SAM, stepsTarget: 8000 }, steps: checkInStepsSource(db) })!;
    expect(week.inputs.decision).toMatchObject({ stepRampAction: 'hold', stepsTwoWeekAvg: 8500 });
  });

  it('a hold week with the average at or above the target offers increaseSteps', () => {
    steps(15, 28, 8500);
    expect(offerOf({ ...SAM, stepsTarget: 8000 })).toEqual(['decreaseKcal', 'increaseSteps']);
  });

  it('a step-back week offers none', () => {
    steps(15, 28, 5000);
    expect(offerOf({ ...SAM, stepsTarget: 8100 })).toEqual(['decreaseKcal']);
  });

  it('a raise week offers none', () => {
    steps(15, 28, 6500);
    expect(offerOf({ ...SAM, stepsTarget: 6000 })).toEqual(['decreaseKcal']);
  });

  it('a null average (too soon, or no steps source) offers none', () => {
    // Last week's raise was kept back (Keep {old}): the ramp holds tooSoon, with no average, and it
    // isn't a target change, so the slow offer still comes
    completeCheckIn(db, { weekOf: day(22), weekNo: 3, stepsChange: { action: 'raise', from: 7000, to: 8000, undone: true } });
    steps(15, 28, 9000);
    const week = buildCheckInWeek(db, { today: MONDAY, profile: { ...SAM, stepsTarget: 7000 }, steps: checkInStepsSource(db) })!;
    expect(week.inputs.decision).toMatchObject({ stepRampAction: 'hold', stepsTwoWeekAvg: null });
    expect(week.decision.offer?.options.map((o) => o.kind)).toEqual(['decreaseKcal']);
    // No steps source at all: no ramp, no steps option
    const none = buildCheckInWeek(db, { today: MONDAY, profile: { ...SAM, stepsTarget: 7000 }, steps: null })!;
    expect(none.inputs.decision.stepsTwoWeekAvg ?? null).toBeNull();
    expect(none.decision.offer?.options.map((o) => o.kind)).toEqual(['decreaseKcal']);
  });

  it('the step-back sheet still has no "+3,000 steps" option, and an at-cap week shows it', async () => {
    useProfile.setState({ profile: { ...SAM, stepsTarget: 8100 } });
    steps(15, 28, 5000);
    await openSheet();
    expect(stepsCard().getByRole('button', { name: 'Set to 7,100' })).toBeOnTheScreen();
    const offer = within(screen.getByTestId('card-offer'));
    expect(offer.getByText('Eat 150 less a day (1,410 kcal)')).toBeOnTheScreen();
    expect(offer.queryByText(/^Add .* steps a day/)).toBeNull();
    await act(async () => screen.unmount());

    resetCheckInWeekCache();
    db = createMemoryDb();
    setDbChangeSource(memoryChangeSource(db));
    seedWeeks();
    pulled();
    useProfile.setState({ profile: { ...SAM, stepsTarget: 8000 } });
    steps(15, 28, 8500);
    await openSheet();
    expect(within(screen.getByTestId('card-offer')).getByText('Add 3,000 steps a day (target 11,000)')).toBeOnTheScreen();
  });
});
