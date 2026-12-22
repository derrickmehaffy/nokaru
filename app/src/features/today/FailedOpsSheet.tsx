import { Modal, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { eq } from 'drizzle-orm';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { Button } from '@/auth/ui/kit';
import type { Db } from '@/data/db';
import { useLive } from '@/data/live';
import { discardFailedOp, listFailedOps, retryFailedOp } from '@/data/outbox';
import { mealEntries, type EntityName } from '@/data/schema';
import { useTheme } from '@/theme/ThemeProvider';
import { radii } from '@/theme/tokens';
import { body, caption, fonts, title as titleStyle } from '@/theme/type';

const ENTITY_LABEL: Record<EntityName, string> = {
  meal_entries: 'Meal',
  weight_entries: 'Weight',
  saved_meals: 'Saved meal',
  day_offs: 'Day off',
  gyms: 'Gym',
  workout_sessions: 'Gym session',
  check_ins: 'Weekly check-in',
  daily_steps: 'Steps',
  water_entries: 'Water',
  my_foods: 'Food',
  activity_sessions: 'Workout',
  user_recipes: 'Recipe',
  sleep_nights: 'Sleep night',
  body_measurements: 'Body measurements',
  kept_lifts: 'Kept lifts',
  training_plans: 'Training plan',
  day_tags: 'Day tag',
  warmup_templates: 'Saved warm-up',
  pauses: 'Planned break',
};

/** What the op is about, in words: the meal's description when it is a meal. */
function describe(db: Db, entity: EntityName, clientId: string): string {
  if (entity === 'meal_entries') {
    const row = db
      .select({ description: mealEntries.description })
      .from(mealEntries)
      .where(eq(mealEntries.clientId, clientId))
      .get();
    if (row) return `Meal · ${row.description}`;
  }
  return ENTITY_LABEL[entity];
}

/** The first reason the server gave, in plain words. */
function reason(issues: unknown[] | null, lastError: string | null): string {
  const first = (issues ?? [])[0] as { message?: unknown } | undefined;
  if (first && typeof first.message === 'string') return first.message;
  try {
    const e = lastError ? (JSON.parse(lastError) as { message?: unknown }) : null;
    if (e && typeof e.message === 'string' && e.message) return e.message;
  } catch {
    // not JSON
  }
  return 'The server refused this change.';
}

/** Lists the ops the server refused for good: Retry puts one back in the queue, Discard drops it. */
export function FailedOpsSheet({ db, visible, onClose }: { db: Db; visible: boolean; onClose: () => void }) {
  const { t } = useTheme();
  const insets = useSafeAreaInsets();
  const ops = useLive(() => (visible ? listFailedOps(db) : []), [db, visible], ['outbox']);
  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose}>
      <Pressable accessibilityRole="button" accessibilityLabel="Close" style={styles.scrim} onPress={onClose} />
      {/* Above the navigation bar, as the rest-alerts sheet: the last row's Retry and Discard stay tappable on the cover. */}
      <View testID="failed-ops-sheet" style={[styles.sheet, { backgroundColor: t.surface, paddingBottom: insets.bottom + 20 }]}>
        <Text accessibilityRole="header" style={[titleStyle, { color: t.text }]}>
          {"Couldn't sync"}
        </Text>
        <Text style={[body, { color: t.muted }]}>
          These are saved on your phone. Retry sends them again; Discard drops the change.
        </Text>
        <ScrollView style={{ maxHeight: 360 }} contentContainerStyle={{ gap: 12 }}>
          {ops.length === 0 ? <Text style={[body, { color: t.muted }]}>All caught up</Text> : null}
          {ops.map((o) => (
            <View key={o.id} style={[styles.item, { backgroundColor: t.surface2 }]}>
              <Text numberOfLines={2} style={[body, { color: t.text, fontFamily: fonts.body600 }]}>
                {describe(db, o.entity, o.clientId)}
              </Text>
              <Text style={[caption, { color: t.muted }]}>{reason(o.issues, o.lastError)}</Text>
              <View style={styles.actions}>
                <View style={{ flex: 1 }}>
                  {/* Named, so several rows don't all read "Retry" */}
                  <Button
                    title="Retry"
                    accessibilityLabel={`Retry ${describe(db, o.entity, o.clientId)}`}
                    variant="secondary"
                    onPress={() => retryFailedOp(db, o.id)}
                  />
                </View>
                <View style={{ flex: 1 }}>
                  <Button
                    title="Discard"
                    accessibilityLabel={`Discard ${describe(db, o.entity, o.clientId)}`}
                    variant="plain"
                    onPress={() => discardFailedOp(db, o.id)}
                  />
                </View>
              </View>
            </View>
          ))}
        </ScrollView>
        <Button title="Done" onPress={onClose} />
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  scrim: { flex: 1, backgroundColor: 'rgba(0,0,0,0.5)' },
  sheet: { borderTopLeftRadius: radii.lg, borderTopRightRadius: radii.lg, padding: 20, gap: 12 },
  item: { borderRadius: radii.md, padding: 12, gap: 6 },
  actions: { flexDirection: 'row', gap: 8 },
});
