import { useEffect, useMemo, useState } from 'react';
import type { ActivitySession, BodyMeasurement, DailySteps, DayOff, Gym, MealEntry, WaterEntry, WeightEntry, WorkoutSession } from '@nokaru/shared/schemas';
import { useMe, useRows, useSession } from '../../data/store';
import { dailyTargets, indexDays, type DayFacts, type Rows, type Units } from './model';

/** Every row History and Progress read, the days index, the user's units and targets. */
export function useDays() {
  const { today } = useSession();
  const me = useMe().data;
  const profile = me?.profile ?? null;
  const meals = useRows<MealEntry>('meal-entries');
  const weights = useRows<WeightEntry>('weight-entries');
  const steps = useRows<DailySteps>('daily-steps');
  const water = useRows<WaterEntry>('water-entries');
  const sessions = useRows<WorkoutSession>('workout-sessions');
  const activities = useRows<ActivitySession>('activity-sessions');
  const dayOffs = useRows<DayOff>('day-offs');
  const gyms = useRows<Gym>('gyms');
  const body = useRows<BodyMeasurement>('body-measurements');
  const rows: Rows = useMemo(() => ({ meals, weights, steps, water, sessions, activities, dayOffs }), [meals, weights, steps, water, sessions, activities, dayOffs]);
  const days: Map<string, DayFacts> = useMemo(() => indexDays(rows), [rows]);
  const targets = useMemo(() => dailyTargets(profile, today), [profile, today]);
  const units: Units = profile?.units ?? 'metric';
  return { today, profile, rows, days, targets, units, gyms, body };
}

/** Whether a media query matches, kept live. */
export function useMedia(query: string): boolean {
  const [on, setOn] = useState(() => typeof window !== 'undefined' && window.matchMedia(query).matches);
  useEffect(() => {
    const m = window.matchMedia(query);
    const f = () => setOn(m.matches);
    f();
    m.addEventListener('change', f);
    return () => m.removeEventListener('change', f);
  }, [query]);
  return on;
}
