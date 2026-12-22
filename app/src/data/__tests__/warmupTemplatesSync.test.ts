/**
 * Saved warm-ups per lift (warmup-templates.md, #976) only toward a server that announces
 * `warmupTemplates`: nothing saved, read or sent otherwise. With it they sync both ways; saving again
 * updates the lift's one row; a second live row for a lift is a 409 `already_exists` the app adopts;
 * "Use the standard warm-up" reaches the server as a tombstone. Synthetic data.
 */
import { resetAppConfig, useAppConfig } from '@/features/appConfig/appConfig';
import {
  canSaveWarmupTemplate,
  removeWarmupTemplate,
  saveWarmupTemplate,
  templateOf,
  warmupTemplateFor,
} from '@/features/gym/warmupTemplates';
import { warmupTemplates } from '@/features/gym/warmupTemplatesSchema';

import { useSession } from '../../state/session';
import { setClock } from '../clock';
import { createDb, type Db } from '../db';
import { validateInput } from '../inputValidators';
import { failedCount } from '../outbox';
import { outbox } from '../schema';
import { entityOff, resetSyncRuntime, syncAll } from '../sync';
import { createFakeServer, type FakeServer } from './fakeServer';

const AT = '2026-12-22T15:00:00.000Z';
const RAMP = [
  { pct: 50, reps: 8 },
  { pct: 75, reps: 4 },
];
let db: Db;
let server: FakeServer;

beforeEach(() => {
  setClock(() => Date.parse(AT));
  resetSyncRuntime();
  resetAppConfig();
  useSession.setState({ role: 'Member', expired: false });
  db = createDb('memory');
  server = createFakeServer();
});
afterEach(() => setClock(null));

const requests = () => server.requests.filter((r) => r.path.startsWith('/api/warmup-templates'));
const queued = () => db.select().from(outbox).all().filter((o) => o.entity === 'warmup_templates');

it('without warmupTemplates: nothing is offered, saved, read or requested', async () => {
  expect(entityOff('warmup_templates')).toBe(true);
  expect(canSaveWarmupTemplate('leg-press')).toBe(false);
  expect(() => saveWarmupTemplate(db, 'leg-press', RAMP)).toThrow();
  expect(warmupTemplateFor(db, 'leg-press')).toBeNull();
  await syncAll(db, server.api);
  expect(requests()).toEqual([]);
  expect(queued()).toEqual([]);
});

it('with it: saved, pushed and pulled; saving again updates the one row; removing is a tombstone', async () => {
  useAppConfig.setState({ warmupTemplates: true });
  expect(canSaveWarmupTemplate('leg-press')).toBe(true);
  const saved = saveWarmupTemplate(db, 'leg-press', RAMP);
  expect(warmupTemplateFor(db, 'leg-press')).toEqual({ clientId: saved.clientId, exerciseId: 'leg-press', sets: RAMP });
  await syncAll(db, server.api);
  expect(requests().some((r) => r.method === 'POST')).toBe(true);
  expect(server.liveRows('warmup-templates').map((r) => [r.exerciseId, r.sets])).toEqual([['leg-press', RAMP]]);

  saveWarmupTemplate(db, 'leg-press', [{ pct: 60, reps: 6 }]);
  expect(db.select().from(warmupTemplates).all()).toHaveLength(1);
  await syncAll(db, server.api);
  expect(server.liveRows('warmup-templates').map((r) => r.sets)).toEqual([[{ pct: 60, reps: 6 }]]);

  expect(removeWarmupTemplate(db, 'leg-press')).toBe(true);
  expect(warmupTemplateFor(db, 'leg-press')).toBeNull();
  await syncAll(db, server.api);
  expect(server.liveRows('warmup-templates')).toEqual([]);
  expect(failedCount(db)).toBe(0);
});

it('a template saved on another phone is pulled in and used', async () => {
  useAppConfig.setState({ warmupTemplates: true });
  server.seed('warmup-templates', { clientId: 'c0000000-0000-4000-8000-00000000001a', exerciseId: 'leg-press', sets: RAMP });
  await syncAll(db, server.api);
  expect(warmupTemplateFor(db, 'leg-press')?.sets).toEqual(RAMP);
});

it('409 already_exists on exerciseId: the server row is adopted, one live row, nothing failed', async () => {
  useAppConfig.setState({ warmupTemplates: true });
  server.enforceNaturalKeys = true;
  const cid = 'c0000000-0000-4000-8000-00000000001b';
  const srv = server.seed('warmup-templates', { clientId: cid, exerciseId: 'leg-press', sets: RAMP });
  saveWarmupTemplate(db, 'leg-press', [{ pct: 40, reps: 10 }]);
  await syncAll(db, server.api);
  expect(failedCount(db)).toBe(0);
  const live = db.select().from(warmupTemplates).all().filter((r) => !r.deletedAt);
  expect(live.map((r) => [r.clientId, r.documentId])).toEqual([[cid, srv.documentId]]);
  expect(server.liveRows('warmup-templates')).toHaveLength(1);
});

it('the input check: external-load plan lifts only, 1–2 rising sets in range, strict', () => {
  useAppConfig.setState({ warmupTemplates: true });
  const create = (over: Record<string, unknown>) => validateInput('warmup_templates', { clientId: 'c0000000-0000-4000-8000-00000000001c', exerciseId: 'leg-press', sets: RAMP, ...over }, 'create');
  expect(create({})).toBeNull();
  expect(create({ exerciseId: 'assisted-pullup' })).not.toBeNull();
  expect(create({ exerciseId: 'not-a-lift' })).not.toBeNull();
  expect(create({ sets: [] })).not.toBeNull();
  expect(create({ sets: [...RAMP, { pct: 90, reps: 2 }] })).not.toBeNull();
  expect(create({ sets: [{ pct: 75, reps: 4 }, { pct: 50, reps: 8 }] })).not.toBeNull();
  expect(create({ sets: [{ pct: 52, reps: 8 }] })).not.toBeNull();
  expect(create({ sets: [{ pct: 50, reps: 8, weight: 60 }] })).not.toBeNull();
  expect(create({ note: 'x' })).not.toBeNull();
  expect(validateInput('warmup_templates', { sets: RAMP }, 'update')).toBeNull();
  expect(validateInput('warmup_templates', { sets: RAMP, exerciseId: 'leg-press' }, 'update')).not.toBeNull();
  expect(() => saveWarmupTemplate(db, 'assisted-pullup', RAMP)).toThrow();
  expect(queued()).toEqual([]);
});

it('a stored row this build can’t read whole is ignored, never applied half-read', () => {
  const row = { clientId: 'x', documentId: 'd', updatedAt: AT, deletedAt: null, exerciseId: 'leg-press', sets: [{ pct: 50, reps: 8, extra: 1 }] };
  expect(templateOf(row)).toBeNull();
  expect(templateOf({ ...row, sets: RAMP, exerciseId: 'assisted-pullup' })).toBeNull();
  expect(templateOf({ ...row, sets: RAMP })).toEqual({ clientId: 'x', exerciseId: 'leg-press', sets: RAMP });
});
