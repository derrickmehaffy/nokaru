import { randomBytes, timingSafeEqual } from 'node:crypto';

import type { Core } from '@strapi/strapi';

import { MCP_CONNECTORS, PLUGIN_PATH, allScopes, connectorOfResource, endpoints, resourceNameOf, resourceOf, type McpConnector } from '../config';
import { ClientError } from '../lib/cimd';
import { isLoopback, isPkceValue, matchRedirect, parseScope } from '../lib/oauth-params';
import { translator, type CopyKey } from '../lib/copy';
import { READ_OFFER, WRITE_OFFER, isAllow, levelsFromForm, type ConsentArea } from '../lib/consent-areas';
import { consentPage, errorPage, pendingPage, signInPage, twoFactorPage, type Hidden, type Page } from '../lib/page';
import { consumeShared } from '../lib/rate-limit';
import { pluginConfig } from '../routes';
import type { ResolvedClient } from '../services/clients';
import { GrantError } from '../services/oauth';
import type { PlainConsent } from '../services/registry';

declare const strapi: Core.Strapi;

type Ctx = {
  method: string;
  ip: string;
  origin: string;
  query: Record<string, unknown>;
  request: { body?: unknown; headers: Record<string, string | string[] | undefined> };
  status: number;
  body: unknown;
  type: string;
  cookies: { get(name: string): string | undefined };
  set(name: string, value: string | string[]): void;
  append(name: string, value: string | string[]): void;
  redirect(url: string): void;
};

const svc = (name: string) => strapi.plugin('end-users-mcp').service(name);
/** The pages' text: the copy keys, with the app's overrides. */
const tr = () => translator(pluginConfig().copy);
const formOf = (ctx: Ctx): Record<string, unknown> => (ctx.request.body && typeof ctx.request.body === 'object' ? (ctx.request.body as Record<string, unknown>) : {});
const str = (v: unknown) => (typeof v === 'string' ? v : undefined);

/** Per-IP limits on the OAuth endpoints, per route, shared by every instance (SEC-064). */
async function limited(ctx: Ctx, route: string): Promise<boolean> {
  const max = pluginConfig().oauthRateLimitPerMinute;
  const verdict = await consumeShared(`oauth-${route}:${max}`, ctx.ip, max, 60_000);
  if (verdict.ok) return false;
  ctx.set('Retry-After', String(verdict.retryAfter));
  ctx.status = 429;
  ctx.body = { error: 'slow_down', error_description: 'Too many requests' };
  return true;
}

/**
 * SEC-022 / SEC-033: per address and email; per email alone at 4× (one account tried from many
 * addresses, high enough that it can't lock its owner out); per address alone at 4× (many
 * accounts tried from one address).
 */
async function signInLimited(ctx: Ctx, email: string): Promise<boolean> {
  const max = pluginConfig().signInRateLimitPerMinute;
  // The email-only key is 4× the pair's: at the pair's own level anyone who knows an address could
  // keep its owner from connecting apps (the account's own lockout still applies on top)
  const verdicts = [
    await consumeShared(`sign-in:${max}`, `${ctx.ip}|${email}`, max, 60_000),
    await consumeShared(`sign-in-email:${max * 4}`, email, max * 4, 60_000),
    await consumeShared(`sign-in-ip:${max * 4}`, ctx.ip, max * 4, 60_000),
  ];
  const refused = verdicts.find((v) => !v.ok) as { ok: false; retryAfter: number } | undefined;
  if (!refused) return false;
  const verdict = refused;
  ctx.set('Retry-After', String(verdict.retryAfter));
  send(ctx, errorPage(tr(), 429, 'signIn.tooMany'));
  return true;
}

const send = (ctx: Ctx, p: Page) => {
  for (const [k, v] of Object.entries(p.headers)) ctx.set(k, v);
  ctx.status = p.status;
  ctx.type = 'text/html; charset=utf-8';
  ctx.body = p.html;
};

const oauthError = (ctx: Ctx, status: number, error: string, description: string) => {
  ctx.set('Cache-Control', 'no-store');
  ctx.status = status;
  ctx.body = { error, error_description: description };
};

