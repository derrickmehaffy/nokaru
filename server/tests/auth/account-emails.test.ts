/**
 * Account-security emails (phase 4, P4-3): the change-email approval to the current address has its
 * own template, with the new address masked; two-factor on and off and new backup codes are
 * notified to the user's own address, on success only.
 */
import { changedAtFor, deviceForEmail, maskEmail } from '../../src/emails/account-emails';
import { maskEmail as pluginMask } from '../../src/plugins/end-users/server/src/utils/mask-email';
import { emailCount, latestEmail } from '../helpers/mailbox';
import { request, setupStrapi, teardownStrapi } from '../helpers/strapi';
import { totpCode } from '../helpers/totp';
import { as, createUser, newAddress, TEST_PASSWORD } from '../helpers/users';

beforeAll(async () => {
  await setupStrapi();
});
afterAll(async () => {
  await teardownStrapi();
});

const code = totpCode;

const enrol = async () => {
  const user = await createUser({ role: 'Member' });
  const enable = await request().post('/api/auth/two-factor/enable').set(as(user.token)).send({ password: TEST_PASSWORD });
  const before = emailCount(user.email);
  const confirm = await request().post('/api/auth/two-factor/verify-totp').set(as(user.token)).send({ code: await code(enable.body.totpURI) });
  expect(confirm.status).toBe(200);
  return { ...user, token: confirm.headers['set-auth-token'] as string, totpURI: enable.body.totpURI as string, backupCodes: enable.body.backupCodes as string[], before };
};

describe('maskEmail', () => {
  it('keeps the first character and the domain', () => {
    expect(maskEmail('sam.sample@example.test')).toBe('s***@example.test');
    expect(maskEmail('x@y.z')).toBe('x***@y.z');
    expect(maskEmail('not-an-address')).toBe('n***');
    expect(maskEmail('@example.test')).toBe('@***');
  });

  it('is the end-users plugin’s own mask, so both change-of-address emails show the address alike', () => {
    for (const a of ['sam.sample@example.test', 'x@y.z', 'not-an-address', '@example.test', 'a+b@googlemail.com']) {
      expect(maskEmail(a)).toBe(pluginMask(a));
    }
  });
});

describe('change email', () => {
  it('the current address gets the approval email (masked new address); the new address then gets the confirmation', async () => {
    const user = await createUser({ role: 'Member' });
    const next = newAddress();
    const before = emailCount(user.email);
    expect((await request().post('/api/auth/change-email').set(as(user.token)).send({ newEmail: next })).status).toBe(200);

    const approval = await latestEmail(user.email, { after: before });
    expect(approval.subject).toBe('Approve your new email for Nokaru');
    expect(approval.text).toContain(maskEmail(next));
    expect(approval.text).not.toContain(next);
    expect(approval.html).not.toContain(next);
    const link = approval.links.find((l) => l.includes('/verify-email'))!;
    expect((await request().get(`/api/auth/verify-email?token=${new URL(link).searchParams.get('token')}`).set(as(user.token))).status).toBe(200);

    const confirmation = await latestEmail(next);
    expect(confirmation.subject).not.toBe(approval.subject);
    expect(confirmation.links.some((l) => l.includes('/verify-email'))).toBe(true);
  });
});

describe('two-factor notices', () => {
  it('turning it on: a notice that other devices were signed out and connected apps disconnected', async () => {
    const user = await enrol();
    const notice = await latestEmail(user.email, { after: user.before });
    expect(notice.subject).toBe('Two-step sign-in is on for Nokaru');
    expect(notice.text).toMatch(/other devices were signed out/);
    expect(notice.text).toMatch(/connected apps/i);
  });

  it('new backup codes: a notice; a refused attempt sends none', async () => {
    const user = await enrol();
    await latestEmail(user.email, { after: user.before });
    const afterEnrol = emailCount(user.email);
    const refused = await request().post('/api/auth/two-factor/generate-backup-codes').set(as(user.token)).send({ password: TEST_PASSWORD, code: '000000' === await code(user.totpURI, 1) ? '111111' : '000000' });
    expect(refused.status).toBe(403);
    await new Promise((resolve) => setTimeout(resolve, 300));
    expect(emailCount(user.email)).toBe(afterEnrol);

    expect((await request().post('/api/auth/two-factor/generate-backup-codes').set(as(user.token)).send({ password: TEST_PASSWORD, code: user.backupCodes[0] })).status).toBe(200);
    expect((await latestEmail(user.email, { after: afterEnrol })).subject).toBe('New backup codes for Nokaru');
  });

  it('turning it off: a notice', async () => {
    const user = await enrol();
    await latestEmail(user.email, { after: user.before });
    const afterEnrol = emailCount(user.email);
    expect((await request().post('/api/auth/two-factor/disable').set(as(user.token)).send({ password: TEST_PASSWORD, code: await code(user.totpURI, 1) })).status).toBe(200);
    const notice = await latestEmail(user.email, { after: afterEnrol });
    expect(notice.subject).toBe('Two-step sign-in is off for Nokaru');
    expect(notice.text).toMatch(/change your password/);
  });
});

