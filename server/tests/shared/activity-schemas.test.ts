/** The v1.4.0 shared schemas (docs/contracts/activity.md): activity sessions, enrichment, and the new gym-session fields. */
import {
  ACTIVITY_TYPES,
  ActivityEnrichment,
  ActivitySession,
  ActivitySessionInput,
  CardioBlock,
  DISTANCE_SOURCES,
  MAX_ACTIVITY_PAUSES,
  MAX_ACTIVITY_SESSIONS_PER_DAY,
  SetHeartRate,
  WorkoutSessionInput,
  WorkoutSet,
  activityIssues,
} from '../../src/shared/schemas';

const NOW = Date.parse('2026-12-01T12:00:00Z');
const activity = {
  clientId: '6f1d3c4e-2b7a-4c1d-9e8f-0a1b2c3d4e5f',
  localDate: '2026-11-28',
  type: 'walk',
  startedAt: '2026-11-28T14:00:00.000Z',
  endedAt: '2026-11-28T14:40:00.000Z',
  movingSeconds: 2280,
  pauses: [{ from: '2026-11-28T14:20:00.000Z', to: '2026-11-28T14:22:00.000Z' }],
  source: 'nokaru',
} as const;
const enrichment = { avgHr: 118, maxHr: 151, activeKcal: 212.5, distanceM: 3150.2, from: ['com.huami.watch.hmwatchmanager'], readAt: '2026-11-28T15:10:00.000Z' };
const issues = (over: Record<string, unknown>) => activityIssues({ ...activity, ...over }, NOW).map((i) => i.path.join('.'));

describe('constants', () => {
  it('the nine types, 50 a day, 100 pauses', () => {
    expect(ACTIVITY_TYPES).toEqual(['walk', 'run', 'ride', 'hike', 'elliptical', 'row', 'swim', 'yoga', 'other']);
    expect(MAX_ACTIVITY_SESSIONS_PER_DAY).toBe(50);
    expect(MAX_ACTIVITY_PAUSES).toBe(100);
  });
});

describe('ActivitySessionInput', () => {
  it('a full and a minimal session parse; the optional fields default or stay absent', () => {
    expect(ActivitySessionInput.parse({ ...activity, distanceM: 3200.5, feel: 'ok', notes: ' Lake ', hcRecordId: 'r1', hcOrigin: 'com.sec.android.app.shealth', enrichment, timeZone: 'America/Chicago' })).toMatchObject({ notes: 'Lake' });
    const { pauses: _p, ...bare } = activity;
    expect(ActivitySessionInput.parse(bare).pauses).toEqual([]);
    expect(ActivitySession.safeParse({ ...activity, documentId: 'abc', updatedAt: '2026-11-28T15:00:00.000Z', deletedAt: null }).success).toBe(true);
  });

  it.each([
    ['type', { type: 'skydive' }],
    ['movingSeconds', { movingSeconds: 86_401 }],
    ['pauses', { pauses: Array.from({ length: 101 }, () => activity.pauses[0]) }],
    ['distanceM', { distanceM: 0 }],
    ['distanceM', { distanceM: 1.25 }],
    ['feel', { feel: 'great' }],
    ['source', { source: 'manual' }],
    ['hcOrigin', { hcOrigin: 'Zepp' }],
    ['hcRecordId', { hcRecordId: 'x'.repeat(129) }],
    ['notes', { notes: 'x'.repeat(501) }],
  ])('a bad %s is refused', (_f, over) => {
    expect(ActivitySessionInput.safeParse({ ...activity, ...over }).success).toBe(false);
  });

  it('unknown keys are dropped', () => {
    expect(ActivitySessionInput.parse({ ...activity, owner: 7, extra: 1 })).not.toHaveProperty('extra');
  });
});

