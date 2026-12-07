import { HealthResponse } from '../../src/shared/schemas';
import { emailConfig } from '../../src/lib/email-config';
import { request, setupStrapi, teardownStrapi } from '../helpers/strapi';

const FINGERPRINTS = [
  'AA:BB:CC:DD:EE:FF:00:11:22:33:44:55:66:77:88:99:AA:BB:CC:DD:EE:FF:00:11:22:33:44:55:66:77:88:99',
  '11:22:33:44:55:66:77:88:99:00:AA:BB:CC:DD:EE:FF:11:22:33:44:55:66:77:88:99:00:AA:BB:CC:DD:EE:FF',
];

beforeAll(async () => {
  process.env.ANDROID_APP_ID = 'app.nokaru';
  process.env.ANDROID_CERT_SHA256 = FINGERPRINTS.join(', ');
  await setupStrapi();
});

afterAll(async () => {
  await teardownStrapi();
});

it('GET /api/health → 200 {ok:true, strapiVersion:string, serverTime}', async () => {
  const before = Date.now();
  const res = await request().get('/api/health');
  expect(res.status).toBe(200);
  const body = HealthResponse.parse(res.body);
  expect(body.strapiVersion).toMatch(/^0\.0\.0-experimental\./);
  expect(Math.abs(Date.parse(body.serverTime) - before)).toBeLessThan(5_000);
  expect(Object.keys(res.body).sort()).toEqual(['commit', 'ok', 'serverTime', 'source', 'strapiVersion']);
  expect(body.commit).toMatch(/^([0-9a-f]{7}|unknown)$/);
  expect(body.source).toMatch(/^(sha256:[0-9a-f]{64}|unknown)$/);
});

// A failed assertion never leaves the flag on for the next test (Security on #696)
afterEach(() => {
  delete process.env.NOKARU_HEALTH_PARTS;
});

it('GET /api/health?parts=1 answers the plain keys while NOKARU_HEALTH_PARTS is unset (off by default)', async () => {
  delete process.env.NOKARU_HEALTH_PARTS;
  for (const q of ['?parts=1', '']) {
    const res = await request().get(`/api/health${q}`);
    expect(Object.keys(res.body).sort()).toEqual(['commit', 'ok', 'serverTime', 'source', 'strapiVersion']);
  }
  process.env.NOKARU_HEALTH_PARTS = 'off';
  expect(Object.keys((await request().get('/api/health?parts=1')).body)).not.toContain('sourceParts');
  delete process.env.NOKARU_HEALTH_PARTS;
});

it('with NOKARU_HEALTH_PARTS set, ?parts=1 adds sourceParts (the fingerprint by folder, or null without a build); anything else leaves the plain answer', async () => {
  process.env.NOKARU_HEALTH_PARTS = '1';
  const res = await request().get('/api/health?parts=1');
  expect(res.status).toBe(200);
  expect(Object.keys(res.body).sort()).toEqual(['commit', 'ok', 'serverTime', 'source', 'sourceParts', 'strapiVersion']);
  const parts = res.body.sourceParts as Record<string, { files: number; sha256: string }> | null;
  if (parts !== null) {
    for (const [key, part] of Object.entries(parts)) {
      expect(key.length).toBeGreaterThan(0);
      expect(Object.keys(part).sort()).toEqual(['files', 'sha256']);
      expect(part.sha256).toMatch(/^[0-9a-f]{64}$/);
    }
  }
  for (const q of ['', '?parts=0', '?parts=true', '?parts=1&parts=1', '?other=1']) {
    const plain = await request().get(`/api/health${q}`);
    expect(Object.keys(plain.body).sort()).toEqual(['commit', 'ok', 'serverTime', 'source', 'strapiVersion']);
  }
  delete process.env.NOKARU_HEALTH_PARTS;
});

it('GET /api/health needs no token and ignores a bad one', async () => {
  expect((await request().get('/api/health').set('Authorization', 'Bearer nope.nope')).status).toBe(200);
});

it('GET /.well-known/assetlinks.json → 200 with package_name app.nokaru and the fingerprints from env', async () => {
  const res = await request().get('/.well-known/assetlinks.json');
  expect(res.status).toBe(200);
  expect(res.headers['content-type']).toMatch(/application\/json/);
  expect(res.body).toEqual([
    {
      relation: ['delegate_permission/common.handle_all_urls'],
      target: { namespace: 'android_app', package_name: 'app.nokaru', sha256_cert_fingerprints: FINGERPRINTS },
    },
  ]);
});

