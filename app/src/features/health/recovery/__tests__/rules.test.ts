/**
 * The recovery hint's rules (P11, design §2, brief 03 §3), with the fixtures the design names:
 * steady, raised (2 of 3 nights), one spike, sparse, resting HR only, HRV only, a changed app,
 * medication mode, the 14-night minimum; plus night assignment and the app pick.
 */
import { learnedNights, minusDays, nightOfReading, nightValues, pickOrigin, recoveryHintFor, type HrNight } from '../rules';

const TODAY = '2026-12-02';
const ZEPP = 'com.huami.watch.hmwatchmanager';
const OURA = 'com.ouraring.oura';
const opts = { medicationMode: false };

/** Resting HR nights, oldest first, ending today: `values[values.length - 1]` is last night. */
function resting(values: (number | null)[], origin = ZEPP): HrNight[] {
  return values
    .map((v, i) => ({ localDate: minusDays(TODAY, values.length - 1 - i), restingBpm: v, restingOrigin: v == null ? null : origin, hrvLn: null, hrvOrigin: null }))
    .filter((n) => n.restingBpm != null);
}
/** 30 steady nights around 55 (SD about 0.8), then the last three. */
const steady = (last3: number[]) => resting([...Array.from({ length: 30 }, (_, i) => 54 + (i % 3)), ...last3]);

describe('resting heart rate', () => {
  it('steady nights: usual, no hint', () => {
    expect(recoveryHintFor(steady([55, 56, 55]), TODAY, opts)).toEqual({ show: false, why: 'usual' });
  });

  it('above usual on 2 of the last 3 nights (≥ mean + max(1 SD, 4 bpm)): the sustained hint', () => {
    expect(recoveryHintFor(steady([55, 60, 60]), TODAY, opts)).toEqual({ show: true, signal: 'restingHr', nights: 'sustained', origin: ZEPP });
    expect(recoveryHintFor(steady([60, 55, 60]), TODAY, opts)).toMatchObject({ show: true, nights: 'sustained' });
    // +4 bpm is the floor: 58 (mean 55 + 3) isn't enough
    expect(recoveryHintFor(steady([55, 58, 58]), TODAY, opts)).toEqual({ show: false, why: 'usual' });
  });

  it('one big night (≥ mean + max(2 SD, 7 bpm)) is the last-night hint; a smaller single night is not', () => {
    expect(recoveryHintFor(steady([55, 55, 62]), TODAY, opts)).toEqual({ show: true, signal: 'restingHr', nights: 'lastNight', origin: ZEPP });
    expect(recoveryHintFor(steady([55, 55, 61]), TODAY, opts)).toEqual({ show: false, why: 'usual' });
  });

  it('no value last night: nothing at all', () => {
    const nights = steady([60, 60, 60]).filter((n) => n.localDate !== TODAY);
    expect(recoveryHintFor(nights, TODAY, opts)).toEqual({ show: false, why: 'noData' });
  });

  it('fewer than 14 usual nights: learning, however high last night is', () => {
    expect(recoveryHintFor(resting([...Array.from({ length: 13 }, () => 55), 70, 70, 70]), TODAY, opts)).toEqual({ show: false, why: 'learning' });
    expect(recoveryHintFor(resting([...Array.from({ length: 14 }, () => 55), 55, 70, 70]), TODAY, opts)).toMatchObject({ show: true });
  });

  it('sparse nights count only where there is a value (gaps are skipped, not zeros)', () => {
    const sparse = resting([...Array.from({ length: 30 }, (_, i) => (i % 2 ? 55 : null)), null, 61, 61]);
    expect(recoveryHintFor(sparse, TODAY, opts)).toMatchObject({ show: true, nights: 'sustained' });
  });

  it('a changed app starts learning again: only nights from last night’s app count', () => {
    // 32 steady Zepp nights, then last night from Oura, high: Zepp's usual doesn't count for Oura
    const zepp = steady([55, 55, 55]).filter((n) => n.localDate !== TODAY);
    const nights = [...zepp, ...resting([70], OURA)];
    expect(zepp).toHaveLength(32);
    expect(recoveryHintFor(nights, TODAY, opts)).toEqual({ show: false, why: 'learning' });
    // The same nights all from Zepp would fire
    expect(recoveryHintFor([...zepp, ...resting([70])], TODAY, opts)).toMatchObject({ show: true });
  });

  it('medication mode skips the resting-HR rules (PM ruling)', () => {
    expect(recoveryHintFor(steady([55, 60, 62]), TODAY, { medicationMode: true })).toEqual({ show: false, why: 'noData' });
  });
});

