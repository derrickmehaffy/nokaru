/**
 * The Claude connector's address on the Claude access screen. The server can send it
 * (`connectorUrl` in GET /api/app-config, docs/contracts/notices.md), so moving the connector
 * needs no app release; otherwise the app's built-in path on the same server.
 */
import type { ConnectorUrlValue } from '@/features/appConfig/appConfig';

import { MCP_PATH } from './copy';

/** Longest server-sent address the app accepts. */
export const MAX_CONNECTOR_URL = 512;

export type ConnectorAddress = { kind: 'url'; url: string; fromServer: boolean } | { kind: 'off' };

const hostOf = (u: URL) => u.host.toLowerCase();

/**
 * - `null` from the server: the connector is off on this server.
 * - A string that is https, at most 512 characters, and on the same host (and port) as the server
 *   the app talks to: that address.
 * - Anything else (not sent, the read failed and nothing is cached, or it fails a check): the
 *   built-in `serverUrl + MCP_PATH`.
 */
export function connectorAddress(serverUrl: string, sent: ConnectorUrlValue): ConnectorAddress {
  const fallback: ConnectorAddress = { kind: 'url', url: `${serverUrl}${MCP_PATH}`, fromServer: false };
  if (sent === null) return { kind: 'off' };
  if (typeof sent !== 'string') return fallback;
  const raw = sent.trim();
  if (!raw || raw.length > MAX_CONNECTOR_URL) return fallback;
  let url: URL;
  let server: URL;
  try {
    url = new URL(raw);
    server = new URL(serverUrl);
  } catch {
    return fallback;
  }
  if (url.protocol !== 'https:' || url.username || url.password) return fallback;
  if (hostOf(url) !== hostOf(server)) return fallback;
  return { kind: 'url', url: raw, fromServer: true };
}
