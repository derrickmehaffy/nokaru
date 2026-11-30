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
   * Sync passes are numbered when they START (beginPass). A screen notes `startedSeq` when it
   * writes; once `lastFinishedStart` (the number of the last pass that finished) is higher,
   * a push that began after the write has been attempted (the gym summary's "will sync").
   * A pass already running at the write (e.g. mid-pull) never counts: it can't carry it.
   */
  startedSeq: number;
  lastFinishedStart: number;
  /**
   * Bumped whenever the outbox may have changed: an enqueue, every op the flush handles
   * (acked, failed, re-armed…) and every finished pass. Screens that read the outbox
   * (the gym summary's "will sync" line) subscribe to it so an ack re-renders them.
   */
  outboxVersion: number;
}

export const useSyncStatus = create<SyncStatus>()(() => ({
  unreachable: false,
  startedSeq: 0,
  lastFinishedStart: 0,
  outboxVersion: 0,
}));

/** The outbox may have changed: re-read it (see `outboxVersion`). */
export function bumpOutbox(): void {
  useSyncStatus.setState((s) => ({ outboxVersion: s.outboxVersion + 1 }));
}

/** A sync pass is starting: its number (see `startedSeq`). */
export function beginPass(): number {
  const seq = useSyncStatus.getState().startedSeq + 1;
  useSyncStatus.setState({ startedSeq: seq });
  return seq;
}

/** Kinds of stop that mean "the server wasn't reached; try again soon". */
export const UNREACHABLE_STOPS: ReadonlySet<string> = new Set(['offline', 'server']);

/**
 * Records a finished pass. Gated stops (not a member, expired, aborted…) change nothing.
 * "Unreachable" is set only while expo-network reports the device online: offline is the
 * Offline banner's job.
 */
export function recordPass(stoppedBy: string | undefined, startedAs?: number): void {
  bumpOutbox();
  if (startedAs !== undefined) {
    useSyncStatus.setState((s) => ({ lastFinishedStart: Math.max(s.lastFinishedStart, startedAs) }));
  }
  if (stoppedBy === undefined || stoppedBy === 'limit') useSyncStatus.setState({ unreachable: false });
  else if (UNREACHABLE_STOPS.has(stoppedBy) && useNetwork.getState().online === true) {
    useSyncStatus.setState({ unreachable: true });
  }
}
