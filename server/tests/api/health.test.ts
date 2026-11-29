import { HealthResponse } from '../../src/shared/schemas';
import { emailConfig } from '../../src/lib/email-config';
import { request, setupStrapi, teardownStrapi } from '../helpers/strapi';

const FINGERPRINTS = [
  'AA:BB:CC:DD:EE:FF:00:11:22:33:44:55:66:77:88:99:AA:BB:CC:DD:EE:FF:00:11:22:33:44:55:66:77:88:99',
  '11:22:33:44:55:66:77:88:99:00:AA:BB:CC:DD:EE:FF:11:22:33:44:55:66:77:88:99:00:AA:BB:CC:DD:EE:FF',
];

beforeAll(async () => {
  process.env.ANDROID_APP_ID = 'dev.rioku.nokaru';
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
});

it('GET /api/health needs no token and ignores a bad one', async () => {
  expect((await request().get('/api/health').set('Authorization', 'Bearer nope.nope')).status).toBe(200);
});

it('GET /.well-known/assetlinks.json → 200 with package_name dev.rioku.nokaru and the fingerprints from env', async () => {
  const res = await request().get('/.well-known/assetlinks.json');
  expect(res.status).toBe(200);
  expect(res.headers['content-type']).toMatch(/application\/json/);
  expect(res.body).toEqual([
    {
      relation: ['delegate_permission/common.handle_all_urls'],
      target: { namespace: 'android_app', package_name: 'dev.rioku.nokaru', sha256_cert_fingerprints: FINGERPRINTS },
    },
  ]);
});

it('assetlinks.json is served at the root, not under /api', async () => {
  expect((await request().get('/api/.well-known/assetlinks.json')).status).toBe(404);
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
    expect(emailConfig(env({ NODE_ENV: 'development' })).provider).toBe('@nokaru/provider-email-file');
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

  it('nodemailer without a host refuses to start', () => {
    expect(() => emailConfig(env({ NODE_ENV: 'production', EMAIL_PROVIDER: 'nodemailer' }))).toThrow(/EMAIL_SMTP_HOST/);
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
