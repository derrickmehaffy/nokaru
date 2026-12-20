import { useDb } from '../data/DbProvider';
import { useGymWriter } from '../features/health/gymWrite/useGymWriter';
import { useRecordWriters } from '../features/health/recordWrite/useRecordWriters';
import { useSyncTriggers } from '../data/useSyncTriggers';
import { useSession } from '../state/session';
import { useAuth } from './state';

function SyncTriggers() {
  const db = useDb();
  useSyncTriggers(db);
  // Gym sessions to Health Connect, when the user turned that on (gym.md)
  useGymWriter(db);
  // Weigh-ins and drinks to Health Connect, when the user turned those on (#957)
  useRecordWriters(db);
  return null;
}

/** Mounts the sync triggers only while the session is a Member's (with or without a profile). */
export function MemberSync() {
  const role = useSession((s) => s.role);
  const status = useAuth((s) => s.status);
  return role === 'Member' && (status === 'member' || status === 'needsSetup') ? <SyncTriggers /> : null;
}
