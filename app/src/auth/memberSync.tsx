import { useDb } from '../data/DbProvider';
import { useSyncTriggers } from '../data/useSyncTriggers';
import { useSession } from '../state/session';
import { useAuth } from './state';

function SyncTriggers() {
  useSyncTriggers(useDb());
  return null;
}

/** Mounts the sync triggers only while the session is a Member's (with or without a profile). */
export function MemberSync() {
  const role = useSession((s) => s.role);
  const status = useAuth((s) => s.status);
  return role === 'Member' && (status === 'member' || status === 'needsSetup') ? <SyncTriggers /> : null;
}
