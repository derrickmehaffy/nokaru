import { devAdminDecision, isLocalDatabase, seedDevAdmin } from '../../src/bootstrap/dev-admin';
import { getStrapi, request, setupStrapi, teardownStrapi } from '../helpers/strapi';

// Test-only values (never the owner's): the seed reads whatever the environment gives it
const EMAIL = 'dev.seed@example.test';
const PASSWORD = 'Dev-seed-Passw0rd!';
const DEV = { NODE_ENV: 'development', SEED_DEV_ADMIN: 'true', DEV_ADMIN_EMAIL: EMAIL, DEV_ADMIN_PASSWORD: PASSWORD };
const SQLITE = { client: 'sqlite', connection: {} };
const pg = (url: string) => ({ client: 'postgres', connection: { connectionString: url, host: 'localhost' } });

describe('isLocalDatabase', () => {
  it.each<[string, unknown, boolean]>([
    ['sqlite', SQLITE, true],
    ['postgres on localhost', pg('postgres://u:p@localhost:5432/db'), true],
    ['postgres on 127.0.0.1', pg('postgres://u:p@127.0.0.1:55437/db'), true],
    ['postgres on ::1', pg('postgres://u:p@[::1]:5432/db'), true],
    ['postgres by host, no URL', { client: 'postgres', connection: { host: '127.0.0.1' } }, true],
    // The URL wins over the host default (database.ts always sets host: localhost)
    ['a remote URL with the localhost host default', pg('postgres://u:p@db.example.com:5432/db'), false],
    ['a remote host', { client: 'postgres', connection: { host: 'db.internal' } }, false],
    ['an unparseable URL', pg('not a url'), false],
    ['no connection config', undefined, false],
  ])('%s', (_name, db, local) => {
    expect(isLocalDatabase(db as never)).toBe(local);
  });
});

describe('devAdminDecision', () => {
  it('seeds when every condition holds', () => {
    expect(devAdminDecision(DEV, SQLITE)).toEqual({ seed: true, email: EMAIL, password: PASSWORD });
  });

  it.each<[string, Record<string, string | undefined>, unknown, string]>([
    ['production (Strapi Cloud)', { ...DEV, NODE_ENV: 'production' }, SQLITE, 'not_development'],
    ['test', { ...DEV, NODE_ENV: 'test' }, SQLITE, 'not_development'],
    ['no NODE_ENV', { ...DEV, NODE_ENV: undefined }, SQLITE, 'not_development'],
    ['the flag unset', { ...DEV, SEED_DEV_ADMIN: undefined }, SQLITE, 'flag_off'],
    ['the flag not exactly "true"', { ...DEV, SEED_DEV_ADMIN: '1' }, SQLITE, 'flag_off'],
    ['a remote database', DEV, pg('postgres://u:p@db.example.com:5432/db'), 'remote_database'],
    ['no email', { ...DEV, DEV_ADMIN_EMAIL: undefined }, SQLITE, 'no_credentials'],
    ['no password', { ...DEV, DEV_ADMIN_PASSWORD: '' }, SQLITE, 'no_credentials'],
  ])('skips with %s', (_name, env, db, reason) => {
    expect(devAdminDecision(env as NodeJS.ProcessEnv, db as never)).toEqual({ seed: false, reason });
  });
});

describe('seedDevAdmin (on the test database, which is local)', () => {
  beforeAll(async () => {
    await setupStrapi();
  });

  afterAll(async () => {
    await teardownStrapi();
  });

  const admins = () => getStrapi().db.query('admin::user').count();

  it('does nothing outside development: the test run itself seeded no admin', async () => {
    expect(await seedDevAdmin(getStrapi(), { ...DEV, NODE_ENV: 'production' })).toBe('not_development');
    expect(await seedDevAdmin(getStrapi(), { ...DEV, SEED_DEV_ADMIN: undefined })).toBe('flag_off');
    expect(await admins()).toBe(0);
  });

  it('creates a super admin who can sign in, once', async () => {
    expect(await seedDevAdmin(getStrapi(), DEV)).toBe('created');
    const login = await request().post('/admin/login').send({ email: EMAIL, password: PASSWORD });
    expect(login.status).toBe(200);
    const user = await getStrapi().db.query('admin::user').findOne({ where: { email: EMAIL }, populate: ['roles'] });
    expect(user.roles.map((r: { code: string }) => r.code)).toEqual(['strapi-super-admin']);
  });

  it('skips when an admin already exists', async () => {
    expect(await seedDevAdmin(getStrapi(), { ...DEV, DEV_ADMIN_EMAIL: 'other@example.test' })).toBe('admin_exists');
    expect(await admins()).toBe(1);
  });

  it('admin.autoOpen is false, so no browser opens on start', () => {
    expect(getStrapi().config.get('admin.autoOpen')).toBe(false);
  });
});
