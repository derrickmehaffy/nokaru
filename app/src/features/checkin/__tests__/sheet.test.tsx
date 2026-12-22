/**
 * K5: the weekly check-in sheet (spec §8.5, §10; CheckInSheet-cover / -inner; copy-deck-checkin).
 * Dates are the profile's days (useProfileToday); the profile here is in the process zone (this
 * suite runs under UTC, Pacific/Auckland and America/New_York), so every clock below is a local
 * wall time built with the local Date constructor. profileDay.test.tsx splits the two zones.
 *
 * The fictional sample user (constraints.md): average basis, start 72 kg, goal 54 kg, 1,560 kcal,
 * TDEE 2,065, a set protein target of 125 g (protein day 105 g). Started Monday 2026-11-02, so Monday 2026-11-30
 * is day 29: the week-4 check-in, reviewing Nov 23–29, with the rate over days 8–28.
 */
import { Stack } from 'expo-router';
import { StyleSheet } from 'react-native';
import { render } from '@testing-library/react-native';
import { act, fireEvent, renderRouter, screen, waitFor, within } from 'expo-router/testing-library';
import { dateOfTrackingDay, type LossRateResult, type Profile } from '@nokaru/shared';
import { eq } from 'drizzle-orm';

import CheckInRoute from '@/app/checkin';
import { useAuth } from '@/auth/state';
import { setClock } from '@/data/clock';
import type { Db } from '@/data/db';
import { createMemoryDb, memoryChangeSource } from '@/data/db.memory';
import { DbProvider } from '@/data/DbProvider';
import { setDbChangeSource } from '@/data/live';
import { dayOffs, mealEntries, outbox, weightEntries } from '@/data/schema';
import { resetSyncRuntime } from '@/data/sync';
import { checkinCopy } from '@/features/checkin/copy';
import { setDayTag } from '@/features/daytags/data';
import { clearPeriodDays, setPeriod } from '@/features/daytags/periodStore';
import { pauses } from '@/features/pauses/schema';
import { flushProfileNow } from '@/features/checkin/profileSync';
import { logWater } from '@/features/water/data';
import { resetWaterSettingsForTests } from '@/features/water/settings';
import { toMl } from '@/features/water/units';
import { completeCheckIn, findCheckIn } from '@/features/checkin/data';
import * as inputsModule from '@/features/checkin/inputs';
import { buildCheckInWeek, resetCheckInWeekCache } from '@/features/checkin/model';
import { areaSuggestion } from '@/features/checkin/cards/IfThenCard';
import { rateLine } from '@/features/checkin/cards/HeroStats';
import { OfferCard } from '@/features/checkin/cards/OfferCard';
import { StepsCard } from '@/features/checkin/cards/StepsCard';
import { workoutSessions } from '@/features/gym/schema';
import { gyms } from '@/features/gyms/schema';
import { resetAppConfig, useAppConfig } from '@/features/appConfig/appConfig';
import { useNotices } from '@/features/notices/store';
import { sleepNights } from '@/features/health/sleep/schema';
import { clearBedtime, readBedtime, saveBedtime } from '@/features/checkin/sleepBedtime';
import { bodyMeasurements } from '@/features/progress/body/schema';
import { reviewWeekDates } from '@/features/checkin/water';
import { TodayScreen } from '@/features/today/TodayScreen';
import { deviceTimeZone } from '@/setup/profile';
import { useLogDraft } from '@/state/draft';
import { useNetwork } from '@/state/network';
import { useProfile } from '@/state/profile';
import { clearProfilePatch, useProfilePatch } from '@/state/profilePatch';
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

/** A local wall time on a `YYYY-MM-DD` date, in the process zone. */
const local = (date: string, h = 12, m = 0) => {
  const [y, mo, d] = date.split('-').map(Number);
  return new Date(y, mo - 1, d, h, m).getTime();
};

const START = '2026-11-02';
const day = (n: number, start = START) => dateOfTrackingDay(start, n);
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
  proteinTargetG: 125,
  stepsTarget: null,
  units: 'imperial',
  // The profile's zone is the phone's here (profileDay.test.tsx splits them)
  timezone: deviceTimeZone(),
  theme: 'dark',
  favoriteRecipes: [],
};

let db: Db;
let clockMs: number;
let seq = 0;
const uuid = () => `00000000-0000-4000-8000-${String(++seq).padStart(12, '0')}`;
const NOW_ISO = '2026-11-30T12:00:00.000Z';

// ---------------------------------------------------------------------------
// Local rows (inserted directly: synced rows, no outbox ops)

function weigh(date: string, weightKg: number) {
  db.insert(weightEntries)
    .values({ clientId: uuid(), updatedAt: NOW_ISO, measuredAt: `${date}T07:00:00.000Z`, localDate: date, weightKg, source: 'manual' })
    .run();
}
function meal(date: string, calories: number, proteinG = 100) {
  db.insert(mealEntries)
    .values({
      clientId: uuid(),
      updatedAt: NOW_ISO,
      eatenAt: `${date}T12:00:00.000Z`,
      localDate: date,
      slot: 'lunch',
      description: 'a sample meal',
      calories,
      proteinG,
      source: 'manual',
    })
    .run();
}
function dayOff(date: string) {
  db.insert(dayOffs).values({ clientId: uuid(), updatedAt: NOW_ISO, localDate: date }).run();
}
function session(date: string, strength: boolean, cardioMinutes: number) {
  db.insert(workoutSessions)
    .values({
      clientId: uuid(),
      updatedAt: NOW_ISO,
      localDate: date,
      startedAt: `${date}T17:00:00.000Z`,
      endedAt: `${date}T18:00:00.000Z`,
      sequenceNo: ++seq,
      planWeek: 1,
      sets: strength
        ? [{ exerciseId: 'goblet-squat', swapId: null, setIndex: 0, warmup: false, weight: 40, unit: 'lb', reps: 10, done: true }]
        : [],
      cardio: cardioMinutes ? [{ kind: 'incline_walk', minutes: cardioMinutes, inclinePct: null, speed: null }] : [],
    })
    .run();
}

/**
 * Weeks of data: a daily weigh-in losing `kgPerWeek` (from 72 kg on day 1) and `logged` days of
 * meals at `kcal` a day, for tracking weeks 1…`weeks`.
 */
function seedWeeks(o: { kgPerWeek: number; weeks?: number; kcal?: number; logged?: number; weighInsPerWeek?: number; start?: string }) {
  const weeks = o.weeks ?? 4;
  const start = o.start ?? START;
  for (let w = 1; w <= weeks; w++) {
    for (let i = 0; i < 7; i++) {
      const n = 7 * (w - 1) + 1 + i;
      if (i < (o.weighInsPerWeek ?? 7)) weigh(day(n, start), Math.round((72 - (o.kgPerWeek * (n - 1)) / 7) * 1000) / 1000);
      if (i < (o.logged ?? 6)) meal(day(n, start), o.kcal ?? 1800);
    }
  }
}

/** A saved gym (synced: no op): the gym-session cue is offered with one (QA). */
function gym() {
  db.insert(gyms).values({ clientId: uuid(), updatedAt: NOW_ISO, name: 'A gym', equipment: {} as never }).run();
}

/** A past check-in row (synced: no op), as `check_ins` holds it. */
function pastCheckIn(weekNo: number, fields: Record<string, unknown>, start = START) {
  completeCheckIn(db, { weekOf: day(7 * weekNo + 1, start), weekNo, ...fields });
  db.delete(outbox).run();
}

// ---------------------------------------------------------------------------
// The fake server: GET /api/me (the fresh profile before a change) and PUT /api/me/profile

type Handler = (body: unknown) => Response | Promise<Response>;
let profileHandler: Handler | null;
let meHandler: Handler | null;
/** The server's copy of the profile; null: the same as the device's cached one. */
let serverProfile: Profile | null;
const calls: { method: string; path: string; body: unknown }[] = [];
const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
const saved = (body: unknown): Response => {
  const data = (body as { data: Profile }).data;
  serverProfile = { ...data, documentId: 'prof1', updatedAt: '2026-11-30T12:00:00.000Z', favoriteRecipes: data.favoriteRecipes ?? [] };
  return json(200, serverProfile);
};
const me = (): Response =>
  json(200, {
    user: { documentId: 'user1', name: 'Sam Example', email: 'sam@example.com' },
    role: 'Member',
    profile: serverProfile ?? useProfile.getState().profile,
  });
const fetchMock = jest.fn(async (input: RequestInfo | URL, init: RequestInit = {}) => {
  const url = new URL(typeof input === 'string' ? input : input.toString());
  const method = (init.method ?? 'GET').toUpperCase();
  const body = typeof init.body === 'string' && init.body ? JSON.parse(init.body) : undefined;
  calls.push({ method, path: url.pathname, body });
  if (method === 'PUT' && url.pathname === '/api/me/profile' && profileHandler) return profileHandler(body);
  if (method === 'GET' && url.pathname === '/api/me' && meHandler) return meHandler(body);
  return new Promise<Response>(() => undefined); // anything else hangs: nothing may wait on it
});
const meGets = () => calls.filter((c) => c.method === 'GET' && c.path === '/api/me');
const profilePuts = () => calls.filter((c) => c.method === 'PUT' && c.path === '/api/me/profile');
const realFetch = globalThis.fetch;

// ---------------------------------------------------------------------------
// Rendering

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

const treeText = () => JSON.stringify(screen.toJSON());
/** Where each testID first appears in the rendered tree (−1: absent). */
const at = (id: string) => treeText().indexOf(`"testID":"${id}"`);
const press = (name: string | RegExp) => fireEvent.press(screen.getByRole('button', { name }));
const thisWeek = () => findCheckIn(db, MONDAY);
const weekOps = () =>
  db
    .select()
    .from(outbox)
    .where(eq(outbox.entity, 'check_ins'))
    .all();

const isRed = (c: string) => {
  const m = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})/i.exec(c);
  if (!m) return /red/i.test(c);
  const [r, g, b] = m.slice(1).map((h) => parseInt(h, 16));
  return r > 170 && g < 110 && b < 110;
};
function colours(node: unknown, out: string[] = []): string[] {
  if (!node || typeof node !== 'object') return out;
  if (Array.isArray(node)) {
    node.forEach((n) => colours(n, out));
    return out;
  }
  const n = node as { props?: { style?: unknown }; children?: unknown };
  const style = StyleSheet.flatten(n.props?.style as never) as Record<string, unknown> | undefined;
  for (const [k, v] of Object.entries(style ?? {})) if (/color/i.test(k) && typeof v === 'string') out.push(v);
  colours(n.children, out);
  return out;
}

/** The deck's "Words to avoid" (copy-deck-checkin.md). */
const AVOID = [/great progress/i, /crushing it/i, /plateau/i, /stalled/i, /\bstuck\b/i, /failed to/i, /warning/i, /danger/i, /alarming/i, /cut calories/i, /broke your plan/i, /skinny jab/i, /cheating/i];

