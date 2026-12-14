/**
 * The grant side of scripts/qa-voice.ts, given a loaded Strapi (so tests can run it against the real
 * endpoint): a main-connector grant at Gym: write for a QA account, and a one-hour access token.
 * Consent is recorded through the grants service, as the consent screen does; the token is written
 * as the OAuth token endpoint writes one.
 */
import { randomBytes } from 'node:crypto';

import type { Core } from '@strapi/strapi';

import { resourceOf } from '../src/plugins/end-users-mcp/server/config';
import { inGoodStanding } from '../src/plugins/end-users-mcp/server/lib/standing';
import { pluginConfig } from '../src/plugins/end-users-mcp/server/routes/index';
import { hashToken } from '../src/plugins/end-users-mcp/server/services/tokens';
import { qaEmail } from './qa-voice-guards';

export const QA_CLIENT_ID = 'https://qa-voice.example.test/client';
export const QA_CLIENT_HOST = 'qa-voice.example.test';
const SCOPE = 'nokaru.read nokaru.write';
export const QA_TOKEN_TTL_MS = 60 * 60 * 1000;

async function qaUser(strapi: Core.Strapi, email: string) {
  const checked = qaEmail(email);
  if (!checked.ok) throw new Error(checked.message);
  const user = (await strapi.db.query('plugin::end-users.user').findOne({ where: { email: checked.email }, select: ['id', 'documentId'] })) as { id: number; documentId: string } | null;
  if (!user) throw new Error(`no account ${checked.email} on this server: sign up in the app first`);
  return user;
}

export async function issueQaGrant(strapi: Core.Strapi, email: string, origin: string, now = new Date()): Promise<{ token: string; grantDocumentId: string; expiresAt: string }> {
  const user = await qaUser(strapi, email);
  const mcp = strapi.plugin('end-users-mcp');
  if (!(await mcp.service('sharing').isOn(user.documentId))) throw new Error('Claude access is off for this account: turn it on in the app (Settings › Claude access) first');
  if (!(await inGoodStanding(strapi, user.documentId, pluginConfig().allowedRoles, now.getTime()))) throw new Error('this account isn’t an approved Member: run npm run user:approve -- <email> first');
  const row = (await mcp.service('grants').upsert({ userId: user.id, clientId: QA_CLIENT_ID, clientHost: QA_CLIENT_HOST, scope: SCOPE, includeHealthConnect: false, areas: { gym: 'write' } }, now)) as { id: number };
  const saved = (await strapi.db.query('plugin::end-users-mcp.mcp-grant').findOne({ where: { id: row.id }, select: ['documentId'] })) as { documentId: string };
  const token = randomBytes(32).toString('base64url');
  const expiresAt = new Date(now.getTime() + QA_TOKEN_TTL_MS);
  await strapi.db.query('plugin::end-users-mcp.mcp-token').create({
    data: { tokenHash: hashToken(token), kind: 'access', family: randomBytes(8).toString('hex'), grant: row.id, clientId: QA_CLIENT_ID, resource: resourceOf(pluginConfig(), 'main', origin), scope: SCOPE, expiresAt },
  });
  return { token, grantDocumentId: saved.documentId, expiresAt: expiresAt.toISOString() };
}

/** Ends every live QA grant of the account (its tokens with it). */
export async function revokeQaGrants(strapi: Core.Strapi, email: string): Promise<number> {
  const user = await qaUser(strapi, email);
  const grants = (await strapi.db.query('plugin::end-users-mcp.mcp-grant').findMany({ where: { user: user.id, clientId: QA_CLIENT_ID, revokedAt: null }, select: ['documentId'] })) as Array<{ documentId: string }>;
  for (const g of grants) await strapi.plugin('end-users-mcp').service('grants').revokeForUser(user.id, g.documentId);
  return grants.length;
}
