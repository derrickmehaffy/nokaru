import { activityPayload, distanceMetres, MAX_PAUSES } from '../data';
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
