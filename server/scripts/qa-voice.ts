/**
 * Voice commands for a device pass, on a LOCAL server only (docs/qa/voice-commands.md):
 *
 *   npm run -s qa:voice -- grant  <you@example.test>                 a main grant at Gym: write, and a token
 *   npm run -s qa:voice -- call   <you@example.test> <tool> ['{json}']  one voice tool, through the real MCP endpoint
 *   npm run -s qa:voice -- revoke <you@example.test>                 ends the grant and deletes the token
 *
 * `grant` boots Strapi without its HTTP server (like user:approve), against this worktree's .env.
 * It refuses unless the database is the SQLite file in server/.tmp, NODE_ENV isn't production,
 * HOST and any public URL are local, and the account is an @example.test one with Claude access on
 * (Settings › Claude access) and in good standing. It records consent for a client named
 * qa-voice.example.test (so it shows in the app's Connected apps), at Gym: write only, and saves a
 * one-hour access token to server/.tmp/qa-voice/<email>.json (mode 600). It never prints the token.
 *
 * `call` sends one JSON-RPC tools/call to the running server, exactly as Claude would, so the area
 * check, caps, audit, change rows and live lock all run. Only the live voice tools are allowed.
 * Test-only: scripts/ is outside the server build, and nothing here adds a route.
 */
import { randomUUID } from 'node:crypto';
import { chmodSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';

import dotenv from 'dotenv';

import { QA_CLIENT_HOST, issueQaGrant, revokeQaGrants } from './qa-voice-grant';
import { envFileOf, loadedDatabase, localOrigin, localServer, qaEmail, toolCall } from './qa-voice-guards';

const APP_DIR = path.resolve(__dirname, '..');
const TOKEN_DIR = path.join(APP_DIR, '.tmp', 'qa-voice');
const MCP_PATH = '/api/fitness/mcp';
const PROTOCOL = '2026-07-28';

// The same file Strapi loads: ENV_PATH, else server/.env (never the current directory's)
dotenv.config({ path: envFileOf(process.env, APP_DIR), quiet: true });

type Saved = { origin: string; token: string; grantDocumentId: string; expiresAt: string };

const die = (message: string): never => {
  console.error(`qa-voice: ${message}`);
  process.exit(2);
};
const fileOf = (email: string) => path.join(TOKEN_DIR, `${email.replace(/[^a-z0-9@._-]/g, '_')}.json`);

async function withStrapi<T>(body: (strapi: import('@strapi/strapi').Core.Strapi) => Promise<T>): Promise<T> {
  const { compileStrapi, createStrapi } = await import('@strapi/strapi');
  const { distDir } = await compileStrapi({ appDir: APP_DIR });
  const strapi = await createStrapi({ appDir: APP_DIR, distDir: distDir ?? path.join(APP_DIR, 'dist'), autoReload: false, serveAdminPanel: false }).load();
  try {
    // What Strapi actually loaded, before any write (Security on #795)
    const loaded = loadedDatabase(strapi.config.get('database.connection'), strapi.config.get('environment'), APP_DIR);
    if (!loaded.ok) return die(loaded.message);
    const env = localServer(process.env, APP_DIR);
    if (!env.ok) return die(env.message);
    return await body(strapi);
  } finally {
    await strapi.destroy();
  }
}

async function grant(email: string, origin: string): Promise<void> {
  await withStrapi(async (strapi) => {
    const issued = await issueQaGrant(strapi, email, origin);
    mkdirSync(TOKEN_DIR, { recursive: true, mode: 0o700 });
    const file = fileOf(email);
    writeFileSync(file, JSON.stringify({ origin, ...issued } satisfies Saved), { mode: 0o600 });
    chmodSync(file, 0o600);
    console.log(`qa-voice: ${email} has a Gym: write grant (${QA_CLIENT_HOST}) until ${issued.expiresAt}; token saved to ${path.relative(process.cwd(), file)}`);
  });
}

async function revoke(email: string): Promise<void> {
  await withStrapi(async (strapi) => {
    const count = await revokeQaGrants(strapi, email);
    rmSync(fileOf(email), { force: true });
    console.log(`qa-voice: revoked ${count} grant(s) for ${email}`);
  });
}

async function call(email: string, tool: string, args: Record<string, unknown>): Promise<void> {
  const file = fileOf(email);
  if (!existsSync(file)) die(`no token for ${email}: run qa:voice grant first`);
  const saved = JSON.parse(readFileSync(file, 'utf8')) as Saved;
  const local = localOrigin(saved.origin);
  if (!local.ok) return die(local.message);
  if (Date.parse(saved.expiresAt) <= Date.now()) die('the token has expired: run qa:voice grant again');
  const res = await fetch(`${local.origin}${MCP_PATH}`, {
    method: 'POST',
    headers: {
      authorization: `Bearer ${saved.token}`,
      accept: 'application/json, text/event-stream',
      'content-type': 'application/json',
      'mcp-protocol-version': PROTOCOL,
      'mcp-method': 'tools/call',
      'mcp-name': tool,
    },
    body: JSON.stringify({
      jsonrpc: '2.0',
      id: 1,
      method: 'tools/call',
      params: {
        name: tool,
        // A fresh clientId per call unless one is given, as an agent would send
        arguments: { clientId: randomUUID(), ...args },
        _meta: { 'io.modelcontextprotocol/protocolVersion': PROTOCOL, 'io.modelcontextprotocol/clientInfo': { name: 'qa-voice', version: '1' }, 'io.modelcontextprotocol/clientCapabilities': {} },
      },
    }),
  });
  const text = await res.text();
  if (res.status !== 200) die(`HTTP ${res.status}: ${text.slice(0, 300)}`);
  const answer = JSON.parse(text) as { result?: { isError?: boolean; structuredContent?: unknown; content?: Array<{ text?: string }> }; error?: { message: string } };
  if (answer.error) die(answer.error.message);
  console.log(JSON.stringify(answer.result?.structuredContent ?? answer.result?.content?.[0]?.text ?? null, null, 2));
  if (answer.result?.isError) process.exitCode = 1;
}

async function main(): Promise<void> {
  const [verb, rawEmail, tool, json] = process.argv.slice(2);
  const email = qaEmail(rawEmail);
  if (!email.ok) return die(`${email.message}\nusage: qa:voice -- grant|revoke <you@example.test> | call <you@example.test> <tool> ['{json}']`);
  if (verb === 'call') {
    const parsed = toolCall(tool, json);
    if (!parsed.ok) return die(parsed.message);
    return call(email.email, parsed.tool, parsed.args);
  }
  if (verb !== 'grant' && verb !== 'revoke') return die('the first argument must be grant, call or revoke');
  const local = localServer(process.env, APP_DIR);
  if (!local.ok) return die(local.message);
  if (verb === 'grant') return grant(email.email, local.origin);
  return revoke(email.email);
}

main().then(
  () => process.exit(process.exitCode ?? 0),
  (error: unknown) => die(error instanceof Error ? error.message : String(error))
);
