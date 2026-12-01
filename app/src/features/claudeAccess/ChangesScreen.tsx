import { eq, or } from 'drizzle-orm';
import { useCallback, useEffect, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { formatWeight } from '@nokaru/shared';

import { now } from '@/data/clock';
import type { Db } from '@/data/db';
import { useDb } from '@/data/DbProvider';
import { dayOffs, mealEntries, weightEntries } from '@/data/schema';
import { Section, SettingsScreen } from '@/features/settings/ui';
import { useNetwork } from '@/state/network';
import { useProfile } from '@/state/profile';
import { useTheme } from '@/theme/ThemeProvider';
import { body, caption, fonts, label } from '@/theme/type';
import { fetchClaudeChanges, undoClaudeChange, type ClaudeChange } from './api';
import { relativeWhen, shortDay } from './copy';

export const changesCopy = {
  title: 'Changes by Claude',
  row: 'Changes by Claude',
  rowSub: 'What connected apps logged or changed, with Undo',
  empty: 'No changes by Claude in the last 30 days.',
  note: 'Kept for 30 days.',
  log_meal: 'Logged a meal',
  update_meal: 'Edited a meal',
  delete_meal: 'Deleted a meal',
  log_weight: 'Logged a weigh-in',
  mark_day_off: 'Marked a day off',
  other: 'Made a change',
  undo: 'Undo',
  undoA11y: 'Undo: {what}',
  undone: 'Undone',
  changedSince: 'You’ve changed this since, so it can’t be undone here.',
  already: 'Already undone.',
  gone: 'This can’t be undone any more: the entry is gone.',
  failed: 'That didn’t go through. Try again.',
  more: 'Show older',
  load: 'Can’t load the changes right now.',
  retry: 'Try again',
  offline: 'Needs a connection',
} as const;
const TOOL: Record<string, keyof typeof changesCopy> = {
  log_meal: 'log_meal',
  update_meal: 'update_meal',
  delete_meal: 'delete_meal',
  log_weight: 'log_weight',
  mark_day_off: 'mark_day_off',
};

/** The entry's own words, from the phone (the list never carries entry text or numbers): a meal's description, a weight, a date. */
export function localDetail(db: Db, c: Pick<ClaudeChange, 'type' | 'clientId' | 'documentId'>, units: 'imperial' | 'metric'): string | null {
  const ids = <T extends { clientId: unknown; documentId: unknown }>(t: T) => {
    const conds = [];
    if (c.clientId) conds.push(eq(t.clientId as never, c.clientId));
    if (c.documentId) conds.push(eq(t.documentId as never, c.documentId));
    return conds.length ? or(...conds) : undefined;
  };
  if (c.type === 'meal') {
    const w = ids(mealEntries);
    return w ? (db.select({ d: mealEntries.description }).from(mealEntries).where(w).get()?.d ?? null) : null;
  }
  if (c.type === 'weight') {
    const w = ids(weightEntries);
    const kg = w ? db.select({ kg: weightEntries.weightKg }).from(weightEntries).where(w).get()?.kg : undefined;
    return kg != null ? formatWeight(kg, units) : null;
  }
  const w = ids(dayOffs);
  const date = w ? db.select({ d: dayOffs.localDate }).from(dayOffs).where(w).get()?.d : undefined;
  return date ? shortDay(`${date}T12:00:00.000Z`) : null;
}

/**
 * Settings › Claude access › Changes by Claude (spec §6, requirements 20 and 22): the last 30
 * days, newest first, 50 a page. Each row says what was done, when and by which app (plain text,
 * never a link), with Undo while the server says it's undoable.
 */
export function ChangesScreen() {
  const { t } = useTheme();
  const db = useDb();
  const units = useProfile((s) => s.profile?.units) ?? 'imperial';
  const offline = useNetwork((s) => s.online === false);
  const [changes, setChanges] = useState<ClaudeChange[] | null>(null);
  const [nextBefore, setNextBefore] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [notes, setNotes] = useState<Record<string, string>>({});

  // State is set only after the request (never synchronously inside the effect)
  const load = useCallback(async (before?: string) => {
    try {
      const page = await fetchClaudeChanges(before);
      setFailed(false);
      setChanges((cur) => (before && cur ? [...cur, ...page.changes] : page.changes));
      setNextBefore(page.nextBefore);
    } catch {
      setFailed(true);
    }
  }, []);
  // The first page, as ClaudeAccessScreen reads its list: state only in the promise's callbacks
  useEffect(() => {
    let alive = true;
    fetchClaudeChanges()
      .then((page) => {
        if (!alive) return;
        setChanges(page.changes);
        setNextBefore(page.nextBefore);
      })
      .catch(() => {
        if (alive) setFailed(true);
      });
    return () => {
      alive = false;
    };
  }, []);

  const undo = async (c: ClaudeChange) => {
    setBusy(c.id);
    try {
      const r = await undoClaudeChange(c.id);
      setNotes((n) => ({ ...n, [c.id]: r === 'undone' ? changesCopy.undone : r === 'changed_since' ? changesCopy.changedSince : r === 'gone' ? changesCopy.gone : changesCopy.already }));
      setChanges((cur) => cur?.map((x) => (x.id === c.id ? { ...x, undoable: false, undoneAt: r === 'undone' ? new Date(now()).toISOString() : x.undoneAt } : x)) ?? cur);
    } catch {
      setNotes((n) => ({ ...n, [c.id]: changesCopy.failed }));
    } finally {
      setBusy(null);
    }
  };

  return (
    <SettingsScreen title={changesCopy.title}>
      {failed ? (
        <View style={{ gap: 8 }}>
          <Text style={[body, { color: t.text, paddingHorizontal: 6 }]}>{changesCopy.load}</Text>
          <Pressable accessibilityRole="button" onPress={() => void load()} style={styles.button}>
            <Text style={[label, { color: t.accent, fontFamily: fonts.body600 }]}>{changesCopy.retry}</Text>
          </Pressable>
        </View>
      ) : changes === null ? (
        <Text style={[label, { color: t.muted, paddingHorizontal: 6 }]}>Loading…</Text>
      ) : changes.length === 0 ? (
        <Text testID="claude-changes-empty" style={[body, { color: t.muted, paddingHorizontal: 6 }]}>
          {changesCopy.empty}
        </Text>
      ) : (
        <Section>
          {changes.map((c, i) => {
            const what = changesCopy[TOOL[c.tool] ?? 'other'];
            const detail = localDetail(db, c, units);
            const when = relativeWhen(c.at, now());
            const meta = [when, c.byClient].filter(Boolean).join(' · ');
            const note = notes[c.id] ?? (c.undoneAt ? changesCopy.undone : null);
            return (
              <View key={c.id} testID={`claude-change-${c.id}`} style={[styles.row, i < changes.length - 1 && { borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: t.border }]}>
                <View style={{ flex: 1, gap: 2 }} accessible accessibilityLabel={[what, detail, meta, note].filter(Boolean).join('. ')}>
                  <Text style={[body, { color: t.text, fontFamily: fonts.body500 }]}>{detail ? `${what} · ${detail}` : what}</Text>
                  {/* The app's host as plain text, never a link (security C) */}
                  <Text style={[caption, { color: t.muted }]}>{meta}</Text>
                  {note ? (
                    <Text testID={`claude-change-note-${c.id}`} accessibilityLiveRegion="polite" style={[caption, { color: t.text }]}>
                      {note}
                    </Text>
                  ) : null}
                </View>
                {c.undoable ? (
                  <Pressable
                    testID={`claude-change-undo-${c.id}`}
                    accessibilityRole="button"
                    accessibilityLabel={changesCopy.undoA11y.replace('{what}', detail ? `${what}, ${detail}` : what)}
                    accessibilityState={{ disabled: offline || busy !== null }}
                    disabled={offline || busy !== null}
                    onPress={() => void undo(c)}
                    style={styles.button}
                  >
                    <Text style={[label, { color: offline ? t.muted : t.text, fontFamily: fonts.body600 }]}>{changesCopy.undo}</Text>
                  </Pressable>
                ) : null}
              </View>
            );
          })}
        </Section>
      )}
      {offline && changes?.some((c) => c.undoable) ? <Text style={[caption, { color: t.muted, paddingHorizontal: 6 }]}>{changesCopy.offline}</Text> : null}
      {nextBefore ? (
        <Pressable testID="claude-changes-more" accessibilityRole="button" onPress={() => void load(nextBefore)} style={styles.button}>
          <Text style={[label, { color: t.accent, fontFamily: fonts.body600 }]}>{changesCopy.more}</Text>
        </Pressable>
      ) : null}
      {changes && changes.length ? <Text style={[caption, { color: t.muted, paddingHorizontal: 6 }]}>{changesCopy.note}</Text> : null}
    </SettingsScreen>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 16, paddingVertical: 12, minHeight: 64 },
  button: { minHeight: 48, minWidth: 48, paddingHorizontal: 12, alignItems: 'center', justifyContent: 'center', alignSelf: 'flex-start' },
});
