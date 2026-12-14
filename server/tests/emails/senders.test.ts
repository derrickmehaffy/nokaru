/**
 * The auth emails go out with Nokaru's templates (src/emails/senders), and "You're in" is sent once
 * when an account is approved, whoever approves it. Real sends through the file provider.
 */
import { approveUser } from '../../src/lib/approve-user';
import { emailCount, latestEmail } from '../helpers/mailbox';
import { getStrapi, request, setupStrapi, teardownStrapi } from '../helpers/strapi';
import { as, createUser, newAddress, TEST_PASSWORD } from '../helpers/users';

beforeAll(async () => {
  await setupStrapi();
});
afterAll(async () => {
  await teardownStrapi();
});

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
/**
 * The subjects of `email`'s emails after the first `after`. With `expected`, waits (up to
 * latestEmail's timeout) for that many first: an approval inside a transaction sends "You're in"
 * from onCommit without awaiting it, so a fixed wait races a slow runner (#774's Postgres run).
 * The short wait after still catches a duplicate.
 */
const subjects = async (email: string, after: number, expected = 0) => {
  if (expected > 0) await latestEmail(email, { after: after + expected - 1 });
  await sleep(300);
  const n = emailCount(email);
  const out: string[] = [];
  for (let i = after; i < n; i++) out.push((await latestEmail(email, { after: i })).subject);
  return out;
};

describe('the plugin’s emails use Nokaru’s templates', () => {
  it('sign-up: "Confirm your email", a link that works for 60 minutes', async () => {
    const email = newAddress();
    await request().post('/api/auth/sign-up/email').send({ name: 'Sam Sample', email, password: TEST_PASSWORD });
    const mail = await latestEmail(email);
    expect(mail.subject).toBe('Confirm your email for Nokaru');
    // Before verification: no name (the sign-up's author typed it)
    expect(mail.text).toContain('Hi there,');
    expect(mail.text).not.toContain('Sam Sample');
    expect(mail.text).toContain('60 minutes');
    expect(mail.links.some((l) => l.includes('/verify-email'))).toBe(true);
  });

  it('verifying: the welcome is Nokaru’s "You’re on the list"', async () => {
    const user = await createUser({ role: 'Pending' });
    const all: string[] = [];
    for (let i = 0; i < emailCount(user.email); i++) all.push((await latestEmail(user.email, { after: i })).subject);
    expect(all).toContain("You're on the list for Nokaru");
  });

  it('reset: Nokaru’s reset email, 60 minutes', async () => {
    const user = await createUser({ role: 'Member' });
    const before = emailCount(user.email);
    await request().post('/api/auth/request-password-reset').send({ email: user.email });
    const mail = await latestEmail(user.email, { after: before });
    expect(mail.subject).toBe('Reset your Nokaru password');
    expect(mail.text).toContain('60 minutes');
  });

  it('a sign-in code: Nokaru’s code email, 10 minutes', async () => {
    const user = await createUser({ role: 'Member' });
    const before = emailCount(user.email);
    const res = await request().post('/api/auth/email-otp/send-verification-otp').send({ email: user.email, type: 'sign-in' });
    expect(res.status).toBe(200);
    const mail = await latestEmail(user.email, { after: before });
    // No code in the subject (lock screens show it); the code is in the body
    expect(mail.subject).toBe('Your Nokaru code');
    expect(mail.subject).not.toMatch(/\d{6}/);
    expect(mail.text).toMatch(/\b\d{6}\b/);
    expect(mail.text).toContain('10 minutes');
  });

  it('no sign-in code to an account with two-step sign-in, and the same answer', async () => {
    const user = await createUser({ role: 'Member' });
    const other = await createUser({ role: 'Member' });
    await getStrapi().db.query('plugin::end-users.user').update({ where: { documentId: user.documentId }, data: { twoFactorEnabled: true } });
    const before = emailCount(user.email);
    const a = await request().post('/api/auth/email-otp/send-verification-otp').send({ email: user.email, type: 'sign-in' });
    const b = await request().post('/api/auth/email-otp/send-verification-otp').send({ email: other.email, type: 'sign-in' });
    expect({ status: a.status, body: a.body }).toEqual({ status: b.status, body: b.body });
    await sleep(300);
    expect(emailCount(user.email)).toBe(before);
  });

  it('change of email: the new address gets "Confirm your new email"', async () => {
    const user = await createUser({ role: 'Member' });
    const newEmail = newAddress();
    const before = emailCount(user.email);
    const res = await request().post('/api/auth/change-email').set(as(user.token)).send({ newEmail });
    expect(res.status).toBe(200);
    // With a verified account the plugin asks the current address first (sent after the commit, so
    // wait for it); follow that link
    const approve = await latestEmail(user.email, { after: before });
    const link = approve.links.find((l) => l.includes('/verify-email'));
    expect(link).toBeTruthy();
    await request().get(new URL(link!).pathname + new URL(link!).search).set(as(user.token));
    const mail = await latestEmail(newEmail);
    expect(mail.subject).toBe('Confirm your new email for Nokaru');
    expect(mail.text).toContain('60 minutes');
  });
});