/** The CSRF token: an HttpOnly cookie (`__Host-` on https) and the same value in each form. */
const csrfName = () => (pluginConfig().publicUrl.startsWith('https:') ? '__Host-mcp_csrf' : 'mcp_csrf');
function csrfToken(ctx: Ctx): string {
  const existing = ctx.cookies.get(csrfName());
  if (existing && /^[A-Za-z0-9_-]{43}$/.test(existing)) return existing;
  const token = randomBytes(32).toString('base64url');
  const secure = csrfName().startsWith('__Host-') ? '; Secure' : '';
  ctx.append('Set-Cookie', `${csrfName()}=${token}; Path=/; HttpOnly; SameSite=Lax${secure}`);
  return token;
}
function csrfOk(ctx: Ctx): boolean {
  const cookie = ctx.cookies.get(csrfName());
  const field = str(formOf(ctx).csrf);
  if (!cookie || !field || cookie.length !== field.length) return false;
  return timingSafeEqual(Buffer.from(cookie), Buffer.from(field));
}

interface AuthorizeRequest {
  client: ResolvedClient;
  redirectUri: string;
  state?: string;
  codeChallenge: string;
  resource: string;
  /** The connector the resource names (mcp-live-gym.md §7): the main one, or the gym one. */
  connector: McpConnector;
  scope: string;
  offline: boolean;
  /** The request's own parameters, to carry through the sign-in and consent forms. */
  params: Hidden;
}

/** Where an error goes: a page (no trusted redirect yet) or the client's redirect, with `iss`. */
type Parsed = { ok: true; req: AuthorizeRequest } | { ok: false; page: Page } | { ok: false; redirect: string };

function redirectWith(redirectUri: string, params: Record<string, string | undefined>, issuer: string): string {
  const url = new URL(redirectUri);
  for (const [k, v] of Object.entries(params)) if (v !== undefined) url.searchParams.set(k, v);
  url.searchParams.set('iss', issuer);
  return url.toString();
}

async function parseAuthorize(ctx: Ctx, input: Record<string, unknown>): Promise<Parsed> {
  const config = pluginConfig();
  const { issuer } = endpoints(config, ctx.origin);
  let client: ResolvedClient;
  try {
    client = await svc('clients').resolve(input.client_id);
  } catch (error) {
    if (error instanceof ClientError) return { ok: false, page: errorPage(tr(), 400, 'error.unknownClient') };
    throw error;
  }
  const redirectUri = str(input.redirect_uri);
  if (!redirectUri || !matchRedirect(client.redirectUris, redirectUri)) {
    return { ok: false, page: errorPage(tr(), 400, 'error.unregisteredRedirect') };
  }
  const state = str(input.state);
  if (state !== undefined && state.length > 1024) return { ok: false, page: errorPage(tr(), 400, 'error.tooLong') };
  const fail = (error: string, description: string): Parsed => ({ ok: false, redirect: redirectWith(redirectUri, { error, error_description: description, state }, issuer) });

  if (input.response_type !== 'code') return fail('unsupported_response_type', 'response_type must be code');
  if (input.code_challenge_method !== 'S256' || !isPkceValue(input.code_challenge)) return fail('invalid_request', 'PKCE with S256 is required');
  // One of this server's connectors, exactly: the grant and its tokens are bound to it
  const connector = connectorOfResource(config, input.resource, ctx.origin);
  if (!connector) return fail('invalid_target', 'resource must be this server’s MCP endpoint');
  // mcp-one-connector.md §1: a connector closed to new grants (the gym one) refuses to start one
  if (svc('registry').authorizeClosed(connector)) return fail('invalid_request', 'this connector takes no new connections; connect the main one');
  const resource = resourceOf(config, connector, ctx.origin);
  const scope = parseScope(input.scope, allScopes(config));
  if (!scope) return fail('invalid_scope', `only ${[...allScopes(config), 'offline_access'].join(', ')} can be granted`);

  const params: Hidden = {
    client_id: client.clientId,
    redirect_uri: redirectUri,
    response_type: 'code',
    code_challenge: input.code_challenge as string,
    code_challenge_method: 'S256',
    resource,
    scope: str(input.scope),
    state,
  };
  return { ok: true, req: { client, redirectUri, state, codeChallenge: input.code_challenge as string, resource, connector, scope: scope.scope, offline: scope.offline, params } };
}

const authorizePath = `${PLUGIN_PATH}/authorize`;
const twoFactorPath = `${authorizePath}/two-factor`;

