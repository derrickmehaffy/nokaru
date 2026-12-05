/**
 * The night rules (P7; design §3, Brief 2 §3): the wake-up-date window, one app per night, blocks,
 * naps, staged vs in-bed time, the plausibility bounds. Fixtures only: no Health Connect.
 */
import { asleepOf, inWindow, mergeBlocks, nightFor as nightForAt, pickOrigin, readSpan, wakeDateOf, type HcSleepSession } from '../sleep/nights';

const LATER = Date.parse('2026-12-10T00:00:00Z');
const nightFor = (date: string, ss: HcSleepSession[], tz: string, agg: string[] = [], pin: string | null = null) => nightForAt(date, ss, tz, agg, pin, LATER);

const TZ = 'America/Chicago'; // UTC−6 in December
const WATCH = 'com.example.watch';
const RING = 'com.example.ring';
const LIGHT = 4;
const DEEP = 5;
const REM = 6;
const AWAKE = 1;

let n = 0;
/** A session in local Chicago time ("2026-12-01T23:00"), offsets null unless given. */
function s(start: string, end: string, over: Partial<HcSleepSession> = {}): HcSleepSession {
  const utc = (local: string) => new Date(Date.parse(`${local}:00-06:00`)).toISOString();
  return { id: `s${++n}`, origin: WATCH, start: utc(start), end: utc(end), startOffsetSeconds: null, endOffsetSeconds: null, stages: [], ...over };
}
const stage = (start: string, end: string, kind: number) => ({ start: new Date(Date.parse(`${start}:00-06:00`)).toISOString(), end: new Date(Date.parse(`${end}:00-06:00`)).toISOString(), stage: kind });

describe('wake-up date', () => {
  it('before 18:00 is that day; from 18:00 it is the next day', () => {
    expect(wakeDateOf('2026-12-02T13:00:00.000Z', null, TZ)).toBe('2026-12-02'); // 07:00 local
    expect(wakeDateOf('2026-12-02T23:59:00.000Z', null, TZ)).toBe('2026-12-02'); // 17:59
    expect(wakeDateOf('2026-12-03T00:00:00.000Z', null, TZ)).toBe('2026-12-03'); // 18:00
  });
  it("a record's own offset wins over the device zone", () => {
    // 07:00 UTC: 01:00 in Chicago, but the watch was in Tokyo (+9): 16:00, the same day
    expect(wakeDateOf('2026-12-02T07:00:00.000Z', 9 * 3600, TZ)).toBe('2026-12-02');
    // 10:00 UTC with +9 is 19:00 → the next wake-up date
    expect(wakeDateOf('2026-12-02T10:00:00.000Z', 9 * 3600, TZ)).toBe('2026-12-03');
  });
});

describe('blocks', () => {
  it('overlaps and gaps under an hour join; an hour or more splits', () => {
    const blocks = mergeBlocks([s('2026-12-01T23:00', '2026-12-02T03:00'), s('2026-12-02T02:30', '2026-12-02T04:00'), s('2026-12-02T04:59', '2026-12-02T07:00'), s('2026-12-02T08:00', '2026-12-02T08:40')]);
    expect(blocks.map((b) => b.sessions.length)).toEqual([3, 1]);
  });
  it('a session with no length is ignored', () => {
    expect(mergeBlocks([s('2026-12-02T01:00', '2026-12-02T01:00')])).toEqual([]);
  });
});

describe('which app', () => {
  const w = s('2026-12-01T23:00', '2026-12-02T07:00');
  const r = s('2026-12-01T22:00', '2026-12-02T07:30', { origin: RING });
  it("a pinned app with a session that night; else the aggregate's first; else the longest", () => {
    expect(pickOrigin([w, r], [WATCH], RING)).toBe(RING);
    expect(pickOrigin([w], [], RING)).toBe(WATCH); // pinned app has nothing that night
    expect(pickOrigin([w, r], [WATCH, RING], null)).toBe(WATCH);
    expect(pickOrigin([w, r], ['com.other.app', RING], null)).toBe(RING);
    expect(pickOrigin([w, r], [], null)).toBe(RING);
  });
  it("Nokaru's own package is never used", () => {
    const own = s('2026-12-01T20:00', '2026-12-02T09:00', { origin: 'app.nokaru' });
    expect(pickOrigin([own], ['app.nokaru'], 'app.nokaru')).toBeNull();
    expect(pickOrigin([own, w], ['app.nokaru'], null)).toBe(WATCH);
  });
  it("a __DEV__ sample night of ours is read (the emulator's only sleep)", () => {
    const sample = s('2026-12-01T23:00', '2026-12-02T06:30', { origin: 'app.nokaru', devSample: true });
    expect(pickOrigin([sample], ['app.nokaru'], null)).toBe('app.nokaru');
  });
});

describe('time asleep', () => {
  it('staged: light + deep + REM, not awake; overlapping sessions count each minute once', () => {
    const a = s('2026-12-01T23:00', '2026-12-02T02:00', { stages: [stage('2026-12-01T23:00', '2026-12-02T00:00', LIGHT), stage('2026-12-02T00:00', '2026-12-02T01:00', DEEP), stage('2026-12-02T01:00', '2026-12-02T02:00', AWAKE)] });
    const b = s('2026-12-02T00:30', '2026-12-02T03:00', { stages: [stage('2026-12-02T00:30', '2026-12-02T03:00', REM)] });
    const [block] = mergeBlocks([a, b]);
    expect(asleepOf(block)).toEqual({ ms: 4 * 3600_000, staged: true }); // 23:00–03:00, the awake hour covered by b's REM
  });
  it('a stage outside its session is clipped to it', () => {
    const a = s('2026-12-02T00:00', '2026-12-02T01:00', { stages: [stage('2026-12-01T23:00', '2026-12-02T02:00', LIGHT)] });
    expect(asleepOf(mergeBlocks([a])[0]).ms).toBe(3600_000);
  });
  it('any session without stages makes the night "in bed": the span', () => {
    const a = s('2026-12-01T23:00', '2026-12-02T02:00', { stages: [stage('2026-12-01T23:00', '2026-12-02T02:00', LIGHT)] });
    const b = s('2026-12-02T02:30', '2026-12-02T06:00');
    expect(asleepOf(mergeBlocks([a, b])[0])).toEqual({ ms: 7 * 3600_000, staged: false });
  });
});

