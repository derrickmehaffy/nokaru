import { useEffect, useMemo, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { useAppConfig, useMe, useRows, userTimeZone, useSession } from '../../data/store';
import type { FoodRow, MealRow, SavedRow } from './logic';

/** Everything the food pages read: the rows, the user's zone and targets, and the feature flags. */
export function useFood() {
  const meals = useRows<MealRow>('meal-entries') as MealRow[];
  const saved = useRows<SavedRow>('saved-meals') as SavedRow[];
  const foods = useRows<FoodRow>('my-foods') as FoodRow[];
  const me = useMe().data;
  const config = useAppConfig();
  const { today } = useSession();
  const tz = userTimeZone(me);
  const targets = { calories: me?.profile?.calorieTarget ?? null, proteinG: me?.profile?.proteinTargetG ?? null };
  return {
    meals,
    saved,
    foods,
    tz,
    today,
    targets,
    myFoodsOn: config.myFoods === true,
    amountQuestionsOn: config.amountQuestions === true,
  };
}

/** Meals by local date, each day's sorted by when they were eaten. */
export function useMealsByDate(meals: readonly MealRow[]) {
  return useMemo(() => {
    const by = new Map<string, MealRow[]>();
    for (const m of meals) {
      if (m.deletedAt) continue;
      const list = by.get(m.localDate);
      if (list) list.push(m);
      else by.set(m.localDate, [m]);
    }
    for (const list of by.values()) list.sort((a, b) => Date.parse(a.eatenAt) - Date.parse(b.eatenAt));
    return by;
  }, [meals]);
}

/**
 * While a meal is still being estimated (a correction, a restaurant portion, or a create the
 * server is still answering), pull meal entries every few seconds until it settles.
 */
export function usePendingRefresh(meals: readonly MealRow[]) {
  const qc = useQueryClient();
  const pending = meals.some((m) => !m.documentId.startsWith('pending:') && m.estimateStatus === 'pending' && m.calories == null);
  useEffect(() => {
    if (!pending) return;
    let n = 0;
    const id = window.setInterval(() => {
      n += 1;
      void qc.invalidateQueries({ queryKey: ['rows', 'meal-entries'] });
      if (n > 40) window.clearInterval(id);
    }, 3000);
    return () => window.clearInterval(id);
  }, [pending, qc]);
}

/** Whether a media query matches, live. */
export function useMedia(query: string): boolean {
  const [on, setOn] = useState(() => typeof window !== 'undefined' && window.matchMedia(query).matches);
  useEffect(() => {
    const mq = window.matchMedia(query);
    const fn = () => setOn(mq.matches);
    fn();
    mq.addEventListener('change', fn);
    return () => mq.removeEventListener('change', fn);
  }, [query]);
  return on;
}
