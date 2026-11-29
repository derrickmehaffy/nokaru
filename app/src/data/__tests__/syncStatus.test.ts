import { setClock } from '../clock';
import type { Db } from '../db';
import { createMemoryDb } from '../db.memory';
import { resetSyncRuntime, syncAll } from '../sync';
import { useNetwork } from '../../state/network';
import { recordPass, useSyncStatus } from '../../state/syncStatus';
import { useSession } from '../../state/session';
import { createFakeServer } from './fakeServer';

let db: Db;

beforeEach(() => {
  setClock(() => Date.parse('2026-11-28T18:00:00.000Z'));
  resetSyncRuntime();
  db = createMemoryDb();
  useSession.setState({ role: 'Member', expired: false });
  useNetwork.setState({ online: true });
  useSyncStatus.setState({ unreachable: false });
});

afterEach(() => setClock(null));

describe('sync status', () => {
  it('sets "unreachable" only while expo-network says online', () => {
    useNetwork.setState({ online: false });
    recordPass('offline');
    expect(useSyncStatus.getState().unreachable).toBe(false);
    useNetwork.setState({ online: null });
    recordPass('server');
    expect(useSyncStatus.getState().unreachable).toBe(false);
    useNetwork.setState({ online: true });
    recordPass('server');
    expect(useSyncStatus.getState().unreachable).toBe(true);
    recordPass('not_member'); // gated: no change
    expect(useSyncStatus.getState().unreachable).toBe(true);
    recordPass(undefined);
    expect(useSyncStatus.getState().unreachable).toBe(false);
  });

  it('a pull-phase offline stop is reported, not recorded as a good pass', async () => {
    const server = createFakeServer();
    useSyncStatus.setState({ unreachable: true });
    server.offline = true; // nothing to flush; the pull can't reach the server
    const result = await syncAll(db, server.api);
    expect(result.stoppedBy).toBe('offline');
    expect(useSyncStatus.getState().unreachable).toBe(true);
    server.offline = false;
    const ok = await syncAll(db, server.api);
    expect(ok.stoppedBy).toBeUndefined();
    expect(useSyncStatus.getState().unreachable).toBe(false);
  });
});
