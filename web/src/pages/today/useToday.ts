/** Everything Today reads, from the store's rows, in one memo. */
import { useMemo } from 'react';
import type { DailySteps, DayOff, MealEntry, WaterEntry, WeightEntry, WorkoutSession } from '@nokaru/shared/schemas';
import { dailyWeighIns, emaTrend, isManualWeighIn } from '@nokaru/shared/trend';
import { useMe, useRows, useSession } from '../../data/store';
import { addDays, weekStart } from '../../data/dates';
import { dailyTargets, defaultWaterGoal, waterUnitFor, weekAverage, type Units } from './logic';

export type Meal = MealEntry & { documentId: string };
export type Session = WorkoutSession & { documentId: string };

export interface WeekDay {
  date: string;
  calories: number;
  proteinG: number;
  meals: number;
  gym: boolean;
  dayOff: boolean;
  future: boolean;
}

export function useToday() {
  const { today } = useSession();
  const me = useMe().data;
  const profile = me?.profile ?? null;
  const meals = useRows<MealEntry>('meal-entries');
  const weights = useRows<WeightEntry>('weight-entries');
  const steps = useRows<DailySteps>('daily-steps');
  const water = useRows<WaterEntry>('water-entries');
  const sessions = useRows<WorkoutSession>('workout-sessions');
  const dayOffs = useRows<DayOff>('day-offs');

  return useMemo(() => {
    const units: Units = profile?.units ?? 'metric';
    const waterUnit = waterUnitFor(units);
    const targets = dailyTargets(profile, today);
    const todayMeals = meals.filter((m) => m.localDate === today).sort((a, b) => (a.eatenAt < b.eatenAt ? -1 : 1));
    const eaten = todayMeals.reduce((s, m) => s + (m.calories ?? 0), 0);
    const protein = todayMeals.reduce((s, m) => s + (m.proteinG ?? 0), 0);
    const offDates = new Set(dayOffs.map((d) => d.localDate));
    const dayOffRow = dayOffs.find((d) => d.localDate === today) ?? null;
    const week = weekAverage(today, meals, offDates);

    const todayWater = water.filter((w) => w.localDate === today).sort((a, b) => (a.loggedAt < b.loggedAt ? -1 : 1));
    const waterMl = Math.round(todayWater.reduce((s, w) => s + w.amountMl, 0) * 10) / 10;
    const waterGoal = profile?.waterGoalMl ?? defaultWaterGoal(waterUnit);

    const daily = dailyWeighIns(weights.map((w) => ({ ...w, manual: isManualWeighIn(w.source) })));
    const trend = emaTrend(daily);
    const todaysWeigh = daily.find((w) => w.localDate === today) ?? null;

    const stepsToday = steps.filter((s) => s.localDate === today).sort((a, b) => b.steps - a.steps)[0] ?? null;
    const stepsWeek = steps.filter((s) => s.localDate >= addDays(today, -7) && s.localDate < today);
    const stepsByDate = new Map<string, number>();
    for (const s of stepsWeek) stepsByDate.set(s.localDate, Math.max(stepsByDate.get(s.localDate) ?? 0, s.steps));
    const stepsAvg = stepsByDate.size >= 3 ? Math.round([...stepsByDate.values()].reduce((a, b) => a + b, 0) / stepsByDate.size) : null;

    const live = sessions.filter((s) => !s.deletedAt).sort((a, b) => (a.startedAt < b.startedAt ? -1 : 1));
    const gymDates = new Set(live.map((s) => s.localDate));

    const monday = weekStart(today);
    const days: WeekDay[] = [...Array(7).keys()].map((i) => {
      const date = addDays(monday, i);
      const ms = meals.filter((m) => m.localDate === date);
      return {
        date,
        calories: ms.reduce((s, m) => s + (m.calories ?? 0), 0),
        proteinG: Math.round(ms.reduce((s, m) => s + (m.proteinG ?? 0), 0)),
        meals: ms.length,
        gym: gymDates.has(date),
        dayOff: offDates.has(date),
        future: date > today,
      };
    });

    return {
      today,
      profile,
      units,
      waterUnit,
      targets,
      todayMeals,
      eaten,
      protein,
      week,
      dayOffRow,
      todayWater,
      waterMl,
      waterGoal,
      daily,
      trend,
      todaysWeigh,
      stepsToday,
      stepsAvg,
      stepsTarget: profile?.stepsTarget ?? null,
      sessions: live,
      days,
    };
  }, [today, profile, meals, weights, steps, water, sessions, dayOffs]);
}

export type TodayData = ReturnType<typeof useToday>;