describe('activityIssues: the rules across fields', () => {
  it('a valid session has none', () => {
    expect(issues({})).toEqual([]);
  });

  it.each([
    ['endedAt', { endedAt: '2026-11-28T13:59:00.000Z' }],
    ['endedAt', { endedAt: '2026-11-28T14:00:00.000Z', movingSeconds: 0, pauses: [] }],
    ['endedAt', { endedAt: '2026-11-29T14:00:01.000Z' }],
    ['movingSeconds', { movingSeconds: 2401 }],
    ['pauses.0.to', { pauses: [{ from: '2026-11-28T14:20:00.000Z', to: '2026-11-28T14:20:00.000Z' }] }],
    ['pauses.0', { pauses: [{ from: '2026-11-28T13:59:00.000Z', to: '2026-11-28T14:05:00.000Z' }] }],
    ['pauses.1.from', { pauses: [{ from: '2026-11-28T14:20:00.000Z', to: '2026-11-28T14:25:00.000Z' }, { from: '2026-11-28T14:24:00.000Z', to: '2026-11-28T14:26:00.000Z' }] }],
    ['pauses.1.from', { pauses: [{ from: '2026-11-28T14:30:00.000Z', to: '2026-11-28T14:31:00.000Z' }, { from: '2026-11-28T14:10:00.000Z', to: '2026-11-28T14:11:00.000Z' }] }],
    ['hcRecordId', { source: 'health_connect' }],
    ['localDate', { localDate: '2026-11-30' }],
    ['startedAt', { localDate: '2026-12-03', startedAt: '2026-12-03T12:00:01.000Z', endedAt: '2026-12-03T12:30:00.000Z', pauses: [] }],
    ['startedAt', { localDate: '2009-12-31', startedAt: '2009-12-31T10:00:00.000Z', endedAt: '2009-12-31T10:45:00.000Z', pauses: [] }],
  ])('%s is flagged', (path, over) => {
    expect(issues(over)).toContain(path);
  });

  it('the edges pass: back-to-back pauses, exactly 24 h, a localDate a day either side, a start up to a day ahead', () => {
    expect(issues({ pauses: [{ from: '2026-11-28T14:10:00.000Z', to: '2026-11-28T14:11:00.000Z' }, { from: '2026-11-28T14:11:00.000Z', to: '2026-11-28T14:12:00.000Z' }] })).toEqual([]);
    expect(issues({ endedAt: '2026-11-29T14:00:00.000Z', movingSeconds: 86_400, pauses: [] })).toEqual([]);
    expect(issues({ localDate: '2026-11-27' })).toEqual([]);
    expect(issues({ localDate: '2026-11-29' })).toEqual([]);
    expect(issues({ localDate: '2026-12-02', startedAt: '2026-12-02T11:00:00.000Z', endedAt: '2026-12-02T11:30:00.000Z', movingSeconds: 1500, pauses: [] })).toEqual([]);
  });

  it('messages name the field, never the value', () => {
    const text = JSON.stringify(activityIssues({ ...activity, movingSeconds: 98_765, localDate: '2026-11-30', source: 'health_connect' }, NOW));
    expect(text).not.toContain('98765');
    expect(text).not.toContain('2026-11-30');
  });
});

describe('ActivityEnrichment', () => {
  it('parses, defaults from to [], and drops unknown keys', () => {
    expect(ActivityEnrichment.parse({ avgHr: 100, readAt: enrichment.readAt, raw: [1] })).toEqual({ avgHr: 100, from: [], readAt: enrichment.readAt });
  });
  it.each([
    ['maxHr below avgHr', { ...enrichment, avgHr: 150, maxHr: 140 }],
    ['a heart rate of 19', { ...enrichment, avgHr: 19 }],
    ['10,000.1 kcal', { ...enrichment, activeKcal: 10_000.1 }],
    ['a bad package name', { ...enrichment, from: ['not a package'] }],
    ['11 package names', { ...enrichment, from: Array.from({ length: 11 }, (_, i) => `com.app.n${i}`) }],
    ['no readAt', { avgHr: 100 }],
  ])('%s is refused', (_n, value) => {
    expect(ActivityEnrichment.safeParse(value).success).toBe(false);
  });
});

describe('gym sessions: the new optional fields', () => {
  const set = { exerciseId: 'goblet-squat', setIndex: 0, warmup: false, weight: 35, unit: 'lb', reps: 10, done: true } as const;
  const block = { kind: 'finisher', minutes: 10, inclinePct: null, speed: null } as const;

  it('a set’s doneAt and a block’s startedAt and enrichment are optional and nullable', () => {
    expect(WorkoutSet.parse(set)).not.toHaveProperty('doneAt');
    expect(WorkoutSet.parse({ ...set, doneAt: '2026-11-28T08:12:00-06:00' }).doneAt).toBe('2026-11-28T08:12:00-06:00');
    expect(WorkoutSet.parse({ ...set, doneAt: null }).doneAt).toBeNull();
    expect(CardioBlock.parse(block)).not.toHaveProperty('startedAt');
    expect(CardioBlock.parse({ ...block, startedAt: '2026-11-28T08:50:00Z', enrichment }).enrichment).toEqual(enrichment);
  });

  it('a doneAt or startedAt without an offset is refused', () => {
    expect(WorkoutSet.safeParse({ ...set, doneAt: '2026-11-28T08:12:00' }).success).toBe(false);
    expect(CardioBlock.safeParse({ ...block, startedAt: 'yesterday' }).success).toBe(false);
  });
});

