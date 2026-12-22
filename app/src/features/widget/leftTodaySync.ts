/**
 * Keeps the "left today" widget's snapshot (#951) current from anywhere in the app, not only while
 * Today is open (QA 2 on #1022): recomputed from the database when a meal changes (logged from any
 * screen, the quick-log widget, the connector or a sync pull), when the profile changes (targets,
 * the eating-disorder setting, the zone), when the app comes to the foreground, and at local
 * midnight while the app runs (a one-minute date compare, as Today's; the database is read only
 * when the date changed). With the app closed, the widget's own 30-minute redraw clears a past
 * day's number (plugins/withQuickLogWidget.js).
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
import { redrawOnColourChange } from './store';

/** How often the date is compared while the app runs (Today's own interval). */
export const LEFT_DATE_CHECK_MS = 60_000;

const todayNow = () => localDateOf(new Date(now()), useProfile.getState().profile?.timezone ?? deviceTimeZone());

/** Writes today's snapshot from the database (cleared when hidden or without targets); redraws on a change. */
export function refreshLeftToday(db: Db): void {
  try {
    const profile = useProfile.getState().profile;
    const today = todayNow();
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
  let lastDate = todayNow();
  // A new day while the app runs: yesterday's number is replaced at once, not at the next meal
  const timer = setInterval(() => {
    const d = todayNow();
    if (d === lastDate) return;
    lastDate = d;
    soon();
  }, LEFT_DATE_CHECK_MS);
  const offTables = subscribeTableChanges((table) => {
    if (table === 'meal_entries') soon();
  });
  const offProfile = useProfile.subscribe((s, prev) => {
    if (s.profile !== prev.profile) soon();
  });
  const sub = AppState.addEventListener('change', (st) => {
    if (st === 'active') soon();
  });
  // #1020: a new wallpaper redraws this widget too, with the quick-log one (store.ts)
  const offColours = redrawOnColourChange(() => void updateLeftTodayWidgets());
  return () => {
    clearInterval(timer);
    offTables();
    offProfile();
    sub.remove();
    offColours();
  };
}
