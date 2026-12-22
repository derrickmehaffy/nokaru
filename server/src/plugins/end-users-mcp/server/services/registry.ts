import { createHash } from 'node:crypto';

import type { Core } from '@strapi/strapi';
import { McpServer, ProtocolError } from '@modelcontextprotocol/server';

import type { ConsentArea, ConsentWording } from '../lib/consent-areas';
import { createCursors, CursorError } from '../lib/cursor';
import { allScopes, connectorKey, resourceNameOf, type McpConnector } from '../config';
import { pluginConfig } from '../routes';
import type { AccessGrant } from './tokens';

/** The fixed annotations of every read tool: read-only, never destructive, idempotent, closed world. */
export const ANNOTATIONS = { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false } as const;

/** A write tool's annotations (M7b): never read-only, destructive as it declares, closed world. */
export const writeAnnotations = (a: { destructiveHint?: boolean; idempotentHint?: boolean }) =>
  ({ readOnlyHint: false, destructiveHint: a.destructiveHint === true, idempotentHint: a.idempotentHint === true, openWorldHint: false }) as const;
/** Results above this many characters are refused (under claude.ai's 150k; tools page instead). */
export const RESULT_CAP = 100_000;
const NAME = /^[a-z][a-z0-9_]{0,63}$/;

/**
 * A plain consent (mcp-one-connector.md §2): the screen offers no choices, and Allow grants these
 * levels, both scopes, and logs this wording version.
 */
export interface PlainConsent {
  areas: Record<string, string>;
  wording: string;
  /** The grant's Health Connect share (off at the start). */
  healthConnect: boolean;
}

/** The app's refusal of a call to an area that's off (mcp-one-connector.md §4): the area, and the fixed sentence. */
export interface AreaOff {
  area: string;
  say: string;
}

/**
 * A tool's answer was refused on purpose (bad input the user can fix, or no such entry): an
 * `isError` result with this text. `status` is what the audit row records (`invalid_input` by default).
 */
export class ToolError extends Error {
  constructor(
    message: string,
    readonly status: 'invalid_input' | 'not_found' | 'conflict' | 'not_allowed' | 'confirm_invalid' | 'confirm_mismatch' | 'changed_since' | 'too_many_pending' = 'invalid_input'
  ) {
    super(message);
  }
}

/**
 * What a tool handler gets (SEC-034): the grant, the readers the app bound to it, and cursors; a
 * write tool also gets the app's writers, bound the same way (M7b). Never `strapi` or a database
 * handle: the readers and writers are the only way to data.
 */
export interface ToolContext<R = unknown, W = unknown> {
  grant: AccessGrant;
  read: R;
  /** The writers, for a write tool only (`readOnlyHint: false`); undefined for every read tool. */
  write: W | undefined;
  /** A cursor for the next page of this tool, bound to this user. */
  cursor(position: unknown): string;
  /** The position inside a cursor of this tool and user; anything else is an isError result. */
  position(cursor: unknown): unknown;
}