describe('heart-rate summaries (activity.md §2)', () => {
  it('a set’s hr: numbers only, bounded, max at least avg; unknown keys (raw samples) dropped', () => {
    expect(SetHeartRate.parse({ avg: 128, max: 151, recoveryDrop: 24, samples: [120, 130] })).toEqual({ avg: 128, max: 151, recoveryDrop: 24 });
    expect(SetHeartRate.parse({})).toEqual({});
    for (const bad of [{ avg: 19 }, { max: 251 }, { recoveryDrop: -1 }, { recoveryDrop: 201 }, { avg: 140, max: 130 }, { avg: 120.5 }]) {
      expect(SetHeartRate.safeParse(bad).success).toBe(false);
    }
    expect(WorkoutSet.parse({ exerciseId: 'goblet-squat', setIndex: 0, warmup: false, weight: 35, unit: 'lb', reps: 10, done: true, hr: { avg: 120 } }).hr).toEqual({ avg: 120 });
  });

  it('a session’s own enrichment is optional and nullable', () => {
    const session = { clientId: '6f1d3c4e-2b7a-4c1d-9e8f-0a1b2c3d4e5f', localDate: '2026-11-29', startedAt: '2026-11-29T17:00:00.000Z', endedAt: null, sequenceNo: 1, planWeek: 1 };
    expect(WorkoutSessionInput.parse(session)).not.toHaveProperty('enrichment');
    expect(WorkoutSessionInput.parse({ ...session, enrichment }).enrichment).toEqual(enrichment);
    expect(WorkoutSessionInput.parse({ ...session, enrichment: null }).enrichment).toBeNull();
  });
});

describe('distanceSource (activity.md §1a, v1.6)', () => {
  it('gps, health_connect or typed; null or absent; nothing else', () => {
    expect(DISTANCE_SOURCES).toEqual(['gps', 'health_connect', 'typed']);
    for (const distanceSource of DISTANCE_SOURCES) expect(ActivitySessionInput.safeParse({ ...activity, distanceM: 1200, distanceSource }).success).toBe(true);
    expect(ActivitySessionInput.safeParse({ ...activity, distanceM: 1200, distanceSource: null }).success).toBe(true);
    expect(ActivitySessionInput.safeParse({ ...activity, distanceM: 1200 }).success).toBe(true);
    for (const distanceSource of ['GPS', 'strava', '', 1, true]) expect(ActivitySessionInput.safeParse({ ...activity, distanceM: 1200, distanceSource }).success).toBe(false);
  });

  it('a pulled row with it parses; one from an older server without it too', () => {
    const row = { ...activity, distanceM: 1200, documentId: 'd1', updatedAt: '2026-11-28T15:00:00.000Z', deletedAt: null };
    expect(ActivitySession.parse({ ...row, distanceSource: 'gps' }).distanceSource).toBe('gps');
    expect(ActivitySession.parse(row).distanceSource).toBeUndefined();
  });
});

describe('effort (session-effort.md, v1.6)', () => {
  it('a whole number 0–10, null or absent, on activity and gym sessions; nothing else', () => {
    const gym = { clientId: '6f1d3c4e-2b7a-4c1d-9e8f-0a1b2c3d4e5f', localDate: '2026-11-28', startedAt: '2026-11-28T08:00:00.000Z', endedAt: null, sequenceNo: 1, planWeek: 1 };
    for (const effort of [0, 5, 10, null, undefined]) {
      expect(ActivitySessionInput.safeParse({ ...activity, effort }).success).toBe(true);
      expect(WorkoutSessionInput.safeParse({ ...gym, effort }).success).toBe(true);
    }
    for (const effort of [-1, 11, 5.5, '7', true]) {
      expect(ActivitySessionInput.safeParse({ ...activity, effort }).success).toBe(false);
      expect(WorkoutSessionInput.safeParse({ ...gym, effort }).success).toBe(false);
    }
  });

  it('pulled rows parse with it and without it (an older server)', () => {
    const row = { ...activity, documentId: 'd1', updatedAt: '2026-11-28T15:00:00.000Z', deletedAt: null };
    expect(ActivitySession.parse({ ...row, effort: 7 }).effort).toBe(7);
    expect(ActivitySession.parse(row).effort).toBeUndefined();
  });
});
