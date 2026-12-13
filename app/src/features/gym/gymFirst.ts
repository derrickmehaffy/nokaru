/**
 * Gym first on the cover (UI/UX deep dive #1, owner 2026-12-07): when Today's workout card goes
 * above the calorie card on the cover. The card is the one at the bottom today, "screen 3 of 5 at
 * 1.0", so the most-used gym action took three scrolls. Unfolded keeps its top-right place.
 *
 * It goes first when:
 * - a session is in progress (an open draft, Move's Resume: isOpenDraft), on any day; or
 * - today is a gym day (Settings › Reminders' gym days, Mon / Wed / Fri unless changed, read even
 *   with the reminder off), the readiness check is cleared, it isn't a day off, and no working set
 *   is done today (after today's session the card goes back down).
 */
import { useMemo } from 'react';

import type { Db } from '@/data/db';
import { useReminderPrefs } from '@/features/reminders/prefs';
import { nextSequenceNo, useSessionsVersion } from './data';
import { isOpenDraft, loadDraft } from './draft';
import { useProfileToday } from './profileDate';
import { isCleared, useReadiness } from './readiness';
import { workingSetDoneOn } from './RecoveryLine';

/** 0 (Sunday) to 6 for a `YYYY-MM-DD` local date (the reminder prefs' weekday numbers). */
export function weekdayOf(localDate: string): number {
  return new Date(`${localDate}T12:00:00Z`).getUTCDay();
}

export function gymFirst(a: { open: boolean; gymDay: boolean; cleared: boolean; dayOff: boolean; doneToday: boolean }): boolean {
  if (a.open) return true;
  return a.gymDay && a.cleared && !a.dayOff && !a.doneToday;
}

/** Whether Today's cover puts the workout card first (see the file's comment). */
export function useGymFirst(db: Db, dayOff: boolean, refreshKey?: unknown): boolean {
  const today = useProfileToday();
  const readiness = useReadiness();
  const days = useReminderPrefs((s) => s.prefs.gym.days);
  // A session saved or pulled while Today is open moves the card back down
  const version = useSessionsVersion();
  return useMemo(() => {
    let open = false;
    try {
      open = isOpenDraft(loadDraft(), nextSequenceNo(db));
    } catch {
      open = false;
    }
    return gymFirst({
      open,
      gymDay: days.includes(weekdayOf(today)),
      cleared: readiness !== null && isCleared(readiness),
      dayOff,
      doneToday: !open && workingSetDoneOn(db, today),
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps -- refreshKey/version re-read the draft and sessions
  }, [db, today, readiness, days, dayOff, refreshKey, version]);
}
