/**
 * The outcome of the last sync pass that got as far as the network: did the flush reach
 * the server? Set by syncAll; read by Today's banner ("Can't reach the server · saving
 * here" while the device is online but the server is not) and by the retry backoff.
 */
import { create } from 'zustand';

import { useNetwork } from './network';

interface SyncStatus {
  /** The last flush stopped because the server couldn't be reached (offline-kind or 5xx). */
  unreachable: boolean;
  /**
   * Finished sync passes so far (any outcome). A screen notes it when it writes, and a
   * higher count means a push was attempted since (e.g. the gym summary's "will sync").
   */
  passes: number;
}

export const useSyncStatus = create<SyncStatus>()(() => ({ unreachable: false, passes: 0 }));

/** Kinds of stop that mean "the server wasn't reached; try again soon". */
export const UNREACHABLE_STOPS: ReadonlySet<string> = new Set(['offline', 'server']);

/**
 * Records a finished pass. Gated stops (not a member, expired, aborted…) change nothing.
 * "Unreachable" is set only while expo-network reports the device online: offline is the
 * Offline banner's job.
 */
export function recordPass(stoppedBy: string | undefined): void {
  useSyncStatus.setState((s) => ({ passes: s.passes + 1 }));
  if (stoppedBy === undefined || stoppedBy === 'limit') useSyncStatus.setState({ unreachable: false });
  else if (UNREACHABLE_STOPS.has(stoppedBy) && useNetwork.getState().online === true) {
    useSyncStatus.setState({ unreachable: true });
  }
}