beforeEach(() => {
  resetWaterSettingsForTests();
  mockFlags.ui = true;
  mockFlags.med = false;
  seq = 0;
  clockMs = local(MONDAY);
  setClock(() => clockMs);
  // App start reads app-config and notices when their caches are stale: mark both fresh, so no test
  // depends on an earlier one having fetched them (they'd show as extra GETs in `calls`)
  useAppConfig.setState({ fetchedAt: clockMs });
  useNotices.setState({ fetchedAt: clockMs });
  resetSyncRuntime();
  resetCheckInWeekCache();
  db = createMemoryDb();
  setDbChangeSource(memoryChangeSource(db));
  clearProfilePatch();
  useProfile.setState({ profile: SAM });
  useLogDraft.getState().reset();
  useNetwork.setState({ online: true });
  useSession.setState({ role: 'Member', expired: false });
  useAuth.setState({ status: 'member' });
  setDims({ width: 360, fontScale: 1 });
  setServerUrl('http://localhost:1337');
  calls.length = 0;
  profileHandler = saved;
  meHandler = me;
  serverProfile = null;
  fetchMock.mockClear();
  globalThis.fetch = fetchMock as unknown as typeof fetch;
});

afterEach(() => {
  setClock(null);
  setDbChangeSource(null);
  globalThis.fetch = realFetch;
  jest.restoreAllMocks();
});

// ---------------------------------------------------------------------------

describe('the check-in sheet: order and safety', () => {
  it('the order is safety, hero and stats, if-then, offer', async () => {
    seedWeeks({ kgPerWeek: 1.2 }); // fast: a safety card
    pastCheckIn(3, { ifThenEvents: [{ week: 3, type: 'checkIn' }, { week: 3, type: 'tryIt', area: 'protein', cue: 'my gym session', action: 'have a shake' }] });
    await openSheet();
    const order = ['card-safety-fast', 'card-hero', 'card-stats', 'card-ifthen'].map(at);
    expect(order.every((i) => i >= 0)).toBe(true);
    expect([...order].sort((a, b) => a - b)).toEqual(order);
    // Shown, and read once with the dates as the sheet's header (accessibility sweep)
    expect(screen.getByText('Week 4', { includeHiddenElements: true })).toBeOnTheScreen();
    expect(screen.getByRole('header', { name: /^Week 4, / })).toBeOnTheScreen();
  });

  it('a slow week orders hero and stats, if-then, then the offer', async () => {
    seedWeeks({ kgPerWeek: 0.1, kcal: 1800 });
    gym(); // the protein suggestion (the gym cue) fills the if-then card
    await openSheet();
    const order = ['card-hero', 'card-stats', 'card-ifthen', 'card-offer'].map(at);
    expect(order.every((i) => i >= 0)).toBe(true);
    expect([...order].sort((a, b) => a - b)).toEqual(order);
    expect(at('card-safety-fast')).toBe(-1);
  });

  it('fast loss shows safety.fast with Accept / Not now; Accept sets the target +200 and shows safety.fast.accepted with Undo', async () => {
    seedWeeks({ kgPerWeek: 1.2 });
    await openSheet();
    const card = within(screen.getByTestId('card-safety-fast'));
    expect(card.getByText(checkinCopy['safety.fast'])).toBeOnTheScreen();
    expect(card.getByRole('button', { name: 'Not now' })).toBeOnTheScreen();
    expect(profilePuts()).toHaveLength(0);
    await fireEvent.press(card.getByRole('button', { name: 'Accept' }));
    expect(await screen.findByText('Target is now 1,760 kcal.')).toBeOnTheScreen();
    expect(profilePuts()).toHaveLength(1);
    const body = profilePuts()[0].body as { data: Record<string, unknown> };
    expect(body.data.calorieTarget).toBe(1760);
    // The whole profile goes back (the server's PUT nulls what's left out), the rest unchanged
    expect(body.data).toMatchObject({ heightCm: 191, startDate: START, goalWeightKg: 54, units: 'imperial', formulaBasis: 'average' });
    expect(body.data).not.toHaveProperty('medicationMode');
    expect(useProfile.getState().profile?.calorieTarget).toBe(1760);
    expect(thisWeek()).toMatchObject({ adjustmentResponse: 'accepted', adjustmentOffered: { key: 'safety.fast', from: null, newTarget: 1760 } });

    // Undo puts the target back (the computed one: null) and the answer back to null
    await press('Undo');
    await waitFor(() => expect(useProfile.getState().profile?.calorieTarget).toBeNull());
    expect((profilePuts()[1].body as { data: Record<string, unknown> }).data.calorieTarget).toBeNull();
    await waitFor(() => expect(thisWeek()?.adjustmentResponse).toBeNull());
    expect(screen.getByRole('button', { name: 'Accept' })).toBeOnTheScreen();
  });

  it('the fast +200 is capped at TDEE (2,065 → 2,060)', async () => {
    useProfile.setState({ profile: { ...SAM, calorieTarget: 1950 } });
    seedWeeks({ kgPerWeek: 1.2 });
    await openSheet();
    await press('Accept');
    expect(await screen.findByText('Target is now 2,060 kcal.')).toBeOnTheScreen();
  });

  it('Not now records nothing and closes the card', async () => {
    seedWeeks({ kgPerWeek: 1.2 });
    await openSheet();
    await press('Not now');
    expect(screen.queryByText(checkinCopy['safety.fast'])).toBeNull();
    expect(thisWeek()).toBeUndefined();
    expect(profilePuts()).toHaveLength(0);
  });

  it('the doctor line sits inside the fast card as a second paragraph', async () => {
    seedWeeks({ kgPerWeek: 1.7 });
    await openSheet();
    const card = within(screen.getByTestId('card-safety-fast'));
    expect(card.getByText(checkinCopy['safety.fast'])).toBeOnTheScreen();
    expect(card.getByText(checkinCopy['safety.doctor'])).toBeOnTheScreen();
    expect(screen.getAllByText(checkinCopy['safety.doctor'])).toHaveLength(1);
  });

  it('medication mode shows safety.fast.med with OK and no offer', async () => {
    mockFlags.med = true;
    useProfile.setState({ profile: { ...SAM, medicationMode: true } });
    seedWeeks({ kgPerWeek: 1.7 });
    await openSheet();
    const card = within(screen.getByTestId('card-safety-fast'));
    expect(card.getByText(checkinCopy['safety.fast.med'])).toBeOnTheScreen();
    expect(card.getByText(checkinCopy['safety.doctor.med'])).toBeOnTheScreen();
    expect(card.getByRole('button', { name: 'OK' })).toBeOnTheScreen();
    expect(card.queryByRole('button', { name: 'Accept' })).toBeNull();
    expect(screen.queryByTestId('card-offer')).toBeNull();
    await press('OK');
    expect(screen.queryByText(checkinCopy['safety.fast.med'])).toBeNull();
    expect(profilePuts()).toHaveLength(0);
  });

  it('medication mode is unreachable in the app until its toggle ships', async () => {
    useProfile.setState({ profile: { ...SAM, medicationMode: true } }); // flag off
    seedWeeks({ kgPerWeek: 1.7 });
    await openSheet();
    expect(screen.getByText(checkinCopy['safety.fast'])).toBeOnTheScreen();
    expect(screen.queryByText(checkinCopy['safety.fast.med'])).toBeNull();
  });

  it('the low-intake card is its own card; two low weeks add safety.lowIntake.doctor', async () => {
    seedWeeks({ kgPerWeek: 0.5, weeks: 3 });
    for (const n of [22, 23, 24, 25, 26, 27]) meal(day(n), 900);
    await openSheet();
    const low = within(screen.getByTestId('card-safety-low'));
    expect(low.getByText(checkinCopy['safety.lowWeek'])).toBeOnTheScreen();
    expect(low.queryByText(checkinCopy['safety.lowIntake.doctor'])).toBeNull();
    expect(at('card-safety-fast')).toBe(-1);
  });

  it('two low weeks: the low-intake card adds safety.lowIntake.doctor', async () => {
    seedWeeks({ kgPerWeek: 0.5, weeks: 2 });
    for (const n of [15, 16, 17, 18, 19, 20, 22, 23, 24, 25, 26, 27]) meal(day(n), 900);
    await openSheet();
    const low = within(screen.getByTestId('card-safety-low'));
    expect(low.getByText(checkinCopy['safety.lowWeek'])).toBeOnTheScreen();
    expect(low.getByText(checkinCopy['safety.lowIntake.doctor'])).toBeOnTheScreen();
    await fireEvent.press(low.getByRole('button', { name: 'OK' }));
    expect(screen.queryByTestId('card-safety-low')).toBeNull();
  });

  it('with fast loss and low intake, the low-intake card comes after the fast card', async () => {
    seedWeeks({ kgPerWeek: 1.2, weeks: 3 });
    for (const n of [22, 23, 24, 25, 26, 27]) {
      meal(day(n), 900);
      weigh(day(n), 68.2 - (n - 22) * 0.17);
    }
    await openSheet();
    expect(at('card-safety-fast')).toBeGreaterThan(-1);
    expect(at('card-safety-low')).toBeGreaterThan(at('card-safety-fast'));
  });

  it('no red and no warning icons in any card', async () => {
    seedWeeks({ kgPerWeek: 1.7 });
    pastCheckIn(3, { ifThenEvents: [{ week: 3, type: 'checkIn' }, { week: 3, type: 'tryIt', area: 'protein', cue: 'my gym session', action: 'have a shake' }] });
    await openSheet();
    expect(colours(screen.toJSON()).filter(isRed)).toEqual([]);
    for (const icon of ['warning', 'error', 'report', 'dangerous', 'priority_high']) expect(screen.queryByText(icon)).toBeNull();
  });
});