describe('HRV (when an app writes it)', () => {
  const ln = Math.log;
  function hrv(values: (number | null)[], origin = OURA): HrNight[] {
    return values
      .map((v, i) => ({ localDate: minusDays(TODAY, values.length - 1 - i), restingBpm: null, restingOrigin: null, hrvLn: v == null ? null : ln(v), hrvOrigin: v == null ? null : origin }))
      .filter((n) => n.hrvLn != null);
  }
  const base = Array.from({ length: 30 }, (_, i) => 48 + (i % 5));

  it('the 7-night mean below usual − 1 SD: the hint; steady: none', () => {
    expect(recoveryHintFor(hrv([...base, 50, 49, 51, 50, 48, 50, 49]), TODAY, opts)).toEqual({ show: false, why: 'usual' });
    expect(recoveryHintFor(hrv([...base, 40, 41, 39, 40, 42, 40, 38]), TODAY, opts)).toEqual({ show: true, signal: 'hrv', nights: 'sustained', origin: OURA });
  });

  it('a near-constant source needs about a 10% drop (the 0.1 ln floor), not any tiny one', () => {
    const flat = Array.from({ length: 30 }, () => 50);
    expect(recoveryHintFor(hrv([...flat, 48, 48, 48, 48, 48, 48, 48]), TODAY, opts)).toEqual({ show: false, why: 'usual' });
    expect(recoveryHintFor(hrv([...flat, 44, 44, 44, 44, 44, 44, 44]), TODAY, opts)).toMatchObject({ show: true, signal: 'hrv' });
  });

  it('needs at least 3 nights in the 7 and 14 usual nights', () => {
    expect(recoveryHintFor(hrv([...base, null, null, null, null, null, 38, 38]), TODAY, opts)).toEqual({ show: false, why: 'learning' });
    expect(recoveryHintFor(hrv([...base.slice(0, 13), 40, 40, 40, 40, 40, 40, 40]), TODAY, opts)).toEqual({ show: false, why: 'learning' });
  });

  it('both signals together say both; medication mode still lets HRV speak', () => {
    const both = steady([55, 60, 60]).map((n, i, all) => ({ ...n, hrvLn: ln(i >= all.length - 7 ? 38 : 48 + (i % 5)), hrvOrigin: OURA }));
    expect(recoveryHintFor(both, TODAY, opts)).toMatchObject({ show: true, signal: 'both', nights: 'sustained' });
    expect(recoveryHintFor(both, TODAY, { medicationMode: true })).toMatchObject({ show: true, signal: 'hrv' });
  });
});

describe('nights and apps', () => {
  const TZ = 'America/Los_Angeles';

  it('a reading belongs to its wake-up date (18:00 rolls over), or to the sleep night it falls in', () => {
    expect(nightOfReading({ time: '2026-12-02T14:30:00.000Z', offsetSeconds: -8 * 3600 }, TZ)).toBe('2026-12-02'); // 06:30
    expect(nightOfReading({ time: '2026-12-02T03:00:00.000Z', offsetSeconds: -8 * 3600 }, TZ)).toBe('2026-12-02'); // 19:00 the evening before
    // Inside a stored night (bed 23:00 to wake 06:30), or up to 3 h after waking: that night
    const sleep = [{ localDate: '2026-12-02', startMs: Date.parse('2026-12-02T07:00:00.000Z'), endMs: Date.parse('2026-12-02T14:30:00.000Z') }];
    expect(nightOfReading({ time: '2026-12-02T16:00:00.000Z', offsetSeconds: -8 * 3600 }, TZ, sleep)).toBe('2026-12-02');
  });

  it('one value per night: the minimum resting HR, the mean ln(RMSSD); other apps ignored', () => {
    const at = (h: number, value: number, origin = ZEPP) => ({ time: `2026-12-02T${String(h).padStart(2, '0')}:00:00.000Z`, offsetSeconds: -8 * 3600, origin, value });
    expect(nightValues([at(13, 58), at(14, 55), at(15, 70, OURA)], ZEPP, 'restingHr', TZ)).toEqual(new Map([['2026-12-02', 55]]));
    const h = nightValues([at(13, 40), at(14, 60)], ZEPP, 'hrv', TZ).get('2026-12-02') as number;
    expect(h).toBeCloseTo((Math.log(40) + Math.log(60)) / 2, 10);
  });

  it('the app: the one with the most readings; a tie keeps the current one; Nokaru itself never', () => {
    const r = (origin: string) => ({ time: '2026-12-02T14:00:00.000Z', offsetSeconds: null, origin, value: 55 });
    expect(pickOrigin([r(ZEPP), r(ZEPP), r(OURA)], null)).toBe(ZEPP);
    expect(pickOrigin([r(ZEPP), r(OURA)], OURA)).toBe(OURA);
    expect(pickOrigin([r('app.nokaru'), r('app.nokaru')], null)).toBeNull();
    expect(pickOrigin([], ZEPP)).toBeNull();
  });

  it('learnedNights counts the usual nights the rule uses (not the last 3), from the current app (Settings: "N of 14")', () => {
    expect(learnedNights(steady([55, 55, 55]), TODAY)).toBe(30);
    expect(learnedNights(resting([...Array.from({ length: 13 }, () => 55), 55, 55, 55]), TODAY)).toBe(13);
    expect(learnedNights([], TODAY)).toBe(0);
  });
});