describe('no user-controlled name in security emails (SEC-049)', () => {
  const BAIT = 'Sam https://evil.example/login Click here to keep your account';
  const bait = (email: { text: string; html: string; subject: string }) =>
    [email.text, email.html, email.subject].some((part) => part.includes('evil.example') || part.includes('Click here to keep'));

  it('a name with a URL and instructions appears in none of them (approval, on, new codes, off)', async () => {
    const user = await createUser({ role: 'Member', name: BAIT });
    const before = emailCount(user.email);
    await request().post('/api/auth/change-email').set(as(user.token)).send({ newEmail: newAddress() });
    const approval = await latestEmail(user.email, { after: before });
    expect(approval.subject).toBe('Approve your new email for Nokaru');
    expect(bait(approval)).toBe(false);
    expect(approval.text).toMatch(/^Hi,$/m);

    const enable = await request().post('/api/auth/two-factor/enable').set(as(user.token)).send({ password: TEST_PASSWORD });
    let count = emailCount(user.email);
    const confirm = await request().post('/api/auth/two-factor/verify-totp').set(as(user.token)).send({ code: await code(enable.body.totpURI) });
    const token = confirm.headers['set-auth-token'] as string;
    const on = await latestEmail(user.email, { after: count });
    expect(bait(on)).toBe(false);

    count = emailCount(user.email);
    await request().post('/api/auth/two-factor/generate-backup-codes').set(as(token)).send({ password: TEST_PASSWORD, code: (enable.body.backupCodes as string[])[0] });
    expect(bait(await latestEmail(user.email, { after: count }))).toBe(false);

    count = emailCount(user.email);
    await request().post('/api/auth/two-factor/disable').set(as(token)).send({ password: TEST_PASSWORD, code: await code(enable.body.totpURI, 1) });
    const off = await latestEmail(user.email, { after: count });
    expect(off.subject).toBe('Two-step sign-in is off for Nokaru');
    expect(bait(off)).toBe(false);
  });
});

