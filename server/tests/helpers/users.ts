import { randomUUID } from 'node:crypto';

import { latestEmail } from './mailbox';
import { getStrapi, request } from './strapi';

export type RoleName = 'Pending' | 'Member';

export const TEST_PASSWORD = 'correct-horse-battery-1';

/** A fresh address on a reserved domain, for the fictional sample user. */
// Each address is its own mailbox: the email limits count plus-variants of one inbox together
export const newAddress = (): string => `sam.sample.${randomUUID().slice(0, 8)}@example.test`;

export const roleDocumentId = async (name: RoleName): Promise<string> => {
  const role = await getStrapi().db.query('plugin::end-users.role').findOne({ where: { name } });
  if (!role) throw new Error(`Role ${name} does not exist`);
  return role.documentId as string;
};

/** The names of the roles a user holds. */
export const rolesOf = async (userDocumentId: string): Promise<string[]> => {
  const roles = await getStrapi().plugin('end-users').service('role').getForUser(userDocumentId);
  return (roles as Array<{ name: string }>).map((r) => r.name).sort();
};

/**
 * Signs a user up, verifies the address through the mailbox, signs in, and gives the user exactly
 * `role` through the end-users user service. Returns the Bearer token and the user's documentId.
 */
export async function createUser({
  email = newAddress(),
  role,
  name = 'Sam Sample',
}: {
  email?: string;
  role: RoleName;
  name?: string;
}): Promise<{ token: string; documentId: string; email: string }> {
  const signUp = await request()
    .post('/api/auth/sign-up/email')
    .send({ name, email, password: TEST_PASSWORD });
  if (signUp.status !== 200) throw new Error(`sign-up failed: ${signUp.status} ${JSON.stringify(signUp.body)}`);
  // The sign-up answer is a constant body (EU-001), so the user is looked up by address
  const row = await getStrapi().db.query('plugin::end-users.user').findOne({ where: { email: email.toLowerCase() } });
  if (!row) throw new Error('sign-up created no user');
  const documentId = row.documentId as string;

  const link = (await latestEmail(email)).links.find((l) => l.includes('/verify-email'));
  if (!link) throw new Error('no verification link');
  const token = new URL(link).searchParams.get('token');
  const verified = await request().get(`/api/auth/verify-email?token=${token}`);
  if (verified.status !== 200) throw new Error(`verify failed: ${verified.status}`);

  if (role !== 'Pending') {
    await getStrapi()
      .plugin('end-users')
      .service('user')
      .update(documentId, { data: { roles: { set: [{ documentId: await roleDocumentId(role) }] } } });
  }

  const signIn = await request().post('/api/auth/sign-in/email').send({ email, password: TEST_PASSWORD });
  const bearer = signIn.headers['set-auth-token'];
  if (signIn.status !== 200 || !bearer) throw new Error(`sign-in failed: ${signIn.status}`);

  return { token: bearer, documentId, email };
}

/** Headers for a request as this user. */
export const as = (token: string) => ({ Authorization: `Bearer ${token}` });

/** Turns on the user's sharing consent for connected apps (MCP tests that issue tokens directly). */
export const shareWithApps = async (documentId: string): Promise<void> => {
  await getStrapi().plugin('end-users').service('profile').updateForUser(documentId, { data: { mcpSharing: true } });
};
