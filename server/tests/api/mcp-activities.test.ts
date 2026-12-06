/**
 * The connector and activity sessions (docs/contracts/activity.md §5; security's conditions on
 * #334): `list_workouts` gains `activities` (first page only) and `cardio[].enrichment`. Activities
 * need `gym` at read **and** a grant consented on the wording that named them; Health Connect rows
 * and every `enrichment` need `health_connect`; package names, record ids and pauses never leave.
 */
import { ACTIVITY_CONSENT_VERSIONS } from '../../src/lib/mcp-areas';
import { CONSENT_AREAS_WORDING_VERSION, CONSENT_WRITE_WORDING_VERSION } from '../../src/plugins/end-users-mcp/server/lib/copy';
import { uuid } from '../helpers/fixtures';
import { WRITE_ALL, callTool, issueGrant, okOf, q, seedUser, type McpUser } from '../helpers/mcp';
import { getOwned } from '../../src/lib/owned';
import { getStrapi, setupStrapi, teardownStrapi } from '../helpers/strapi';

const ACTIVITY = 'api::activity-session.activity-session';
const SESSION = 'api::workout-session.workout-session';
const GRANT = 'plugin::end-users-mcp.mcp-grant';
const NEW = 'draft-B-areas-2026-12-01';
const READ_ALL = { ...WRITE_ALL, meals: 'read', weights: 'read', days_off: 'read' };
const ENRICHMENT = { avgHr: 118, maxHr: 151, activeKcal: 212.5, distanceM: 3150.2, from: ['com.huami.watch.hmwatchmanager'], readAt: '2026-11-28T15:10:00.000Z' };

let u: McpUser;

beforeAll(async () => {
  await setupStrapi();
  u = await seedUser('Activity reader');
  const base = { owner: u.id, localDate: '2026-11-28', movingSeconds: 1800, pauses: [{ from: '2026-11-28T14:10:00.000Z', to: '2026-11-28T14:12:00.000Z' }] };
  await q(ACTIVITY).create({ data: { ...base, clientId: uuid(), type: 'walk', startedAt: '2026-11-28T14:00:00.000Z', endedAt: '2026-11-28T14:35:00.000Z', source: 'nokaru', distanceM: 3200.5, feel: 'easy', notes: 'Lake loop', hcRecordId: 'hc-merged-1', hcOrigin: 'com.huami.watch.hmwatchmanager', enrichment: ENRICHMENT } });
  await q(ACTIVITY).create({ data: { ...base, clientId: uuid(), type: 'ride', startedAt: '2026-11-28T17:00:00.000Z', endedAt: '2026-11-28T17:40:00.000Z', source: 'health_connect', hcRecordId: 'hc-import-1', hcOrigin: 'com.sec.android.app.shealth', enrichment: ENRICHMENT } });
  await q(ACTIVITY).create({ data: { ...base, clientId: uuid(), type: 'run', startedAt: '2026-11-28T19:00:00.000Z', endedAt: '2026-11-28T19:30:00.000Z', source: 'nokaru', deletedAt: new Date() } });
  await q(SESSION).create({
    data: {
      owner: u.id,
      clientId: uuid(),
      localDate: '2026-11-28',
      startedAt: '2026-11-28T08:00:00.000Z',
      endedAt: '2026-11-28T09:00:00.000Z',
      sequenceNo: 1,
      planWeek: 1,
      enrichment: ENRICHMENT,
      sets: [{ exerciseId: 'goblet-squat', setIndex: 0, warmup: false, weight: 35, unit: 'lb', reps: 10, done: true, hr: { avg: 128, max: 151, recoveryDrop: 24 } }],
      cardio: [{ kind: 'finisher', minutes: 10, inclinePct: null, speed: null, enrichment: ENRICHMENT }],
    },
  });
});
afterAll(async () => {
  await teardownStrapi();
});

/** A grant with `areas`, consented on `version` (null: none stored), and `list_workouts` for 2026-11-28. */
const listAs = async (areas: Record<string, string> | null, version: string | null, healthConnect = false) => {
  const g = await issueGrant(u, areas, 'nokaru.read');
  await q(GRANT).update({ where: { id: g.grantId }, data: { consentVersion: version, includeHealthConnect: healthConnect } });
  return okOf(await callTool(g.raw, 'list_workouts', { from: '2026-11-27', to: '2026-11-29' }));
};

