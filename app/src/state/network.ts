import { useEffect } from 'react';
import { addNetworkStateListener, getNetworkStateAsync, type NetworkState } from 'expo-network';
import { create } from 'zustand';

interface NetworkStore {
  /** null until the first reading. */
  online: boolean | null;
  setOnline: (online: boolean | null) => void;
}

export const useNetwork = create<NetworkStore>()((set) => ({
  online: null,
  setOnline: (online) => set({ online }),
}));

const isOnline = (s: NetworkState) => s.isConnected === true && s.isInternetReachable !== false;

/** Keeps useNetwork current while mounted (Today mounts it; the banner reads it). */
export function useNetworkWatcher(): void {
  useEffect(() => {
    let disposed = false;
    getNetworkStateAsync()
      .then((s) => {
        if (!disposed) useNetwork.getState().setOnline(isOnline(s));
      })
      .catch(() => undefined);
    const sub = addNetworkStateListener((s) => useNetwork.getState().setOnline(isOnline(s)));
    return () => {
      disposed = true;
      sub.remove();
    };
  }, []);
}
