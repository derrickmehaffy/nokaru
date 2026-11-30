/** Limits on the calls that send an email (src/auth/email-send-limits.ts). */
import fs from 'node:fs';
import path from 'node:path';

import {
  CEILING_TEMPLATES,
  countable,
  EMAIL_SEND_PATHS,
  emailSendLimits,
  everything,
  mailboxOf,
  normalizeAddress,
  NOT_A_TYPED_ADDRESS,
  perDay,
  perMailbox,
  perQuarterHour,
  settings,
} from '../../src/auth/email-send-limits';
import { emailCount, latestEmail } from '../helpers/mailbox';
import { getStrapi, request, setupStrapi, teardownStrapi } from '../helpers/strapi';
import { createUser, newAddress, TEST_PASSWORD } from '../helpers/users';

beforeAll(async () => {
  await setupStrapi();
});
afterAll(async () => {
  await teardownStrapi();
});

const reset = (email: string) => request().post('/api/auth/request-password-reset').send({ email });
const otp = (email: string) => request().post('/api/auth/email-otp/send-verification-otp').send({ email, type: 'sign-in' });
const statuses = async (n: number, call: () => Promise<{ status: number }>) => {
  const out: number[] = [];
  for (let i = 0; i < n; i++) out.push((await call()).status);
  return out;
};

describe('normalizeAddress', () => {
  it('trims and lower-cases, and keeps plus-addressing as it is', () => {
    expect(normalizeAddress('  Sam.Sample@Example.TEST ')).toBe('sam.sample@example.test');
    expect(normalizeAddress('sam+news@example.test')).toBe('sam+news@example.test');
    expect(normalizeAddress('sam+news@example.test')).not.toBe(normalizeAddress('sam@example.test'));
  });
});

it('3 resets per address in 15 minutes, then 429', async () => {
  const user = await createUser({ role: 'Member' });
  expect(await statuses(4, () => reset(user.email))).toEqual([200, 200, 200, 429]);
});

it('an address with no account gets the very same answers, 429 included (no enumeration)', async () => {
  const user = await createUser({ role: 'Member' });
  const nobody = newAddress();
  const known: Array<{ status: number; body: unknown }> = [];
  const unknown: Array<{ status: number; body: unknown }> = [];
  for (let i = 0; i < 4; i++) {
    const a = await reset(user.email);
    const b = await reset(nobody);
    known.push({ status: a.status, body: a.body });
    unknown.push({ status: b.status, body: b.body });
  }
  expect(unknown).toEqual(known);
  expect(known[3].status).toBe(429);
});

it('case and whitespace variants share one budget; a plus-address is its own', async () => {
  const base = newAddress();
  const [local, domain] = base.split('@');
  const variants = [base, base.toUpperCase(), `  ${base}  `];
  for (const v of variants) expect((await reset(v)).status).toBe(200);
  expect((await reset(`${local.toUpperCase()}@${domain}`)).status).toBe(429);
  expect((await reset(`${local}+other@${domain}`)).status).toBe(200);
});

it('each endpoint has its own budget: used-up resets still allow a sign-in code', async () => {
  const user = await createUser({ role: 'Member' });
  await statuses(3, () => reset(user.email));
  expect((await reset(user.email)).status).toBe(429);
  expect((await otp(user.email)).status).toBe(200);
});

it('30 per address per day, even spread out over the 15-minute windows', async () => {
  // No account, so no sign-up has counted against the mailbox already
  const email = newAddress();
  const key = `reset:${normalizeAddress(email)}`;
  const seen: number[] = [];
  for (let i = 0; i < 31; i++) {
    // A new 15-minute window every 3 calls, as if time passed
    if (i % 3 === 0) perQuarterHour.reset(key);
    seen.push((await reset(email)).status);
  }
  expect(seen.slice(0, 30)).toEqual(Array(30).fill(200));
  expect(seen[30]).toBe(429);
});

it('sign-up counts as verify: limited per address, the constant body until then', async () => {
  const email = newAddress();
  const signUp = () => request().post('/api/auth/sign-up/email').send({ name: 'Sam Sample', email, password: TEST_PASSWORD });
  const results: Array<{ status: number; body: unknown }> = [];
  for (let i = 0; i < 4; i++) {
    const r = await signUp();
    results.push({ status: r.status, body: r.body });
  }
  expect(results.slice(0, 3)).toEqual(Array(3).fill({ status: 200, body: { status: true } }));
  expect(results[3].status).toBe(429);
});

