import { renderHook } from '@testing-library/react-native';
import { AppState, type AppStateStatus } from 'react-native';

import { useSession } from '../../state/session';
import { useSyncStatus } from '../../state/syncStatus';
import type { Db } from '../db';
import { setBeforeFlush, syncAll } from '../sync';
import { flushProfileChanges } from '../../features/checkin/profileSync';
import { flushFoodProfileIfOn } from '../../features/foodProfile/store';
import { flushRung } from '../../features/gym/rungSync';
import { ENQUEUE_DEBOUNCE_MS, FOREGROUND_INTERVAL_MS, useSyncTriggers } from '../useSyncTriggers';

jest.mock('../sync', () => ({
  syncAll: jest.fn(() => Promise.resolve({ sent: 0, remaining: 0 })),
  setBeforeFlush: jest.fn(),
}));
// The profile step it registers (its own suite: features/checkin/__tests__/profilePatch.test.ts)
jest.mock('../../features/checkin/profileSync', () => ({ flushProfileChanges: jest.fn() }));
// The food profile's pending answers next (its own suite: features/foodProfile/__tests__/store.test.ts)
jest.mock('../../features/foodProfile/store', () => ({ flushFoodProfileIfOn: jest.fn(async () => ({ result: 'none' })) }));
// The push-up rung step after it (its own suite: features/gym/__tests__/rungSync.test.ts)
jest.mock('../../features/gym/rungSync', () => ({ flushRung: jest.fn(async () => undefined) }));

let mockEnqueued: (() => void) | null = null;
jest.mock('../outbox', () => ({
  onEnqueued: (l: () => void) => {
    mockEnqueued = l;
    return () => (mockEnqueued = null);
  },
}));

type NetListener = (s: { isConnected?: boolean; isInternetReachable?: boolean }) => void;
let mockNet: NetListener | null = null;
const mockNetRemove = jest.fn();
jest.mock('expo-network', () => ({
  addNetworkStateListener: (l: NetListener) => {
    mockNet = l;
    return { remove: mockNetRemove };
  },
}));

const mockSyncAll = syncAll as jest.Mock;
const db = {} as Db;
const api = jest.fn();

let appListener: ((s: AppStateStatus) => void) | null = null;
const appRemove = jest.fn();

beforeEach(() => {
  jest.useFakeTimers();
  mockSyncAll.mockClear();
  useSession.setState({ role: null, expired: false });
  Object.defineProperty(AppState, 'currentState', { value: 'background', configurable: true });
  jest.spyOn(AppState, 'addEventListener').mockImplementation((_type, l) => {
    appListener = l as (s: AppStateStatus) => void;
    return { remove: appRemove } as never;
  });
});

afterEach(() => {
  jest.useRealTimers();
  jest.restoreAllMocks();
});