it('the allowlist holds the plugin’s current per-area wording versions, and every earlier one that named activities', () => {
  expect(ACTIVITY_CONSENT_VERSIONS).toEqual(expect.arrayContaining([CONSENT_AREAS_WORDING_VERSION, CONSENT_WRITE_WORDING_VERSION]));
  // draft-B named activities first; draft-C added the Recipes row (mcp-recipes.md §1); draft-C-12-03
  // (water) and draft-D (recipes) were never served; draft-E is the 1.8 cut's screen; draft-F is
  // draft-E's with the gym write line, served only while NOKARU_PUSHUP_RUNG is on (profile.md
  // `pushupRung`). Nothing else
  expect([...ACTIVITY_CONSENT_VERSIONS].sort()).toEqual([
    'draft-B-areas-2026-12-01',
    'draft-B-areas-write-2026-12-01',
    'draft-C-areas-2026-12-04',
    'draft-C-areas-write-2026-12-03',
    'draft-C-areas-write-2026-12-04',
    'draft-D-areas-write-2026-12-05',
    'draft-E-areas-2026-12-05',
    'draft-E-areas-write-2026-12-05',
    'draft-F-areas-2026-12-05',
    'draft-F-areas-write-2026-12-05',
  ]);
});

it.each([
  ['the legacy grant (areas null)', null, 'draft-A-2026-11-29'],
  ['M7a’s per-area wording', READ_ALL, 'draft-A-areas-2026-12-01'],
  ['M7b’s write wording', WRITE_ALL, 'draft-A-areas-write-2026-12-01'],
  ['no version stored', READ_ALL, null],
  ['an unknown later-looking version', READ_ALL, 'draft-Z-areas-2099-01-01'],
])('%s: activities is [] even with gym at read; sessions still list', async (_n, areas, version) => {
  const out = await listAs(areas, version);
  expect(out.activities).toEqual([]);
  expect(out.activitiesTruncated).toBe(false);
  expect(out.sessions).toHaveLength(1);
});

it('the 1.4.0 wording: Nokaru activities listed, the Health Connect import hidden, every enrichment null without health_connect', async () => {
  const out = await listAs(READ_ALL, NEW);
  expect(out.activities).toEqual([
    { date: '2026-11-28', type: 'walk', startedAt: '2026-11-28T14:00:00.000Z', endedAt: '2026-11-28T14:35:00.000Z', movingMinutes: 30, distanceKm: 3.2, distanceSource: null, feel: 'easy', effort: null, userNote: expect.anything(), enrichment: null },
  ]);
  expect(out.sessions[0].cardio[0].enrichment).toBeNull();
  // The session's own enrichment and each set's heart rate: health data, null without health_connect
  expect(out.sessions[0].enrichment).toBeNull();
  expect(out.sessions[0].exercises[0].sets[0].hr).toBeNull();
});

it('with health_connect: the import is listed and enrichment shows heart rate, kcal and distance', async () => {
  const out = await listAs({ ...READ_ALL, health_connect: 'read' }, 'draft-B-areas-write-2026-12-01', true);
  expect(out.activities.map((a: { type: string }) => a.type)).toEqual(['walk', 'ride']);
  const summary = { avgHr: 118, maxHr: 151, activeKcal: 212.5, totalKcal: null, distanceKm: 3.15 };
  expect(out.activities[0].enrichment).toEqual(summary);
  expect(out.sessions[0].cardio[0].enrichment).toEqual(summary);
  expect(out.sessions[0].enrichment).toEqual(summary);
  expect(out.sessions[0].exercises[0].sets[0].hr).toEqual({ avg: 128, max: 151, recoveryDrop: 24 });
});

it('never returns hcOrigin, from, hcRecordId, pauses or clientId', async () => {
  const out = await listAs({ ...READ_ALL, health_connect: 'read' }, NEW, true);
  const text = JSON.stringify(out);
  for (const leak of ['hcOrigin', 'hcRecordId', 'pauses', 'clientId', '"from"', 'com.huami', 'com.sec.android', 'hc-merged-1', 'hc-import-1']) expect(text).not.toContain(leak);
});

it('without gym: no activities and no sessions (the tool is hidden from such a grant)', async () => {
  const g = await issueGrant(u, { ...READ_ALL, gym: 'none' }, 'nokaru.read');
  await q(GRANT).update({ where: { id: g.grantId }, data: { consentVersion: NEW } });
  const answer = await callTool(g.raw, 'list_workouts', { from: '2026-11-27', to: '2026-11-29' });
  expect(JSON.stringify(answer)).not.toContain('Lake loop');
});

