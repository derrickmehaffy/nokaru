/**
 * Training plans (training-plans.md §2, §7) only toward a server that announces `trainingPlans`: no
 * pull and no push otherwise, and a session's plan fields are neither sent nor requested. With it,
 * plans are pulled (the web builds them) and a switch reaches the server as `active` alone.
 */
import { PLAN_TEMPLATES } from '@nokaru/shared';

import { resetAppConfig, useAppConfig } from '@/features/appConfig/appConfig';
import { workoutSessions } from '@/features/gym/schema';
import { activePlan, planRowsAll, setActivePlan } from '@/features/gym/trainingPlans';

import { useSession } from '../../state/session';
import { setClock } from '../clock';
import { createDb, type Db } from '../db';
import { enqueue, failedCount } from '../outbox';
import { outbox } from '../schema';
import { entityOff, requestFields, resetSyncRuntime, syncAll } from '../sync';
import { createFakeServer, type FakeServer } from './fakeServer';

const AT = '2026-12-17T15:00:00.000Z';
const content = PLAN_TEMPLATES.find((t) => t.id === 'two-day-minimal')!.plan;
let db: Db;
let server: FakeServer;

beforeEach(() => {
  setClock(() => Date.parse(AT));
  resetSyncRuntime();
  resetAppConfig();
  useAppConfig.setState({ gymRepeats: true });
  useSession.setState({ role: 'Member', expired: false });
  db = createDb('memory');
  server = createFakeServer();
});
afterEach(() => setClock(null));

const seedPlan = (clientId: string, extra: Record<string, unknown> = {}) =>
  server.seed('training-plans', { clientId, name: 'Example plan', source: 'template', templateId: 'two-day-minimal', ...content, active: false, revision: 1, ...extra });
const planRequests = () => server.requests.filter((r) => r.path.startsWith('/api/training-plans'));
const PLAN_FIELDS = ['planId', 'planDay', 'planRevision', 'planWeekNo'];

it('without trainingPlans: no plan request, and sessions neither request nor send the plan fields', async () => {
  seedPlan('c0000000-0000-4000-8000-0000000000a1', { active: true });
  expect(entityOff('training_plans')).toBe(true);
  expect(requestFields('workout_sessions').filter((f) => PLAN_FIELDS.includes(f))).toEqual([]);
  await syncAll(db, server.api);
  expect(planRequests()).toEqual([]);
  expect(planRowsAll(db)).toEqual([]);
  expect(activePlan(db)).toBeNull();
});

it('with trainingPlans: plans are pulled, the active one runs, and the session fields are requested', async () => {
  useAppConfig.setState({ trainingPlans: true });
  const srv = seedPlan('c0000000-0000-4000-8000-0000000000a1', { active: true });
  seedPlan('c0000000-0000-4000-8000-0000000000a2', { name: 'Another plan' });
  await syncAll(db, server.api);
  expect(planRowsAll(db).map((r) => r.name)).toEqual(['Another plan', 'Example plan']);
  expect(activePlan(db)).toMatchObject({ documentId: srv.documentId, revision: 1, weeks: content.weeks });
  expect(requestFields('workout_sessions')).toEqual(expect.arrayContaining(PLAN_FIELDS));
});

it('a switch goes out as active alone, and nothing fails', async () => {
  useAppConfig.setState({ trainingPlans: true });
  seedPlan('c0000000-0000-4000-8000-0000000000a1', { active: true });
  seedPlan('c0000000-0000-4000-8000-0000000000a2');
  await syncAll(db, server.api);
  setActivePlan(db, 'c0000000-0000-4000-8000-0000000000a2');
  await syncAll(db, server.api);
  const puts = planRequests().filter((r) => r.method === 'PUT');
  expect(puts.map((r) => r.body)).toEqual([{ data: { active: true } }]);
  expect(failedCount(db)).toBe(0);
  expect(db.select().from(outbox).all()).toEqual([]);
});

it('a plan session sends its four plan fields only while the server announces trainingPlans', async () => {
  const sessionFor = (clientId: string) => ({
    clientId,
    localDate: '2026-12-17',
    startedAt: AT,
    endedAt: AT,
    sequenceNo: 1,
    planWeek: 1,
    sets: [{ exerciseId: 'leg-press', setIndex: 1, warmup: false, weight: 50, unit: 'kg', reps: 10, done: true }],
    cardio: [],
    planId: 'abc123',
    planDay: 'one',
    planRevision: 2,
    planWeekNo: 1,
  });
  const bodies = () => server.requests.filter((r) => r.path.startsWith('/api/workout-sessions') && r.method === 'POST').map((r) => (r.body as { data: Record<string, unknown> }).data);

  await enqueue(db, { entity: 'workout_sessions', clientId: 'c0000000-0000-4000-8000-0000000000b1', op: 'create', payload: sessionFor('c0000000-0000-4000-8000-0000000000b1') });
  await syncAll(db, server.api);
  expect(Object.keys(bodies()[0]).filter((k) => PLAN_FIELDS.includes(k))).toEqual([]);

  useAppConfig.setState({ trainingPlans: true });
  await enqueue(db, { entity: 'workout_sessions', clientId: 'c0000000-0000-4000-8000-0000000000b2', op: 'create', payload: sessionFor('c0000000-0000-4000-8000-0000000000b2') });
  await syncAll(db, server.api);
  expect(bodies()[1]).toMatchObject({ planId: 'abc123', planDay: 'one', planRevision: 2, planWeekNo: 1 });
  // The local row keeps them either way
  expect(db.select().from(workoutSessions).all().map((r) => r.planId)).toEqual(['abc123', 'abc123']);
});
