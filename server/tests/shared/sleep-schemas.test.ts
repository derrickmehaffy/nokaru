/** The sleep night shared schemas (docs/contracts/sleep.md §1). */
import { SLEEP_EARLIEST, SleepNight, SleepNightInput, sleepIssues } from '../../src/shared/schemas';

const NOW = Date.parse('2026-12-01T12:00:00Z');
const night = {
  clientId: '6f1d3c4e-2b7a-4c1d-9e8f-0a1b2c3d4e5f',
  localDate: '2026-12-01',
  minutesAsleep: 410,
  minutesInBed: 455,
  sleepStart: '2026-11-30T23:05:00.000-05:00',
  staged: true,
  source: 'health_connect',
  timeZone: 'America/New_York',
} as const;
const codes = (over: Record<string, unknown>) => sleepIssues({ ...night, ...over }, NOW).map((i) => i.code);

describe('SleepNightInput', () => {
  it('a staged night, and an unstaged one with nothing but the span, parse', () => {
    expect(SleepNightInput.parse(night)).toEqual(night);
    expect(SleepNightInput.safeParse({ ...night, staged: false, minutesInBed: null, sleepStart: null }).success).toBe(true);
    expect(SleepNightInput.safeParse({ ...night, minutesInBed: undefined, sleepStart: undefined }).success).toBe(true);
  });

  it.each([
    ['minutes over a day', { minutesAsleep: 1_441 }],
    ['negative minutes', { minutesInBed: -1 }],
    ['fractional minutes', { minutesAsleep: 410.5 }],
    ['another source', { source: 'manual' }],
    ['no staged flag', { staged: undefined }],
    ['a time zone that isn’t IANA', { timeZone: 'GMT+5 ;' }],
    ['a sleep start without an offset', { sleepStart: '2026-11-30T23:05:00' }],
    ['a bad date', { localDate: '2026-13-01' }],
  ])('%s is refused', (_n, over) => {
    expect(SleepNightInput.safeParse({ ...night, ...over }).success).toBe(false);
  });

  it('pulled rows parse with the synced fields', () => {
    expect(SleepNight.parse({ ...night, documentId: 'd1', updatedAt: '2026-12-01T13:00:00.000Z', deletedAt: null }).minutesAsleep).toBe(410);
  });
});

describe('sleepIssues', () => {
  it('a fine night has none', () => {
    expect(codes({})).toEqual([]);
    expect(codes({ minutesInBed: null, sleepStart: null })).toEqual([]);
  });

  it('in bed below asleep', () => {
    expect(codes({ minutesInBed: 400 })).toEqual(['sleep_in_bed_below_asleep']);
  });

  it('a date before 2010 or more than a day ahead', () => {
    expect(SLEEP_EARLIEST).toBe('2010-01-01');
    expect(codes({ localDate: '2009-12-31', sleepStart: '2009-12-30T23:00:00Z' })).toEqual(['sleep_date_out_of_range']);
    expect(codes({ localDate: '2026-12-03', sleepStart: '2026-12-02T23:00:00Z' })).toEqual(['sleep_date_out_of_range']);
    expect(codes({ localDate: '2026-12-02', sleepStart: '2026-12-01T23:00:00Z' })).toEqual([]);
  });

  it('a sleep start more than a day from the date', () => {
    expect(codes({ sleepStart: '2026-11-29T12:00:00Z' })).toEqual(['sleep_start_out_of_range']);
    expect(codes({ sleepStart: '2026-12-02T01:00:00Z' })).toEqual(['sleep_start_out_of_range']);
  });
});