/** The code page of a two-step sign-in: the authenticator code, or a backup code. */
function showTwoFactor(ctx: Ctx, req: AuthorizeRequest, kind: 'totp' | 'backup', error?: boolean) {
  const switchTo = new URL(`${ctx.origin}${twoFactorPath}`);
  for (const [k, v] of Object.entries(req.params)) if (v !== undefined) switchTo.searchParams.set(k, v);
  switchTo.searchParams.set('method', 'backup');
  send(ctx, twoFactorPage(tr(), twoFactorPath, { ...req.params, csrf: csrfToken(ctx) }, kind, switchTo.pathname + switchTo.search, error));
}

/** Back to the authorize step, with the request's own parameters (a 303 after a form post). */
function backToAuthorize(ctx: Ctx, req: AuthorizeRequest) {
  const back = new URL(`${ctx.origin}${authorizePath}`);
  for (const [k, v] of Object.entries(req.params)) if (v !== undefined) back.searchParams.set(k, v);
  ctx.status = 303;
  ctx.set('Location', back.pathname + back.search);
}

async function showStep(ctx: Ctx, req: AuthorizeRequest, error?: CopyKey) {
  const config = pluginConfig();
  const fields = { ...req.params, csrf: csrfToken(ctx) };
  const user = await svc('grants').currentUser(str(ctx.request.headers.cookie));
  if (!user) return send(ctx, signInPage(tr(), `${authorizePath}/sign-in`, fields, config.resourceName, error));
  // Two-step sign-in is on and this session skipped it: sign in again, with the code this time
  if (user.needsSecondFactor) return send(ctx, signInPage(tr(), `${authorizePath}/sign-in`, fields, config.resourceName, error ?? 'signIn.secondFactor'));
  if (!user.mayGrant) return send(ctx, pendingPage(tr(), config.resourceName));
  const redirect = new URL(req.redirectUri);
  const toLoopback = isLoopback(req.redirectUri);
  send(
    ctx,
    consentPage(tr(), {
      action: `${authorizePath}/consent`,
      fields,
      resourceName: resourceNameOf(config, req.connector),
      // A metadata document is named by its client_id host; a registered client only by where this
      // request sends the code (SEC-024), so a claude.ai callback in its list can't lend it a name
      clientHost: req.client.kind === 'cimd' ? req.client.clientHost : toLoopback ? 'an app on this computer' : redirect.hostname,
      clientName: req.client.clientName,
      verified: req.client.kind === 'cimd',
      redirectHost: redirect.host,
      loopbackOnly: toLoopback,
      redirectOrigin: redirect.origin,
      privacyPolicyUrl: config.privacyPolicyUrl,
      areas: svc('registry').consentAreas(req.connector),
      writeOffered: asksWrite(req.scope),
      connector: req.connector,
      plain: svc('registry').plainConsent(req.connector) !== null,
    })
  );
}

/** Whether the request asked for the write scope (M7b), so the consent screen offers `write`. */
const asksWrite = (scope: string): boolean => {
  const write = pluginConfig().writeScope;
  return Boolean(write) && scope.split(' ').includes(write);
};

/** The scope a consent grants: the write scope only with a `write` level picked. */
const grantedScope = (scope: string, wrote: boolean): string => {
  const write = pluginConfig().writeScope;
  return scope
    .split(' ')
    .filter((s) => s && (wrote || s !== write))
    .join(' ');
};