describe('hero and stats', () => {
  it('before week 4 the rate line reads checkin.rate.tooEarly', async () => {
    useProfile.setState({ profile: { ...SAM, startDate: '2026-11-16' } });
    seedWeeks({ kgPerWeek: 0.5, weeks: 2, start: '2026-11-16' });
    await openSheet();
    expect(screen.getByText(checkinCopy['checkin.rate.tooEarly'])).toBeOnTheScreen();
    expect(screen.getByRole('header', { name: /^Week 2, / })).toBeOnTheScreen();
  });

  it('with too few weigh-ins, checkin.rate.notEnough', async () => {
    seedWeeks({ kgPerWeek: 0.5, weighInsPerWeek: 2 });
    await openSheet();
    expect(screen.getByText(checkinCopy['checkin.rate.notEnough'])).toBeOnTheScreen();
  });

  it('the rate shows one decimal: "1.7%", "0.5%", "1.0%"', () => {
    const ok = (lossPctPerWeek: number) => rateLine({ status: 'ok', lossPctPerWeek, lossKgPerWeek: 0.8 } as LossRateResult, 'metric');
    expect(ok(1.6667)).toBe('About 1.7% a week (0.8 kg a week) over the last 3 weeks');
    expect(ok(0.51)).toBe('About 0.5% a week (0.8 kg a week) over the last 3 weeks');
    expect(ok(1)).toBe('About 1.0% a week (0.8 kg a week) over the last 3 weeks');
    expect(ok(0.04)).toMatch(/^About 0\.0% a week/);
  });

  it('a rate that rounds to zero has no sign: "0.0%", never "−0.0%"', () => {
    const line = (lossPctPerWeek: number, lossKgPerWeek: number) =>
      rateLine({ status: 'ok', lossPctPerWeek, lossKgPerWeek } as LossRateResult, 'metric');
    expect(line(-0.04, -0.03)).toBe('About 0.0% a week (0.0 kg a week) over the last 3 weeks');
    expect(line(-0.06, -0.06)).toBe('About −0.1% a week (−0.1 kg a week) over the last 3 weeks');
    expect(line(-0.3, -0.02)).toBe('About −0.3% a week (0.0 kg a week) over the last 3 weeks');
  });

  it('with an ok rate, the rate line and the hero read the trend', async () => {
    seedWeeks({ kgPerWeek: 0.5 });
    await openSheet();
    expect(screen.getByText(/^About 0\.\d% a week \(1\.\d lb a week\) over the last 3 weeks$/)).toBeOnTheScreen();
    expect(screen.getByText(/^Trend down \d\.\d lb this week$/)).toBeOnTheScreen();
    expect(screen.getByText(/^−\d\.\d lb since you started$/)).toBeOnTheScreen();
    expect(screen.getByText(checkinCopy['offer.onTrack'])).toBeOnTheScreen();
  });

  it('stats show average kcal, "3 of 5 protein days", active minutes of 150, "Strength n of 3 · bonus b" and "n of 7 days logged"', async () => {
    seedWeeks({ kgPerWeek: 0.5, weeks: 3 });
    // The week in review (days 22–28): 5 counted days, 3 of them protein days, a day off, an empty day
    [112, 108, 105, 90, 80].forEach((p, i) => meal(day(22 + i), 1800, p));
    dayOff(day(27));
    session(day(23), true, 20);
    session(day(25), false, 30);
    await openSheet();
    const stats = within(screen.getByTestId('card-stats'));
    expect(stats.getByText('1,800 kcal a day on average')).toBeOnTheScreen();
    expect(stats.getByText('3 of 5 protein days')).toBeOnTheScreen();
    expect(stats.getByText('50 of 150 active minutes')).toBeOnTheScreen();
    expect(stats.getByText('Strength 1 of 3 · bonus 1')).toBeOnTheScreen();
    expect(stats.getByText('6 of 7 days logged')).toBeOnTheScreen();
  });

  // Owner request: the week's average water, read-only, next to the other stats
  it('a week with water logged shows its average a day (in oz), with a day-by-day mini chart', async () => {
    seedWeeks({ kgPerWeek: 0.5, weeks: 3 });
    // The week in review (days 22–28): 2 days with water, 64 and 32 fl oz; a drink the week before doesn't count
    await logWater(db, { ml: toMl(64, 'oz'), tz: SAM.timezone, at: local(day(22)) });
    await logWater(db, { ml: toMl(16, 'oz'), tz: SAM.timezone, at: local(day(23), 9) });
    await logWater(db, { ml: toMl(16, 'oz'), tz: SAM.timezone, at: local(day(23), 15) });
    await logWater(db, { ml: toMl(100, 'oz'), tz: SAM.timezone, at: local(day(21)) });
    await openSheet();
    const stats = within(screen.getByTestId('card-stats'));
    expect(await stats.findByText('48 fl oz of water a day on average')).toBeOnTheScreen();
    expect(stats.getByTestId('stat-Average water')).toBeOnTheScreen();
  });

  it('a week with no water has no water line (it is optional)', async () => {
    seedWeeks({ kgPerWeek: 0.5, weeks: 3 });
    await openSheet();
    expect(screen.queryByText(/of water a day on average/)).toBeNull();
  });

  it('a stat with no data reads "Nothing logged for this yet"', async () => {
    seedWeeks({ kgPerWeek: 0.5, weeks: 3 }); // nothing at all in the week in review
    await openSheet();
    const stats = within(screen.getByTestId('card-stats'));
    // kcal, protein, active minutes, strength, days logged: no data (shown as before)
    expect(stats.getAllByText(checkinCopy['checkin.stat.noData'], { includeHiddenElements: true })).toHaveLength(5);
    // TalkBack tells them apart: one stop each, "<stat>: nothing logged yet" (icons are hidden)
    for (const name of ['Average calories', 'Protein days', 'Active minutes', 'Strength sessions', 'Days logged']) {
      expect(stats.getByLabelText(`${name}: nothing logged yet`)).toBeOnTheScreen();
    }
  });

  it('a stat with data reads its own line, with no extra spoken label', async () => {
    seedWeeks({ kgPerWeek: 0.1 });
    await openSheet();
    const stats = within(screen.getByTestId('card-stats'));
    // Calories have data in this week: read as its line, not as "nothing logged"
    expect(stats.queryByLabelText('Average calories: nothing logged yet')).toBeNull();
    expect(stats.getByText(/kcal a day on average$/)).toBeOnTheScreen();
  });

  it('with no step data there is no steps line, no steps card and no steps offer', async () => {
    useProfile.setState({ profile: { ...SAM, stepsTarget: 6000 } });
    seedWeeks({ kgPerWeek: 0.1 });
    await openSheet();
    expect(screen.queryByText(/steps a day on average/)).toBeNull();
    expect(screen.queryByTestId('card-steps')).toBeNull();
    expect(screen.queryByText(/^Add .* steps a day/)).toBeNull();
  });
});

