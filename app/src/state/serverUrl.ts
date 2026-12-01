import { create } from 'zustand';
import Storage from 'expo-sqlite/kv-store';

export const SERVER_URL_KEY = 'server.url';

export function getServerUrl(): string | null {
  return Storage.getItemSync(SERVER_URL_KEY);
}

export function setServerUrl(url: string | null): void {
  if (url === null) Storage.removeItemSync(SERVER_URL_KEY);
  else Storage.setItemSync(SERVER_URL_KEY, url);
  useServerUrl.setState({ serverUrl: url });
}

// Reactive view of the persisted value (read synchronously at startup).
export const useServerUrl = create<{ serverUrl: string | null }>(() => ({
  serverUrl: getServerUrl(),
}));

/** Nokaru Cloud: the server a build talks to unless one was chosen (spec §8.8). */
export const DEFAULT_SERVER_URL = 'https://api.nokaru.app';

const trimUrl = (url: string) => url.trim().replace(/\/+$/, '');

/**
 * No server chosen and none built in: an address that can never resolve (`.invalid`, RFC 6761), so
 * requests fail like being offline and nothing reaches a real server. Only a non-release bundle can
 * get here: the release guard (plugins/withReleaseGuard.js) refuses a release build unless
 * EXPO_PUBLIC_SERVER_URL is exactly Nokaru Cloud, so a release always has it. A dev bundle started
 * without it used to fall back to Nokaru Cloud silently, and a test sign-in reached the live server.
 */
export const NO_SERVER_URL = 'http://no-server.invalid';

/** The label shown wherever the server's host would be, when no server is set. */
export const NO_SERVER_LABEL = 'No server set';

/**
 * The server in use: the chosen one, else the build's EXPO_PUBLIC_SERVER_URL, else none
 * (NO_SERVER_URL). Never a silent fallback to Nokaru Cloud: a release build has it built in.
 */
export function resolveServerUrl(stored: string | null = getServerUrl()): string {
  const raw = stored?.trim() || process.env.EXPO_PUBLIC_SERVER_URL?.trim() || NO_SERVER_URL;
  return trimUrl(raw);
}

/** True when no server is set (see NO_SERVER_URL). */
export function isNoServer(url: string): boolean {
  return trimUrl(url).toLowerCase() === NO_SERVER_URL;
}

/** True when `url` is Nokaru Cloud (scheme, host and port compared; trailing slashes ignored). */
export function isDefaultServer(url: string): boolean {
  return trimUrl(url).toLowerCase() === DEFAULT_SERVER_URL;
}

/** "http://10.0.2.2:1337/x" → "10.0.2.2:1337" (host and port only, for display). */
export function hostOf(url: string): string {
  if (isNoServer(url)) return NO_SERVER_LABEL;
  return /^[a-z]+:\/\/([^/?#]+)/i.exec(url.trim())?.[1] ?? url.trim();
}
