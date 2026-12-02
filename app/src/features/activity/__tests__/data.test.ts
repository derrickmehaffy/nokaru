import { activityPayload, BadDistanceError, chosenDistance, distanceFieldText, distanceMetres, MAX_PAUSES, prefillDistance } from '../data';
import type { ActivityEnrichment } from '../schema';
import { finish, pause, resume, start } from '../timer';

const T = Date.parse('2026-12-02T07:30:00.000Z');
const MIN = 60_000;

describe('activity payload (activity.md §1)', () => {
  it('the day it started in the phone zone, metres, moving seconds and the pauses as ISO', () => {
    let d = start('walk', 'c1', T);
    d = resume(pause(d, T + 10 * MIN), T + 12 * MIN);
    d = finish(d, T + 40 * MIN);
    const p = activityPayload(d, { distanceM: 3218.7, feel: 'ok', notes: '  Loop  ' }, 'America/Los_Angeles');
    expect(p).toEqual({
      localDate: '2026-12-01',
      type: 'walk',
      startedAt: '2026-12-02T07:30:00.000Z',
      endedAt: '2026-12-02T08:10:00.000Z',
      movingSeconds: 38 * 60,
      pauses: [{ from: '2026-12-02T07:40:00.000Z', to: '2026-12-02T07:42:00.000Z' }],
      distanceM: 3218.7,
      distanceSource: null,
      feel: 'ok',
      effort: null,
      notes: 'Loop',
      source: 'nokaru',
      hcRecordId: null,
      hcOrigin: null,
      enrichment: null,
      timeZone: 'America/Los_Angeles',
    });
  });

  it('zero-length pauses are dropped (the server wants from < to) and at most 100 go', () => {
    let d = start('run', 'c1', T);
    d = resume(pause(d, T + MIN), T + MIN);
    for (let i = 0; i < 120; i++) d = resume(pause(d, T + 2 * MIN + i * 1000), T + 2 * MIN + i * 1000 + 500);
    d = finish(d, T + 10 * MIN);
    const p = activityPayload(d, { distanceM: null, feel: null, notes: '' }, 'UTC');
    expect((p.pauses as unknown[]).length).toBe(MAX_PAUSES);
    expect(p.notes).toBeNull();
  });

  it('a still-running workout is refused; moving seconds never exceed the span', () => {
    expect(() => activityPayload(start('ride', 'c1', T), { distanceM: null, feel: null, notes: '' }, 'UTC')).toThrow();
    const p = activityPayload(finish(start('ride', 'c1', T), T + 90_400), { distanceM: null, feel: null, notes: '' }, 'UTC');
    expect(p.movingSeconds).toBeLessThanOrEqual(91);
  });

  it('distance: miles or km to metres; empty is none; zero or past 1,000 km is refused', () => {
    expect(distanceMetres('2', 'imperial')).toBe(3218.7);
    expect(distanceMetres('5', 'metric')).toBe(5000);
    expect(distanceMetres('', 'metric')).toBeNull();
    expect(distanceMetres('0', 'metric')).toBeNaN();
    expect(distanceMetres('1001', 'metric')).toBeNaN();
  });
});

describe('distance by source (GPS 1.6, activity.md §1a)', () => {
  const done = (extra: object = {}) => ({ ...finish(start('run', 'c1', T, true), T + 30 * MIN), ...extra });
  const hc = (distanceM: number | null): ActivityEnrichment => ({ avgHr: null, maxHr: null, activeKcal: null, distanceM, from: ['com.example'], readAt: '2026-12-02T08:10:00.000Z' });

  it('GPS first, else Health Connect, else nothing to fill in', () => {
    expect(prefillDistance(done({ gpsDistanceM: 5012.3 }), hc(4800))).toEqual({ m: 5012.3, source: 'gps' });
    expect(prefillDistance(done({ gpsDistanceM: 4 }), hc(4800))).toEqual({ m: 4800, source: 'health_connect' }); // a few metres of GPS is standing still
    expect(prefillDistance(done({ gps: undefined, gpsDistanceM: 5012.3 }), null)).toBeNull(); // GPS off: no GPS number
    expect(prefillDistance(done(), hc(null))).toBeNull();
  });

  it('the filled-in value saves exactly, with its source; an edit is typed; empty is none', () => {
    const gps = { m: 5012.3, source: 'gps' as const };
    expect(distanceFieldText(5012.3, 'imperial')).toBe('3.11');
    expect(chosenDistance('3.11', gps, 'imperial')).toEqual({ distanceM: 5012.3, distanceSource: 'gps' });
    expect(chosenDistance('3.2', gps, 'imperial')).toEqual({ distanceM: 5149.9, distanceSource: 'typed' });
    expect(chosenDistance('', gps, 'imperial')).toEqual({ distanceM: null, distanceSource: null });
    expect(chosenDistance('4.80', { m: 4800, source: 'health_connect' }, 'metric')).toEqual({ distanceM: 4800, distanceSource: 'health_connect' });
    expect(() => chosenDistance('0', gps, 'imperial')).toThrow(BadDistanceError);
  });

  it('the payload: a source only with its distance, never alone; no coordinates or pace', () => {
    const d = finish(start('run', 'c1', T), T + 30 * MIN);
    const p = activityPayload(d, { distanceM: 5012.3, distanceSource: 'gps', feel: null, notes: '' }, 'UTC');
    expect(p).toMatchObject({ distanceM: 5012.3, distanceSource: 'gps' });
    expect(activityPayload(d, { distanceM: null, distanceSource: 'gps', feel: null, notes: '' }, 'UTC').distanceSource).toBeNull();
    const keys = Object.keys(p);
    for (const k of keys) expect(k).not.toMatch(/lat|lng|lon|coord|route|point|pace|speed/i);
  });
});