describe('the night', () => {
  it('main sleep: the longest block; minutes, start and staged', () => {
    const night = nightFor('2026-12-02', [s('2026-12-01T19:00', '2026-12-01T19:40'), s('2026-12-01T23:10', '2026-12-02T06:40', { stages: [stage('2026-12-01T23:10', '2026-12-02T06:10', LIGHT), stage('2026-12-02T06:10', '2026-12-02T06:40', AWAKE)] })], TZ);
    expect(night).toEqual({ localDate: '2026-12-02', minutesAsleep: 420, minutesInBed: 450, sleepStart: '2026-12-02T05:10:00.000Z', staged: true, timeZone: TZ });
  });
  it('only sessions ending in the window count', () => {
    const sessions = [s('2026-12-01T23:00', '2026-12-02T07:00'), s('2026-12-02T23:30', '2026-12-03T06:00')];
    expect(nightFor('2026-12-02', sessions, TZ)?.minutesInBed).toBe(480);
    expect(nightFor('2026-12-03', sessions, TZ)?.minutesInBed).toBe(390);
    expect(nightFor('2026-12-04', sessions, TZ)).toBeNull();
  });
  it('a nap (under 90 minutes, starting 09:00–18:00) is left out; a longer afternoon sleep is not', () => {
    expect(nightFor('2026-12-02', [s('2026-12-02T13:00', '2026-12-02T14:00')], TZ)).toBeNull();
    expect(nightFor('2026-12-02', [s('2026-12-02T09:00', '2026-12-02T10:29')], TZ)).toBeNull();
    expect(nightFor('2026-12-02', [s('2026-12-02T08:00', '2026-12-02T09:00')], TZ)?.minutesInBed).toBe(60); // starts before 09:00
    expect(nightFor('2026-12-02', [s('2026-12-02T10:00', '2026-12-02T12:00')], TZ)?.minutesInBed).toBe(120); // a day sleeper's night
    // A nap and a night: the night
    expect(nightFor('2026-12-02', [s('2026-12-01T23:00', '2026-12-02T06:00'), s('2026-12-02T14:00', '2026-12-02T15:00')], TZ)?.minutesInBed).toBe(420);
  });
  it('under 30 minutes or over 16 hours: no night (never a 0 row)', () => {
    expect(nightFor('2026-12-02', [s('2026-12-02T02:00', '2026-12-02T02:29')], TZ)).toBeNull();
    expect(nightFor('2026-12-02', [s('2026-12-01T18:00', '2026-12-02T10:01')], TZ)).toBeNull();
    expect(nightFor('2026-12-02', [s('2026-12-02T02:00', '2026-12-02T02:30')], TZ)?.minutesInBed).toBe(30);
  });
  it("never merges two apps' sessions", () => {
    const night = nightFor('2026-12-02', [s('2026-12-01T23:00', '2026-12-02T03:00'), s('2026-12-02T03:00', '2026-12-02T07:00', { origin: RING })], TZ, [WATCH]);
    expect(night?.minutesInBed).toBe(240);
  });
  it('a staged night with under 30 minutes asleep is skipped too (never a "0 h" night)', () => {
    expect(nightFor('2026-12-02', [s('2026-12-02T01:00', '2026-12-02T02:00', { stages: [stage('2026-12-02T01:00', '2026-12-02T02:00', AWAKE)] })], TZ)).toBeNull();
    const some = s('2026-12-02T01:00', '2026-12-02T02:00', { stages: [stage('2026-12-02T01:00', '2026-12-02T01:30', AWAKE), stage('2026-12-02T01:30', '2026-12-02T02:00', LIGHT)] });
    expect(nightFor('2026-12-02', [some], TZ)).toMatchObject({ minutesAsleep: 30, minutesInBed: 60, staged: true });
  });
});

describe('strict reads (Security on P7)', () => {
  it('a session belongs to a night only with an end in its window, a start at most 16 h before it opens, and no future end', () => {
    const now = Date.parse('2026-12-02T15:00:00Z'); // 09:00 in Chicago
    expect(inWindow(s('2026-12-01T23:00', '2026-12-02T06:30'), '2026-12-02', TZ, now)).toBe(true);
    expect(inWindow(s('2026-12-01T23:00', '2026-12-02T06:30'), '2026-12-03', TZ, now)).toBe(false);
    expect(inWindow(s('2026-11-30T00:00', '2026-12-02T06:30'), '2026-12-02', TZ, now)).toBe(false); // started two days before
    expect(inWindow(s('2026-12-02T08:00', '2026-12-02T10:00'), '2026-12-02', TZ, now)).toBe(false); // ends after now
    expect(inWindow({ ...s('2026-12-01T23:00', '2026-12-02T06:30'), start: 'nope' }, '2026-12-02', TZ, now)).toBe(false);
  });
});

it('the read span covers the window with a day of padding', () => {
  expect(readSpan('2026-11-03', '2026-12-02')).toEqual({ startIso: '2026-11-01T00:00:00.000Z', endIso: '2026-12-03T18:00:00.000Z' });
});
