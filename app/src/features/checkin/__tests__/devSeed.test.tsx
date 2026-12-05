/**
 * K5 device step: Developer options › "Seed sample weeks" writes the vectors' fictional sample
 * user on this device only (no outbox op, no request, the profile only in the local cache), and
 * can't exist in a release build (__DEV__ false: no row, and the functions refuse).
 */
import { render, screen } from '@testing-library/react-native';
import type { Profile } from '@nokaru/shared';
import Storage from 'expo-sqlite/kv-store';

import { setClock } from '@/data/clock';
import type { Db } from '@/data/db';
import { createMemoryDb } from '@/data/db.memory';
import { DbProvider } from '@/data/DbProvider';
import { listOps } from '@/data/outbox';
import { mealEntries, weightEntries } from '@/data/schema';
import { finishCheckIn, recordIfThen, recordOffer, recordRemove } from '@/features/checkin/complete';
import { DevSeedRows } from '@/features/checkin/DevSeedRows';
import { DEV_SAMPLE_KEY, hasSampleWeeks, removeSampleWeeks, seedSampleWeeks } from '@/features/checkin/devSeed';
import { buildCheckInWeek, checkInStepsSource } from '@/features/checkin/model';
import { applyStepsAtCheckIn, canTryAutoSteps, clearStepsAutoMarks, markAutoSteps, STEPS_AUTO_KEY } from '@/features/checkin/stepsTarget';
import { saveDaySteps } from '@/features/health/data';
import { DEV_STEPS_KEY, sampleStepsHere } from '@/features/health/devSample';
import { dailySteps } from '@/features/health/schema';
import { checkIns } from '@/features/checkin/schema';
import { queueProfileChange } from '@/features/checkin/profileSync';
import { useNetwork } from '@/state/network';
import { useProfile } from '@/state/profile';
import { clearProfilePatch, queueProfilePatch, useProfilePatch } from '@/state/profilePatch';
import { useSession } from '@/state/session';
import { ThemeProvider } from '@/theme/ThemeProvider';

const OWN: Profile = {
  documentId: 'prof1',
  updatedAt: '2026-11-29T12:00:00.000Z',
  heightCm: 170,
  birthDate: '1985-06-01',
  formulaBasis: 'female',
  activityLevel: 'light',
  startWeightKg: 80,
  goalWeightKg: 70,
  startDate: '2026-11-29',
  calorieTarget: null,
  proteinTargetG: null,
  stepsTarget: null,
  units: 'metric',
  timezone: 'UTC',
  theme: 'dark',
  favoriteRecipes: [],
};

let db: Db;
const fetchMock = jest.fn(() => new Promise<Response>(() => undefined));
const realFetch = globalThis.fetch;
const dev = globalThis as unknown as { __DEV__: boolean };

beforeEach(() => {
  db = createMemoryDb();
  Storage.removeItemSync(DEV_SAMPLE_KEY);
  Storage.removeItemSync(DEV_STEPS_KEY);
  clearProfilePatch();
  useSession.setState({ role: 'Member', expired: false });
  useProfile.setState({ profile: OWN });
  useNetwork.setState({ online: true });
  setClock(() => Date.parse('2026-11-30T12:00:00.000Z'));
  fetchMock.mockClear();
  globalThis.fetch = fetchMock as unknown as typeof fetch;
});
afterEach(() => {
  dev.__DEV__ = true;
  setClock(null);
  globalThis.fetch = realFetch;
});

