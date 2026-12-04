import { ScrollView, StyleSheet, Text, View, Pressable, useWindowDimensions } from 'react-native';

import { useDb } from '@/data/DbProvider';
import { useLive } from '@/data/live';
import { lastMealInSlot, savedMealChips } from '@/data/queries';
import { useFavoriteRecipes } from '@/features/recipes/prefs';
import { copyOf, groupThousands, previousDate, type ExactMeal } from '@/features/today/logic';
import { useTheme } from '@/theme/ThemeProvider';
import { radii } from '@/theme/tokens';
import { caption, fonts, label } from '@/theme/type';

import { RECENT_COPY } from './copy';
import { recentMeals } from './recent';

/** A chip's width at normal text sizes (as Today's quick chips). */
const CHIP_MAX_WIDTH = 220;

/**
 * "Recent" in Today's meal box: the last few distinct meals before today, one row that scrolls
 * sideways. One tap logs that meal again, exact, through the box's own quick-log (`onLog`: the
 * current slot, and an Undo toast). Meals Today already offers as a chip (yesterday's dinner,
 * saved meals, favourite recipes) aren't repeated. Nothing shows until there's a meal to offer.
 */
export function RecentMeals({ localDate, onLog }: { localDate: string; onLog: (meal: ExactMeal) => void }) {
  const { t } = useTheme();
  const db = useDb();
  const { fontScale } = useWindowDimensions();
  const favourites = useFavoriteRecipes();
  const favouriteIds = favourites.map((r) => r.documentId).join(',');
  const meals = useLive(
    () => {
      const dinner = lastMealInSlot(db, previousDate(localDate), 'dinner');
      const saved = savedMealChips(db).flatMap((s) => (s.documentId ? [s.documentId] : []));
      return recentMeals(db, localDate, { clientIds: dinner ? [dinner.clientId] : [], savedMeals: saved, recipes: favouriteIds ? favouriteIds.split(',') : [] });
    },
    [db, localDate, favouriteIds],
    ['meal_entries', 'saved_meals'],
  );
  if (meals.length === 0) return null;
  return (
    <View testID="recent-meals" style={styles.wrap}>
      <Text style={[caption, { color: t.muted }]}>{RECENT_COPY.label}</Text>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} style={styles.scroll} contentContainerStyle={styles.row} keyboardShouldPersistTaps="handled">
        {meals.map((m) => (
          <Pressable
            key={m.clientId}
            accessibilityRole="button"
            accessibilityLabel={RECENT_COPY.a11y(m.description.trim(), m.calories == null ? null : groupThousands(m.calories))}
            onPress={() => onLog(copyOf(m))}
            style={({ pressed }) => [
              styles.chip,
              { maxWidth: fontScale > 1.3 ? 300 : CHIP_MAX_WIDTH, backgroundColor: t.surface2, opacity: pressed ? 0.85 : 1 },
            ]}
          >
            <Text numberOfLines={2} style={[label, { color: t.text, fontFamily: fonts.body600 }]}>
              {m.description.trim()}
            </Text>
          </Pressable>
        ))}
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  // Its own full-width line in the box's wrapping chip row
  wrap: { width: '100%', gap: 4 },
  // A horizontal ScrollView grows to fill what it's given: in the box's wrapping row that made the
  // chips tall ovals that spilled out of the box (device check on the cover). Only as tall as a chip.
  scroll: { flexGrow: 0 },
  row: { gap: 8, paddingRight: 8, alignItems: 'center' },
  // Room above and below a two-line chip at large text (QA 2 on #647); a one-line chip stays 48 dp
  chip: { minHeight: 48, justifyContent: 'center', paddingHorizontal: 14, paddingVertical: 8, borderRadius: radii.full },
});
