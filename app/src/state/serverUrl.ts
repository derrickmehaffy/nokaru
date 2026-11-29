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