describe('Seed sample weeks (dev builds)', () => {
  it('writes four weeks locally with no op and no request: this Monday is a week-4 check-in with an offer', () => {
    seedSampleWeeks(db, '2026-11-30');
    expect(hasSampleWeeks()).toBe(true);
    expect(listOps(db)).toEqual([]);
    expect(fetchMock).not.toHaveBeenCalled();
    expect(db.select().from(weightEntries).all()).toHaveLength(28);
    const p = useProfile.getState().profile!;
    expect(p).toMatchObject({ startDate: '2026-11-02', formulaBasis: 'average', startWeightKg: 72, goalWeightKg: 68, heightCm: 191, calorieTarget: 1500 });
    // The owner's own settings stay
    expect(p).toMatchObject({ units: 'metric', timezone: 'UTC', theme: 'dark' });

    const week = buildCheckInWeek(db, { today: '2026-11-30', profile: p });
    expect(week?.weekNo).toBe(4);
    expect(week?.decision.offer?.key).toBe('offer.slow');
    expect(week?.inputs.stats).toMatchObject({ proteinDays: { reached: 3, of: 5 }, strength: 1, bonus: 1, loggedDays: 6 });
  });

  it('while the sample is here an Accept is queued (pending) but never sent; Remove discards it', async () => {
    seedSampleWeeks(db, '2026-11-30');
    const answer = { weekOf: '2026-11-30', card: 'offer' as const, base: {}, answer: { adjustmentResponse: 'accepted' } };
    await expect(queueProfileChange(db, { calorieTarget: 1350 }, answer)).resolves.toBe('pending');
    expect(fetchMock).not.toHaveBeenCalled();
    expect(useProfile.getState().profile?.calorieTarget).toBe(1350);
    expect(db.select().from(checkIns).all()).toEqual([]);
    removeSampleWeeks(db);
    expect(useProfilePatch.getState().record).toBeNull();
    expect(useProfile.getState().profile).toEqual(OWN);
  });

  it('seeding refuses while a real profile change waits to be sent (Remove would discard it)', () => {
    queueProfilePatch({ stepsTarget: 9000 });
    expect(() => seedSampleWeeks(db, '2026-11-30')).toThrow(/waiting to sync/);
    expect(hasSampleWeeks()).toBe(false);
    expect(useProfilePatch.getState().record).not.toBeNull();
  });

  it('Remove sample weeks deletes exactly its rows and restores the profile', () => {
    db.insert(mealEntries)
      .values({
        clientId: '00000000-0000-4000-8000-000000000001',
        updatedAt: '2026-11-29T12:00:00.000Z',
        eatenAt: '2026-11-29T12:00:00.000Z',
        localDate: '2026-11-29',
        slot: 'lunch',
        description: 'my own meal',
        calories: 500,
        proteinG: 30,
        source: 'manual',
      })
      .run();
    seedSampleWeeks(db, '2026-11-30');
    removeSampleWeeks(db);
    expect(hasSampleWeeks()).toBe(false);
    expect(db.select().from(weightEntries).all()).toHaveLength(0);
    expect(db.select().from(mealEntries).all().map((m) => m.description)).toEqual(['my own meal']);
    expect(useProfile.getState().profile).toEqual(OWN);
  });

  it('with steps: 28 local days and a starting target, so the week-4 check-in shows that steps state; nothing leaves the device', () => {
    for (const [variant, expected] of [
      ['baseline', { kind: 'baselineSet', stepsTarget: 6000 }],
      ['raise', { kind: 'raised', from: 6000, to: 7000 }],
      ['stepBack', { kind: 'stepBackOffer', from: 8000, to: 7000 }],
    ] as const) {
      seedSampleWeeks(db, '2026-11-30', { steps: variant });
      expect(db.select().from(dailySteps).all()).toHaveLength(28);
      expect(listOps(db)).toEqual([]);
      // Registered as sample steps: readSteps and the clash merge leave them alone (PR 13)
      expect(sampleStepsHere()).toBe(true);
      const p = useProfile.getState().profile!;
      const week = buildCheckInWeek(db, { today: '2026-11-30', profile: p, steps: checkInStepsSource(db) })!;
      expect(applyStepsAtCheckIn({ inputs: week.inputs.steps })).toEqual(expected);
    }
    removeSampleWeeks(db);
    expect(db.select().from(dailySteps).all()).toHaveLength(0);
    expect(sampleStepsHere()).toBe(false);
    expect(useProfile.getState().profile).toEqual(OWN);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('Remove puts the automatic steps marker back as it was before the seed, so a re-seed in the same week applies again', () => {
    clearStepsAutoMarks();
    markAutoSteps('2026-10-26');
    const before = Storage.getItemSync(STEPS_AUTO_KEY);
    seedSampleWeeks(db, '2026-11-30', { steps: 'raise' });
    // The sample's raise was tried this week (as the sheet would)
    markAutoSteps('2026-11-30');
    expect(canTryAutoSteps('2026-11-30')).toBe(false);
    removeSampleWeeks(db);
    expect(Storage.getItemSync(STEPS_AUTO_KEY)).toBe(before);
    expect(canTryAutoSteps('2026-11-30')).toBe(true);
    expect(canTryAutoSteps('2026-10-26')).toBe(false);

    // With no marker before the seed, Remove leaves none
    clearStepsAutoMarks();
    seedSampleWeeks(db, '2026-11-30', { steps: 'baseline' });
    markAutoSteps('2026-11-30');
    seedSampleWeeks(db, '2026-11-30', { steps: 'raise' });
    expect(canTryAutoSteps('2026-11-30')).toBe(true);
    removeSampleWeeks(db);
    expect(Storage.getItemSync(STEPS_AUTO_KEY)).toBeNull();
  });

  it('seeding with steps refuses while Health Connect sample steps are here, and never overwrites a real day', () => {
    Storage.setItemSync(DEV_STEPS_KEY, JSON.stringify({ rows: [] }));
    expect(() => seedSampleWeeks(db, '2026-11-30', { steps: 'raise' })).toThrow(/sample steps/);
    Storage.removeItemSync(DEV_STEPS_KEY);
    saveDaySteps(db, { localDate: '2026-11-10', steps: 1234, source: 'health_connect' });
    seedSampleWeeks(db, '2026-11-30', { steps: 'raise' });
    expect(db.select().from(dailySteps).all()).toHaveLength(28);
    removeSampleWeeks(db);
    expect(db.select().from(dailySteps).all().map((d) => d.steps)).toEqual([1234]);
  });

  it('the row shows in a dev build', async () => {
    await render(
      <ThemeProvider>
        <DbProvider db={db}>
          <DevSeedRows />
        </DbProvider>
      </ThemeProvider>,
    );
    expect(screen.getByText('Seed sample weeks')).toBeOnTheScreen();
  });
});

describe('release builds (__DEV__ false)', () => {
  it('the row is not rendered', async () => {
    dev.__DEV__ = false;
    await render(
      <ThemeProvider>
        <DbProvider db={db}>
          <DevSeedRows />
        </DbProvider>
      </ThemeProvider>,
    );
    expect(screen.queryByText('Seed sample weeks')).toBeNull();
  });

  it('seeding and removing refuse and write nothing', () => {
    dev.__DEV__ = false;
    expect(() => seedSampleWeeks(db, '2026-11-30')).toThrow('development tool only');
    expect(() => removeSampleWeeks(db)).toThrow('development tool only');
    expect(db.select().from(weightEntries).all()).toHaveLength(0);
    expect(useProfile.getState().profile).toEqual(OWN);
    expect(Storage.getItemSync(DEV_SAMPLE_KEY)).toBeNull();
  });

  it('Developer options require the rows only under __DEV__', () => {
    // A static import would put the seed in a release bundle: it must stay a guarded require
    const src = jest.requireActual<typeof import('fs')>('fs').readFileSync(
      require.resolve('@/features/settings/DeveloperScreen'),
      'utf8',
    );
    expect(src).not.toMatch(/import [^;]*features\/checkin\/(DevSeedRows|devSeed)/);
    expect(src).toMatch(/__DEV__\s*\?[\s\S]{0,120}require\('@\/features\/checkin\/DevSeedRows'\)/);
  });
});

describe('check-in answers while the sample is here (review fix)', () => {
  it('Done while seeded leaves no outbox op, and Remove leaves no check_ins row', () => {
    seedSampleWeeks(db, '2026-11-30');
    const week = buildCheckInWeek(db, { today: '2026-11-30', profile: useProfile.getState().profile })!;
    recordOffer(db, week, { key: 'offer.slow', option: week.decision.offer!.options[0], options: week.decision.offer!.options }, 'declined');
    finishCheckIn(db, buildCheckInWeek(db, { today: '2026-11-30', profile: useProfile.getState().profile }) ?? week);
    expect(db.select().from(checkIns).all()).toHaveLength(1);
    expect(listOps(db)).toEqual([]);
    removeSampleWeeks(db);
    expect(db.select().from(checkIns).all()).toEqual([]);
    expect(listOps(db)).toEqual([]);
  });

  it('Remove plan while seeded is local only too, and Remove sample weeks takes its row', () => {
    seedSampleWeeks(db, '2026-11-30');
    const profile = useProfile.getState().profile;
    const week = buildCheckInWeek(db, { today: '2026-11-30', profile })!;
    recordIfThen(db, week, [{ week: 4, type: 'tryIt', area: 'protein', kind: 'plan', cue: 'my gym session', action: 'have a shake' }]);
    recordRemove(db, buildCheckInWeek(db, { today: '2026-11-30', profile })!, { id: 1, area: 'protein', kind: 'plan' });
    expect(db.select().from(checkIns).all()[0].ifThenEvents).toEqual([
      { week: 4, type: 'checkIn' },
      { week: 4, type: 'tryIt', area: 'protein', kind: 'plan', cue: 'my gym session', action: 'have a shake' },
      { week: 4, type: 'remove', id: 1, area: 'protein', kind: 'plan' },
    ]);
    expect(listOps(db)).toEqual([]);
    removeSampleWeeks(db);
    expect(db.select().from(checkIns).all()).toEqual([]);
    expect(listOps(db)).toEqual([]);
  });

  it('without the sample, the same answers are queued as usual', () => {
    seedSampleWeeks(db, '2026-11-30');
    const profile = useProfile.getState().profile;
    Storage.removeItemSync(DEV_SAMPLE_KEY); // as if the rows were the user's own
    const week = buildCheckInWeek(db, { today: '2026-11-30', profile })!;
    finishCheckIn(db, week);
    expect(listOps(db)).toHaveLength(1);
  });
});
