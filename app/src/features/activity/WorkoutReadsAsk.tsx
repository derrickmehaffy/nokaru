/**
 * Health Connect's workout reads, asked only after one line on why (UX audit): shown on a workout's
 * summary and on a gym session's review right after Finish, never on a saved session opened from
 * History. Renders nothing when there's nothing to ask (Health Connect missing, already granted,
 * already asked or put off with Not now).
 */
import { useEffect, useState } from 'react';

import { PermissionReason } from '@/ui/PermissionReason';
import { activityCopy } from './copy';
import { askWorkoutReadsOnce, workoutReadsNotNow, workoutReadsOffered } from './enrichment';

export function WorkoutReadsAsk({ onAsked }: { onAsked: () => void }) {
  const [show, setShow] = useState(false);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    let live = true;
    void workoutReadsOffered().then((offered) => {
      if (live) setShow(offered);
    });
    return () => {
      live = false;
    };
  }, []);
  if (!show) return null;
  return (
    <PermissionReason
      testID="workout-reads-ask"
      line={activityCopy.readsWhy}
      busy={busy}
      onContinue={() => {
        if (busy) return;
        setBusy(true);
        void askWorkoutReadsOnce().finally(() => {
          setShow(false);
          setBusy(false);
          onAsked();
        });
      }}
      onNotNow={() => {
        workoutReadsNotNow();
        setShow(false);
      }}
    />
  );
}
