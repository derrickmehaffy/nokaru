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

/** The server in use: the chosen one, else the build's EXPO_PUBLIC_SERVER_URL, else Nokaru Cloud. */
export function resolveServerUrl(stored: string | null = getServerUrl()): string {
  const raw = stored?.trim() || process.env.EXPO_PUBLIC_SERVER_URL?.trim() || DEFAULT_SERVER_URL;
  return trimUrl(raw);
}

/** True when `url` is Nokaru Cloud (scheme, host and port compared; trailing slashes ignored). */
export function isDefaultServer(url: string): boolean {
  return trimUrl(url).toLowerCase() === DEFAULT_SERVER_URL;
}

/** "http://10.0.2.2:1337/x" → "10.0.2.2:1337" (host and port only, for display). */
export function hostOf(url: string): string {
  return /^[a-z]+:\/\/([^/?#]+)/i.exec(url.trim())?.[1] ?? url.trim();
}
