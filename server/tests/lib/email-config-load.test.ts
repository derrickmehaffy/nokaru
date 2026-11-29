import { assertEmailConfig, emailConfigForLoad, envFrom } from '../../src/lib/email-config';

describe('email config: tolerant at load (strapi build), strict at start', () => {
  it('loading never throws, so a build needs no runtime variables', () => {
    expect(emailConfigForLoad(envFrom({ NODE_ENV: 'production' }))).toBeNull();
    expect(emailConfigForLoad(envFrom({ NODE_ENV: 'production', EMAIL_PROVIDER: 'file' }))).toBeNull();
    expect(emailConfigForLoad(envFrom({ NODE_ENV: 'production', EMAIL_PROVIDER: 'nodemailer' }))).toBeNull();
  });

  it('loading still returns a valid setup', () => {
    expect(emailConfigForLoad(envFrom({ NODE_ENV: 'development' }))?.provider).toBe('@nokaru/provider-email-file');
    expect(emailConfigForLoad(envFrom({ NODE_ENV: 'production', EMAIL_PROVIDER: 'resend', RESEND_API_KEY: 'k' }))?.provider).toBe('nodemailer');
  });

  it('the start refuses production without a real provider, naming the variable', () => {
    expect(() => assertEmailConfig({ NODE_ENV: 'production' })).toThrow(/EMAIL_PROVIDER/);
    expect(() => assertEmailConfig({ NODE_ENV: 'production', EMAIL_PROVIDER: 'file' })).toThrow(/EMAIL_PROVIDER/);
    expect(() => assertEmailConfig({ NODE_ENV: 'production', EMAIL_PROVIDER: 'nodemailer' })).toThrow(/EMAIL_SMTP_HOST/);
  });

  it('the start accepts the Cloud setting and development', () => {
    expect(() => assertEmailConfig({ NODE_ENV: 'production', EMAIL_PROVIDER: 'strapi-cloud' })).not.toThrow();
    expect(() => assertEmailConfig({ NODE_ENV: 'development' })).not.toThrow();
  });

  it('envFrom reads ints and booleans like Strapi env()', () => {
    const env = envFrom({ A: '465', B: 'true', C: '' });
    expect(env.int('A', 1)).toBe(465);
    expect(env.int('Z', 1)).toBe(1);
    expect(env.bool('B', false)).toBe(true);
    expect(env.bool('C', true)).toBe(true);
    expect(env('Z', 'x')).toBe('x');
  });
});
