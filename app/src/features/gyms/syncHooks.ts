/**
 * The gyms feature's sync steps, registered with core sync (which imports no feature
 * code). Imported for its side effect by the root layout; tests that exercise the
 * first-pull promotion or a re-key import it too. Registering twice is a no-op (a Set).
 */
import { onFirstPull, onRekey } from '@/data/sync';
import { followGymRekey } from '@/features/gym/gymToday';
import { promoteDefaultAfterFirstPull } from './data';
import { settleFirstGymAfterPull } from './firstRun';

/** PM ruling: after the first complete gyms pull, a gym list with no default gets one. */
onFirstPull('gyms', (tx) => promoteDefaultAfterFirstPull(tx) !== null);

/** QA nit (#79): a pending "Where do you train?" ask is settled by the pull that brings a gym. */
onFirstPull('gyms', (tx) => {
  settleFirstGymAfterPull(tx);
  return false;
});

/** A gym re-keyed after a foreign 409: the open draft, the trip and the pick follow it. */
onRekey('gyms', followGymRekey);