export default () => ({
  /** GET /authorize: validates the request, then the sign-in, pending or consent page. */
  async authorize(ctx: Ctx) {
    if (await limited(ctx, 'authorize')) return;
    const parsed = await parseAuthorize(ctx, ctx.query);
    if (!parsed.ok) return 'page' in parsed ? send(ctx, parsed.page) : ctx.redirect(parsed.redirect);
    await showStep(ctx, parsed.req);
  },

  /** POST /authorize/sign-in: email and password through end-users, then back to the consent step. */
  async signIn(ctx: Ctx) {
    if (await limited(ctx, 'authorize')) return;
    if (!csrfOk(ctx)) return send(ctx, errorPage(tr(), 403, 'error.formExpired'));
    const form = formOf(ctx);
    const parsed = await parseAuthorize(ctx, form);
    if (!parsed.ok) return 'page' in parsed ? send(ctx, parsed.page) : ctx.redirect(parsed.redirect);
    const email = str(form.email)?.trim().toLowerCase();
    const password = str(form.password);
    if (!email || !password || email.length > 254 || password.length > 128) return showStep(ctx, parsed.req, 'signIn.missing');
    // callNative skips Better Auth's router limit, so sign-in has its own: per address and email
    if (await signInLimited(ctx, email)) return;
    const result = await svc('grants').signIn(email, password, { ip: ctx.ip, userAgent: str(ctx.request.headers['user-agent']) });
    if (!result.ok) {
      if (result.reason === 'two_factor') {
        // The challenge cookie goes to the browser; the code page sends it back with the code
        for (const cookie of result.cookies) ctx.append('Set-Cookie', cookie);
        return showTwoFactor(ctx, parsed.req, 'totp');
      }
      return send(ctx, signInPage(tr(), `${authorizePath}/sign-in`, { ...parsed.req.params, csrf: csrfToken(ctx) }, pluginConfig().resourceName, 'signIn.badCredentials'));
    }
    for (const cookie of result.cookies) ctx.append('Set-Cookie', cookie);
    backToAuthorize(ctx, parsed.req);
  },

  /** GET /authorize/two-factor: the code page again, as a backup code (`method=backup`). */
  async twoFactorForm(ctx: Ctx) {
    if (await limited(ctx, 'authorize')) return;
    const parsed = await parseAuthorize(ctx, ctx.query);
    if (!parsed.ok) return 'page' in parsed ? send(ctx, parsed.page) : ctx.redirect(parsed.redirect);
    showTwoFactor(ctx, parsed.req, (ctx.query as Record<string, unknown>).method === 'backup' ? 'backup' : 'totp');
  },

  /**
   * POST /authorize/two-factor: the second step, checked by end-users' own endpoint with the
   * challenge cookie (its limits and lockout apply), then back to the consent step.
   */
  async twoFactor(ctx: Ctx) {
    if (await limited(ctx, 'authorize')) return;
    if (!csrfOk(ctx)) return send(ctx, errorPage(tr(), 403, 'error.formExpired'));
    const form = formOf(ctx);
    const parsed = await parseAuthorize(ctx, form);
    if (!parsed.ok) return 'page' in parsed ? send(ctx, parsed.page) : ctx.redirect(parsed.redirect);
    const kind = form.method === 'backup' ? 'backup' : 'totp';
    const code = str(form.code)?.trim() ?? '';
    const cookie = str(ctx.request.headers.cookie) ?? '';
    const valid = kind === 'totp' ? /^\d{6}$/.test(code) : /^[A-Za-z0-9-]{4,64}$/.test(code);
    if (!valid || !cookie.includes('two_factor')) return showTwoFactor(ctx, parsed.req, kind, true);
    const result = await svc('grants').verifySecondFactor(
      { kind, code, cookie },
      { ip: ctx.ip, userAgent: str(ctx.request.headers['user-agent']) }
    );
    if (!result.ok) return showTwoFactor(ctx, parsed.req, kind, true);
    for (const c of result.cookies) ctx.append('Set-Cookie', c);
    backToAuthorize(ctx, parsed.req);
  },

  /** POST /authorize/consent: allow (a grant and a code) or deny, back to the client with `iss`. */
  async consent(ctx: Ctx) {
    if (await limited(ctx, 'authorize')) return;
    if (!csrfOk(ctx)) return send(ctx, errorPage(tr(), 403, 'error.formExpired'));
    const form = formOf(ctx);
    const parsed = await parseAuthorize(ctx, form);
    if (!parsed.ok) return 'page' in parsed ? send(ctx, parsed.page) : ctx.redirect(parsed.redirect);
    const { req } = parsed;
    const { issuer } = endpoints(pluginConfig(), ctx.origin);
    const user = await svc('grants').currentUser(str(ctx.request.headers.cookie));
    if (!user || user.needsSecondFactor) return showStep(ctx, req);
    if (!user.mayGrant) return send(ctx, pendingPage(tr(), pluginConfig().resourceName));
    ctx.set('Cache-Control', 'no-store');
    if (!isAllow(form.decision)) {
      return ctx.redirect(redirectWith(req.redirectUri, { error: 'access_denied', error_description: 'The user did not allow access', state: req.state }, issuer));
    }
    // mcp-one-connector.md §2: a plain consent grants the app's starting levels and both scopes,
    // whatever the client asked for (the levels decide each call); any area fields the form carries
    // are ignored
    const plain = svc('registry').plainConsent(req.connector) as PlainConsent | null;
    // Per-area levels (M7a): exactly what this screen offered and the user picked; none registered
    // means the old screen and the legacy grant
    // A connector offers only its own areas: a gym grant can hold nothing but `gym` (mcp-live-gym.md §7)
    const consentAreas = svc('registry').consentAreas(req.connector) as ConsentArea[];
    const areas = plain
      ? plain.areas
      : consentAreas.length > 0 || req.connector !== 'main'
        ? levelsFromForm(form, consentAreas, form.decision, asksWrite(req.scope) ? WRITE_OFFER : READ_OFFER)
        : undefined;
    // M7b: on the per-area screen the write scope is granted only when the user picked at least one
    // `write` level (never on the old screen), whatever the client asked for
    const scope = plain ? [pluginConfig().scope, pluginConfig().writeScope].filter(Boolean).join(' ') : grantedScope(req.scope, Boolean(areas && Object.values(areas).includes('write')));
    // D7 / memo 23: this dedicated screen is the separate sharing consent; Allow is its clear
    // affirmative act, so it turns sharing on (logged on the grant with the wording version)
    if (!(await svc('sharing').isOn(user.documentId))) await svc('sharing').turnOn(user.documentId);
    const grant = await svc('grants').upsert({
      userId: user.id,
      clientId: req.client.clientId,
      clientHost: req.client.kind === 'cimd' ? req.client.clientHost : new URL(req.redirectUri).hostname,
      scope,
      includeHealthConnect: plain ? plain.healthConnect : req.connector === 'main' && (areas ? areas.health_connect === 'read' : form.include_health_connect === '1'),
      areas,
      connector: req.connector,
      wording: req.connector === 'main' && areas && !plain ? svc('registry').consentWording('main') : null,
      plainWording: plain ? plain.wording : null,
    });
    await svc('clients').touch(req.client.clientId);
    const code = await svc('oauth').createCode({
      grantId: grant.id,
      clientId: req.client.clientId,
      redirectUri: req.redirectUri,
      codeChallenge: req.codeChallenge,
      resource: req.resource,
      scope: req.offline ? `${scope} offline_access` : scope,
    });
    ctx.redirect(redirectWith(req.redirectUri, { code, state: req.state }, issuer));
  },

  /** POST /token (form): authorization_code or refresh_token. */
  async token(ctx: Ctx) {
    if (await limited(ctx, 'token')) return;
    const form = formOf(ctx);
    // One authorization server for both connectors: a code or refresh token keeps its own resource
    const resource = MCP_CONNECTORS.map((c) => resourceOf(pluginConfig(), c, ctx.origin));
    try {
      let answer;
      if (form.grant_type === 'authorization_code') answer = await svc('oauth').exchangeCode(form, resource);
      else if (form.grant_type === 'refresh_token') answer = await svc('oauth').refresh(form, resource);
      else return oauthError(ctx, 400, 'unsupported_grant_type', 'grant_type must be authorization_code or refresh_token');
      ctx.set('Cache-Control', 'no-store');
      ctx.set('Pragma', 'no-cache');
      ctx.status = 200;
      ctx.body = answer;
    } catch (error) {
      if (error instanceof GrantError) {
        if (error.code === 'temporarily_unavailable') ctx.set('Retry-After', '1');
        return oauthError(ctx, error.code === 'invalid_client' ? 401 : error.code === 'temporarily_unavailable' ? 503 : 400, error.code, error.message);
      }
      throw error;
    }
  },

  /** POST /register (JSON): dynamic registration, restricted. */
  async register(ctx: Ctx) {
    if (await limited(ctx, 'register')) return;
    try {
      ctx.body = await svc('clients').register(ctx.request.body);
      ctx.set('Cache-Control', 'no-store');
      ctx.status = 201;
    } catch (error) {
      if (error instanceof ClientError) return oauthError(ctx, 400, error.code, error.message);
      throw error;
    }
  },

  /** POST /revoke (form): RFC 7009, always 200. */
  async revoke(ctx: Ctx) {
    if (await limited(ctx, 'token')) return;
    await svc('oauth').revoke(formOf(ctx));
    ctx.status = 200;
    ctx.body = {};
  },
});
