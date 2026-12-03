import { useEffect, useState } from 'react';
import { AppState } from 'react-native';
import { localDateOf } from '@nokaru/shared';

import { now } from '@/data/clock';
import type { Db } from '@/data/db';
import { useLive } from '@/data/live';
import * as queries from '@/data/queries';
import { previousDate } from './logic';
import { weekAverage, weekAverageWindow } from './weekAverage';

/** How often the date is re-checked while Today is open (a midnight rollover with the app open). */
export const DATE_CHECK_MS = 60_000;

/**
 * Today's local date in the profile's timezone (never UTC: 20:30 in Los Angeles is
 * still today). Re-checked when the app comes to the foreground and every minute,
 * so Today switches to the new day by itself.
 */
export function useLocalDate(tz: string): string {
  const compute = () => localDateOf(new Date(now()), tz);
  const [date, setDate] = useState(compute);
  useEffect(() => {
    const check = () => setDate(localDateOf(new Date(now()), tz));
    check();
    const sub = AppState.addEventListener('change', (s) => {
      if (s === 'active') check();
    });
    const timer = setInterval(check, DATE_CHECK_MS);
    return () => {
      sub.remove();
      clearInterval(timer);
    };
  }, [tz]);
  return date;
}

/** Live, narrow queries for Today (roadmap §3.6): one day of meals, one row, capped lists, counts. */
export function useTodayData(db: Db, localDate: string) {
  const meals = useLive(() => queries.mealsForDay(db, localDate), [db, localDate], ['meal_entries']);
  const yesterdayDinner = useLive(
    () => queries.lastMealInSlot(db, previousDate(localDate), 'dinner'),
    [db, localDate],
    ['meal_entries'],
  );
  const saved = useLive(() => queries.savedMealChips(db), [db], ['saved_meals']);
  // The same date-bounded window as the check-in's trend (one source, QA PR 16)
  const weights = useLive(() => queries.weighInWindow(db, localDate), [db, localDate], ['weight_entries']);
  const counts = useLive(() => queries.outboxCounts(db), [db], ['outbox']);
  // Leftovers not yet expired (read when saved meals change or the day turns; meal-finetune.md §G)
  const leftovers = useLive(() => queries.leftoversList(db, new Date(now()).toISOString()), [db, localDate], ['saved_meals']);
  // The past 7 days' average for the line under the hero (weekly-budget.md K1)
  const week = useLive(
    () => {
      const w = weekAverageWindow(localDate);
      return weekAverage(localDate, queries.mealKcalBetween(db, w.from, w.to), queries.dayOffsBetween(db, w.from, w.to));
    },
    [db, localDate],
    ['meal_entries', 'day_offs'],
  );
  return { meals, yesterdayDinner, saved, weights, counts, leftovers, week };
}
