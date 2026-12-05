import { useEffect, useRef, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useRouter, type Href } from 'expo-router';

import { Button } from '@/auth/ui/kit';
import { now } from '@/data/clock';
import { useDb } from '@/data/DbProvider';
import { useLive } from '@/data/live';
import { usualsList, type UsualRow } from '@/data/queries';
import { useAppConfig } from '@/features/appConfig/appConfig';
import { liveFoodCount } from '@/features/foods/logic';
import { groupThousands, SLOT_LABEL } from '@/features/today/logic';
import { deviceTimeZone } from '@/setup/profile';
import { useProfile } from '@/state/profile';
import { useTheme } from '@/theme/ThemeProvider';
import { radii } from '@/theme/tokens';
import { body, caption, fonts, label, sectionLabel } from '@/theme/type';
import { Icon } from '@/ui/Icon';
import { ScreenHeader } from '@/ui/ScreenHeader';

import { UndoToast, useUndoToast } from '@/features/today/UndoToast';

import { deleteUsual, logUsual, usesText } from './logic';
import { usePendingUsualDelete } from './pendingDelete';
import { errorKind } from '@/features/meal/logSafe';

/** The Recipes tab: "My usuals" (meal-finetune.md §D), then a line about recipes to come. */
export function UsualsScreen({ embedded = false }: { embedded?: boolean } = {}) {
  const { t } = useTheme();
  const db = useDb();
  const router = useRouter();
  const tz = useProfile((s) => s.profile?.timezone) ?? deviceTimeZone();
  const usuals = useLive(() => usualsList(db), [db], ['saved_meals']);
  // My foods (my-foods.md): only once the server announces it
  const foodsOn = useAppConfig((s) => s.myFoods);
  const foodCount = useLive(() => liveFoodCount(db), [db], ['my_foods']);
  const [done, setDone] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  // A Delete from a usual's edit screen: hide the row, "Usual deleted · Undo", tombstone when the toast goes
  const { toast, show: showToast, undo } = useUndoToast();
  const [hidden, setHidden] = useState<ReadonlySet<string>>(new Set());
  const remove = (id: string) => {
    const unhide = () =>
      setHidden((h) => {
        const next = new Set(h);
        next.delete(id);
        return next;
      });
    setHidden((h) => new Set(h).add(id));
    showToast('Usual deleted', unhide, () => {
      deleteUsual(db, id)
        .catch((e: unknown) => {
          console.warn('usuals: could not delete', errorKind(e));
          unhide();
        });
    });
  };
  // Called through a ref, as Today does for a meal's Delete from its detail
  const removeRef = useRef(remove);
  useEffect(() => {
    removeRef.current = remove;
  });
  const pending = usePendingUsualDelete((s) => s.clientId);
  useEffect(() => {
    if (!pending) return;
    const id = usePendingUsualDelete.getState().take();
    if (id) removeRef.current(id);
  }, [pending]);
  const shown = usuals.filter((u) => !hidden.has(u.clientId));

  const log = (u: UsualRow) => {
    setError(null);
    logUsual(db, u, { tz, at: now() })
      .then(({ slot }) => setDone(`Added ${u.name} to ${SLOT_LABEL[slot]}`))
      .catch((e: unknown) => {
        console.warn('usuals: could not log', errorKind(e));
        setError("Couldn't log that. Try again.");
      });
  };

  return (
    <View testID="usuals" style={{ flex: 1, backgroundColor: t.bg }}>
      {/* Embedded under the Recipes tab's "Recipes | My usuals" switch, which has the header */}
      {embedded ? null : <ScreenHeader title="My usuals" />}
      <ScrollView contentContainerStyle={styles.content}>
        {done || error ? (
          <View accessibilityLiveRegion="polite" style={[styles.note, { backgroundColor: t.surfaceHi }]}>
            <Icon name={error ? 'error' : 'check_circle'} size={18} color={t.text} />
            <Text style={[body, { color: t.text, flex: 1 }]}>{error ?? done}</Text>
          </View>
        ) : null}

        <View style={[styles.card, { backgroundColor: t.surface }]}>
          <Text accessibilityRole="header" style={[sectionLabel, { color: t.muted }]}>
            Meals you have often
          </Text>
          {shown.length === 0 ? (
            <Text style={[label, { color: t.muted }]}>
              Nothing here yet. Open a meal you have often, tick &quot;Save as quick-log&quot; and save: it shows here, ready to log again.
            </Text>
          ) : null}
          {shown.map((u) => {
            const numbers = `${groupThousands(u.calories)} kcal · ${Math.round(u.proteinG)} g protein`;
            return (
              <View key={u.clientId} style={styles.row}>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={`${u.name}, ${numbers}, ${usesText(u.useCount)}`}
                  accessibilityHint="Opens it to change the amounts or the name"
                  onPress={() => router.push(`/usual/${u.clientId}` as Href)}
                  style={styles.main}
                >
                  <Text numberOfLines={2} style={[styles.name, { color: t.text }]}>
                    {u.name}
                  </Text>
                  <Text style={[caption, { color: t.muted }]}>{`${numbers} · ${usesText(u.useCount)}`}</Text>
                </Pressable>
                <View style={styles.log}>
                  <Button variant="secondary" title="Log" accessibilityLabel={`Log ${u.name}`} onPress={() => log(u)} />
                </View>
              </View>
            );
          })}
        </View>

        {foodsOn ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={`My foods, ${foodCount === 1 ? '1 food' : `${foodCount} foods`}. Foods you buy often, by the serving.`}
            onPress={() => router.push('/foods' as Href)}
            style={[styles.card, styles.foods, { backgroundColor: t.surface }]}
          >
            <Icon name="nutrition" color={t.accent} />
            <View style={{ flex: 1, gap: 2 }}>
              <Text style={[styles.name, { color: t.text }]}>My foods</Text>
              <Text style={[caption, { color: t.muted }]}>
                {foodCount === 0 ? 'Foods you buy often, by the serving' : foodCount === 1 ? '1 food' : `${foodCount} foods`}
              </Text>
            </View>
            <Icon name="chevron_right" color={t.muted} />
          </Pressable>
        ) : null}

      </ScrollView>
      <UndoToast toast={toast} onUndo={undo} />
    </View>
  );
}

const styles = StyleSheet.create({
  content: { padding: 16, gap: 12, paddingBottom: 32 },
  card: { borderRadius: radii.lg, padding: 16, gap: 4 },
  note: { flexDirection: 'row', alignItems: 'center', gap: 8, borderRadius: radii.md, padding: 12 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 64, paddingVertical: 6 },
  main: { flex: 1, minHeight: 48, justifyContent: 'center', gap: 2 },
  name: { fontFamily: fonts.body600, fontSize: 15, lineHeight: 20 },
  log: { minWidth: 88 },
  foods: { flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 64 },
});