it('a missing or non-string address is left to the endpoint (its own 400)', async () => {
  expect((await request().post('/api/auth/request-password-reset').send({})).status).toBe(400);
  expect((await request().post('/api/auth/request-password-reset').send({ email: 42 })).status).toBe(400);
});

it('every reset route shares one budget: switching route never doubles the allowance', async () => {
  const user = await createUser({ role: 'Member' });
  expect((await reset(user.email)).status).toBe(200);
  expect((await request().post('/api/auth/email-otp/send-verification-otp').send({ email: user.email, type: 'forget-password' })).status).toBe(200);
  expect((await request().post('/api/auth/forget-password/email-otp').send({ email: user.email })).status).toBe(200);
  // The fourth reset, by whichever route, is refused
  expect((await request().post('/api/auth/email-otp/request-password-reset').send({ email: user.email })).status).toBe(429);
  expect((await reset(user.email)).status).toBe(429);
  // Other purposes keep their own budget
  expect((await otp(user.email)).status).toBe(200);
});

it('an address that cannot be counted is refused with 400 (never sent uncounted); no key is stored', async () => {
  const before = perDay.size();
  for (const email of ['x'.repeat(300) + '@example.test', 'no-at-sign', 'a@b@c']) {
    const res = await reset(email);
    expect(res.status).toBe(400);
  }
  expect(perDay.size()).toBe(before);
  expect(countable('sam@example.test')).toBe(true);
  expect(countable(`${'x'.repeat(250)}@e.t`)).toBe(true); // 254 characters: the longest allowed
  expect(countable(`${'x'.repeat(251)}@e.t`)).toBe(false);
});

describe('mailboxOf', () => {
  it('drops a +suffix, and for Gmail the dots and the googlemail domain', () => {
    expect(mailboxOf('Sam+News@Example.TEST')).toBe('sam@example.test');
    expect(mailboxOf('sam.sample@example.test')).toBe('sam.sample@example.test');
    expect(mailboxOf('S.a.m+x@gmail.com')).toBe('sam@gmail.com');
    expect(mailboxOf('sam@googlemail.com')).toBe('sam@gmail.com');
    expect(mailboxOf('+only@example.test')).toBe('+only@example.test');
  });
});

it('sign-up and a verification resend share the verify budget', async () => {
  const email = newAddress();
  await request().post('/api/auth/sign-up/email').send({ name: 'Sam Sample', email, password: TEST_PASSWORD });
  await request().post('/api/auth/send-verification-email').send({ email });
  await request().post('/api/auth/email-otp/send-verification-otp').send({ email, type: 'email-verification' });
  expect((await request().post('/api/auth/send-verification-email').send({ email })).status).toBe(429);
});

it('an unknown code type counts as a reset', async () => {
  const user = await createUser({ role: 'Member' });
  await statuses(3, () => reset(user.email));
  const res = await request().post('/api/auth/email-otp/send-verification-otp').send({ email: user.email, type: 'something-else' });
  expect(res.status).toBe(429);
});

it('30 links per mailbox per day over plus variants; sign-in codes keep their own budget', async () => {
  const [local, domain] = newAddress().split('@');
  const seen: number[] = [];
  for (let i = 0; i < 10; i++) {
    const variant = `${local}+v${i}@${domain}`;
    seen.push(...(await statuses(3, () => reset(variant))));
  }
  expect(seen.every((s) => s === 200)).toBe(true);
  expect(perMailbox.count(`links:${local}@${domain}`)).toBe(30);
  // A fresh variant: the inbox has had its 30 links for the day
  expect((await request().post('/api/auth/send-verification-email').send({ email: `${local}+fresh@${domain}` })).status).toBe(429);
  // A reset flood never blocks signing in: codes are counted apart
  expect((await otp(`${local}+fresh@${domain}`)).status).toBe(200);
});

