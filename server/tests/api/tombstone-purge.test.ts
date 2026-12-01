import { TYPES } from '../helpers/fixtures';
import { as, createUser } from '../helpers/users';
import { getStrapi, request, setupStrapi, teardownStrapi } from '../helpers/strapi';
import { PER_USER_UIDS } from '../../src/lib/per-user';
import { TOMBSTONE_RETENTION_DAYS, purgeTombstones } from '../../src/lib/account-data';
import cronTasks from '../../config/cron-tasks';

const DAY = 24 * 60 * 60 * 1000;

beforeAll(async () => {
  await setupStrapi();
});

afterAll(async () => {
  await teardownStrapi();
});

const uidOf = (path: string) => PER_USER_UIDS.find((uid) => path.endsWith(`/${(getStrapi().contentType(uid as never) as unknown as { info: { pluralName: string } }).info.pluralName}`))!;

it('deletes tombstones older than 90 days, keeps younger tombstones and live rows, in every per-user type', async () => {
  expect(TOMBSTONE_RETENTION_DAYS).toBe(90);
  const user = await createUser({ role: 'Member' });
  const now = new Date();
  const made: Array<{ uid: string; documentId: string; kind: 'old' | 'young' | 'live' }> = [];
  for (const t of TYPES) {
    const uid = uidOf(t.path);
    for (const kind of ['old', 'young', 'live'] as const) {
      const res = await request().post(t.path).set(as(user.token)).send({ data: t.input() });
      expect(res.status).toBe(201);
      const documentId = res.body.data.documentId as string;
      if (kind !== 'live') {
        const deletedAt = new Date(now.getTime() - (kind === 'old' ? 91 : 89) * DAY);
        await getStrapi().db.query(uid).update({ where: { documentId }, data: { deletedAt } });
      }
      made.push({ uid, documentId, kind });
    }
  }

  const done = await purgeTombstones(getStrapi(), now);
  expect(Object.keys(done).sort()).toEqual([...PER_USER_UIDS].sort());

  for (const row of made) {
    const exists = !!(await getStrapi().db.query(row.uid).findOne({ where: { documentId: row.documentId }, select: ['id'] }));
    expect([row.uid, row.kind, exists]).toEqual([row.uid, row.kind, row.kind !== 'old']);
  }
  // The purged rows' owner links are gone too
  for (const uid of PER_USER_UIDS) {
    expect(await getStrapi().db.query(uid).count({ where: { owner: { id: { $null: true } } } })).toBe(0);
  }
});

it('runs daily from config/cron-tasks.ts at 03:17 UTC, with cron on', () => {
  expect(cronTasks.purgeTombstones.options).toEqual({ rule: '17 3 * * *', tz: 'UTC' });
  expect(getStrapi().config.get('server.cron.enabled')).toBe(true);
  expect(getStrapi().config.get('server.cron.tasks')).toHaveProperty('purgeTombstones');
});
