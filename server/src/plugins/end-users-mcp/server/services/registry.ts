import { createHash } from 'node:crypto';

import type { Core } from '@strapi/strapi';
import { McpServer, ProtocolError } from '@modelcontextprotocol/server';

import type { ConsentArea } from '../lib/consent-areas';
import { createCursors, CursorError } from '../lib/cursor';
import { allScopes } from '../config';
import { pluginConfig } from '../routes';
import type { AccessGrant } from './tokens';

/** The fixed annotations of every tool: read-only, never destructive, idempotent, closed world. */
export const ANNOTATIONS = { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false } as const;
/** Results above this many characters are refused (under claude.ai's 150k; tools page instead). */
export const RESULT_CAP = 100_000;
const NAME = /^[a-z][a-z0-9_]{0,63}$/;

/** A tool's answer was refused on purpose (bad input the user can fix): an `isError` result with this text. */
export class ToolError extends Error {}

/**
 * What a tool handler gets (SEC-034): the grant, the readers the app bound to it, and cursors.
 * Never `strapi` or a database handle: the readers are the only way to data.
 */
export interface ToolContext<R = unknown> {
  grant: AccessGrant;
  read: R;
  /** A cursor for the next page of this tool, bound to this user. */
  cursor(position: unknown): string;
  /** The position inside a cursor of this tool and user; anything else is an isError result. */
  position(cursor: unknown): unknown;
}

export interface ToolDefinition {
  name: string;
  title: string;
  /** The resource scope a grant needs for this tool (`nokaru.read`): only such grants see it. */
  scope: string;
  description: string;
  /** A zod (Standard Schema with JSON) object schema, or none for a tool without arguments. */
  inputSchema?: unknown;
  outputSchema?: unknown;
  annotations: { readOnlyHint: true } & Record<string, unknown>;
  handler(args: Record<string, unknown>, ctx: ToolContext<never>): Promise<Record<string, unknown>>;
}

/**
 * The tool registry. The app registers its tools at register(); every MCP request builds a fresh
 * server from them, each tool closing over the verified grant. Enforced here, so a tool can't
 * opt out: a title, a short snake_case name, the read-only annotations, the structured result
 * plus an identical text twin, the size cap, and audited calls (never arguments or results).
 */
