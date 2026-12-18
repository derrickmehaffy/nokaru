/**
 * Heart-rate bands (heart-rate-zones.md, Z1): Tanaka's estimate, the 50/70% bands, the density rule,
 * and the user's own maximum on this phone. Synthetic samples only.
 */
import Storage from 'expo-sqlite/kv-store';

import { clearAccountDeviceState } from '@/auth/accountDeviceState';
import { clearLocalSession } from '@/auth/state';
import { setDbChangeSource } from '@/data/live';
import { clearHealthConnection } from '@/features/health/healthState';

import { ageOn, estimatedMaxHr, MAX_HR_KEY, ownMaxHr, parseMaxHr, resetOwnMaxHrCache, setOwnMaxHr, zoneMinutes } from '../hrZones';

const MIN = 60_000;
/** One sample a minute for `minutes`, at `bpm` each (an array of bpm per minute). */
const every = (bpms: number[], step = 30_000) => bpms.flatMap((bpm, m) => [0, step].filter((o) => o < MIN).map((o) => ({ at: m * MIN + o, bpm })));

describe('the maximum', () => {
  it('Tanaka from the age, whole bpm; none without a birth date', () => {
    expect(ageOn('1971-09-04', '2026-09-03')).toBe(54);
    expect(ageOn('1971-09-04', '2026-09-04')).toBe(55);
    expect(estimatedMaxHr(60)).toBe(166);
    expect(estimatedMaxHr(ageOn(null, '2026-12-18'))).toBeNull();
  });

  it('a typed maximum: a whole number from 120 to 220', () => {
    expect(parseMaxHr('172')).toBe(172);
    for (const t of ['119', '221', '18.5', '', 'abc']) expect(parseMaxHr(t)).toBeNull();
  });

  it('the user’s own is kept on this phone; out of range is refused; clearing goes back to the estimate', () => {
    expect(setOwnMaxHr(172)).toBe(true);
    resetOwnMaxHrCache();
    expect(ownMaxHr()).toBe(172);
    expect(setOwnMaxHr(250)).toBe(false);
    expect(ownMaxHr()).toBe(172);
    expect(setOwnMaxHr(null)).toBe(true);
    expect(Storage.getItemSync(MAX_HR_KEY)).toBeNull();
    expect(ownMaxHr()).toBeNull();
  });

  it('sign-out and every wipe clear it (with the Health Connect state)', () => {
    setOwnMaxHr(168);
    clearHealthConnection();
    expect(Storage.getItemSync(MAX_HR_KEY)).toBeNull();
    expect(ownMaxHr()).toBeNull();
  });

  it('every sign-out, forced ones too, clears it', async () => {
    setOwnMaxHr(168);
    await clearLocalSession('passwordChanged');
    expect(Storage.getItemSync(MAX_HR_KEY)).toBeNull();
    expect(ownMaxHr()).toBeNull();
  });

  it('an account wipe clears it', () => {
    setOwnMaxHr(168);
    clearAccountDeviceState();
    expect(ownMaxHr()).toBeNull();
  });
});

// A no-op feed, never the native one (the account wipe imports modules that listen)
afterEach(() => setDbChangeSource(() => () => undefined));

describe('zoneMinutes', () => {
  // max 166: light under 83, moderate 83–116, vigorous 117 and over
  it('splits the time into light, moderate and vigorous by % of max', () => {
    const bpms = [...Array(8).fill(80), ...Array(20).fill(110), ...Array(4).fill(150)];
    expect(zoneMinutes(every(bpms), 166, 0, bpms.length * MIN)).toEqual({ light: 8, moderate: 20, vigorous: 4 });
  });

  it('the boundaries: 50% is moderate, 70% is vigorous', () => {
    expect(zoneMinutes(every([83, 83]), 166, 0, 2 * MIN)).toEqual({ light: 0, moderate: 2, vigorous: 0 });
    expect(zoneMinutes(every([117, 117]), 166, 0, 2 * MIN)).toEqual({ light: 0, moderate: 0, vigorous: 2 });
  });

  it('nothing when the samples are too sparse: gaps over a minute don’t count, and under 80% covered is none', () => {
    const sparse = [0, 3, 6, 9].map((m) => ({ at: m * MIN, bpm: 110 }));
    expect(zoneMinutes(sparse, 166, 0, 10 * MIN)).toBeNull();
    expect(zoneMinutes([], 166, 0, 10 * MIN)).toBeNull();
  });

  it('ignores samples outside the workout or outside 20–250 bpm', () => {
    const s = [...every(Array(10).fill(110)), { at: -MIN, bpm: 200 }, { at: 5 * MIN + 1, bpm: 300 }];
    expect(zoneMinutes(s, 166, 0, 10 * MIN)).toEqual({ light: 0, moderate: 10, vigorous: 0 });
  });
});