describe('the adaptive offer', () => {
  it.each([
    ['slow', 0.1],
    ['gaining', -0.2],
  ])('at or below the goal weight: a %s week offers no cut and no steps, and says why (Research #525)', async (_kind, kgPerWeek) => {
    // The trend is near 72 kg: a goal of 73 puts it at or below the goal
    useProfile.setState({ profile: { ...SAM, goalWeightKg: 73 } });
    seedWeeks({ kgPerWeek });
    await openSheet();
    expect(screen.queryByTestId('card-offer')).toBeNull();
    expect(screen.getByTestId('checkin-at-goal')).toHaveTextContent(checkinCopy['offer.atGoal']);
    expect(buildCheckInWeek(db, { today: MONDAY, profile: useProfile.getState().profile })?.decision.noOfferReason).toBe('atGoal');
  });

  it('above the goal the slow offer is unchanged', async () => {
    seedWeeks({ kgPerWeek: 0.1 });
    await openSheet();
    expect(screen.getByTestId('card-offer')).toBeOnTheScreen();
    expect(screen.queryByTestId('checkin-at-goal')).toBeNull();
  });

  it('with the eating-disorder setting on, a slow week offers nothing and says so calmly, with no eat-less wording (#1049)', async () => {
    useProfile.setState({ profile: { ...SAM, eatingDisorderSafe: true } });
    seedWeeks({ kgPerWeek: 0.1 });
    await openSheet();
    expect(screen.queryByTestId('card-offer')).toBeNull();
    expect(screen.getByTestId('checkin-ed-held')).toHaveTextContent(checkinCopy['offer.edSafe']);
    expect(screen.queryByText(/less a day|eat less|eating less/i)).toBeNull();
    const week = buildCheckInWeek(db, { today: MONDAY, profile: useProfile.getState().profile });
    expect(week?.inputs.decision.eatingDisorderSafe).toBe(true);
    expect(week?.decision).toMatchObject({ offer: null, noOfferReason: 'noOptionLeft' });
    expect(week?.edHeld).toBe(true);
  });

  it('with the setting on, a fast-loss week still shows the fast-loss safety card (#1049, Security)', async () => {
    useProfile.setState({ profile: { ...SAM, eatingDisorderSafe: true } });
    seedWeeks({ kgPerWeek: 1.2 });
    await openSheet();
    expect(screen.getByTestId('card-safety-fast')).toBeOnTheScreen();
    expect(buildCheckInWeek(db, { today: MONDAY, profile: useProfile.getState().profile })?.decision.messages.map((m) => m.key)).toContain('safety.fast');
  });

  it('maintain mode passes the setting to the goal check-in: above the band offers nothing and says so calmly (#1049, #958)', async () => {
    // A trend near 71.7 kg, both check-ins above a 69 kg centre's range (69 ± 1.5)
    seedWeeks({ kgPerWeek: 0.1 });
    const maintain = { ...SAM, goal: 'maintain' as const, maintainWeightKg: 69, goalWeightKg: 69 };
    const off = buildCheckInWeek(db, { today: MONDAY, profile: maintain, maintenanceGoal: true });
    expect(off?.decision.offer?.key).toBe('offer.steady');
    const on = buildCheckInWeek(db, { today: MONDAY, profile: { ...maintain, eatingDisorderSafe: true }, maintenanceGoal: true });
    expect(on?.inputs.decision.eatingDisorderSafe).toBe(true);
    expect(on?.decision).toMatchObject({ offer: null, noOfferReason: 'eatingDisorderSafe' });
    expect(on?.edHeld).toBe(true);
  });

  it('steady: "Go back to losing weight" asks for a goal below the current weight first; Not now keeps steady (QA 2 on #1066)', async () => {
    useAppConfig.setState({ maintenanceGoal: true });
    // A trend near 71.7 kg, 3 kg and more above a 68 kg centre: the restart option is offered
    useProfile.setState({ profile: { ...SAM, goal: 'maintain', maintainWeightKg: 68, goalWeightKg: 68 } });
    seedWeeks({ kgPerWeek: 0.1 });
    try {
      await openSheet();
      const pick = async () => {
        const card = within(screen.getByTestId('card-offer'));
        await fireEvent.press(card.getByRole('radio', { name: /^Go back to losing weight/ }));
        await fireEvent.press(card.getByRole('button', { name: 'Accept' }));
      };
      await pick();
      expect(await screen.findByText('Aim to lose weight?')).toBeOnTheScreen();
      expect(profilePuts()).toHaveLength(0);
      await fireEvent.press(screen.getAllByRole('button', { name: 'Not now' }).at(-1)!);
      expect(screen.queryByText('Aim to lose weight?')).toBeNull();
      expect(profilePuts()).toHaveLength(0);
      expect(thisWeek()?.adjustmentResponse ?? null).toBeNull();
      // Again: a goal at or above the current weight is refused, one below it goes out with the goal
      await pick();
      await screen.findByText('Aim to lose weight?');
      // The test profile is in pounds: the trend near 71.7 kg is about 158 lb
      await fireEvent.changeText(screen.getByTestId('profile-goal-input'), '165');
      expect(screen.getByText(/Enter a goal below your current weight/)).toBeOnTheScreen();
      await fireEvent.press(screen.getAllByText('Lose weight').at(-1)!);
      expect(profilePuts()).toHaveLength(0);
      await fireEvent.changeText(screen.getByTestId('profile-goal-input'), '135');
      await fireEvent.press(screen.getAllByText('Lose weight').at(-1)!);
      await waitFor(() => expect(profilePuts()).toHaveLength(1));
      const sent = (profilePuts()[0].body as { data: { goal: string; goalWeightKg: number } }).data;
      expect(sent.goal).toBe('lose');
      expect(sent.goalWeightKg).toBeCloseTo(61.2, 1);
    } finally {
      useAppConfig.setState({ maintenanceGoal: false });
    }
  });

  it('a planned break in the last 3 weeks offers nothing and says so calmly (pauses.md §3a, #981)', async () => {
    seedWeeks({ kgPerWeek: 0.1 });
    db.insert(pauses).values({ clientId: uuid(), updatedAt: NOW_ISO, fromDate: day(15), toDate: day(17) }).run();
    await openSheet();
    expect(screen.queryByTestId('card-offer')).toBeNull();
    expect(screen.getByTestId('checkin-break-held')).toHaveTextContent('No change suggested yet: your break is still in the last three weeks.');
    expect(screen.queryByTestId('checkin-ed-held')).toBeNull();
    const week = buildCheckInWeek(db, { today: MONDAY, profile: useProfile.getState().profile });
    expect(week?.breakHeld).toBe(true);
    expect(week?.decision.offer).toBeNull();
  });

  it('a week entirely inside a break is not due (pauses.md §3a)', () => {
    seedWeeks({ kgPerWeek: 0.1 });
    db.insert(pauses).values({ clientId: uuid(), updatedAt: NOW_ISO, fromDate: day(22), toDate: day(28) }).run();
    expect(buildCheckInWeek(db, { today: MONDAY, profile: useProfile.getState().profile })).toBeNull();
  });

  it('with the setting off the same week still offers (and no calm line)', async () => {
    seedWeeks({ kgPerWeek: 0.1 });
    await openSheet();
    expect(screen.getByTestId('card-offer')).toBeOnTheScreen();
    expect(screen.queryByTestId('checkin-ed-held')).toBeNull();
    expect(buildCheckInWeek(db, { today: MONDAY, profile: useProfile.getState().profile })?.inputs.decision.eatingDisorderSafe).toBe(false);
  });

  it('the slow offer shows "Eat 150 less a day (1,410 kcal)"; Accept changes the profile, never silently', async () => {
    seedWeeks({ kgPerWeek: 0.1 });
    await openSheet();
    const card = within(screen.getByTestId('card-offer'));
    expect(card.getByText(checkinCopy['offer.slow'])).toBeOnTheScreen();
    expect(card.getByText('Eat 150 less a day (1,410 kcal)')).toBeOnTheScreen();
    expect(profilePuts()).toHaveLength(0);
    expect(useProfile.getState().profile?.calorieTarget).toBeNull();
    await fireEvent.press(card.getByRole('button', { name: 'Accept' }));
    expect(await screen.findByText('Target is now 1,410 kcal. Nokaru checks again in 4 weeks.')).toBeOnTheScreen();
    expect((profilePuts()[0].body as { data: Record<string, unknown> }).data.calorieTarget).toBe(1410);
    expect(thisWeek()).toMatchObject({ adjustmentResponse: 'accepted', adjustmentOffered: { key: 'offer.slow', option: { kind: 'decreaseKcal', newTarget: 1410 } } });
  });

  it('the steps option reads "Add 3,000 steps a day (target …)" with its note', async () => {
    // Steps need a steps source (PR 13): the card is rendered here from the offer itself
    await render(
      <ThemeProvider>
        <OfferCard
          offer={{ key: 'offer.slow', options: [{ kind: 'decreaseKcal', newTarget: 1410, delta: -150 }, { kind: 'increaseSteps', newStepsTarget: 9000, delta: 3000 }] }}
          floor={1350}
          medicationMode={false}
          answered={null}
          error={false}
          busy={false}
          onAccept={jest.fn()}
          onDecline={jest.fn()}
          onLater={jest.fn()}
        />
      </ThemeProvider>,
    );
    expect(screen.getByText('Eat 150 less a day (1,410 kcal)')).toBeOnTheScreen();
    expect(screen.getByText('Add 3,000 steps a day (target 9,000)')).toBeOnTheScreen();
    expect(screen.getByText(checkinCopy['offer.slow.steps.note'])).toBeOnTheScreen();
    // TalkBack reads the note with the option (accessibility sweep)
    expect(
      screen.getByRole('radio', { name: `Add 3,000 steps a day (target 9,000). ${checkinCopy['offer.slow.steps.note']}` }),
    ).toBeOnTheScreen();
  });

  it('an offer clamped to the floor reads offer.slow.kcal.floor', async () => {
    useProfile.setState({ profile: { ...SAM, calorieTarget: 1450 } });
    seedWeeks({ kgPerWeek: 0.1 });
    await openSheet();
    expect(screen.getByText('Lower to 1,350 kcal, the lowest Nokaru sets')).toBeOnTheScreen();
  });

  it('No thanks records a decline, and the offer doesn\'t return for 14 days', async () => {
    seedWeeks({ kgPerWeek: 0.1, weeks: 6 });
    await openSheet();
    await press('No thanks');
    expect(await screen.findByText(checkinCopy['offer.declined'])).toBeOnTheScreen();
    expect(thisWeek()).toMatchObject({ adjustmentResponse: 'declined' });
    expect(profilePuts()).toHaveLength(0);
    await press('Done');
    const next = (date: string) => buildCheckInWeek(db, { today: date, profile: SAM, timeZone: undefined });
    expect(next('2026-12-07')?.decision.noOfferReason).toBe('declinedRecently');
    expect(next('2026-12-14')?.decision.offer?.key).toBe('offer.slow');
  });

  it('the check-in’s TDEE (the "eat about 200 more" cap) follows the targets version (targets-v2.md §1)', () => {
    seedWeeks({ kgPerWeek: 0.1, weeks: 5 });
    const spy = jest.spyOn(inputsModule, 'assembleInputs');
    resetCheckInWeekCache();
    buildCheckInWeek(db, { today: '2026-12-07', profile: SAM });
    resetCheckInWeekCache();
    buildCheckInWeek(db, { today: '2026-12-07', profile: { ...SAM, targetsVersion: 2 } });
    const [v1, v2] = spy.mock.calls.map((c) => c[1].targets.tdee);
    expect(v2 / v1).toBeCloseTo(1.4 / 1.2, 6);
    spy.mockRestore();
  });

  it('Ask me next week records nothing and re-asks at the next check-in', async () => {
    seedWeeks({ kgPerWeek: 0.1, weeks: 5 });
    await openSheet();
    await press('Ask me next week');
    expect(screen.queryByTestId('card-offer')).toBeNull();
    expect(thisWeek()).toBeUndefined();
    await press('Done');
    expect(thisWeek()).toMatchObject({ adjustmentResponse: null, adjustmentOffered: null });
    expect(buildCheckInWeek(db, { today: '2026-12-07', profile: SAM })?.decision.offer?.key).toBe('offer.slow');
  });

  it.each([
    ['notEnoughLogging', () => seedWeeks({ kgPerWeek: 0.1, logged: 4 })],
    [
      'changeTooRecent',
      () => {
        seedWeeks({ kgPerWeek: 0.1 });
        pastCheckIn(3, { adjustmentOffered: { key: 'offer.slow' }, adjustmentResponse: 'accepted' });
      },
    ],
    [
      'declinedRecently',
      () => {
        seedWeeks({ kgPerWeek: 0.1 });
        pastCheckIn(3, { adjustmentOffered: { key: 'offer.slow' }, adjustmentResponse: 'declined' });
      },
    ],
    [
      'noOptionLeft',
      () => {
        useProfile.setState({ profile: { ...SAM, calorieTarget: 1350 } });
        seedWeeks({ kgPerWeek: 0.1 });
      },
    ],
  ])('no offer card for %s', async (reason, seed) => {
    seed();
    expect(buildCheckInWeek(db, { today: MONDAY, profile: useProfile.getState().profile })?.decision.noOfferReason).toBe(reason);
    await openSheet();
    expect(screen.queryByTestId('card-offer')).toBeNull();
    expect(screen.queryByText(checkinCopy['offer.slow'])).toBeNull();
  });

  // Follow-up 3: an Accept is the offline profile patch with its answer; the answer is recorded
  // only once the server has the profile, and the card shows the pending state until then
  it('offline: Accept shows the pending state (the choice, savePending, no buttons); nothing recorded until a sync saves it', async () => {
    seedWeeks({ kgPerWeek: 0.1 });
    useNetwork.setState({ online: false });
    await openSheet();
    await press('Accept');
    const card = within(await screen.findByTestId('card-offer'));
    expect(await card.findByText(checkinCopy['checkin.savePending'])).toBeOnTheScreen();
    expect(card.getByText('Eat 150 less a day (1,410 kcal)')).toBeOnTheScreen();
    expect(card.queryByRole('button')).toBeNull();
    expect(screen.queryByText(checkinCopy['checkin.saveFailed'])).toBeNull();
    // The new value shows at once; nothing is recorded and nothing was sent
    expect(useProfile.getState().profile?.calorieTarget).toBe(1410);
    expect(thisWeek()).toBeUndefined();
    expect(weekOps()).toEqual([]);
    expect(calls).toEqual([]);
    // Done and Later still work while it waits
    expect(screen.getByRole('button', { name: 'Done' })).toBeEnabled();

    // Back online, the next sync pass sends it, then records the answer
    await act(async () => useNetwork.setState({ online: true }));
    await act(async () => {
      await flushProfileNow(db);
    });
    expect(profilePuts()).toHaveLength(1);
    expect((profilePuts()[0].body as { data: Record<string, unknown> }).data.calorieTarget).toBe(1410);
    expect(thisWeek()).toMatchObject({ adjustmentResponse: 'accepted' });
    expect(weekOps()).toHaveLength(1);
    expect(await screen.findByText('Target is now 1,410 kcal. Nokaru checks again in 4 weeks.')).toBeOnTheScreen();
    expect(useProfilePatch.getState().record).toBeNull();
  });

  it('a server that refuses for now (500) keeps the change pending: nothing recorded', async () => {
    seedWeeks({ kgPerWeek: 0.1 });
    profileHandler = () => json(500, { error: { status: 500 } });
    await openSheet();
    await press('Accept');
    expect(await screen.findByText(checkinCopy['checkin.savePending'])).toBeOnTheScreen();
    expect(profilePuts()).toHaveLength(1);
    expect(thisWeek()).toBeUndefined();
    expect(weekOps()).toEqual([]);
    expect(useProfilePatch.getState().record?.checkIns).toHaveLength(1);
  });

  it('a 400 shows checkin.saveFailed, the offer is open again, the change is discarded and the target restored', async () => {
    seedWeeks({ kgPerWeek: 0.1 });
    serverProfile = SAM; // the server's own copy (the fake otherwise echoes the device's, patched)
    profileHandler = () =>
      json(400, { error: { status: 400, name: 'ValidationError', message: 'Invalid', details: { issues: [{ path: ['calorieTarget'], message: 'Too low', code: 'custom' }] } } });
    await openSheet();
    await press('Accept');
    expect(await screen.findByText(checkinCopy['checkin.saveFailed'])).toBeOnTheScreen();
    expect(screen.getByText('Eat 150 less a day (1,410 kcal)')).toBeOnTheScreen();
    expect(screen.getByRole('button', { name: 'Accept' })).toBeOnTheScreen();
    expect(thisWeek()).toBeUndefined();
    expect(weekOps()).toEqual([]);
    expect(useProfilePatch.getState().record).toBeNull();
    expect(useProfile.getState().profile?.calorieTarget).toBeNull();

    // Accept again once the server takes it: recorded
    profileHandler = saved;
    await press('Accept');
    expect(await screen.findByText('Target is now 1,410 kcal. Nokaru checks again in 4 weeks.')).toBeOnTheScreen();
    expect(screen.queryByText(checkinCopy['checkin.saveFailed'])).toBeNull();
    expect(thisWeek()).toMatchObject({ adjustmentResponse: 'accepted' });
  });

  it('the fast +200 offline: pending in the fast card, no Accept or Not now; nothing recorded', async () => {
    seedWeeks({ kgPerWeek: 1.2 });
    useNetwork.setState({ online: false });
    await openSheet();
    await press('Accept');
    const card = within(screen.getByTestId('card-safety-fast'));
    expect(await card.findByText(checkinCopy['checkin.savePending'])).toBeOnTheScreen();
    expect(card.getByText(checkinCopy['safety.fast'])).toBeOnTheScreen();
    expect(card.queryByRole('button')).toBeNull();
    expect(useProfile.getState().profile?.calorieTarget).toBe(1760);
    expect(thisWeek()).toBeUndefined();
    expect(weekOps()).toEqual([]);
  });

  it('a pending Accept survives closing and reopening the sheet', async () => {
    seedWeeks({ kgPerWeek: 0.1 });
    useNetwork.setState({ online: false });
    await openSheet();
    await press('Accept');
    await screen.findByText(checkinCopy['checkin.savePending']);
    await press('Later');
    await act(async () => screen.unmount());
    await openSheet();
    const card = within(screen.getByTestId('card-offer'));
    expect(card.getByText(checkinCopy['checkin.savePending'])).toBeOnTheScreen();
    expect(card.getByText('Eat 150 less a day (1,410 kcal)')).toBeOnTheScreen();
  });

  it('no target changes without Accept, except the steps raise, which shows Keep {old}', async () => {
    seedWeeks({ kgPerWeek: 0.1 });
    await openSheet();
    await press('Done');
    expect(profilePuts()).toHaveLength(0);
    expect(useProfile.getState().profile).toBe(SAM);

    // The raise (with step data, PR 13 / K6): told, with a one-tap Keep {old}
    const onKeep = jest.fn();
    await render(
      <ThemeProvider>
        <StepsCard view={{ kind: 'raised', from: 4600, to: 5600, apply: false }} onKeep={onKeep} />
      </ThemeProvider>,
    );
    expect(screen.getByText("You've been meeting 4,600 steps, so your target is now 5,600.")).toBeOnTheScreen();
    await press('Keep 4,600');
    expect(onKeep).toHaveBeenCalledWith(4600);
  });

  it('at the ceiling the card names the user\'s own (Research #522 S3), not a fixed 8,000', async () => {
    await render(
      <ThemeProvider>
        <StepsCard view={{ kind: 'atCap', cap: 10_000 }} />
      </ThemeProvider>,
    );
    expect(screen.getByText("You're at 10,000 or more a day, your step ceiling. The target stays here.")).toBeOnTheScreen();
  });
});

