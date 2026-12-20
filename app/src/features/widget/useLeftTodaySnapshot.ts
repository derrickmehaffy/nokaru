/**
 * Keeps the "left today" widget's snapshot (#951) in step with Today: what's left of the protein
 * and calorie targets for `localDate`, written when the numbers change, and the placed widgets
 * redrawn. With the eating-disorder setting on (or no targets) the snapshot is cleared instead,
 * so no widget can show a number. Device only; never sent, never logged.
 */
import { useEffect } from 'react';

import { leftFor, writeLeftSnapshot } from './leftToday';
import { updateLeftTodayWidgets } from './leftTodayDraw';

export function useLeftTodaySnapshot(a: { localDate: string; eaten: { calories: number; proteinG: number }; targets: { calories: number; proteinG: number } | null; hidden: boolean }): void {
  const left = a.hidden ? null : leftFor(a.eaten, a.targets);
  const protein = left?.proteinLeftG ?? null;
  const kcal = left?.kcalLeft ?? null;
  useEffect(() => {
    const changed = writeLeftSnapshot(protein == null || kcal == null ? null : { date: a.localDate, proteinLeftG: protein, kcalLeft: kcal });
    if (changed) void updateLeftTodayWidgets();
  }, [a.localDate, protein, kcal]);
}
