import { useEffect } from 'react';
import { AppState } from 'react-native';
import { useRouter, type Href } from 'expo-router';

import { useDb } from '@/data/DbProvider';
import { subscribeTableChanges } from '@/data/live';
import { installReminderHandling, openColdStartReminder, syncReminders } from './notify';
import { useReminderPrefs } from './prefs';

/** How long a burst of writes (a sync) settles before the evening check is re-scheduled. */
export const RESYNC_MS = 1000;

/**
 * Keeps the reminders scheduled while signed in (mounted by the tabs layout): on mount, on
 * resume, on any meal, day-off or water change (a sync pull included) and on a pref change. Also routes
 * a tapped reminder (warm, and the one that cold-started the app). Renders nothing.
 */
export function ReminderSync() {
  const db = useDb();
  const router = useRouter();
  const prefs = useReminderPrefs((s) => s.prefs);

  useEffect(() => {
    const open = (url: string) => router.push(url as Href);
    const uninstall = installReminderHandling(open);
    void openColdStartReminder(open);
    return uninstall;
  }, [router]);

  useEffect(() => {
    void syncReminders(db);
  }, [db, prefs]);

  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | null = null;
    const later = () => {
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => void syncReminders(db), RESYNC_MS);
    };
    // Fails soft: without a change feed it still re-syncs on mount and on resume
    let off: () => void = () => undefined;
    try {
      off = subscribeTableChanges((table) => {
        if (table === 'meal_entries' || table === 'day_offs' || table === 'water_entries') later();
      });
    } catch (e) {
      console.warn('reminders: no change feed', e);
    }
    const sub = AppState.addEventListener('change', (s) => {
      if (s === 'active') void syncReminders(db);
    });
    return () => {
      off();
      sub.remove();
      if (timer) clearTimeout(timer);
    };
  }, [db]);

  return null;
}