describe('if-then plans', () => {
  beforeEach(gym);
  const plannedAtWeek3 = () =>
    pastCheckIn(3, { ifThenEvents: [{ week: 3, type: 'checkIn' }, { week: 3, type: 'tryIt', area: 'protein', cue: 'my gym session', action: 'have a shake' }] });

  it('if-then: Try it / Another / Skip; the cue is editable; Try it adds a pending plan and shows ifthen.added', async () => {
    seedWeeks({ kgPerWeek: 0.5 }); // protein days 0 of 6: the protein gap
    await openSheet();
    const card = within(screen.getByTestId('card-ifthen'));
    expect(card.getByText(checkinCopy['ifthen.title'])).toBeOnTheScreen();
    expect(card.getByText("After my gym session, I'll have a shake.")).toBeOnTheScreen();
    for (const b of ['Try it', 'Another', 'Skip']) expect(card.getByRole('button', { name: b })).toBeOnTheScreen();

    await fireEvent.press(card.getByRole('button', { name: 'Change "my gym session"' }));
    await fireEvent.changeText(screen.getByTestId('ifthen-cue-input'), 'my evening walk');
    expect(screen.getByText("After my evening walk, I'll have a shake.")).toBeOnTheScreen();
    await press('Try it');
    expect(await screen.findByText(checkinCopy['ifthen.added'])).toBeOnTheScreen();
    expect(thisWeek()?.ifThenEvents).toEqual([
      { week: 4, type: 'checkIn' },
      { week: 4, type: 'tryIt', area: 'protein', kind: 'plan', cue: 'my evening walk', action: 'have a shake' },
    ]);
    expect(thisWeek()).toMatchObject({ suggestionResponse: 'tried', suggestion: { area: 'protein' } });
    // Next week it is asked about
    await press('Done');
    expect(buildCheckInWeek(db, { today: '2026-12-07', profile: SAM })?.ifThen.askDidItStick).toEqual([1]);
  });

  it('Another shows a different area; Skip records the skip and hides it', async () => {
    seedWeeks({ kgPerWeek: 0.5 });
    await openSheet();
    await press('Another');
    expect(screen.queryByText("After my gym session, I'll have a shake.")).toBeNull();
    expect(screen.getByText(/^After .*, I'll .*\.$/)).toBeOnTheScreen();
    await press('Skip');
    expect(screen.queryByRole('button', { name: 'Try it' })).toBeNull();
    expect(thisWeek()).toMatchObject({ suggestionResponse: 'skipped' });
  });

  it('each area example reads the deck example exactly', () => {
    for (const area of ['logging', 'protein', 'steps', 'workouts'] as const) {
      const s = areaSuggestion(area);
      expect(`After ${s.cue}, I'll ${s.action}.`).toBe(checkinCopy[`ifthen.example.${area}`]);
    }
  });

  it('"Did it stick?" Yes keeps it', async () => {
    seedWeeks({ kgPerWeek: 0.5 });
    plannedAtWeek3();
    await openSheet();
    expect(screen.getByText('Did "After my gym session, I\'ll have a shake" stick?')).toBeOnTheScreen();
    await press('Yes');
    expect(await screen.findByText(checkinCopy['ifthen.stick.yes.done'])).toBeOnTheScreen();
    expect(thisWeek()?.ifThenEvents).toEqual([{ week: 4, type: 'checkIn' }, { week: 4, type: 'stuckYes', id: 1 }]);
  });

  it('Not really offers the barrier version or another plan', async () => {
    seedWeeks({ kgPerWeek: 0.5 });
    plannedAtWeek3();
    await openSheet();
    await press('Not really');
    expect(await screen.findByText('Want a backup? "If a busy day gets in the way, I\'ll have a shake."')).toBeOnTheScreen();
    expect(screen.getByRole('button', { name: checkinCopy['ifthen.barrier.another'] })).toBeOnTheScreen();
    expect(thisWeek()?.ifThenEvents).toEqual([{ week: 4, type: 'checkIn' }, { week: 4, type: 'stuckNo', id: 1 }]);
    await press('Try it');
    expect(await screen.findByText(checkinCopy['ifthen.added'])).toBeOnTheScreen();
    expect(thisWeek()?.ifThenEvents?.[2]).toEqual({ week: 4, type: 'tryIt', area: 'protein', kind: 'barrier', cue: 'a busy day', action: 'have a shake' });
  });

  it('Not really, then "Or try a different plan" shows a new suggestion', async () => {
    seedWeeks({ kgPerWeek: 0.5 });
    plannedAtWeek3();
    await openSheet();
    await press('Not really');
    await press(checkinCopy['ifthen.barrier.another']);
    expect(screen.getByRole('button', { name: 'Try it' })).toBeOnTheScreen();
    expect(screen.getByText(checkinCopy['ifthen.title'])).toBeOnTheScreen();
  });

  it('a safety week has no if-then suggestion but still asks stick questions', async () => {
    seedWeeks({ kgPerWeek: 1.2 });
    plannedAtWeek3();
    await openSheet();
    expect(screen.getByText('Did "After my gym session, I\'ll have a shake" stick?')).toBeOnTheScreen();
    expect(screen.queryByRole('button', { name: 'Try it' })).toBeNull();
    expect(screen.queryByText(checkinCopy['ifthen.title'])).toBeNull();
  });

  it('at 3 counted plans the card shows ifthen.full', async () => {
    seedWeeks({ kgPerWeek: 0.5 });
    pastCheckIn(3, {
      ifThenEvents: [
        { week: 3, type: 'checkIn' },
        { week: 3, type: 'tryIt', area: 'protein', cue: 'my gym session', action: 'have a shake' },
        { week: 3, type: 'tryIt', area: 'logging', cue: 'I sit down to eat', action: "type what's on the plate" },
        { week: 3, type: 'tryIt', area: 'steps', cue: 'lunch', action: 'walk for 10 minutes' },
      ],
    });
    await openSheet();
    expect(screen.getByText(checkinCopy['ifthen.full'])).toBeOnTheScreen();
    expect(screen.queryByRole('button', { name: 'Try it' })).toBeNull();
  });

  it('a plan 8 weeks after Yes shows ifthen.habit once', async () => {
    const start = '2026-09-21'; // Monday Nov 30 is day 71: week 10
    useProfile.setState({ profile: { ...SAM, startDate: start } });
    pastCheckIn(1, { ifThenEvents: [{ week: 1, type: 'checkIn' }, { week: 1, type: 'tryIt', area: 'protein', cue: 'my gym session', action: 'have a shake' }] }, start);
    pastCheckIn(2, { ifThenEvents: [{ week: 2, type: 'checkIn' }, { week: 2, type: 'stuckYes', id: 1 }] }, start);
    await openSheet();
    expect(screen.getByText('"After my gym session, I\'ll have a shake" has been part of your week for 8 weeks. It\'s yours now.')).toBeOnTheScreen();
    await press('Done');
    expect(buildCheckInWeek(db, { today: '2026-12-07', profile: { ...SAM, startDate: start } })?.ifThen.graduated).toEqual([]);
  });
});

describe('removing a plan (the plan menu)', () => {
  beforeEach(gym);
  const SHAKE = "After my gym session, I'll have a shake";
  const menuOf = (plan: string) => screen.getByRole('button', { name: `Plan options for "${plan}"` });
  const plannedAtWeek3 = () =>
    pastCheckIn(3, { ifThenEvents: [{ week: 3, type: 'checkIn' }, { week: 3, type: 'tryIt', area: 'protein', cue: 'my gym session', action: 'have a shake' }] });
  const removeVia = async (plan: string) => {
    await fireEvent.press(menuOf(plan));
    await press('Remove plan');
    expect(screen.getByText(`Remove "${plan}"? Nokaru won't ask about it again.`)).toBeOnTheScreen();
    await press('Remove');
  };

  it('a pending plan has a menu (48 dp, labelled); Remove asks first, then records a remove event and the plan is gone', async () => {
    seedWeeks({ kgPerWeek: 0.5 });
    plannedAtWeek3();
    await openSheet();
    const menu = menuOf(SHAKE);
    const style = StyleSheet.flatten(menu.props.style);
    expect(style.minHeight).toBeGreaterThanOrEqual(48);
    expect(style.minWidth).toBeGreaterThanOrEqual(48);
    await fireEvent.press(menu);
    await press('Remove plan');
    expect(screen.getByText(`Remove "${SHAKE}"? Nokaru won't ask about it again.`)).toBeOnTheScreen();
    // Nothing is written before the confirm
    expect(thisWeek()).toBeUndefined();
    await press('Remove');
    expect(await screen.findByText(checkinCopy['ifthen.removed'])).toBeOnTheScreen();
    // Gone now: no stick question, no menu
    expect(screen.queryByText(`Did "${SHAKE}" stick?`)).toBeNull();
    expect(screen.queryByRole('button', { name: `Plan options for "${SHAKE}"` })).toBeNull();
    // Through the check-in write path: the row (not completed: an unanswered week) and one op
    expect(thisWeek()?.ifThenEvents).toEqual([{ week: 4, type: 'checkIn' }, { week: 4, type: 'remove', id: 1, area: 'protein', kind: 'plan' }]);
    expect(thisWeek()?.completedAt).toBeNull();
    expect(weekOps()).toHaveLength(1);
  });

  it('Keep it closes the confirm and records nothing', async () => {
    seedWeeks({ kgPerWeek: 0.5 });
    plannedAtWeek3();
    await openSheet();
    await fireEvent.press(menuOf(SHAKE));
    await press('Remove plan');
    await press('Keep it');
    expect(screen.queryByText(`Remove "${SHAKE}"? Nokaru won't ask about it again.`)).toBeNull();
    expect(screen.getByText(`Did "${SHAKE}" stick?`)).toBeOnTheScreen();
    expect(thisWeek()).toBeUndefined();
  });

  it('a removed plan stays gone after a reload, and its stick question never shows next week', async () => {
    seedWeeks({ kgPerWeek: 0.5 });
    plannedAtWeek3();
    await openSheet();
    await removeVia(SHAKE);
    expect(await screen.findByText(checkinCopy['ifthen.removed'])).toBeOnTheScreen();
    // Reload: close the sheet, forget the memoised week, open it again from the banner
    await press('Later');
    await screen.findByTestId('today');
    resetCheckInWeekCache();
    await fireEvent.press(await screen.findByTestId('checkin-banner'));
    await screen.findByTestId('checkin-sheet');
    expect(screen.queryByText(`Did "${SHAKE}" stick?`)).toBeNull();
    expect(screen.queryByRole('button', { name: `Plan options for "${SHAKE}"` })).toBeNull();
    await press('Done');
    // Week 5 (the 2nd ask) and week 6 (when it would drop): never asked, never listed
    for (const today of ['2026-12-07', '2026-12-14']) {
      const next = buildCheckInWeek(db, { today, profile: SAM });
      expect(next?.ifThen.askDidItStick).toEqual([]);
      expect(next?.ifThen.plans).toEqual([expect.objectContaining({ id: 1, status: 'removed' })]);
    }
  });

  it('an active plan is listed under "Your plans" with a menu, and can be removed', async () => {
    seedWeeks({ kgPerWeek: 0.5 });
    pastCheckIn(2, { ifThenEvents: [{ week: 2, type: 'checkIn' }, { week: 2, type: 'tryIt', area: 'logging', cue: 'I sit down to eat', action: "type what's on the plate" }] });
    pastCheckIn(3, { ifThenEvents: [{ week: 3, type: 'checkIn' }, { week: 3, type: 'stuckYes', id: 1 }] });
    await openSheet();
    const plan = "After I sit down to eat, I'll type what's on the plate";
    expect(screen.getByText(checkinCopy['ifthen.plans'])).toBeOnTheScreen();
    expect(screen.getByText(plan)).toBeOnTheScreen();
    await removeVia(plan);
    expect(await screen.findByText(checkinCopy['ifthen.removed'])).toBeOnTheScreen();
    expect(screen.queryByText(plan)).toBeNull();
    expect(screen.queryByText(checkinCopy['ifthen.plans'])).toBeNull();
    expect(thisWeek()?.ifThenEvents).toEqual([{ week: 4, type: 'checkIn' }, { week: 4, type: 'remove', id: 1, area: 'logging', kind: 'plan' }]);
  });

  it('a plan added this week can be removed: "Added." gives way to "Removed."', async () => {
    seedWeeks({ kgPerWeek: 0.5 });
    await openSheet();
    await press('Try it');
    expect(await screen.findByText(checkinCopy['ifthen.added'])).toBeOnTheScreen();
    await removeVia(SHAKE);
    expect(await screen.findByText(checkinCopy['ifthen.removed'])).toBeOnTheScreen();
    expect(screen.queryByText(checkinCopy['ifthen.added'])).toBeNull();
    expect(screen.queryByText(SHAKE)).toBeNull();
    expect(thisWeek()?.ifThenEvents).toEqual([
      { week: 4, type: 'checkIn' },
      { week: 4, type: 'tryIt', area: 'protein', kind: 'plan', cue: 'my gym session', action: 'have a shake' },
      { week: 4, type: 'remove', id: 1, area: 'protein', kind: 'plan' },
    ]);
    await press('Done');
    expect(buildCheckInWeek(db, { today: '2026-12-07', profile: SAM })?.ifThen.askDidItStick).toEqual([]);
  });

  it('removing one of 3 plans frees a slot: ifthen.full no longer shows', async () => {
    seedWeeks({ kgPerWeek: 0.5 });
    pastCheckIn(3, {
      ifThenEvents: [
        { week: 3, type: 'checkIn' },
        { week: 3, type: 'tryIt', area: 'protein', cue: 'my gym session', action: 'have a shake' },
        { week: 3, type: 'tryIt', area: 'logging', cue: 'I sit down to eat', action: "type what's on the plate" },
        { week: 3, type: 'tryIt', area: 'steps', cue: 'lunch', action: 'walk for 10 minutes' },
      ],
    });
    await openSheet();
    expect(screen.getByText(checkinCopy['ifthen.full'])).toBeOnTheScreen();
    await removeVia("After lunch, I'll walk for 10 minutes");
    expect(await screen.findByText(checkinCopy['ifthen.removed'])).toBeOnTheScreen();
    expect(screen.queryByText(checkinCopy['ifthen.full'])).toBeNull();
    await press('Done');
    expect(buildCheckInWeek(db, { today: '2026-12-07', profile: SAM })?.ifThen.canSuggest).toBe(true);
  });

  it('the menu and confirm keep 48 dp buttons and wrap at fontScale 2, with no red', async () => {
    seedWeeks({ kgPerWeek: 0.5 });
    plannedAtWeek3();
    setDims({ width: 360, fontScale: 2 });
    await openSheet();
    await fireEvent.press(menuOf(SHAKE));
    await press('Remove plan');
    const card = screen.getByTestId('card-ifthen');
    for (const b of within(card).getAllByRole('button')) {
      expect(StyleSheet.flatten(b.props.style)?.minHeight ?? 0).toBeGreaterThanOrEqual(48);
    }
    for (const t of within(card).getAllByText(/./)) expect(t.props.numberOfLines).toBeUndefined();
    expect(colours(screen.toJSON()).filter(isRed)).toEqual([]);
    for (const w of AVOID) expect(checkinCopy['ifthen.remove.confirm']).not.toMatch(w);
  });
});

describe('the gym-session cue needs a gym (QA)', () => {
  const GYM_CUE = /my gym session/;
  const shownTexts = () => screen.getAllByText(/./).map((t) => String(t.props.children));
  const seesGymCue = async () => {
    // The first suggestion and every one Another cycles through
    const seen: string[] = [...shownTexts()];
    for (let i = 0; i < 6 && screen.queryByRole('button', { name: 'Another' }); i++) {
      await press('Another');
      seen.push(...shownTexts());
    }
    return seen.some((t) => GYM_CUE.test(t));
  };

  it('no strength session ever logged and no gym saved: never offered, and no first suggestion outside the gap', async () => {
    seedWeeks({ kgPerWeek: 0.5 }); // protein is the only gap, the gym cue's area
    await openSheet();
    // Not the gym cue, and not another area's plan in its place (logging isn't a gap here)
    expect(screen.queryByRole('button', { name: 'Try it' })).toBeNull();
    expect(screen.queryByText(checkinCopy['ifthen.title'])).toBeNull();
    expect(screen.queryByText(/^After .*, I'll .*\.$/)).toBeNull();
    expect(await seesGymCue()).toBe(false);
  });

  it('a bonus walk alone is not a gym plan: still not offered', async () => {
    seedWeeks({ kgPerWeek: 0.5 });
    session(day(10), false, 30);
    await openSheet();
    expect(screen.queryByRole('button', { name: 'Try it' })).toBeNull();
    expect(await seesGymCue()).toBe(false);
  });

  it('protein and logging gaps with no gym: the first suggestion is the logging gap, and Another never brings the gym cue', async () => {
    seedWeeks({ kgPerWeek: 0.5, logged: 4 }); // under 5 logged days: the logging gap too
    await openSheet();
    expect(screen.getByText(checkinCopy['ifthen.example.logging'])).toBeOnTheScreen();
    expect(await seesGymCue()).toBe(false);
  });

  it('a strength session logged (any week): offered', async () => {
    seedWeeks({ kgPerWeek: 0.5 });
    session(day(3), true, 0);
    await openSheet();
    expect(screen.getByText("After my gym session, I'll have a shake.")).toBeOnTheScreen();
  });

  it('a gym saved: offered', async () => {
    seedWeeks({ kgPerWeek: 0.5 });
    gym();
    await openSheet();
    expect(screen.getByText("After my gym session, I'll have a shake.")).toBeOnTheScreen();
  });
});

describe('completing, layout and copy', () => {
  it('completing works offline: the check-in row is queued and the banner goes', async () => {
    seedWeeks({ kgPerWeek: 0.5 });
    useNetwork.setState({ online: false });
    await renderRouter(routes, { initialUrl: '/' });
    await fireEvent.press(await screen.findByTestId('checkin-banner'));
    await screen.findByTestId('checkin-sheet');
    await press('Done');
    expect(await screen.findByTestId('today')).toBeOnTheScreen();
    await waitFor(() => expect(screen.queryByTestId('checkin-banner')).toBeNull());
    expect(thisWeek()?.completedAt).toBe(new Date(clockMs).toISOString());
    expect(thisWeek()?.ifThenEvents).toEqual([{ week: 4, type: 'checkIn' }]);
    const ops = weekOps();
    expect(ops).toHaveLength(1);
    expect(ops[0]).toMatchObject({ op: 'create' });
    expect(calls.filter((c) => /check-ins/.test(c.path))).toEqual([]);
  });

  it('Later closes the sheet and records nothing', async () => {
    seedWeeks({ kgPerWeek: 0.5 });
    await openSheet();
    await press('Later');
    expect(await screen.findByTestId('today')).toBeOnTheScreen();
    expect(thisWeek()).toBeUndefined();
  });

  it('the banner and the sheet share one computation per data change', async () => {
    seedWeeks({ kgPerWeek: 0.5 });
    const spy = jest.spyOn(inputsModule, 'assembleInputs');
    await renderRouter(routes, { initialUrl: '/' });
    await fireEvent.press(await screen.findByTestId('checkin-banner'));
    await screen.findByTestId('checkin-sheet');
    expect(spy).toHaveBeenCalledTimes(1);
    await act(async () => {
      meal(day(26), 400);
    });
    await waitFor(() => expect(spy).toHaveBeenCalledTimes(2));
    // Settled: nothing else recomputes it
    for (let i = 0; i < 5; i++) await act(async () => Promise.resolve());
    expect(spy).toHaveBeenCalledTimes(2);
  });

  it('cover: a full-height sheet at 360 dp; fontScale 2 without clipping', async () => {
    seedWeeks({ kgPerWeek: 1.7 });
    setDims({ width: 360, fontScale: 2 });
    const sheet = await openSheet();
    const style = StyleSheet.flatten(sheet.props.style);
    expect(style.flex).toBe(1);
    expect(style.borderTopLeftRadius).toBe(24);
    expect(screen.getByTestId('checkin-scroll').type).toBe('RCTScrollView');
    expect(screen.queryByTestId('checkin-pane')).toBeNull();
    for (const t of within(sheet).getAllByText(/./)) {
      expect(t.props.numberOfLines).toBeUndefined();
      expect(StyleSheet.flatten(t.props.style)?.height).toBeUndefined();
    }
    for (const b of within(sheet).getAllByRole('button')) {
      expect(StyleSheet.flatten(b.props.style)?.minHeight ?? 0).toBeGreaterThanOrEqual(48);
    }
  });

  it('752: the right pane per CheckInSheet-inner, two columns', async () => {
    seedWeeks({ kgPerWeek: 0.1 });
    gym();
    setDims({ width: 752, fontScale: 1 });
    await openSheet();
    expect(screen.getByTestId('checkin-pane')).toBeOnTheScreen();
    const left = within(screen.getByTestId('checkin-col-left'));
    const right = within(screen.getByTestId('checkin-col-right'));
    expect(left.getByTestId('card-hero')).toBeOnTheScreen();
    expect(left.getByTestId('card-ifthen')).toBeOnTheScreen();
    expect(right.getByTestId('card-stats')).toBeOnTheScreen();
    expect(right.getByTestId('card-offer')).toBeOnTheScreen();
    await act(async () => setDims({ width: 752, fontScale: 2 }));
    for (const t of screen.getAllByText(/./)) expect(t.props.numberOfLines).toBeUndefined();
  });

  it('copy avoids the deck\'s "avoid" words', async () => {
    for (const text of Object.values(checkinCopy)) for (const w of AVOID) expect(text).not.toMatch(w);
    seedWeeks({ kgPerWeek: 0.1 });
    await openSheet();
    const all = screen.getAllByText(/./).map((t) => String(t.props.children));
    for (const text of all) for (const w of AVOID) expect(text).not.toMatch(w);
  });

  it('with the flag off /checkin goes back to Today', async () => {
    mockFlags.ui = false;
    await renderRouter(routes, { initialUrl: '/checkin' });
    expect(await screen.findByTestId('today')).toBeOnTheScreen();
    expect(screen.queryByTestId('checkin-sheet')).toBeNull();
  });
});

describe('review fixes', () => {
  it('a floor-clamped Accept still shows offer.accepted.kcal when the new target leaves no option', async () => {
    useProfile.setState({ profile: { ...SAM, calorieTarget: 1450 } });
    seedWeeks({ kgPerWeek: 0.1 });
    await openSheet();
    await press('Accept');
    expect(await screen.findByText('Target is now 1,350 kcal. Nokaru checks again in 4 weeks.')).toBeOnTheScreen();
    // At the floor the live decision has no option left: the answer still shows, from the row
    expect(buildCheckInWeek(db, { today: MONDAY, profile: useProfile.getState().profile })?.decision.noOfferReason).toBe('noOptionLeft');
    expect(screen.getByTestId('card-offer')).toBeOnTheScreen();
  });

  it('the change goes onto a fresh profile: a newer server value survives the Accept PUT', async () => {
    serverProfile = { ...SAM, goalWeightKg: 64, updatedAt: '2026-11-29T09:00:00.000Z' };
    seedWeeks({ kgPerWeek: 0.1 });
    await openSheet();
    await press('Accept');
    expect(await screen.findByText('Target is now 1,410 kcal. Nokaru checks again in 4 weeks.')).toBeOnTheScreen();
    expect(meGets()).toHaveLength(1);
    const data = (profilePuts()[0].body as { data: Record<string, unknown> }).data;
    expect(data).toMatchObject({ goalWeightKg: 64, calorieTarget: 1410 });
    expect(useProfile.getState().profile?.goalWeightKg).toBe(64);
  });

  it('a non-empty favoriteRecipes round-trips through the PUT', async () => {
    serverProfile = { ...SAM, favoriteRecipes: ['rec1', 'rec2'] };
    seedWeeks({ kgPerWeek: 0.1 });
    await openSheet();
    await press('Accept');
    await screen.findByText('Target is now 1,410 kcal. Nokaru checks again in 4 weeks.');
    expect((profilePuts()[0].body as { data: Record<string, unknown> }).data.favoriteRecipes).toEqual(['rec1', 'rec2']);
    expect(useProfile.getState().profile?.favoriteRecipes).toEqual(['rec1', 'rec2']);
  });

  it('a failed GET /api/me keeps the change pending: no PUT, nothing recorded', async () => {
    meHandler = () => json(500, { error: { status: 500 } });
    seedWeeks({ kgPerWeek: 0.1 });
    await openSheet();
    await press('Accept');
    expect(await screen.findByText(checkinCopy['checkin.savePending'])).toBeOnTheScreen();
    expect(profilePuts()).toHaveLength(0);
    expect(thisWeek()).toBeUndefined();
    expect(weekOps()).toEqual([]);
  });

  it('a double tap saves once, and Done and Later wait while the save is in flight', async () => {
    let release: (r: Response) => void = () => undefined;
    meHandler = () => new Promise<Response>((r) => (release = r));
    seedWeeks({ kgPerWeek: 0.1 });
    await openSheet();
    const accept = screen.getByRole('button', { name: 'Accept' });
    await fireEvent.press(accept);
    await fireEvent.press(accept);
    expect(meGets()).toHaveLength(1);
    expect(screen.getByRole('button', { name: 'Done' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Later' })).toBeDisabled();
    await act(async () => release(me()));
    expect(await screen.findByText('Target is now 1,410 kcal. Nokaru checks again in 4 weeks.')).toBeOnTheScreen();
    expect(profilePuts()).toHaveLength(1);
    expect(screen.getByRole('button', { name: 'Done' })).toBeEnabled();
  });

  it('an answered but never completed week has its checkIn event in the history', async () => {
    seedWeeks({ kgPerWeek: 0.1 });
    await openSheet();
    await press('No thanks');
    await screen.findByText(checkinCopy['offer.declined']);
    expect(thisWeek()?.completedAt).toBeNull();
    expect(thisWeek()?.ifThenEvents).toEqual([{ week: 4, type: 'checkIn' }]);
  });

  it('Another never offers steps without a steps source, nor workouts without a plan', async () => {
    seedWeeks({ kgPerWeek: 0.5 });
    gym();
    await openSheet();
    const seen = new Set<string>();
    for (let i = 0; i < 6; i++) {
      seen.add(String(screen.getByText(/^After .*, I'll .*\.$/).props.children));
      await press('Another');
    }
    expect([...seen].sort()).toEqual([checkinCopy['ifthen.example.logging'], checkinCopy['ifthen.example.protein']].sort());
  });
});

describe('sleep (P7 PR 2): worked out on the device, never stored or sent', () => {
  const review = () => reviewWeekDates(SAM.startDate, MONDAY);
  /** A night on each of the review week's first `count` dates, 7 h 05 m asleep from 23:00 UTC. */
  function nights(count: number, staged = true) {
    review()
      .slice(0, count)
      .forEach((d, i) => {
        const start = new Date(Date.parse(`${d}T00:00:00Z`) - 3_600_000).toISOString();
        db.insert(sleepNights)
          .values({ clientId: `s${i}`, documentId: `sn${i}`, updatedAt: NOW_ISO, deletedAt: null, localDate: d, minutesAsleep: 425, minutesInBed: 450, sleepStart: start, staged, source: 'health_connect', timeZone: 'UTC' })
          .run();
      });
  }
  beforeEach(() => useAppConfig.setState({ sleepNights: true }));
  // In act: the screen is still mounted until the file's cleanup runs after this
  afterEach(() => act(() => resetAppConfig()));

  it('on the cover: once, after the stats, with the line and one spoken label for the week', async () => {
    seedWeeks({ kgPerWeek: 0.5 });
    nights(5);
    await openSheet();
    expect(screen.getAllByTestId('card-sleep')).toHaveLength(1);
    expect(at('card-sleep')).toBeGreaterThan(at('card-stats'));
    expect(screen.getByTestId('checkin-sleep-line')).toHaveTextContent('This week: avg 7 h 05 m asleep · 5 of 7 nights recorded · bedtime within ±45 min on 5 nights');
    expect(screen.getByTestId('checkin-sleep-spark').props.accessibilityLabel).toMatch(/^Sleep each night this week: \w{3} 7 h 05 m, .*not recorded$/);
  });

  it('unfolded: once, in the right column', async () => {
    seedWeeks({ kgPerWeek: 0.5 });
    nights(5);
    setDims({ width: 752, fontScale: 1 });
    await openSheet();
    expect(screen.getAllByTestId('card-sleep')).toHaveLength(1);
    expect(within(screen.getByTestId('checkin-col-right')).getByTestId('card-sleep')).toBeOnTheScreen();
  });

  it('"in bed" when a night was unstaged; the info note names where it came from', async () => {
    seedWeeks({ kgPerWeek: 0.5 });
    nights(4, false);
    await openSheet();
    expect(screen.getByTestId('checkin-sleep-line')).toHaveTextContent(/avg 7 h 05 m in bed · 4 of 7/);
    await fireEvent.press(screen.getByTestId('checkin-sleep-about'));
    expect(screen.getByTestId('checkin-sleep-info')).toHaveTextContent(/your watch via Health Connect.*Many adults aim for 7 hours or more/);
    // PM-approved line for the bedtime (review-share-sleep-media.md §3)
    expect(screen.getByTestId('checkin-sleep-info')).toHaveTextContent(/Many people find a regular bedtime helps them feel rested\. Needs vary\.$/);
  });

  it('hidden with fewer than 4 nights, or without the server flag', async () => {
    seedWeeks({ kgPerWeek: 0.5 });
    nights(3);
    await openSheet();
    expect(screen.queryByTestId('card-sleep')).toBeNull();
  });

  it('hidden on a server without sleepNights', async () => {
    useAppConfig.setState({ sleepNights: false });
    seedWeeks({ kgPerWeek: 0.5 });
    nights(7);
    await openSheet();
    expect(screen.queryByTestId('card-sleep')).toBeNull();
  });

  it('the check-in that is saved and sent never carries sleep (Security on P7)', async () => {
    seedWeeks({ kgPerWeek: 0.5 });
    nights(7);
    await openSheet();
    expect(screen.getByTestId('card-sleep')).toBeOnTheScreen();
    await press('Done');
    const row = thisWeek();
    expect(row?.completedAt).not.toBeNull();
    expect(JSON.stringify(row?.stats ?? {})).not.toMatch(/sleep/i);
    expect(weekOps().length).toBeGreaterThan(0);
    for (const o of weekOps()) expect(JSON.stringify(o.payload)).not.toMatch(/sleep|asleep|bedtime/i);
  });

  describe('bedtime (review-share-sleep-media.md §3): the usual one, and one the user sets, on this phone', () => {
    beforeEach(() => clearBedtime());
    afterEach(() => clearBedtime());

    it('the usual bedtime line; no aim until one is set', async () => {
      seedWeeks({ kgPerWeek: 0.5 });
      nights(5);
      await openSheet();
      expect(screen.getByTestId('checkin-sleep-usual')).toHaveTextContent('Usual bedtime this week: around 11:00 PM');
      expect(screen.queryByTestId('checkin-sleep-aimed')).toBeNull();
      expect(screen.getByRole('button', { name: 'Set a bedtime' })).toBeOnTheScreen();
      expect(screen.queryByRole('button', { name: 'Remove bedtime' })).toBeNull();
    });

    it('Set a bedtime: the nights near it, kept on this phone; Change and Remove', async () => {
      seedWeeks({ kgPerWeek: 0.5 });
      nights(5);
      await openSheet();
      await fireEvent.press(screen.getByRole('button', { name: 'Set a bedtime' }));
      expect(within(screen.getByTestId('reminder-time-sheet')).getByRole('header', { name: 'Bedtime you’re aiming for' })).toBeOnTheScreen();
      await fireEvent.press(screen.getByRole('radio', { name: '11:15 PM' }));
      expect(screen.getByTestId('checkin-sleep-aimed')).toHaveTextContent('You aimed for 11:15 PM · within 30 min on 5 nights');
      expect(readBedtime()).toBe('23:15');
      await fireEvent.press(screen.getByRole('button', { name: 'Change bedtime' }));
      await fireEvent.press(screen.getByRole('radio', { name: '1:00 AM' }));
      // No night near it: the aim alone, never "0 nights"
      expect(screen.getByTestId('checkin-sleep-aimed')).toHaveTextContent(/^You aimed for 1:00 AM$/);
      await fireEvent.press(screen.getByRole('button', { name: 'Remove bedtime' }));
      expect(screen.queryByTestId('checkin-sleep-aimed')).toBeNull();
      expect(readBedtime()).toBeNull();
    });

    it('one night near it reads "1 night"; the aim set earlier shows on opening', async () => {
      seedWeeks({ kgPerWeek: 0.5 });
      nights(4);
      // Each night's start is 23:00 UTC: move one to 21:00 so only it is near 21:00
      db.update(sleepNights).set({ sleepStart: '2026-01-01T21:00:00.000Z' }).where(eq(sleepNights.clientId, 's0')).run();
      saveBedtime('21:00');
      await openSheet();
      expect(screen.getByTestId('checkin-sleep-aimed')).toHaveTextContent('You aimed for 9:00 PM · within 30 min on 1 night');
    });

    it('Set, Change and Remove bedtime are each 48 dp or taller', async () => {
      seedWeeks({ kgPerWeek: 0.5 });
      nights(4);
      await openSheet();
      const tall = (name: string) => expect(StyleSheet.flatten(screen.getByRole('button', { name }).props.style)?.minHeight ?? 0).toBeGreaterThanOrEqual(48);
      tall('Set a bedtime');
      await fireEvent.press(screen.getByRole('button', { name: 'Set a bedtime' }));
      await fireEvent.press(screen.getByRole('radio', { name: '11:15 PM' }));
      tall('Change bedtime');
      tall('Remove bedtime');
    });

    it('the aim is never sent with the check-in', async () => {
      seedWeeks({ kgPerWeek: 0.5 });
      nights(7);
      saveBedtime('23:00');
      await openSheet();
      await press('Done');
      // No sleep or bedtime key, and no value that is the aim itself. A whole-value match, since
      // timestamps like completedAt can contain "23:00" (e.g. in Pacific/Auckland)
      const keys: string[] = [];
      const values: unknown[] = [];
      const walk = (v: unknown) => {
        if (v && typeof v === 'object') {
          for (const [k, x] of Object.entries(v)) {
            keys.push(k);
            walk(x);
          }
        } else values.push(v);
      };
      for (const o of weekOps()) walk(o.payload);
      expect(keys.length).toBeGreaterThan(0);
      for (const k of keys) expect(k).not.toMatch(/sleep|bedtime/i);
      expect(values).not.toContain('23:00');
      // Nor the aim in another form: in a string that isn't a timestamp ("23:00:00", "bed 23:00"),
      // or as minutes (1380 after midnight, 300 after 18:00, as sleepWeek counts them)
      const ISO = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?Z$/;
      for (const v of values) if (typeof v === 'string' && !ISO.test(v)) expect(v).not.toContain('23:00');
      expect(values).not.toContain(1380);
      expect(values).not.toContain(300);
    });
  });

  it('copy: plain numbers, no score, colour, target or "debt" (Brief 2 §7)', () => {
    const sleepCopy = Object.entries(checkinCopy).filter(([k]) => k.startsWith('checkin.sleep.')).map(([, v]) => v.toLowerCase());
    expect(sleepCopy.length).toBeGreaterThan(0);
    for (const v of sleepCopy) expect(v).not.toMatch(/score|debt|deprivation|insomnia|apnea|disorder|good|bad|poor|great|\bred\b|green|goal|target/);
    // The 7-hour line appears once, as information
    expect(sleepCopy.filter((v) => v.includes('7 hours'))).toHaveLength(1);
  });
});

describe('body (P10): the 4-week waist line, worked out on the device, never stored or sent', () => {
  const review = () => reviewWeekDates(SAM.startDate, MONDAY);
  const minus = (d: string, n: number) => new Date(Date.parse(`${d}T00:00:00Z`) - n * 86_400_000).toISOString().slice(0, 10);
  function waist(localDate: string, waistCm: number, i: number) {
    db.insert(bodyMeasurements).values({ clientId: `b${i}`, documentId: `bm${i}`, updatedAt: NOW_ISO, deletedAt: null, localDate, measuredAt: `${localDate}T14:00:00.000Z`, waistCm }).run();
  }
  /** A waist in the review week and one 28 days before it. */
  function change(before: number, after: number) {
    const last = review()[6];
    waist(minus(last, 28), before, 1);
    waist(last, after, 2);
  }
  beforeEach(() => useAppConfig.setState({ bodyMeasurements: true }));
  // In act: the screen is still mounted until the file's cleanup runs after this
  afterEach(() => act(() => resetAppConfig()));

  it('on the cover: once, for a change of 2 cm or more, in the user unit', async () => {
    seedWeeks({ kgPerWeek: 0.5 });
    change(99, 96.5);
    await openSheet();
    expect(screen.getAllByTestId('card-body')).toHaveLength(1);
    const inches = SAM.units === 'imperial';
    expect(screen.getByTestId('checkin-body-line')).toHaveTextContent(inches ? 'Waist: 38.0 in, down 1.0 in over 4 weeks' : 'Waist: 96.5 cm, down 2.5 cm over 4 weeks');
  });

  it('unfolded: once, in the right column; up is said plainly too', async () => {
    seedWeeks({ kgPerWeek: 0.5 });
    change(94, 96.5);
    setDims({ width: 752, fontScale: 1 });
    await openSheet();
    expect(within(screen.getByTestId('checkin-col-right')).getAllByTestId('card-body')).toHaveLength(1);
    expect(screen.getByTestId('checkin-body-line')).toHaveTextContent('Waist: 38.0 in, up 1.0 in over 4 weeks');
  });

  it('under 2 cm, or without the server flag: no line', async () => {
    seedWeeks({ kgPerWeek: 0.5 });
    change(98, 96.5);
    await openSheet();
    expect(screen.queryByTestId('card-body')).toBeNull();
  });

  it('hidden on a server without bodyMeasurements', async () => {
    useAppConfig.setState({ bodyMeasurements: false });
    seedWeeks({ kgPerWeek: 0.5 });
    change(99, 96.5);
    await openSheet();
    expect(screen.queryByTestId('card-body')).toBeNull();
  });

  it('the check-in that is saved and sent never carries a body measurement (Security S8)', async () => {
    seedWeeks({ kgPerWeek: 0.5 });
    change(99, 96.5);
    await openSheet();
    expect(screen.getByTestId('card-body')).toBeOnTheScreen();
    await press('Done');
    expect(thisWeek()?.completedAt).not.toBeNull();
    expect(JSON.stringify(thisWeek()?.stats ?? {})).not.toMatch(/waist|hips|chest|thigh|arm[A-Z]|body/i);
    expect(weekOps().length).toBeGreaterThan(0);
    for (const o of weekOps()) expect(JSON.stringify(o.payload)).not.toMatch(/waist|hipsCm|chestCm|armCm|thighCm|96\.5/i);
  });

  it('copy: neutral both ways, no target or verdict', () => {
    const lines = Object.entries(checkinCopy).filter(([k]) => k.startsWith('checkin.body.')).map(([, v]) => v.toLowerCase());
    expect(lines).toHaveLength(2);
    for (const v of lines) expect(v).not.toMatch(/great|good|bad|target|goal|keep it up|well done|should/);
  });
});

describe('day tags (P15, day-tags.md §3)', () => {
  afterEach(() => clearPeriodDays());

  it('a slow week with Period tagged in the window’s last 7 days: no offer, one line under the hero; Period stays off the outbox', async () => {
    seedWeeks({ kgPerWeek: 0.1 });
    setPeriod(day(26), true);
    await openSheet();
    expect(screen.queryByTestId('card-offer')).toBeNull();
    expect(screen.getByTestId('checkin-tag-hold')).toHaveTextContent(/^You tagged Period on Nov 27\. Weight often runs a little higher around a period, so Nokaru isn’t suggesting a change this week\.$/);
    const order = ['card-hero', 'card-tag-hold', 'card-stats'].map(at);
    expect([...order].sort((a, b) => a - b)).toEqual(order);
    expect(weekOps().some((o) => JSON.stringify(o).includes('period'))).toBe(false);
    expect(db.select().from(outbox).all().filter((o) => o.entity === 'day_tags')).toEqual([]);
  });

  it('creatine 3 weeks back holds too; "How this works" opens in place', async () => {
    seedWeeks({ kgPerWeek: 0.1 });
    await setDayTag(db, day(8), 'creatine', true);
    await openSheet();
    expect(screen.queryByTestId('card-offer')).toBeNull();
    expect(screen.getByTestId('checkin-tag-hold')).toHaveTextContent(/^You tagged Creatine started on Nov 9\./);
    await fireEvent.press(screen.getByTestId('checkin-tag-how'));
    expect(screen.getByText('Day tags and your check-in')).toBeOnTheScreen();
  });

  it('a tag that isn’t a water shift, or Period before the last 7 days, leaves the slow offer as it was', async () => {
    seedWeeks({ kgPerWeek: 0.1 });
    await setDayTag(db, day(27), 'lateMeal', true);
    setPeriod(day(21), true);
    await openSheet();
    expect(screen.getByTestId('card-offer')).toBeOnTheScreen();
    expect(screen.queryByTestId('card-tag-hold')).toBeNull();
  });

  it('an on-track week says on track, never the tag line', async () => {
    seedWeeks({ kgPerWeek: 0.5 });
    setPeriod(day(27), true);
    await openSheet();
    expect(buildCheckInWeek(db, { today: MONDAY, profile: SAM })?.decision.noOfferReason).toBe('onTrack');
    expect(screen.queryByTestId('card-tag-hold')).toBeNull();
  });
});

