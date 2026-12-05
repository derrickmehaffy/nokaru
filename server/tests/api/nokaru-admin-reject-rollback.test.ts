/**
 * Security's probe on #132: a reject whose audit row can't be written leaves the account (and its
 * sessions) in place, and a Pending account that owns any row is never deleted.
 */
import { getStrapi, setupStrapi, teardownStrapi } from '../helpers/strapi';
import { createUser } from '../helpers/users';

beforeAll(async () => {
  await setupStrapi();
});
afterAll(async () => {
  await teardownStrapi();
});

const USER = 'plugin::end-users.user';
const SESSION = 'plugin::end-users.session';

it('reject rolls back the delete when the audit write fails: the user and its sessions survive', async () => {
  const u = await createUser({ role: 'Pending' });
  const sessionsBefore = await getStrapi().db.query(SESSION).count({ where: { userId: u.documentId } });
  expect(sessionsBefore).toBeGreaterThan(0);
  const audit = getStrapi().plugin('nokaru-admin').service('audit');
  const original = audit.record;
  audit.record = async () => {
    throw new Error('audit down');
  };
  let threw = false;
  try {
    await getStrapi().plugin('nokaru-admin').service('signups').reject(1, u.documentId);
  } catch {
    threw = true;
  } finally {
    audit.record = original;
  }
  expect(threw).toBe(true);
  expect(await getStrapi().db.query(USER).findOne({ where: { documentId: u.documentId } })).toBeTruthy();
  expect(await getStrapi().db.query(SESSION).count({ where: { userId: u.documentId } })).toBe(sessionsBefore);
});

it('reject refuses a Pending account that owns a per-user row', async () => {
  const u = await createUser({ role: 'Pending' });
  const row = await getStrapi().db.query(USER).findOne({ where: { documentId: u.documentId } });
  await getStrapi().db.query('api::weight-entry.weight-entry').create({
    data: { owner: row.id, kg: 60, localDate: '2026-11-01', source: 'manual', clientId: crypto.randomUUID() },
  });
  const out = await getStrapi().plugin('nokaru-admin').service('signups').reject(1, u.documentId);
  expect(out.result).toBe('has_data');
  expect(await getStrapi().db.query(USER).findOne({ where: { documentId: u.documentId } })).toBeTruthy();
});
