import { randomBytes } from 'node:crypto';

import { getStrapi, request, setupStrapi, teardownStrapi } from '../helpers/strapi';
import { createUser, roleDocumentId, shareWithApps } from '../helpers/users';
import { hashToken } from '../../src/plugins/end-users-mcp/server/services/tokens';

const MCP = '/api/fitness/mcp';
const PRM = `/.well-known/oauth-protected-resource${MCP}`;

// supertest listens on a new port per request; a fixed local Host keeps the derived origin stable
const origin = 'http://localhost:1337';
const get = (path: string) => request().get(path).set('Host', 'localhost:1337');
const post = (path: string) => request().post(path).set('Host', 'localhost:1337');
let userId: number;
let memberDocumentId: string;

beforeAll(async () => {
  await setupStrapi();
  const member = await createUser({ role: 'Member' });
  memberDocumentId = member.documentId;
  await shareWithApps(member.documentId);
  const row = await getStrapi().db.query('plugin::end-users.user').findOne({ where: { documentId: member.documentId } });
  userId = row.id;
});

afterAll(async () => {
  await teardownStrapi();
});

/** A grant and an access token stored the way M3 will store them. Answers the raw token. */
const issue = async (over: { kind?: string; resource?: string; scope?: string; expiresAt?: Date; revokedAt?: Date; grantRevoked?: boolean } = {}) => {
  const grant = await getStrapi().db.query('plugin::end-users-mcp.mcp-grant').create({
    data: { user: userId, clientId: 'https://claude.ai/oauth/mcp-oauth-client-metadata', clientHost: 'claude.ai', scope: 'nokaru.read', revokedAt: over.grantRevoked ? new Date() : null },
  });
  const raw = randomBytes(32).toString('base64url');
  await getStrapi().db.query('plugin::end-users-mcp.mcp-token').create({
    data: {
      tokenHash: hashToken(raw),
      kind: over.kind ?? 'access',
      family: randomBytes(8).toString('hex'),
      grant: grant.id,
      clientId: 'https://claude.ai/oauth/mcp-oauth-client-metadata',
      resource: over.resource ?? `${origin}${MCP}`,
      scope: over.scope ?? 'nokaru.read',
      expiresAt: over.expiresAt ?? new Date(Date.now() + 3600_000),
      revokedAt: over.revokedAt ?? null,
    },
  });
  return raw;
};

const challenge = (error?: string) =>
  `Bearer resource_metadata="${origin}${PRM}", scope="nokaru.read nokaru.write"${error ? `, error="${error}"` : ''}`;

describe('discovery documents', () => {
  it('the protected-resource metadata, at the path-suffixed and the root form, is exact', async () => {
    const expected = {
      resource: `${origin}${MCP}`,
      authorization_servers: [origin],
      scopes_supported: ['nokaru.read', 'nokaru.write'],
      bearer_methods_supported: ['header'],
      resource_name: 'Nokaru',
    };
    for (const path of [PRM, '/.well-known/oauth-protected-resource']) {
      const res = await get(path);
      expect(res.status).toBe(200);
      expect(res.headers['content-type']).toMatch(/application\/json/);
      expect(res.body).toEqual(expected);
    }
  });

  it('the authorization-server metadata is exact: CIMD with none, S256, iss, offline_access only here', async () => {
    const res = await get('/.well-known/oauth-authorization-server');
    expect(res.status).toBe(200);
    const base = `${origin}/api/fitness`;
    expect(res.body).toEqual({
      issuer: origin,
      authorization_endpoint: `${base}/authorize`,
      token_endpoint: `${base}/token`,
      registration_endpoint: `${base}/register`,
      revocation_endpoint: `${base}/revoke`,
      response_types_supported: ['code'],
      response_modes_supported: ['query'],
      grant_types_supported: ['authorization_code', 'refresh_token'],
      code_challenge_methods_supported: ['S256'],
      token_endpoint_auth_methods_supported: ['none'],
      revocation_endpoint_auth_methods_supported: ['none'],
      scopes_supported: ['nokaru.read', 'nokaru.write', 'offline_access'],
      client_id_metadata_document_supported: true,
      authorization_response_iss_parameter_supported: true,
    });
  });

  it('a foreign Host gets no metadata (403)', async () => {
    const res = await get('/.well-known/oauth-authorization-server').set('Host', 'evil.example.test');
    expect(res.status).toBe(403);
  });

  it('other well-known paths still work (assetlinks)', async () => {
    const res = await request().get('/.well-known/assetlinks.json');
    expect(res.status).toBe(200);
  });
});

