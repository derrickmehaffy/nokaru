import { useEffect, useState } from 'react';
import { AppState, Text, View } from 'react-native';
import { useRouter, type Href } from 'expo-router';

import { useDb } from '@/data/DbProvider';
import { subscribeTableChanges } from '@/data/live';
import { Button } from '@/auth/ui/kit';
import { useTheme } from '@/theme/ThemeProvider';
import { body } from '@/theme/type';
import { AdaptiveSheet } from '@/ui/AdaptiveSheet';
import { KIND_NAME, reminderCopy, rfmt } from './copy';
import { answerOffer, installReminderHandling, openColdStartReminder, pendingOffer, syncReminders } from './notify';
import { setReminderPref, useReminderPrefs, type PushKind } from './prefs';

/** How long a burst of writes (a sync) settles before the evening check is re-scheduled. */
export const RESYNC_MS = 1000;

/** The tables whose changes decide a reminder (the skip rules): a burst re-plans once. */
// `pauses`: a break planned, changed or removed re-plans at once, so it's quiet from its first day (pauses.md §3c)
const DECIDING = new Set(['meal_entries', 'day_offs', 'water_entries', 'weight_entries', 'workout_sessions', 'pauses']);

/**
 * Keeps the reminders planned while signed in (mounted by the tabs layout): on mount, on resume, on
 * any change that decides one (a sync pull included) and on a pref change. Also routes a tapped
 * reminder (warm, and the one that cold-started the app), and shows the "Fewer reminders?" offer
 * once a kind went unanswered 3 times in a row (#495 §3 rule 8).
 */
export function ReminderSync() {
  const db = useDb();
  const router = useRouter();
  const prefs = useReminderPrefs((s) => s.prefs);
  const [offer, setOffer] = useState<PushKind | null>(null);

  useEffect(() => {
    const open = (url: string) => router.push(url as Href);
    const uninstall = installReminderHandling(open);
    void openColdStartReminder(open);
    return uninstall;
  }, [router]);

  useEffect(() => {
    void syncReminders(db).then(() => setOffer(pendingOffer()));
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
        if (DECIDING.has(table)) later();
      });
    } catch (e) {
      console.warn('reminders: no change feed', e);
    }
    const sub = AppState.addEventListener('change', (s) => {
      if (s === 'active') void syncReminders(db).then(() => setOffer(pendingOffer()));
    });
    return () => {
      off();
      sub.remove();
      if (timer) clearTimeout(timer);
    };
  }, [db]);

  return offer ? <FewerOffer kind={offer} onDone={() => setOffer(null)} /> : null;
}

/** "Fewer water reminders?": keep, one a day (water), or off. Never decided for the user. */
function FewerOffer({ kind, onDone }: { kind: PushKind; onDone: () => void }) {
  const { t } = useTheme();
  const answer = (change: () => void) => {
    change();
    answerOffer(kind);
    onDone();
  };
  return (
    <AdaptiveSheet open onClose={() => answer(() => undefined)} cover="bottom" inner="side" title={rfmt('offer.title', { kind: KIND_NAME[kind] })} testID="reminder-offer">
      <View style={{ gap: 10 }}>
        <Text style={[body, { color: t.text }]}>{reminderCopy['offer.body']}</Text>
        {kind === 'water' && useReminderPrefs.getState().prefs.water.windows.length > 1 ? (
          <Button
            variant="secondary"
            title={reminderCopy['offer.fewer']}
            onPress={() => answer(() => setReminderPref('water', { windows: [useReminderPrefs.getState().prefs.water.windows[0]] }))}
          />
        ) : null}
        <Button variant="secondary" title={reminderCopy['offer.off']} onPress={() => answer(() => setReminderPref(kind, { on: false }))} />
        <Button variant="plain" title={reminderCopy['offer.keep']} onPress={() => answer(() => undefined)} />
      </View>
    </AdaptiveSheet>
  );
}
