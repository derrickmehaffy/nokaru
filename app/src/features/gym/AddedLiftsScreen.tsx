import { AccessibilityInfo, Pressable, ScrollView, StyleSheet, Text, View, useWindowDimensions } from 'react-native';
import { catalogEntry, type BodyArea } from '@nokaru/shared';

import { useDb } from '@/data/DbProvider';
import { UndoToast, useUndoToast } from '@/features/today/UndoToast';
import { useTheme } from '@/theme/ThemeProvider';
import { radii } from '@/theme/tokens';
import { body, caption, fonts, label } from '@/theme/type';
import { ScreenHeader } from '@/ui/ScreenHeader';

import { restoreKept, stopKeeping, useKeptLifts, type KeptLiftRow } from './keptLifts';
import { weightBasisOf, weightBasisText } from './weightBasis';

const AREA_LABEL: Record<BodyArea, string> = {
  legs: 'Legs',
  'glutes-hips': 'Glutes and hips',
  chest: 'Chest',
  back: 'Back',
  shoulders: 'Shoulders',
  arms: 'Arms',
  core: 'Core',
};

export const addedLiftsCopy = {
  title: 'Added lifts',
  intro: 'Lifts you kept are added to every plan session, after the plan lifts.',
  empty: 'Lifts you choose to keep appear here.',
  stop: 'Stop adding this',
  stopped: (name: string) => `${name} won't be added to your sessions`,
  gone: 'A lift no longer in the library',
  rowSub: (n: number) => (n === 0 ? 'None yet' : `${n} added to every session`),
};

/** A kept lift's catalogue name and body area; a lift no longer in the catalogue is still listed, so it can be removed. */
export function keptLiftLabel(exerciseId: string): { name: string; area: string | null } {
  const e = catalogEntry(exerciseId) as { name: string; bodyArea: BodyArea } | null;
  return e ? { name: e.name, area: AREA_LABEL[e.bodyArea] ?? null } : { name: addedLiftsCopy.gone, area: null };
}

/**
 * Settings › Gym › Added lifts (lift library design §3): the lifts the user kept, each with "Stop
 * adding this". Removing tombstones the row at once, with Undo.
 */
export function AddedLiftsScreen() {
  const { t } = useTheme();
  const db = useDb();
  const kept = useKeptLifts(db);
  const { toast, show: showToast, undo } = useUndoToast();
  // At large text the button goes under the name, so a long name is never cut (QA 2 on #771: 2.0 on
  // the cover showed "Lateral raise (du…")
  const stacked = useWindowDimensions().fontScale >= LARGE_TEXT;

  const stop = (row: KeptLiftRow) => {
    const removed = stopKeeping(db, row.clientId);
    if (!removed) return;
    const { name } = keptLiftLabel(row.exerciseId);
    showToast(addedLiftsCopy.stopped(name), () => {
      try {
        restoreKept(db, removed);
      } catch {
        // At the cap again, or kept meanwhile from the gym day: the row stays as it is
      }
    });
    AccessibilityInfo.announceForAccessibility(addedLiftsCopy.stopped(name));
  };

  return (
    <View testID="added-lifts" style={{ flex: 1, backgroundColor: t.bg }}>
      <ScreenHeader title={addedLiftsCopy.title} eyebrow="Gym" back />
      <ScrollView contentContainerStyle={styles.content}>
        <Text style={[caption, { color: t.muted, paddingHorizontal: 6 }]}>{addedLiftsCopy.intro}</Text>
        <View style={[styles.card, { backgroundColor: t.surface }]}>
          {kept.length === 0 ? (
            <Text testID="added-lifts-empty" accessibilityLiveRegion="polite" style={[body, { color: t.muted }]}>
              {addedLiftsCopy.empty}
            </Text>
          ) : null}
          {kept.map((row) => {
            const { name, area: bodyArea } = keptLiftLabel(row.exerciseId);
            // What its weight means (1.9.1), where it doesn't depend on the gym: "Chest · per dumbbell"
            const basis = weightBasisText(weightBasisOf(row.exerciseId, undefined));
            const area = [bodyArea, basis].filter(Boolean).join(' · ') || null;
            return (
              <View key={row.clientId} testID="added-lift-row" style={[styles.row, stacked && styles.rowStacked]}>
                <View accessible accessibilityLabel={area ? `${name}, ${area}` : name} style={stacked ? styles.namesStacked : styles.names}>
                  <Text style={[body, { color: t.text }]}>
                    {name}
                  </Text>
                  {area ? <Text style={[caption, { color: t.muted }]}>{area}</Text> : null}
                </View>
                <Pressable
                  testID="added-lift-stop"
                  accessibilityRole="button"
                  accessibilityLabel={`${addedLiftsCopy.stop}: ${name}`}
                  onPress={() => stop(row)}
                  style={[styles.stop, { backgroundColor: t.surface2 }]}
                >
                  <Text style={[label, { color: t.text, fontFamily: fonts.body600 }]}>{addedLiftsCopy.stop}</Text>
                </Pressable>
              </View>
            );
          })}
        </View>
      </ScrollView>
      <UndoToast toast={toast} onUndo={undo} />
    </View>
  );
}

/** From this font scale the row stacks: the name on its own lines, the button under it. */
export const LARGE_TEXT = 1.5;

const styles = StyleSheet.create({
  content: { padding: 16, gap: 12, paddingBottom: 32 },
  card: { borderRadius: radii.lg, padding: 16, gap: 4 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 8, minHeight: 56, paddingVertical: 4 },
  rowStacked: { flexDirection: 'column', alignItems: 'flex-start' },
  names: { flex: 1, gap: 2 },
  namesStacked: { alignSelf: 'stretch', gap: 2 },
  stop: { minHeight: 48, paddingHorizontal: 16, borderRadius: radii.full, alignItems: 'center', justifyContent: 'center' },
});