describe('"You’re in", once, when an account is approved', () => {
  it('approving with the CLI’s approveUser sends it once', async () => {
    const user = await createUser({ role: 'Pending' });
    const before = emailCount(user.email);
    await approveUser(getStrapi(), user.email, 'Member');
    expect(await subjects(user.email, before, 1)).toEqual(["You're in: your Nokaru account is ready"]);
    const mail = await latestEmail(user.email, { after: before });
    expect(mail.links).toContain('https://nokaru.app');
  });

  it('a change of roles through the Document Service (the Content Manager’s path) sends it too', async () => {
    const user = await createUser({ role: 'Pending' });
    const member = await getStrapi().db.query('plugin::end-users.role').findOne({ where: { name: 'Member' } });
    const before = emailCount(user.email);
    await getStrapi().documents('plugin::end-users.user').update({ documentId: user.documentId, data: { roles: [member.id] } } as never);
    expect(await subjects(user.email, before, 1)).toEqual(["You're in: your Nokaru account is ready"]);
  });

  it('never twice: back to Pending and approved again sends nothing more', async () => {
    const user = await createUser({ role: 'Pending' });
    const start = emailCount(user.email);
    await approveUser(getStrapi(), user.email, 'Member');
    // Wait for the first approval's email before counting, or a late one reads as a second send
    expect(await subjects(user.email, start, 1)).toEqual(["You're in: your Nokaru account is ready"]);
    await approveUser(getStrapi(), user.email, 'Pending');
    const before = emailCount(user.email);
    await approveUser(getStrapi(), user.email, 'Member');
    expect(await subjects(user.email, before)).toEqual([]);
  });

  it('the admin plugin’s approve (inside a transaction): sent once, after the commit', async () => {
    const user = await createUser({ role: 'Pending' });
    const before = emailCount(user.email);
    const out = await getStrapi().plugin('nokaru-admin').service('signups').approve(1, user.documentId);
    expect(out.result).toBe('ok');
    expect(await subjects(user.email, before, 1)).toEqual(["You're in: your Nokaru account is ready"]);
  });

  it('the admin plugin’s approve that rolls back (the audit write fails): nothing is sent', async () => {
    const user = await createUser({ role: 'Pending' });
    const audit = getStrapi().plugin('nokaru-admin').service('audit');
    const original = audit.record;
    audit.record = async () => {
      throw new Error('audit down');
    };
    const before = emailCount(user.email);
    try {
      await expect(getStrapi().plugin('nokaru-admin').service('signups').approve(1, user.documentId)).rejects.toThrow('audit down');
    } finally {
      audit.record = original;
    }
    expect(await subjects(user.email, before)).toEqual([]);
    // The role change rolled back too, so the marker is unclaimed: a later approval still sends it
    await getStrapi().plugin('nokaru-admin').service('signups').approve(1, user.documentId);
    expect(await subjects(user.email, before, 1)).toEqual(["You're in: your Nokaru account is ready"]);
  });

  it('nothing to an unverified address (the email greets by name)', async () => {
    const email = newAddress();
    await request().post('/api/auth/sign-up/email').send({ name: 'Sam Sample', email, password: TEST_PASSWORD });
    // Sign-up's own "Confirm your email" is sent after the response: wait for it before counting, or
    // on a slow run it lands after `before` and reads as the approval's email (#358's Postgres run)
    expect((await latestEmail(email)).subject).toBe('Confirm your email for Nokaru');
    const row = await getStrapi().db.query('plugin::end-users.user').findOne({ where: { email } });
    const member = await getStrapi().db.query('plugin::end-users.role').findOne({ where: { name: 'Member' } });
    const before = emailCount(email);
    await getStrapi().documents('plugin::end-users.user').update({ documentId: row.documentId, data: { roles: [member.id] } } as never);
    expect(await subjects(email, before)).toEqual([]);
  });

  it('nothing for a change that is not Pending → Member', async () => {
    const user = await createUser({ role: 'Pending' });
    const before = emailCount(user.email);
    await approveUser(getStrapi(), user.email, 'Pending');
    expect(await subjects(user.email, before)).toEqual([]);
  });
});

describe('with the send limits (#116): the ceiling still counts every typed-address email', () => {
  it('a reset, a sign-in code and a sign-up verification each count once; the welcome does not', async () => {
    const { everything } = await import('../../src/auth/email-send-limits');
    const count = () => everything.count('all');
    const user = await createUser({ role: 'Member' });
    const step = async (send: () => Promise<unknown>) => {
      const before = count();
      await send();
      await sleep(200);
      return count() - before;
    };
    expect(await step(() => request().post('/api/auth/request-password-reset').send({ email: user.email }))).toBe(1);
    expect(await step(() => request().post('/api/auth/email-otp/send-verification-otp').send({ email: user.email, type: 'sign-in' }))).toBe(1);
    const fresh = newAddress();
    expect(await step(() => request().post('/api/auth/sign-up/email').send({ name: 'Sam Sample', email: fresh, password: TEST_PASSWORD }))).toBe(1);
    // Verifying sends the welcome to the account's own, now verified, address: not counted
    const link = (await latestEmail(fresh)).links.find((l) => l.includes('/verify-email'))!;
    expect(await step(() => request().get(new URL(link).pathname + new URL(link).search))).toBe(0);
  });
});