it('HEAD on assetlinks.json answers 200 with no body', async () => {
  const res = await request().head('/.well-known/assetlinks.json');
  expect(res.status).toBe(200);
  expect(res.headers['content-type']).toMatch(/application\/json/);
  expect(res.text ?? '').toBe('');
});

it('assetlinks.json is served at the root, not under /api', async () => {
  expect((await request().get('/api/.well-known/assetlinks.json')).status).toBe(404);
});

describe('App Links boot warning', () => {
  it('warns in production when no certificate fingerprint is set', async () => {
    const { appLinksWarning } = await import('../../src/lib/boot-warnings');
    expect(appLinksWarning({ NODE_ENV: 'production', ANDROID_CERT_SHA256: ' ' } as NodeJS.ProcessEnv)).toMatch(/ANDROID_CERT_SHA256 is empty/);
    expect(appLinksWarning({ NODE_ENV: 'production', ANDROID_CERT_SHA256: 'AA:BB' } as NodeJS.ProcessEnv)).toBeNull();
    expect(appLinksWarning({ NODE_ENV: 'development' } as NodeJS.ProcessEnv)).toBeNull();
  });
});

describe('email provider by env', () => {
  const env = (vars: Record<string, string>) => {
    const read = (key: string, fallback?: string) => vars[key] ?? fallback;
    return Object.assign(read, {
      int: (key: string, fallback?: number) => (vars[key] !== undefined ? Number(vars[key]) : fallback),
      bool: (key: string, fallback?: boolean) => (vars[key] !== undefined ? vars[key] === 'true' : fallback),
    });
  };

  it('defaults to the file provider outside production', () => {
    expect(emailConfig(env({ NODE_ENV: 'development' }))?.provider).toBe('@nokaru/provider-email-file');
  });

  it('strapi-cloud configures no provider, so Cloud\'s built-in sender applies (allowed in production)', () => {
    expect(emailConfig(env({ NODE_ENV: 'production', EMAIL_PROVIDER: 'strapi-cloud' }))).toBeNull();
  });

  it('refuses to start in production without a real provider', () => {
    expect(() => emailConfig(env({ NODE_ENV: 'production' }))).toThrow(/EMAIL_PROVIDER/);
    expect(() => emailConfig(env({ NODE_ENV: 'production', EMAIL_PROVIDER: 'file' }))).toThrow(/EMAIL_PROVIDER/);
  });

  it('nodemailer takes SMTP settings', () => {
    const c = emailConfig(
      env({ NODE_ENV: 'production', EMAIL_PROVIDER: 'nodemailer', EMAIL_SMTP_HOST: 'smtp.example.test', EMAIL_SMTP_PORT: '587', EMAIL_SMTP_USER: 'u', EMAIL_SMTP_PASS: 'p' })
    );
    expect(c).toMatchObject({
      provider: 'nodemailer',
      providerOptions: {
        host: 'smtp.example.test',
        port: 587,
        secure: false,
        requireTLS: true,
        tls: { rejectUnauthorized: true },
        auth: { user: 'u', pass: 'p' },
      },
    });
  });

  it('nodemailer without a user or password refuses to start', () => {
    const base = { NODE_ENV: 'production', EMAIL_PROVIDER: 'nodemailer', EMAIL_SMTP_HOST: 'smtp.example.test' };
    expect(() => emailConfig(env({ ...base, EMAIL_SMTP_PASS: 'p' }))).toThrow(/EMAIL_SMTP_USER and EMAIL_SMTP_PASS/);
    expect(() => emailConfig(env({ ...base, EMAIL_SMTP_USER: 'u' }))).toThrow(/EMAIL_SMTP_USER and EMAIL_SMTP_PASS/);
  });

  it('nodemailer without a host refuses to start', () => {
    expect(() => emailConfig(env({ NODE_ENV: 'production', EMAIL_PROVIDER: 'nodemailer', EMAIL_SMTP_USER: 'u', EMAIL_SMTP_PASS: 'p' }))).toThrow(/EMAIL_SMTP_HOST/);
  });

  it('resend is nodemailer over Resend SMTP with the API key', () => {
    const c = emailConfig(env({ NODE_ENV: 'production', EMAIL_PROVIDER: 'resend', RESEND_API_KEY: 're_test' }));
    expect(c).toMatchObject({
      provider: 'nodemailer',
      providerOptions: { host: 'smtp.resend.com', port: 465, secure: true, auth: { user: 'resend', pass: 're_test' } },
    });
  });

  it('resend without a key refuses to start', () => {
    expect(() => emailConfig(env({ NODE_ENV: 'production', EMAIL_PROVIDER: 'resend' }))).toThrow(/RESEND_API_KEY/);
  });
});