describe('password changed', () => {
  // No link but the layout's fixed site links (https://nokaru.app and its /privacy), which every email has
  const SITE = /https:\/\/nokaru\.app(\/privacy)?\/?(?=["\s)]|$)/g;
  const noLink = (email: { text: string; html: string }) =>
    !/https?:\/\//.test(email.text.replace(SITE, '')) && ![...email.html.matchAll(/href="([^"]*)"/g)].some((m) => !/^https:\/\/nokaru\.app(\/privacy)?\/?$/.test(m[1]));

  it('a change of password sends the notice (no name, no link); a refused change sends nothing', async () => {
    const user = await createUser({ role: 'Member', name: 'Sam https://evil.example' });
    const count = emailCount(user.email);
    const wrong = await request().post('/api/auth/change-password').set(as(user.token)).send({ currentPassword: 'not-it-12345', newPassword: 'new-horse-battery-5' });
    expect(wrong.status).toBe(400);
    await new Promise((resolve) => setTimeout(resolve, 300));
    expect(emailCount(user.email)).toBe(count);

    const ok = await request().post('/api/auth/change-password').set(as(user.token)).send({ currentPassword: TEST_PASSWORD, newPassword: 'new-horse-battery-5' });
    expect(ok.status).toBe(200);
    const notice = await latestEmail(user.email, { after: count });
    expect(notice.subject).toBe('Your Nokaru password was changed');
    expect(notice.text).toMatch(/^Hi,$/m);
    expect(notice.text).toMatch(/Forgot password/);
    expect(noLink(notice)).toBe(true);
    expect(notice.text).not.toContain('evil.example');
  });

  it('a password reset by email sends it too', async () => {
    const user = await createUser({ role: 'Member' });
    const before = emailCount(user.email);
    await request().post('/api/auth/request-password-reset').send({ email: user.email });
    const link = (await latestEmail(user.email, { after: before })).links.find((l) => l.includes('/reset-password/'))!;
    const afterResetMail = emailCount(user.email);
    const reset = await request().post('/api/auth/reset-password').send({ token: new URL(link).pathname.split('/').pop(), newPassword: 'reset-horse-battery-6' });
    expect(reset.status).toBe(200);
    const notice = await latestEmail(user.email, { after: afterResetMail });
    expect(notice.subject).toBe('Your Nokaru password was changed');
    expect(noLink(notice)).toBe(true);
  });
});

describe('the notices name the device and the time, safely', () => {
  it('device is deviceLabel()’s plain phrase, never the raw User-Agent; changedAt names the zone', async () => {
    const user = await createUser({ role: 'Member' });
    const hostile = 'Mozilla/5.0 (X11; Linux x86_64) Chrome/130.0 <script>alert(1)</script> "Reset now" https://evil.example/login';
    const before = emailCount(user.email);
    const res = await request()
      .post('/api/auth/two-factor/enable')
      .set(as(user.token))
      .set('User-Agent', hostile)
      .send({ password: TEST_PASSWORD });
    expect(res.status).toBe(200);
    const confirm = await request()
      .post('/api/auth/two-factor/verify-totp')
      .set(as(user.token))
      .set('User-Agent', hostile)
      .send({ code: await code(res.body.totpURI) });
    expect(confirm.status).toBe(200);
    const notice = await latestEmail(user.email, { after: before });
    expect(notice.subject).toBe('Two-step sign-in is on for Nokaru');
    expect(notice.text).toContain('from Chrome on Linux');
    for (const part of [notice.text, notice.html]) {
      expect(part).not.toContain('<script>');
      expect(part).not.toContain('evil.example');
      expect(part).not.toContain('Reset now');
    }
    expect(notice.text).toMatch(/On \d{1,2} \w+ \d{4} at \d{2}:\d{2} \([\w/]+\)/);
  });

  it('a crafted app model ("Call support at 555") never reaches the email: the notice names the app and Android only', async () => {
    const user = await createUser({ role: 'Member' });
    const crafted = 'Nokaru/1.2.0 (Android 16; Call support at 555)';
    const before = emailCount(user.email);
    const enable = await request().post('/api/auth/two-factor/enable').set(as(user.token)).set('User-Agent', crafted).send({ password: TEST_PASSWORD });
    const confirm = await request()
      .post('/api/auth/two-factor/verify-totp')
      .set(as(user.token))
      .set('User-Agent', crafted)
      .send({ code: await code(enable.body.totpURI) });
    expect(confirm.status).toBe(200);
    const notice = await latestEmail(user.email, { after: before });
    expect(notice.text).toContain('from the Nokaru app on Android 16.');
    for (const part of [notice.text, notice.html, notice.subject]) expect(part).not.toMatch(/Call support|555/);
  });

  it('a request with no User-Agent reads "an unknown device"', () => {
    expect(deviceForEmail(undefined)).toBe('an unknown device');
    expect(deviceForEmail('okhttp/4.12.0')).toBe('the Nokaru app');
    expect(deviceForEmail('Nokaru/1.2.0 (Android 16; SM-F966)')).toBe('the Nokaru app on Android 16');
    // A crafted app User-Agent: no version, model or other text of it ever reaches the email
    expect(deviceForEmail('Nokaru/evil.example (Android 16; Call support at evil dot example 5550100)')).toBe('the Nokaru app on Android 16');
    expect(deviceForEmail('Nokaru/1.2.0 (Android x; Visit evil.example)')).toBe('the Nokaru app');
    expect(deviceForEmail('Mozilla/5.0 (Windows NT 10.0) Firefox/130.0')).toBe('Firefox on Windows');
    expect(deviceForEmail('curl/8.0 call support now')).toBe('an unknown device');
    // The session list may show one strict model token; an email never shows the model
    expect(deviceForEmail('Nokaru/1.2.0 (Android 16; Call support at 555)')).toBe('the Nokaru app on Android 16');
    expect(changedAtFor(new Date('2026-11-30T14:05:00Z'), 'Europe/London')).toBe('30 November 2026 at 14:05 (Europe/London)');
    expect(changedAtFor(new Date('2026-11-30T14:05:00Z'), 'Not/AZone')).toBe('30 November 2026 at 14:05 (UTC)');
  });
});
