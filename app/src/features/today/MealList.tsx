import { Pressable, StyleSheet, Text, View } from 'react-native';

import type { MealRow } from '@/data/queries';
import { useAppConfig } from '@/features/appConfig/appConfig';
import { AMOUNT_COPY, MEMORY_COPY } from '@/features/meal/copy';
import { guessCount, memoryCount } from '@/features/meal/logic';
import { useTheme } from '@/theme/ThemeProvider';
import { radii } from '@/theme/tokens';
import { caption, fonts, label, sectionLabel } from '@/theme/type';
import { Icon } from '@/ui/Icon';
import { eatenText, groupThousands, mealStatus, SLOT_LABEL, statusLine, timeLabel, type MealStatus } from './logic';

const STATUS_ICON: Partial<Record<MealStatus, string>> = {
  estimating: 'hourglass_empty',
  queued: 'schedule',
  failed: 'edit',
  limit: 'edit',
  low: 'help',
};

/**
 * Today's meals. Each row shows its slot, time, description, total and status in
 * words (never colour alone). Tap opens the meal; long-press deletes (with Undo).
 */
export function MealList({
  meals,
  tz,
  offline,
  onOpen,
  onDelete,
  title = "Today's meals",
  selected,
}: {
  /** The card's heading (the meal detail's inner list shows another day too). */
  title?: string;
  /** Highlighted row (the meal open beside the list on the inner screen). */
  selected?: string;
  meals: MealRow[];
  tz: string;
  offline: boolean;
  onOpen: (clientId: string) => void;
  onDelete: (clientId: string) => void;
}) {
  const { t } = useTheme();
  const tints = [t.seg1, t.seg2, t.seg3, t.seg4];
  // Guessed amounts waiting for "About how much?" (portion-questions.md): a quiet line, asked on the meal itself
  const amountOn = useAppConfig((st) => st.amountQuestions);
  return (
    <View testID="meal-list" style={[styles.card, { backgroundColor: t.surface }]}>
      <Text accessibilityRole="header" style={[sectionLabel, { color: t.muted }]}>
        {title}
      </Text>
      {meals.length === 0 ? (
        <Text style={[label, { color: t.muted }]}>Nothing logged yet. Type your first meal when you have it.</Text>
      ) : null}
      {meals.map((m, i) => {
        const status = mealStatus(m, offline);
        const eaten = eatenText(m.servings);
        const toCheck = amountOn ? guessCount(m.items) : 0;
        const mine = memoryCount(m.items);
        const extra = [eaten, toCheck > 0 ? AMOUNT_COPY.toCheck(toCheck) : null, mine > 0 ? MEMORY_COPY.onToday(mine) : null];
        const line = [statusLine(status, m), ...extra].filter(Boolean).join(' · ');
        // The kcal shows once, on the right (UX deep dive #6): the line under the name leaves it out,
        // while the row's spoken label keeps the full line
        const shown = [statusLine(status, m, { kcal: m.calories == null }), ...extra].filter(Boolean).join(' · ');
        const when = `${SLOT_LABEL[m.slot]} · ${timeLabel(m.eatenAt, tz)}`;
        const approx = status === 'estimated' || status === 'low';
        const kcal = m.calories != null ? `${approx ? '~' : ''}${groupThousands(m.calories)}` : null;
        const icon = STATUS_ICON[status];
        return (
          <Pressable
            key={m.clientId}
            accessibilityRole="button"
            accessibilityLabel={`${m.description}, ${when}, ${line}`}
            accessibilityHint="Opens the meal. Long-press to delete."
            accessibilityActions={[{ name: 'delete', label: 'Delete meal' }]}
            onAccessibilityAction={(e) => e.nativeEvent.actionName === 'delete' && onDelete(m.clientId)}
            onPress={() => onOpen(m.clientId)}
            onLongPress={() => onDelete(m.clientId)}
            accessibilityState={{ selected: m.clientId === selected }}
            style={({ pressed }) => [
              styles.row,
              m.clientId === selected && { backgroundColor: t.surfaceHi, borderRadius: radii.md, paddingHorizontal: 8 },
              { opacity: pressed ? 0.85 : 1 },
            ]}
          >
            <View
              style={[
                styles.bar,
                { backgroundColor: m.calories != null ? tints[i % tints.length] : t.track },
              ]}
            />
            <View style={styles.middle}>
              <Text style={[caption, { color: t.muted }]}>{when}</Text>
              <Text numberOfLines={3} style={[styles.desc, { color: t.text }]}>
                {m.description}
              </Text>
              <View style={styles.statusRow}>
                {icon ? <Icon name={icon} size={14} color={t.muted} /> : null}
                <Text style={[caption, { color: t.muted, flexShrink: 1 }]}>{shown}</Text>
              </View>
            </View>
            {kcal ? <Text style={[styles.kcal, { color: t.text }]}>{kcal}</Text> : null}
          </Pressable>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  card: { borderRadius: radii.lg, padding: 16, gap: 4 },
  row: { flexDirection: 'row', gap: 12, paddingVertical: 10, minHeight: 56, alignItems: 'center' },
  bar: { width: 4, alignSelf: 'stretch', borderRadius: radii.full },
  middle: { flex: 1, gap: 2 },
  desc: { fontFamily: fonts.body600, fontSize: 15, lineHeight: 20 },
  statusRow: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  kcal: { fontFamily: fonts.numeral700, fontSize: 18, lineHeight: 24, fontVariant: ['tabular-nums'] },
});