describe('the 401 gate, before the MCP handler', () => {
  it('no token: 401 with the exact challenge, no error attribute', async () => {
    const res = await post(MCP).send({ jsonrpc: '2.0', id: 1, method: 'tools/list' });
    expect(res.status).toBe(401);
    expect(res.headers['www-authenticate']).toBe(challenge());
  });

  it.each<[string, () => Promise<string>]>([
    ['an unknown token', async () => randomBytes(32).toString('base64url')],
    ['an expired token', () => issue({ expiresAt: new Date(Date.now() - 1000) })],
    ['a revoked token', () => issue({ revokedAt: new Date() })],
    ['a refresh token used as access', () => issue({ kind: 'refresh' })],
    ['a token for another resource (audience)', () => issue({ resource: 'https://other.example.test/mcp' })],
    ['a token whose grant was revoked', () => issue({ grantRevoked: true })],
  ])('%s: 401 invalid_token', async (_name, make) => {
    const raw = await make();
    const res = await post(MCP).set('Authorization', `Bearer ${raw}`).send({});
    expect(res.status).toBe(401);
    expect(res.headers['www-authenticate']).toBe(challenge('invalid_token'));
  });

  it('a malformed Authorization header: 401 invalid_token', async () => {
    const res = await post(MCP).set('Authorization', 'Basic abc').send({});
    expect(res.status).toBe(401);
    expect(res.headers['www-authenticate']).toBe(challenge('invalid_token'));
  });

  it('a valid token without the scope: 403 insufficient_scope', async () => {
    const raw = await issue({ scope: 'other.scope' });
    const res = await post(MCP).set('Authorization', `Bearer ${raw}`).send({});
    expect(res.status).toBe(403);
    expect(res.headers['www-authenticate']).toBe(challenge('insufficient_scope'));
  });

  it('a valid token passes the gate (reaches the MCP handler)', async () => {
    const raw = await issue();
    const res = await post(MCP).set('Authorization', `Bearer ${raw}`).send({});
    expect([401, 403]).not.toContain(res.status);
  });
});

describe('SEC-021: role and ban are checked on every call', () => {
  const users = () => getStrapi().plugin('end-users').service('user');

  it('a demoted user loses access on the next call; a demotion through the user service also revokes for good', async () => {
    const raw = await issue();
    expect((await post(MCP).set('Authorization', `Bearer ${raw}`).send({})).status).not.toBe(401);
    // Straight in the database (no middleware), so the verify check alone is tested
    const role = await getStrapi().db.query('plugin::end-users.role').findOne({ where: { name: 'Pending' } });
    const member = await getStrapi().db.query('plugin::end-users.role').findOne({ where: { name: 'Member' } });
    await getStrapi().db.query('plugin::end-users.user').update({ where: { documentId: memberDocumentId }, data: { roles: [role.id] } });
    try {
      expect((await post(MCP).set('Authorization', `Bearer ${raw}`).send({})).status).toBe(401);
    } finally {
      await getStrapi().db.query('plugin::end-users.user').update({ where: { documentId: memberDocumentId }, data: { roles: [member.id] } });
    }
    // SEC-033: the failed check revoked durably; Member again, the old token stays dead and a new one works
    expect((await post(MCP).set('Authorization', `Bearer ${raw}`).send({})).status).toBe(401);
    const fresh = await issue();
    expect((await post(MCP).set('Authorization', `Bearer ${fresh}`).send({})).status).not.toBe(401);
    await users().update(memberDocumentId, { data: { roles: { set: [{ documentId: await roleDocumentId('Pending') }] } } });
    try {
      expect((await post(MCP).set('Authorization', `Bearer ${raw}`).send({})).status).toBe(401);
    } finally {
      await users().update(memberDocumentId, { data: { roles: { set: [{ documentId: await roleDocumentId('Member') }] } } });
    }
    // The revocation is durable: Member again, the old token stays dead
    expect((await post(MCP).set('Authorization', `Bearer ${raw}`).send({})).status).toBe(401);
    expect(await getStrapi().db.query('plugin::end-users-mcp.mcp-grant').count({ where: { user: { id: userId }, revokedAt: null } })).toBe(0);
  });

  it('a banned user loses access, even with a token written past the middleware', async () => {
    const raw = await issue();
    // Set straight in the database: no Document Service middleware runs, so only the verify check stops it
    await getStrapi().db.query('plugin::end-users.user').update({ where: { documentId: memberDocumentId }, data: { banned: true } });
    try {
      expect((await post(MCP).set('Authorization', `Bearer ${raw}`).send({})).status).toBe(401);
      // An expired ban no longer blocks a new token; the one refused during the ban stays revoked
      await getStrapi().db.query('plugin::end-users.user').update({ where: { documentId: memberDocumentId }, data: { banExpires: new Date(Date.now() - 1000) } });
      expect((await post(MCP).set('Authorization', `Bearer ${raw}`).send({})).status).toBe(401);
      const fresh = await issue();
      expect((await post(MCP).set('Authorization', `Bearer ${fresh}`).send({})).status).not.toBe(401);
    } finally {
      await getStrapi().db.query('plugin::end-users.user').update({ where: { documentId: memberDocumentId }, data: { banned: false, banExpires: null } });
    }
  });
});
