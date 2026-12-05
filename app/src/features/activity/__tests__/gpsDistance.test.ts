/**
 * The GPS distance rules (design 2026-12-01-gps-distance §2), the TypeScript twin. The same cases
 * run on the JVM against the native `WorkoutDistance` (WorkoutDistanceTest.kt).
 */
import { addFix, breakSegment, distanceText, EMPTY, haversineM, paceText, pushSample, recentSpeed, roundedM, type DistanceState, type Fix, type GpsType } from '../gps/distance';

// About 0.0001° of latitude is 11.1 m
const T0 = 1_800_000_000_000;
const fix = (northM: number, sec: number, accuracyM = 5): Fix => ({ lat: 45 + northM / 111_195, lng: -122, accuracyM, timeMs: T0 + sec * 1000 });
const run = (fixes: Fix[], type: GpsType = 'run', approx = false, start: DistanceState = EMPTY) => {
  let s = start;
  const results: string[] = [];
  for (const f of fixes) {
    const r = addFix(s, f, type, approx);
    s = r.state;
    results.push(r.result);
  }
  return { s, results };
};

describe('distance', () => {
  it('haversine: 1° of latitude is about 111.2 km', () => {
    expect(haversineM({ lat: 0, lng: 0 }, { lat: 1, lng: 0 })).toBeCloseTo(111_195, -1);
  });

  it('a walk adds its segments; the first fix only anchors', () => {
    const { s, results } = run([fix(0, 0), fix(30, 10), fix(60, 20)], 'walk');
    expect(results).toEqual(['first', 'added', 'added']);
    expect(roundedM(s.totalM)).toBeCloseTo(60, 0);
  });

  it('inaccurate fixes are ignored: over 20 m precise, over 200 m approximate', () => {
    expect(run([fix(0, 0, 25)]).results).toEqual(['inaccurate']);
    expect(run([fix(0, 0, 25)], 'run', true).results).toEqual(['first']);
    expect(run([fix(0, 0, 250)], 'run', true).results).toEqual(['inaccurate']);
  });

  it('standing still: segments inside the fixes’ accuracy add nothing, and the anchor stays', () => {
    const { s, results } = run([fix(0, 0, 10), fix(8, 10, 10), fix(15, 20, 10), fix(25, 30, 10)], 'walk');
    expect(results).toEqual(['first', 'still', 'still', 'added']);
    expect(roundedM(s.totalM)).toBeCloseTo(25, 0); // measured from the first fix, once out of the noise
  });

  it('a jump faster than the type allows is never distance: 12 m/s on foot, 25 m/s on a ride', () => {
    expect(run([fix(0, 0), fix(150, 10)], 'run').results).toEqual(['first', 'jump']);
    expect(run([fix(0, 0), fix(150, 10)], 'ride').results).toEqual(['first', 'added']);
    expect(run([fix(0, 0), fix(300, 10)], 'ride').results).toEqual(['first', 'jump']);
  });

  it('a pause breaks the segment: the stretch across it is never counted', () => {
    const before = run([fix(0, 0), fix(30, 10)]).s;
    const after = run([fix(500, 400), fix(530, 410)], 'run', false, breakSegment(before)).s;
    expect(roundedM(after.totalM)).toBeCloseTo(60, 0);
  });

  it('an old or repeated fix is skipped; the total is capped at 1,000 km', () => {
    expect(run([fix(0, 10), fix(30, 10)]).results).toEqual(['first', 'stale']);
    const near = { anchor: fix(0, 0), totalM: 999_990 };
    expect(run([fix(30, 10)], 'run', false, near).s.totalM).toBe(1_000_000);
  });
});

describe('live pace', () => {
  it('pace from the last minute of totals, and none from too little', () => {
    let samples = pushSample([], { timeMs: 0, totalM: 0 });
    expect(recentSpeed(samples)).toBeNull();
    for (let s = 10; s <= 120; s += 10) samples = pushSample(samples, { timeMs: s * 1000, totalM: s * 3 });
    expect(samples[0].timeMs).toBe(60_000); // only about the last minute is kept
    expect(recentSpeed(samples)).toBeCloseTo(3, 5);
    expect(recentSpeed([{ timeMs: 0, totalM: 0 }, { timeMs: 5000, totalM: 20 }])).toBeNull();
  });

  it('pace on foot, speed on a ride, in the profile’s unit', () => {
    expect(paceText(2.915, 'run', 'imperial')).toBe('9:12 /mi');
    expect(paceText(2.915, 'run', 'metric')).toBe('5:43 /km');
    expect(paceText(6.35, 'ride', 'imperial')).toBe('14.2 mph');
    expect(paceText(6.35, 'ride', 'metric')).toBe('22.9 km/h');
    expect(paceText(0.2, 'walk', 'imperial')).toBeNull();
    expect(paceText(null, 'walk', 'imperial')).toBeNull();
    expect(distanceText(2961, 'imperial')).toBe('1.84 mi');
    expect(distanceText(2961, 'metric')).toBe('2.96 km');
  });
});