export interface ToolDefinition {
  name: string;
  title: string;
  /**
   * The resource scope the tool belongs to (`nokaru.read`; a write tool's is the write scope,
   * config.writeScope). Checked at registration; since mcp-one-connector.md §2 the grant's areas,
   * not the token's scopes, decide which tools a grant sees.
   */
  scope: string;
  description: string;
  /** A zod (Standard Schema with JSON) object schema, or none for a tool without arguments. */
  inputSchema?: unknown;
  outputSchema?: unknown;
  /** `readOnlyHint: true` (a read tool), or false with `destructiveHint` declared (a write tool). */
  annotations: { readOnlyHint: boolean; destructiveHint?: boolean; idempotentHint?: boolean } & Record<string, unknown>;
  /**
   * `gym`: the gym connector serves the tool too, until its cutoff (mcp-live-gym.md §7,
   * mcp-one-connector.md §1). The main connector serves every tool; the gym one only these.
   */
  connector?: McpConnector;
  /**
   * The caps a write tool counts against: `write` (M7's writeCaps, the default) or `live` (the live
   * gym commands' liveCaps, mcp-live-gym.md §8). Either way every attempt counts.
   */
  caps?: 'write' | 'live';
  /**
   * A write that needs the user's confirmation (mcp-write.md §6a): a call without `confirmToken` is
   * a preview that changes nothing, so it is not reserved against the write caps and its audit row
   * is an ordinary one with status `preview` (the endpoint's rate limit still counts it). A call
   * with the token is reserved as any write, and its row's status is `confirmed` unless the tool's
   * own audit names another. The token itself is never audited, logged or echoed.
   */
  confirm?: boolean;
  /**
   * What the audit row records of a call that answered (ids and enums only, never values): its
   * status (default `ok`), the id it touched (default the answer's `documentId`) and, for an undo,
   * the id it reverted.
   */
  audit?(args: Record<string, unknown>, data: Record<string, unknown>): { status?: string; entryId?: string | null; revertedId?: string | null };
  handler(args: Record<string, unknown>, ctx: ToolContext<never, never>): Promise<Record<string, unknown>>;
}

/**
 * The tool registry. The app registers its tools at register(); every MCP request builds a fresh
 * server from them, each tool closing over the verified grant. Enforced here, so a tool can't
 * opt out: a title, a short snake_case name, the annotations (a write tool only on the write scope), the structured result
 * plus an identical text twin, the size cap, and audited calls (never arguments or results).
 */