describe('distanceSource (activity.md §1a): a Health Connect distance is Health Connect data', () => {
  const day = '2026-11-20';
  beforeAll(async () => {
    const base = { owner: u.id, localDate: day, movingSeconds: 1800, pauses: [], source: 'nokaru' };
    await q(ACTIVITY).create({ data: { ...base, clientId: uuid(), type: 'run', startedAt: `${day}T07:00:00.000Z`, endedAt: `${day}T07:30:00.000Z`, distanceM: 5000, distanceSource: 'gps' } });
    await q(ACTIVITY).create({ data: { ...base, clientId: uuid(), type: 'walk', startedAt: `${day}T12:00:00.000Z`, endedAt: `${day}T12:30:00.000Z`, distanceM: 2100, distanceSource: 'health_connect' } });
    await q(ACTIVITY).create({ data: { ...base, clientId: uuid(), type: 'ride', startedAt: `${day}T17:00:00.000Z`, endedAt: `${day}T17:30:00.000Z`, distanceM: 12000, distanceSource: 'typed' } });
  });
  const list = async (areas: Record<string, string>, healthConnect: boolean) => {
    const g = await issueGrant(u, areas, 'nokaru.read');
    await q(GRANT).update({ where: { id: g.grantId }, data: { consentVersion: NEW, includeHealthConnect: healthConnect } });
    const out = okOf(await callTool(g.raw, 'list_workouts', { from: day, to: day }));
    return out.activities.map((a: { type: string; distanceKm: number | null; distanceSource: string | null }) => [a.type, a.distanceKm, a.distanceSource]);
  };

  it('without health_connect: gps and typed show; a Health Connect distance and its source are null', async () => {
    expect(await list(READ_ALL, false)).toEqual([
      ['run', 5, 'gps'],
      ['walk', null, null],
      ['ride', 12, 'typed'],
    ]);
  });

  it('a read that selects the distance without its source gets no distance without health_connect: it fails closed (QA 3 on #403)', async () => {
    const run = (await q(ACTIVITY).findOne({ where: { localDate: day, type: 'run' } })) as { documentId: string };
    const reader = { userId: u.id, areas: READ_ALL, consentVersion: NEW };
    expect(await getOwned(getStrapi(), ACTIVITY, reader as never, run.documentId, ['distanceM'])).toMatchObject({ distanceM: null });
    expect(await getOwned(getStrapi(), ACTIVITY, reader as never, run.documentId, ['distanceM', 'distanceSource'])).toMatchObject({ distanceM: 5000, distanceSource: 'gps' });
    const withHc = { userId: u.id, areas: { ...READ_ALL, health_connect: 'read' }, consentVersion: NEW };
    expect(Number((await getOwned<{ distanceM: unknown }>(getStrapi(), ACTIVITY, withHc as never, run.documentId, ['distanceM']))?.distanceM)).toBe(5000);
  });

  it('with health_connect: all three, with their sources', async () => {
    expect(await list({ ...READ_ALL, health_connect: 'read' }, true)).toEqual([
      ['run', 5, 'gps'],
      ['walk', 2.1, 'health_connect'],
      ['ride', 12, 'typed'],
    ]);
  });
});

describe('effort on the connector (session-effort.md §2): the gym area, no health_connect needed', () => {
  it('list_workouts shows a session’s and an activity’s rating; a stored value that isn’t 0–10 reads null', async () => {
    const day = '2026-11-10';
    await q(ACTIVITY).create({ data: { owner: u.id, clientId: uuid(), localDate: day, type: 'run', startedAt: `${day}T07:00:00.000Z`, endedAt: `${day}T07:30:00.000Z`, movingSeconds: 1800, pauses: [], source: 'nokaru', effort: 7 } });
    await q(SESSION).create({ data: { owner: u.id, clientId: uuid(), localDate: day, startedAt: `${day}T08:00:00.000Z`, endedAt: `${day}T09:00:00.000Z`, sequenceNo: 40, planWeek: 12, sets: [], cardio: [], effort: 9 } });
    const g = await issueGrant(u, READ_ALL, 'nokaru.read');
    await q(GRANT).update({ where: { id: g.grantId }, data: { consentVersion: NEW } });
    const out = okOf(await callTool(g.raw, 'list_workouts', { from: day, to: day }));
    expect(out.activities.map((a: { effort: number | null }) => a.effort)).toEqual([7]);
    expect(out.sessions.map((s: { effort: number | null }) => s.effort)).toEqual([9]);
    // Written past the API: never returned raw
    await getStrapi().db.connection('activity_sessions').where({ local_date: day }).update({ effort: 42 });
    expect(okOf(await callTool(g.raw, 'list_workouts', { from: day, to: day })).activities[0].effort).toBeNull();
  });
});
