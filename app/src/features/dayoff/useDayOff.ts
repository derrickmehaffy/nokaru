import type { Db } from '@/data/db';
import { useLive } from '@/data/live';
import { dayOffOn } from '@/data/queries';

/** Whether `localDate` is a day off, live (re-read on any `day_offs` change, a sync included). */
export function useIsDayOff(db: Db, localDate: string): boolean {
  return useLive(() => !!dayOffOn(db, localDate), [db, localDate], ['day_offs']);
}