export default ({ strapi }: { strapi: Core.Strapi }) => {
  const tools = new Map<string, ToolDefinition>();
  /** The app's grant-bound readers (setReaders); none until set, so a tool can't run unbound. */
  let readersFor: ((grant: AccessGrant) => unknown) | null = null;
  /** The app's grant-bound writers (setWriters, M7b): only write tools get them. */
  let writersFor: ((grant: AccessGrant, tool: string) => unknown) | null = null;
  /**
   * The app's per-grant area check (setAreaCheck, mcp-one-connector.md §4): null when the grant may
   * call the tool, else the off area and the fixed sentence to say. Every tool is listed whatever
   * it answers; a call it refuses runs nothing. Default: every tool is on.
   */
  let areaOff: (tool: ToolDefinition, grant: AccessGrant) => AreaOff | null = () => null;
  /**
   * The app's per-grant listing (setListCheck, mcp-food-tools.md §1): false leaves a tool out of the
   * grant's server altogether (an opt-in area at none). Default: every tool is listed.
   */
  let listed: (tool: ToolDefinition, grant: AccessGrant) => boolean = () => true;
  /**
   * The app's per-user areas filter (setAreasFilter, mcp-food-profile.md §2): run on every token
   * check, before anything else sees the grant, it may drop areas for this user right now (an area
   * the user's own settings hide). The answer is the grant's areas from then on, so a dropped area
   * is exactly `none` everywhere: the list, the area check and the readers. Default: unchanged.
   */
  let areasFilter: (userId: number, areas: Record<string, string> | null) => Promise<Record<string, string> | null> = async (_userId, areas) => areas;
  /** The app's areas for each connector's per-area consent screen (setConsentAreas); none means the old screen. */
  const areas = new Map<McpConnector, ConsentArea[] | (() => ConsentArea[])>();
  /** The app's wording version pair for a connector's per-area screen (setConsentWording); none means the plugin's own. */
  const wordings = new Map<McpConnector, () => ConsentWording | null>();
  /** Connectors whose consent is plain (setPlainConsent): no choices, the app's starting levels. */
  const plain = new Map<McpConnector, () => PlainConsent>();
  /** Connectors that take no new grants (closeAuthorize): their authorize step answers invalid_request. */
  const closed = new Set<McpConnector>();
  /** Connectors with a cutoff (setCutoff): past it their tokens are refused and their grants ended. */
  const cutoffs = new Map<McpConnector, { passed(now: Date): boolean; end(grant: { id: number; userId: number; clientId: string; areas: unknown }): Promise<void> }>();
  const secret = () => createHash('sha256').update(`end-users-mcp cursor|${(strapi.config.get('server.app.keys') as string[] | undefined)?.join(',') ?? ''}`).digest('hex');

  const call = async (tool: ToolDefinition, args: Record<string, unknown>, grant: AccessGrant, off: AreaOff | null = null) => {
    const started = Date.now();
    const cursors = createCursors(secret());
    if (!readersFor) throw new Error('end-users-mcp: no readers set (registry.setReaders)');
    const writes = tool.annotations.readOnlyHint === false;
    // §6a: a confirm tool's first call (no token) previews; only the confirmed call is a write
    const confirming = tool.confirm === true && typeof args.confirmToken === 'string' && args.confirmToken.length > 0;
    const previewing = tool.confirm === true && !confirming;
    if (writes && !writersFor) throw new Error('end-users-mcp: no writers set (registry.setWriters)');
    const ctx: ToolContext = Object.freeze({
      grant: Object.freeze({ ...grant, scope: [...grant.scope] }),
      read: readersFor(grant),
      write: writes && writersFor ? writersFor(grant, tool.name) : undefined,
      cursor: (position) => cursors.encode(grant.userId, tool.name, position),
      position: (cursor) => {
        try {
          return cursors.decode(grant.userId, tool.name, cursor);
        } catch (error) {
          // The SDK reports a tool's argument errors as isError results (spec 2025-11-25), so the
          // model can correct itself; the text says how
          if (error instanceof CursorError) throw new ToolError('This cursor is not valid here. Call the tool again without a cursor to start from the first page.');
          throw error;
        }
      },
    });
    const audits = strapi.plugin('end-users-mcp').service('audit');
    // M7b: a write is reserved against the caps before it runs. The reservation is its audit row,
    // so every attempt counts, whatever its result; one refused by the cap doesn't
    let reserved: number | null = null;
    const live = writes && tool.caps === 'live';
    if (writes && !previewing) {
      const entry = { userId: grant.userId, grantId: grant.grantId, clientId: grant.clientId, tool: tool.name, scope: grant.scope.join(' ') };
      reserved = live ? await audits.reserveLive(entry, pluginConfig().liveCaps) : await audits.reserveWrite(entry, pluginConfig().writeCaps);
      if (reserved === null) {
        await audits.record({ userId: grant.userId, clientId: grant.clientId, tool: tool.name, scope: grant.scope.join(' '), status: 'capped', latencyMs: Date.now() - started, grantId: grant.grantId });
        // A live command's refusal is sayable (mcp-live-gym.md §8): never a number
        const text = live ? 'That’s the limit for now. Log the rest in the app.' : 'Too many changes today (429): the daily limit on changes from Claude is reached. It resets at 00:00 UTC; until then, make changes in the app.';
        return { isError: true, content: [{ type: 'text' as const, text }] };
      }
    }
    // mcp-one-connector.md §4: an area that's off is refused with one fixed answer, after the caps
    // (it counts like an allowed call) and before the tool's arguments or any data are looked at
    if (off) {
      const status = 'area_off';
      if (reserved !== null) await audits.finishWrite(reserved, { status, latencyMs: Date.now() - started });
      else await audits.record({ userId: grant.userId, clientId: grant.clientId, tool: tool.name, scope: grant.scope.join(' '), status, latencyMs: Date.now() - started, grantId: grant.grantId });
      return { isError: true, structuredContent: { say: off.say, status, area: off.area }, content: [{ type: 'text' as const, text: off.say }] };
    }
    const audit = (status: string, resultChars?: number, entryDocumentId?: string | null, revertedId?: string | null) =>
      reserved !== null
        ? audits.finishWrite(reserved, { status, latencyMs: Date.now() - started, resultChars, entryDocumentId, revertedId })
        : audits.record({ userId: grant.userId, clientId: grant.clientId, tool: tool.name, scope: grant.scope.join(' '), status, latencyMs: Date.now() - started, resultChars, ...(previewing ? { grantId: grant.grantId } : {}) });
    try {
      const data = await tool.handler(args, ctx as ToolContext<never, never>);
      const text = JSON.stringify(data);
      if (text.length > RESULT_CAP) {
        await audit('too_large', text.length);
        return { isError: true, content: [{ type: 'text' as const, text: 'The result is too large. Ask for a shorter date range, or use the cursor to page.' }] };
      }
      // A write tool answers the entry's documentId: the audit row names it (ids only). A tool with
      // its own audit (the live commands) names its status and ids itself, never a value
      const own = tool.audit ? tool.audit(args, data) : {};
      await audit(own.status ?? (previewing ? 'preview' : confirming ? 'confirmed' : 'ok'), text.length, own.entryId !== undefined ? own.entryId : typeof data.documentId === 'string' ? data.documentId : null, own.revertedId ?? null);
      return { structuredContent: data, content: [{ type: 'text' as const, text }] };
    } catch (error) {
      if (error instanceof ProtocolError) {
        await audit('protocol_error');
        throw error;
      }
      if (error instanceof ToolError) {
        await audit(error.status, undefined, tool.audit ? (tool.audit(args, {}).entryId ?? null) : null);
        return { isError: true, content: [{ type: 'text' as const, text: error.message }] };
      }
      await audit('error');
      strapi.log.error(`[end-users-mcp] tool ${tool.name} failed: ${(error as Error).name}`);
      const text = writes ? 'Something went wrong; nothing was changed. Try again in a moment.' : 'Something went wrong reading your data. Try again in a moment.';
      return { isError: true, content: [{ type: 'text' as const, text }] };
    }
  };

  return {
    registerTool(def: ToolDefinition) {
      if (!def || typeof def.name !== 'string' || !NAME.test(def.name)) throw new Error('end-users-mcp: a tool name is 1–64 lowercase letters, digits or _');
      if (typeof def.title !== 'string' || !def.title.trim()) throw new Error(`end-users-mcp: tool ${def.name} needs a title`);
      if (typeof def.description !== 'string' || !def.description.trim()) throw new Error(`end-users-mcp: tool ${def.name} needs a description`);
      const writeScope = pluginConfig().writeScope;
      if (def.annotations?.readOnlyHint === true) {
        if (def.annotations.destructiveHint === true) throw new Error(`end-users-mcp: read tool ${def.name} cannot be destructive`);
        if (writeScope && def.scope === writeScope) throw new Error(`end-users-mcp: read tool ${def.name} takes a read scope, not the write scope`);
      } else if (def.annotations?.readOnlyHint === false) {
        // M7b: a write tool needs the write scope, so only a grant that consented to write sees it
        if (!writeScope || def.scope !== writeScope) throw new Error(`end-users-mcp: write tool ${def.name} needs the write scope (config.writeScope)`);
        if (typeof def.annotations.destructiveHint !== 'boolean') throw new Error(`end-users-mcp: write tool ${def.name} must declare destructiveHint`);
      } else {
        throw new Error(`end-users-mcp: tool ${def.name} must declare readOnlyHint`);
      }
      if (def.confirm !== undefined && (def.confirm !== true || def.annotations.readOnlyHint !== false || def.caps === 'live')) {
        throw new Error(`end-users-mcp: only a write tool on the write caps can ask for confirmation (${def.name})`);
      }
      if (typeof def.handler !== 'function') throw new Error(`end-users-mcp: tool ${def.name} needs a handler`);
      if (typeof def.scope !== 'string' || !allScopes(pluginConfig()).includes(def.scope)) {
        throw new Error(`end-users-mcp: tool ${def.name} needs a scope the server grants (${allScopes(pluginConfig()).join(', ')})`);
      }
      if (def.connector !== undefined && def.connector !== 'main' && def.connector !== 'gym') throw new Error(`end-users-mcp: tool ${def.name} has an unknown connector`);
      if (def.caps !== undefined && def.caps !== 'write' && def.caps !== 'live') throw new Error(`end-users-mcp: tool ${def.name} has unknown caps`);
      if (tools.has(def.name)) throw new Error(`end-users-mcp: tool ${def.name} is already registered`);
      tools.set(def.name, def);
    },

    /** The app's readers, bound per call to the verified grant (the tools' only data access). */
    setReaders(factory: (grant: AccessGrant) => unknown) {
      readersFor = factory;
    },

    /** The app's writers (M7b), bound per call to the verified grant and the tool: write tools' only data access. */
    setWriters(factory: (grant: AccessGrant, tool: string) => unknown) {
      writersFor = factory;
    },

    /** The app's areas, offered on a connector's consent screen (M7a slice 1b; the gym connector's, mcp-live-gym.md §7). */
    /**
     * The app's areas, offered on a connector's consent screen (M7a slice 1b; the gym connector's,
     * mcp-live-gym.md §7). A function is read on every request, so a server flag can change the
     * screen without a restart (profile.md `pushupRung`).
     */
    setConsentAreas(defs: ConsentArea[] | (() => ConsentArea[]), connector: McpConnector = 'main') {
      if (typeof defs === 'function') areas.set(connector, defs);
      else areas.set(connector, defs.map((d) => Object.freeze({ ...d })));
    },

    consentAreas(connector: McpConnector = 'main'): ConsentArea[] {
      const defs = areas.get(connector);
      if (typeof defs === 'function') return defs().map((d) => Object.freeze({ ...d }));
      return defs ?? [];
    },

    /**
     * The wording versions a connector's per-area consent is logged with, when the app's screen
     * differs from the plugin's own (profile.md `pushupRung`: a gym write line). Read on every
     * consent; null keeps the plugin's versions.
     */
    setConsentWording(wording: () => ConsentWording | null, connector: McpConnector = 'main') {
      wordings.set(connector, wording);
    },

    consentWording(connector: McpConnector = 'main'): ConsentWording | null {
      return wordings.get(connector)?.() ?? null;
    },

    /** A plain consent on a connector (mcp-one-connector.md §2): no choices; Allow grants the app's starting levels. */
    setPlainConsent(consent: () => PlainConsent, connector: McpConnector = 'main') {
      plain.set(connector, consent);
    },

    plainConsent(connector: McpConnector = 'main'): PlainConsent | null {
      const consent = plain.get(connector)?.();
      return consent ? { ...consent, areas: { ...consent.areas } } : null;
    },

    /** A connector that takes no new grants (mcp-one-connector.md §1): its existing ones work until its cutoff. */
    closeAuthorize(connector: McpConnector) {
      closed.add(connector);
    },

    authorizeClosed(connector: McpConnector): boolean {
      return closed.has(connector);
    },

    /**
     * A connector's cutoff (mcp-one-connector.md §7): once `passed` answers true, a token of one of
     * its grants is refused and the app's `end` ends that grant (revoked, with its history row).
     */
    setCutoff(connector: McpConnector, passed: (now: Date) => boolean, end: (grant: { id: number; userId: number; clientId: string; areas: unknown }) => Promise<void>) {
      cutoffs.set(connector, { passed, end });
    },

    /** Whether a grant is past its connector's cutoff: ended here when it is (true), else false. */
    async pastCutoff(connector: McpConnector, grant: { id: number; userId: number; clientId: string; areas: unknown }, now = new Date()): Promise<boolean> {
      const cutoff = cutoffs.get(connector);
      if (!cutoff || !cutoff.passed(now)) return false;
      await cutoff.end(grant);
      return true;
    },

    /** The app's per-grant listing: a tool it says no to is left out of that grant's server altogether. */
    setListCheck(check: (tool: ToolDefinition, grant: AccessGrant) => boolean) {
      listed = check;
    },

    /** The app's per-user areas filter, run on every token check (mcp-food-profile.md §2). */
    setAreasFilter(filter: (userId: number, areas: Record<string, string> | null) => Promise<Record<string, string> | null>) {
      areasFilter = filter;
    },

    /** The grant's areas after the app's per-user filter. */
    filterAreas(userId: number, areas: Record<string, string> | null): Promise<Record<string, string> | null> {
      return areasFilter(userId, areas);
    },

    /** The app's per-grant area check (its areas), run on every call before the tool's arguments are checked. */
    setAreaCheck(check: (tool: ToolDefinition, grant: AccessGrant) => AreaOff | null) {
      areaOff = check;
    },

    unregisterTool(name: string) {
      tools.delete(name);
    },

    list(): ToolDefinition[] {
      return [...tools.values()];
    },

    /** A fresh MCP server for one request, its tools bound to `grant`. */
    serverFor(grant: AccessGrant): McpServer {
      const config = pluginConfig();
      const connector = connectorKey(grant.connector);
      // No `listChanged` (mcp-one-connector.md §4, Security on #734): the endpoint is stateless, so
      // there's nothing to send it on; the SDK would otherwise declare it
      const server = new McpServer({ name: resourceNameOf(config, connector), version: '1.0.0' }, { capabilities: { tools: { listChanged: false } } });
      // Every tool is listed, whatever the grant's levels (mcp-one-connector.md §4): the main
      // connector serves them all; the gym one, until its cutoff, only its own (mcp-live-gym.md §7).
      // The grant's areas, read with it on this request, decide each call
      const served = (t: ToolDefinition) => (connector === 'main' || t.connector === connector) && listed(t, grant);
      const off = new Map<string, AreaOff>();
      for (const tool of [...tools.values()].filter(served)) {
        const refused = areaOff(tool, grant);
        if (refused) off.set(tool.name, refused);
        const annotations = tool.annotations.readOnlyHint === false ? writeAnnotations(tool.annotations) : ANNOTATIONS;
        const meta = { title: tool.title, description: tool.description, annotations: { ...annotations, title: tool.title } };
        if (tool.inputSchema) {
          server.registerTool(tool.name, { ...meta, inputSchema: tool.inputSchema as never, outputSchema: tool.outputSchema as never }, (async (args: Record<string, unknown>) => call(tool, args ?? {}, grant, off.get(tool.name) ?? null)) as never);
        } else {
          server.registerTool(tool.name, { ...meta, outputSchema: tool.outputSchema as never }, (async () => call(tool, {}, grant, off.get(tool.name) ?? null)) as never);
        }
      }
      // The area check comes before the arguments are checked (§4): a call to an off tool skips the
      // SDK's argument validation, so its answer is the same whatever it sent, and runs nothing.
      // `validateToolInput` is a private method of the SDK's McpServer (@modelcontextprotocol/server
      // 2.3.1), patched by name: on an SDK bump, check it still exists and is still called before the
      // tool runs. mcp-one-connector.test.ts ("whatever the arguments") fails if it isn't (QA 3 and
      // Security on #765)
      const sdk = server as unknown as { validateToolInput(tool: unknown, args: unknown, name: string): Promise<unknown> };
      const validate = sdk.validateToolInput.bind(server);
      // (a confirm tool's token still decides whether the call counts against the caps, as when allowed)
      sdk.validateToolInput = async (tool, args, name) => (off.has(name) ? (args && typeof args === 'object' && !Array.isArray(args) ? args : {}) : validate(tool, args, name));
      return server;
    },
  };
};