export default ({ strapi }: { strapi: Core.Strapi }) => {
  const tools = new Map<string, ToolDefinition>();
  /** The app's grant-bound readers (setReaders); none until set, so a tool can't run unbound. */
  let readersFor: ((grant: AccessGrant) => unknown) | null = null;
  /**
   * The app's per-grant visibility (setVisibility): a tool is listed, and callable, only when this
   * answers true for the grant (M7: the areas it reads). Default: every tool the scope allows.
   */
  let visibleFor: (tool: ToolDefinition, grant: AccessGrant) => boolean = () => true;
  /** The app's areas for the per-area consent screen (setConsentAreas); none means the old screen. */
  let areas: ConsentArea[] = [];
  const secret = () => createHash('sha256').update(`end-users-mcp cursor|${(strapi.config.get('server.app.keys') as string[] | undefined)?.join(',') ?? ''}`).digest('hex');

  const call = async (tool: ToolDefinition, args: Record<string, unknown>, grant: AccessGrant) => {
    const started = Date.now();
    const cursors = createCursors(secret());
    if (!readersFor) throw new Error('end-users-mcp: no readers set (registry.setReaders)');
    const ctx: ToolContext = Object.freeze({
      grant: Object.freeze({ ...grant, scope: [...grant.scope] }),
      read: readersFor(grant),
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
    const audit = (status: string, resultChars?: number) =>
      strapi.plugin('end-users-mcp').service('audit').record({ userId: grant.userId, clientId: grant.clientId, tool: tool.name, scope: grant.scope.join(' '), status, latencyMs: Date.now() - started, resultChars });
    try {
      const data = await tool.handler(args, ctx as ToolContext<never>);
      const text = JSON.stringify(data);
      if (text.length > RESULT_CAP) {
        await audit('too_large', text.length);
        return { isError: true, content: [{ type: 'text' as const, text: 'The result is too large. Ask for a shorter date range, or use the cursor to page.' }] };
      }
      await audit('ok', text.length);
      return { structuredContent: data, content: [{ type: 'text' as const, text }] };
    } catch (error) {
      if (error instanceof ProtocolError) {
        await audit('protocol_error');
        throw error;
      }
      if (error instanceof ToolError) {
        await audit('invalid_input');
        return { isError: true, content: [{ type: 'text' as const, text: error.message }] };
      }
      await audit('error');
      strapi.log.error(`[end-users-mcp] tool ${tool.name} failed: ${(error as Error).name}`);
      return { isError: true, content: [{ type: 'text' as const, text: 'Something went wrong reading your data. Try again in a moment.' }] };
    }
  };

  return {
    registerTool(def: ToolDefinition) {
      if (!def || typeof def.name !== 'string' || !NAME.test(def.name)) throw new Error('end-users-mcp: a tool name is 1–64 lowercase letters, digits or _');
      if (typeof def.title !== 'string' || !def.title.trim()) throw new Error(`end-users-mcp: tool ${def.name} needs a title`);
      if (typeof def.description !== 'string' || !def.description.trim()) throw new Error(`end-users-mcp: tool ${def.name} needs a description`);
      if (def.annotations?.readOnlyHint !== true) throw new Error(`end-users-mcp: tool ${def.name} must be readOnlyHint: true`);
      if (def.annotations.destructiveHint === true) throw new Error(`end-users-mcp: tool ${def.name} cannot be destructive`);
      if (typeof def.handler !== 'function') throw new Error(`end-users-mcp: tool ${def.name} needs a handler`);
      if (typeof def.scope !== 'string' || !allScopes(pluginConfig()).includes(def.scope)) {
        throw new Error(`end-users-mcp: tool ${def.name} needs a scope the server grants (${allScopes(pluginConfig()).join(', ')})`);
      }
      if (tools.has(def.name)) throw new Error(`end-users-mcp: tool ${def.name} is already registered`);
      tools.set(def.name, def);
    },

    /** The app's readers, bound per call to the verified grant (the tools' only data access). */
    setReaders(factory: (grant: AccessGrant) => unknown) {
      readersFor = factory;
    },

    /** The app's areas, offered on the consent screen (M7a slice 1b). */
    setConsentAreas(defs: ConsentArea[]) {
      areas = defs.map((d) => Object.freeze({ ...d }));
    },

    consentAreas(): ConsentArea[] {
      return areas;
    },

    /** The app's per-grant tool visibility (its areas), checked whenever a server is built for a call. */
    setVisibility(predicate: (tool: ToolDefinition, grant: AccessGrant) => boolean) {
      visibleFor = predicate;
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
      const server = new McpServer({ name: config.resourceName, version: '1.0.0' }, { capabilities: { tools: {} } });
      // A grant sees only the tools its scopes cover
      // A grant sees only the tools its scopes cover and its areas allow. A hidden tool isn't
      // registered on this server, so calling it by name is the SDK's "unknown tool" and runs nothing
      for (const tool of [...tools.values()].filter((t) => grant.scope.includes(t.scope) && visibleFor(t, grant))) {
        const meta = { title: tool.title, description: tool.description, annotations: { ...ANNOTATIONS, title: tool.title } };
        if (tool.inputSchema) {
          server.registerTool(tool.name, { ...meta, inputSchema: tool.inputSchema as never, outputSchema: tool.outputSchema as never }, (async (args: Record<string, unknown>) => call(tool, args ?? {}, grant)) as never);
        } else {
          server.registerTool(tool.name, { ...meta, outputSchema: tool.outputSchema as never }, (async () => call(tool, {}, grant)) as never);
        }
      }
      return server;
    },
  };
};