describe('the daily ceiling, at the real send (SEC-053)', () => {
  it('is EMAIL_SEND_DAILY_CEILING (default 500), passed to the plugin by config/plugins.ts', () => {
    expect(process.env.EMAIL_SEND_DAILY_CEILING).toBeUndefined();
    expect(settings.dailyCeiling).toBe(500);
    const before = settings.dailyCeiling;
    try {
      emailSendLimits({ dailyCeiling: 7 });
      expect(settings.dailyCeiling).toBe(7);
    } finally {
      settings.dailyCeiling = before;
    }
  });

  it('covers only the emails sent to a typed address, never a two-step code or a security notice', () => {
    expect([...CEILING_TEMPLATES].sort()).toEqual(
      ['end-users.change-email', 'end-users.email-otp', 'end-users.magic-link', 'end-users.reset-password', 'end-users.verify-email']
    );
    // To the account's own address, not a typed one: the change-email approval (#109) and the notices
    for (const k of ['end-users.two-factor-otp', 'end-users.email-changed', 'end-users.welcome', 'nokaru.change-email-approve', 'nokaru.password-changed']) {
      expect(CEILING_TEMPLATES.has(k)).toBe(false);
    }
    // The confirmation to the NEW (typed) address of a change of email is counted
    expect(CEILING_TEMPLATES.has('end-users.change-email')).toBe(true);
  });

  it('a call for an address with no account sends nothing and uses none of it', async () => {
    const before = everything.count('all');
    expect((await reset(newAddress())).status).toBe(200);
    expect(everything.count('all')).toBe(before);
  });

  it('past it, the email is dropped and a warning logged once; the API answer is unchanged', async () => {
    const warn = jest.spyOn(getStrapi().log, 'warn').mockImplementation(() => getStrapi().log);
    const before = settings.dailyCeiling;
    const a = await createUser({ role: 'Member' });
    const b = await createUser({ role: 'Member' });
    settings.dailyCeiling = everything.count('all') + 1;
    settings.lastAlertAt = 0;
    try {
      const sentA = emailCount(a.email);
      const first = await reset(a.email);
      expect(first.status).toBe(200);
      // The email goes out after the commit, so it can land after the answer: wait for it
      await latestEmail(a.email, { after: sentA });
      expect(emailCount(a.email)).toBe(sentA + 1);
      const sentB = emailCount(b.email);
      const over = await reset(b.email);
      expect({ status: over.status, body: over.body }).toEqual({ status: first.status, body: first.body });
      // Give a would-be send the same time, then check nothing arrived
      await new Promise((r) => setTimeout(r, 500));
      expect(emailCount(b.email)).toBe(sentB);
      await reset(b.email);
      const alerts = warn.mock.calls.filter(([m]) => String(m).includes('daily ceiling'));
      expect(alerts).toHaveLength(1);
      expect(String(alerts[0][0])).not.toMatch(/@/);
    } finally {
      settings.dailyCeiling = before;
      warn.mockRestore();
    }
  });
});

it('the Users & Permissions send routes stay off', async () => {
  const email = newAddress();
  for (const route of ['/api/auth/forgot-password', '/api/auth/send-email-confirmation', '/api/auth/local/register']) {
    const res = await request().post(route).send({ email, username: email, password: TEST_PASSWORD });
    expect([404, 405]).toContain(res.status);
  }
});

/**
 * Every Better Auth endpoint (of the plugins installed) that mentions an email sender is either
 * limited here or listed with the reason it emails no typed address. A Better Auth update that adds
 * one fails this test until it's placed.
 */
describe('coverage of the endpoints that send email', () => {
  const root = fs.realpathSync(path.join(__dirname, '../../node_modules/better-auth/dist'));
  const installed = ['api/routes', 'plugins/email-otp', 'plugins/username', 'plugins/two-factor', 'plugins/admin', 'plugins/bearer'];
  const files: string[] = [];
  const walk = (dir: string) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const p = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(p);
      else if (p.endsWith('.mjs')) files.push(p);
    }
  };
  for (const dir of installed) walk(path.join(root, dir));
  // Each endpoint's text runs from its createAuthEndpoint("...") to the next one
  const senders = new Map<string, string[]>();
  for (const file of files) {
    for (const part of fs.readFileSync(file, 'utf8').split(/createAuthEndpoint\(\s*"/).slice(1)) {
      const route = part.slice(0, part.indexOf('"'));
      const found = [...new Set(part.match(/\bsend[A-Z]\w*/g) ?? [])];
      if (found.length > 0) senders.set(route, found);
    }
  }

  it('finds the known senders (the scan itself works)', () => {
    expect(senders.has('/request-password-reset')).toBe(true);
    expect(senders.has('/email-otp/send-verification-otp')).toBe(true);
    expect(senders.has('/change-email')).toBe(true);
  });

  it('places every endpoint that mentions a sender', () => {
    const unplaced = [...senders.keys()].filter((r) => !EMAIL_SEND_PATHS.includes(r) && !(r in NOT_A_TYPED_ADDRESS));
    expect(unplaced).toEqual([]);
  });

  it('lists nothing that is not there', () => {
    for (const r of [...EMAIL_SEND_PATHS, ...Object.keys(NOT_A_TYPED_ADDRESS)]) expect(senders.has(r)).toBe(true);
  });
});
