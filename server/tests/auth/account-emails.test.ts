/**
 * Account-security emails (phase 4, P4-3): the change-email approval to the current address has its
 * own template, with the new address masked; two-factor on and off and new backup codes are
 * notified to the user's own address, on success only.
 */
import { base32Decode, hotp } from '../../src/auth/account-security';
import { maskEmail } from '../../src/emails/account-emails';
import { maskEmail as pluginMask } from '../../src/plugins/end-users/server/src/utils/mask-email';
import { emailCount, latestEmail } from '../helpers/mailbox';
import { request, setupStrapi, teardownStrapi } from '../helpers/strapi';
import { as, createUser, newAddress, TEST_PASSWORD } from '../helpers/users';

beforeAll(async () => {
  await setupStrapi();
});
afterAll(async () => {
  await teardownStrapi();
});

const code = (totpURI: string, offset = 0) =>
  hotp(base32Decode(new URL(totpURI).searchParams.get('secret')!), Math.floor(Date.now() / 30_000) + offset);

const enrol = async () => {
  const user = await createUser({ role: 'Member' });
  const enable = await request().post('/api/auth/two-factor/enable').set(as(user.token)).send({ password: TEST_PASSWORD });
  const before = emailCount(user.email);
  const confirm = await request().post('/api/auth/two-factor/verify-totp').set(as(user.token)).send({ code: code(enable.body.totpURI, -1) });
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
    expect(approval.subject).toBe('Approve changing your Nokaru email address');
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
    expect(notice.subject).toBe('Two-factor authentication is on');
    expect(notice.text).toMatch(/other devices were signed out/);
    expect(notice.text).toMatch(/connected apps/i);
  });

  it('new backup codes: a notice; a refused attempt sends none', async () => {
    const user = await enrol();
    await latestEmail(user.email, { after: user.before });
    const afterEnrol = emailCount(user.email);
    const refused = await request().post('/api/auth/two-factor/generate-backup-codes').set(as(user.token)).send({ password: TEST_PASSWORD, code: '000000' === code(user.totpURI, 1) ? '111111' : '000000' });
    expect(refused.status).toBe(403);
    await new Promise((resolve) => setTimeout(resolve, 300));
    expect(emailCount(user.email)).toBe(afterEnrol);

    expect((await request().post('/api/auth/two-factor/generate-backup-codes').set(as(user.token)).send({ password: TEST_PASSWORD, code: user.backupCodes[0] })).status).toBe(200);
    expect((await latestEmail(user.email, { after: afterEnrol })).subject).toBe('New two-factor backup codes');
  });

  it('turning it off: a notice', async () => {
    const user = await enrol();
    await latestEmail(user.email, { after: user.before });
    const afterEnrol = emailCount(user.email);
    expect((await request().post('/api/auth/two-factor/disable').set(as(user.token)).send({ password: TEST_PASSWORD, code: code(user.totpURI, 1) })).status).toBe(200);
    const notice = await latestEmail(user.email, { after: afterEnrol });
    expect(notice.subject).toBe('Two-factor authentication was turned off');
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
    expect(approval.subject).toBe('Approve changing your Nokaru email address');
    expect(bait(approval)).toBe(false);
    expect(approval.text.startsWith('Hi,')).toBe(true);

    const enable = await request().post('/api/auth/two-factor/enable').set(as(user.token)).send({ password: TEST_PASSWORD });
    let count = emailCount(user.email);
    const confirm = await request().post('/api/auth/two-factor/verify-totp').set(as(user.token)).send({ code: code(enable.body.totpURI, -1) });
    const token = confirm.headers['set-auth-token'] as string;
    const on = await latestEmail(user.email, { after: count });
    expect(bait(on)).toBe(false);

    count = emailCount(user.email);
    await request().post('/api/auth/two-factor/generate-backup-codes').set(as(token)).send({ password: TEST_PASSWORD, code: (enable.body.backupCodes as string[])[0] });
    expect(bait(await latestEmail(user.email, { after: count }))).toBe(false);

    count = emailCount(user.email);
    await request().post('/api/auth/two-factor/disable').set(as(token)).send({ password: TEST_PASSWORD, code: code(enable.body.totpURI, 1) });
    const off = await latestEmail(user.email, { after: count });
    expect(off.subject).toBe('Two-factor authentication was turned off');
    expect(bait(off)).toBe(false);
  });
});

describe('password changed', () => {
  const noLink = (email: { text: string; html: string }) => !/https?:\/\//.test(email.text) && !/href=/.test(email.html);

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
    expect(notice.subject).toBe('Your password was changed');
    expect(notice.text.startsWith('Hi,')).toBe(true);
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
    expect(notice.subject).toBe('Your password was changed');
    expect(noLink(notice)).toBe(true);
  });
});