describe('useSyncTriggers', () => {
  it('registers the pending profile patch as the step before every flush (follow-up 3)', () => {
    expect(setBeforeFlush).toHaveBeenCalledTimes(1);
    const step = (setBeforeFlush as jest.Mock).mock.calls[0][0] as (d: Db, a: unknown, o: object) => unknown;
    const onForbidden = jest.fn();
    void step(db, api, { onForbidden });
    expect(flushProfileChanges).toHaveBeenCalledWith(db, api, onForbidden);
  });

  it('the same step sends a waiting push-up rung, after the profile patch (QA 1 on #699, M13)', async () => {
    const order: string[] = [];
    (flushProfileChanges as jest.Mock).mockImplementationOnce(async () => void order.push('profile'));
    (flushRung as jest.Mock).mockImplementationOnce(async () => void order.push('rung'));
    const step = (setBeforeFlush as jest.Mock).mock.calls[0][0] as (d: Db, a: unknown, o: object) => Promise<unknown>;
    await step(db, api, { onForbidden: jest.fn() });
    expect(flushRung).toHaveBeenCalledWith(api);
    expect(order).toEqual(['profile', 'rung']);
  });

  it('the same step sends the food profile\'s pending answers between the profile and the rung', async () => {
    const order: string[] = [];
    (flushProfileChanges as jest.Mock).mockImplementationOnce(async () => void order.push('profile'));
    (flushFoodProfileIfOn as jest.Mock).mockImplementationOnce(async () => void order.push('foodProfile'));
    (flushRung as jest.Mock).mockImplementationOnce(async () => void order.push('rung'));
    const step = (setBeforeFlush as jest.Mock).mock.calls[0][0] as (d: Db, a: unknown, o: object) => Promise<unknown>;
    const onForbidden = jest.fn();
    await step(db, api, { onForbidden });
    expect(flushFoodProfileIfOn).toHaveBeenCalledWith(api, onForbidden);
    expect(order).toEqual(['profile', 'foodProfile', 'rung']);
  });

  it('syncs on foreground, on reconnect, after an enqueue and every 5 min while active', async () => {
    const { unmount } = await renderHook(() => useSyncTriggers(db, { api }));
    expect(mockSyncAll).not.toHaveBeenCalled(); // mounted in background

    appListener?.('active');
    expect(mockSyncAll).toHaveBeenCalledTimes(1);
    expect(mockSyncAll).toHaveBeenLastCalledWith(db, api, {});

    mockNet?.({ isConnected: true, isInternetReachable: true }); // first reading: not a regain
    mockNet?.({ isConnected: false, isInternetReachable: false });
    expect(mockSyncAll).toHaveBeenCalledTimes(1);
    mockNet?.({ isConnected: true, isInternetReachable: true });
    expect(mockSyncAll).toHaveBeenCalledTimes(2);

    mockEnqueued?.();
    jest.advanceTimersByTime(ENQUEUE_DEBOUNCE_MS - 100);
    mockEnqueued?.(); // debounced: restarts the 500 ms window
    jest.advanceTimersByTime(ENQUEUE_DEBOUNCE_MS - 1);
    expect(mockSyncAll).toHaveBeenCalledTimes(2);
    jest.advanceTimersByTime(1);
    expect(mockSyncAll).toHaveBeenCalledTimes(3);

    jest.advanceTimersByTime(FOREGROUND_INTERVAL_MS);
    expect(mockSyncAll).toHaveBeenCalledTimes(4);

    appListener?.('background');
    jest.advanceTimersByTime(FOREGROUND_INTERVAL_MS * 3);
    expect(mockSyncAll).toHaveBeenCalledTimes(4);

    await unmount();
    expect(appRemove).toHaveBeenCalled();
    expect(mockNetRemove).toHaveBeenCalled();
    expect(mockEnqueued).toBeNull();
    // no interval or debounce survives unmount
    appListener?.('active');
    jest.advanceTimersByTime(FOREGROUND_INTERVAL_MS * 3);
    expect(mockSyncAll).toHaveBeenCalledTimes(4);
  });

  it('syncs once on mount when already in the foreground', async () => {
    Object.defineProperty(AppState, 'currentState', { value: 'active', configurable: true });
    const { unmount } = await renderHook(() => useSyncTriggers(db, { api }));
    expect(mockSyncAll).toHaveBeenCalledTimes(1);
    mockEnqueued?.();
    await unmount();
    jest.advanceTimersByTime(FOREGROUND_INTERVAL_MS * 2);
    expect(mockSyncAll).toHaveBeenCalledTimes(1);
  });

  it('reads steps before the flush on foreground (and on mount when active), never on other triggers', async () => {
    const order: string[] = [];
    let release: () => void = () => undefined;
    const readSteps = jest.fn(() => {
      order.push('readSteps');
      return new Promise<void>((r) => (release = r));
    });
    mockSyncAll.mockImplementation(() => {
      order.push('syncAll');
      return Promise.resolve({ sent: 0, remaining: 0 });
    });
    Object.defineProperty(AppState, 'currentState', { value: 'active', configurable: true });
    const { unmount } = await renderHook(() => useSyncTriggers(db, { api, readSteps }));
    expect(order).toEqual(['readSteps']); // the flush waits for the read
    release();
    await Promise.resolve();
    await Promise.resolve();
    expect(order).toEqual(['readSteps', 'syncAll']);
    expect(mockSyncAll).toHaveBeenLastCalledWith(db, api, {});

    // An enqueue, a reconnect or the interval: no Health Connect read
    mockEnqueued?.();
    jest.advanceTimersByTime(ENQUEUE_DEBOUNCE_MS);
    jest.advanceTimersByTime(FOREGROUND_INTERVAL_MS);
    expect(readSteps).toHaveBeenCalledTimes(1);

    // Back to the foreground: read again first
    appListener?.('background');
    appListener?.('active');
    expect(readSteps).toHaveBeenCalledTimes(2);
    release();
    await unmount();
    mockSyncAll.mockImplementation(() => Promise.resolve({ sent: 0, remaining: 0 }));
  });

  it('nothing to read (not connected): the foreground flush runs at once', async () => {
    const readSteps = jest.fn(() => null);
    const { unmount } = await renderHook(() => useSyncTriggers(db, { api, readSteps }));
    appListener?.('active');
    expect(readSteps).toHaveBeenCalledTimes(1);
    expect(mockSyncAll).toHaveBeenCalledTimes(1);
    await unmount();
  });

  it('syncs when the role becomes Member and when an expired session signs in again', async () => {
    const { unmount } = await renderHook(() => useSyncTriggers(db, { api }));
    expect(mockSyncAll).not.toHaveBeenCalled();

    useSession.getState().setRole('Pending');
    expect(mockSyncAll).not.toHaveBeenCalled();
    useSession.getState().setRole('Member');
    expect(mockSyncAll).toHaveBeenCalledTimes(1);

    useSession.getState().setExpired(true); // a 401: nothing to run
    expect(mockSyncAll).toHaveBeenCalledTimes(1);
    useSession.getState().setExpired(false); // re-login
    expect(mockSyncAll).toHaveBeenCalledTimes(2);

    await unmount();
    useSession.getState().setExpired(true);
    useSession.getState().setExpired(false);
    expect(mockSyncAll).toHaveBeenCalledTimes(2);
  });

  it('retries a pass that could not reach the server: 15 s, 30 s, then resets after success', async () => {
    Object.defineProperty(AppState, 'currentState', { value: 'active', configurable: true });
    mockSyncAll.mockImplementation(() => Promise.resolve({ sent: 0, remaining: 1, stoppedBy: 'offline' }));
    await renderHook(() => useSyncTriggers(db, { api }));
    await jest.advanceTimersByTimeAsync(0);
    expect(mockSyncAll).toHaveBeenCalledTimes(1); // mount
    await jest.advanceTimersByTimeAsync(14_999);
    expect(mockSyncAll).toHaveBeenCalledTimes(1);
    await jest.advanceTimersByTimeAsync(1);
    expect(mockSyncAll).toHaveBeenCalledTimes(2); // +15 s
    mockSyncAll.mockImplementation(() => Promise.resolve({ sent: 0, remaining: 1, stoppedBy: 'server' }));
    await jest.advanceTimersByTimeAsync(29_999);
    expect(mockSyncAll).toHaveBeenCalledTimes(2);
    await jest.advanceTimersByTimeAsync(1);
    expect(mockSyncAll).toHaveBeenCalledTimes(3); // +30 s
    await jest.advanceTimersByTimeAsync(60_000);
    expect(mockSyncAll).toHaveBeenCalledTimes(4); // +60 s
    await jest.advanceTimersByTimeAsync(60_000);
    expect(mockSyncAll).toHaveBeenCalledTimes(5); // capped at 60 s
    // Success (t = 225 s): no retry timer; the next failure starts again at 15 s.
    mockSyncAll.mockImplementation(() => Promise.resolve({ sent: 1, remaining: 0 }));
    await jest.advanceTimersByTimeAsync(60_000);
    expect(mockSyncAll).toHaveBeenCalledTimes(6);
    mockSyncAll.mockImplementation(() => Promise.resolve({ sent: 0, remaining: 1, stoppedBy: 'offline' }));
    mockEnqueued?.();
    await jest.advanceTimersByTimeAsync(ENQUEUE_DEBOUNCE_MS);
    expect(mockSyncAll).toHaveBeenCalledTimes(7);
    await jest.advanceTimersByTimeAsync(14_999);
    expect(mockSyncAll).toHaveBeenCalledTimes(7);
    await jest.advanceTimersByTimeAsync(1);
    expect(mockSyncAll).toHaveBeenCalledTimes(8);
    mockSyncAll.mockImplementation(() => Promise.resolve({ sent: 0, remaining: 0 }));
  });

  it('does not retry while in the background', async () => {
    mockSyncAll.mockImplementation(() => Promise.resolve({ sent: 0, remaining: 1, stoppedBy: 'offline' }));
    await renderHook(() => useSyncTriggers(db, { api }));
    mockEnqueued?.();
    await jest.advanceTimersByTimeAsync(ENQUEUE_DEBOUNCE_MS);
    expect(mockSyncAll).toHaveBeenCalledTimes(1);
    await jest.advanceTimersByTimeAsync(120_000);
    expect(mockSyncAll).toHaveBeenCalledTimes(1);
    mockSyncAll.mockImplementation(() => Promise.resolve({ sent: 0, remaining: 0 }));
  });

  it('only the newest run handles a shared result: concurrent triggers still retry at 15 s', async () => {
    Object.defineProperty(AppState, 'currentState', { value: 'active', configurable: true });
    let resolve: (r: unknown) => void = () => undefined;
    const shared = new Promise((r) => (resolve = r));
    mockSyncAll.mockImplementation(() => shared); // single-flight: both triggers get one promise
    await renderHook(() => useSyncTriggers(db, { api }));
    mockEnqueued?.();
    await jest.advanceTimersByTimeAsync(ENQUEUE_DEBOUNCE_MS);
    expect(mockSyncAll).toHaveBeenCalledTimes(2);
    mockSyncAll.mockImplementation(() => Promise.resolve({ sent: 0, remaining: 1, stoppedBy: 'offline' }));
    resolve({ sent: 0, remaining: 1, stoppedBy: 'offline' });
    await jest.advanceTimersByTimeAsync(14_999);
    expect(mockSyncAll).toHaveBeenCalledTimes(2);
    await jest.advanceTimersByTimeAsync(1);
    expect(mockSyncAll).toHaveBeenCalledTimes(3);
    mockSyncAll.mockImplementation(() => Promise.resolve({ sent: 0, remaining: 0 }));
  });

  it('connectivity regained clears the unreachable flag', async () => {
    await renderHook(() => useSyncTriggers(db, { api }));
    useSyncStatus.setState({ unreachable: true });
    mockNet?.({ isConnected: false, isInternetReachable: false });
    expect(useSyncStatus.getState().unreachable).toBe(true);
    mockNet?.({ isConnected: true, isInternetReachable: true });
    expect(useSyncStatus.getState().unreachable).toBe(false);
  });
});
