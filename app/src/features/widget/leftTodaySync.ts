/**
 * Keeps the "left today" widget's snapshot (#951) current from anywhere in the app, not only while
 * Today is open (QA 2 on #1022): recomputed from the database when a meal changes (logged from any
 * screen, the quick-log widget, the connector or a sync pull), when the profile changes (targets,
 * the eating-disorder setting, the zone), and when the app comes to the foreground (a new day).
 * Placed widgets are redrawn only when the numbers changed. Installed once by the root layout.
 */
import { localDateOf } from '@nokaru/shared';
import { AppState } from 'react-native';

import { now } from '@/data/clock';
import type { Db } from '@/data/db';
import { subscribeTableChanges } from '@/data/live';
import * as queries from '@/data/queries';
import { foodIdeasHidden } from '@/features/foods/foodIdeas';
import { dailyTargets, totals } from '@/features/today/logic';
import { deviceTimeZone } from '@/setup/profile';
import { useProfile } from '@/state/profile';

import { leftFor, writeLeftSnapshot } from './leftToday';
import { updateLeftTodayWidgets } from './leftTodayDraw';

/** Writes today's snapshot from the database (cleared when hidden or without targets); redraws on a change. */
export function refreshLeftToday(db: Db): void {
  try {
    const profile = useProfile.getState().profile;
    const today = localDateOf(new Date(now()), profile?.timezone ?? deviceTimeZone());
    const targets = profile ? dailyTargets(profile, today) : null;
    const left = foodIdeasHidden(profile) ? null : leftFor(totals(queries.mealsForDay(db, today)), targets);
    if (writeLeftSnapshot(left ? { date: today, ...left } : null)) void updateLeftTodayWidgets();
  } catch (e) {
    console.warn('widget: could not refresh the left-today numbers', e instanceof Error ? e.name : 'error');
  }
}

export function installLeftTodaySync(db: Db): () => void {
  let scheduled = false;
  const soon = () => {
    if (scheduled) return;
    scheduled = true;
    // Coalesced: one refresh for the writes of one run (a sync page of many meals)
    void Promise.resolve().then(() => {
      scheduled = false;
      refreshLeftToday(db);
    });
  };
  refreshLeftToday(db);
  const offTables = subscribeTableChanges((table) => {
    if (table === 'meal_entries') soon();
  });
  const offProfile = useProfile.subscribe((s, prev) => {
    if (s.profile !== prev.profile) soon();
  });
  const sub = AppState.addEventListener('change', (st) => {
    if (st === 'active') soon();
  });
  return () => {
    offTables();
    offProfile();
    sub.remove();
  };
}
