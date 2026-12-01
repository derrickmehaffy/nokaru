import { useState } from 'react';
import { Pressable, StyleSheet, Text, TextInput, View } from 'react-native';

import { Button } from '@/auth/ui/kit';
import { useDb } from '@/data/DbProvider';
import { useLive } from '@/data/live';
import type { MealItem } from '@/data/schema';
import { groupThousands } from '@/features/today/logic';
import { useTheme } from '@/theme/ThemeProvider';
import { radii } from '@/theme/tokens';
import { body, caption, fonts, label, sectionLabel } from '@/theme/type';
import { Icon } from '@/ui/Icon';

import { foodNumbers, nutrientsText } from './draft';
import { filterFoods, foodsList } from './logic';
import type { MyFoodRow } from './schema';
import { FOOD_SERVING_STEP, foodItem, MAX_FOOD_SERVINGS, servingsText } from './use';

/** How many foods the picker lists at once; search narrows the rest. */
export const PICKER_ROWS = 8;

/**
 * "Add from My foods" in the meal editor (my-foods.md §3): pick a food, set the servings eaten,
 * and the row is added to the meal's items (saved with the meal, by its own Save).
 */
export function FoodPicker({ onAdd, onCancel }: { onAdd: (item: MealItem) => void; onCancel: () => void }) {
  const { t } = useTheme();
  const db = useDb();
  const foods = useLive(() => foodsList(db), [db], ['my_foods']);
  const [query, setQuery] = useState('');
  const [picked, setPicked] = useState<MyFoodRow | null>(null);
  const [servings, setServings] = useState(1);
  const shown = filterFoods(foods, query).slice(0, PICKER_ROWS);
  const item = picked ? foodItem(picked, servings) : null;

  return (
    <View testID="food-picker" style={[styles.box, { backgroundColor: t.surface2, borderColor: t.border }]}>
      <Text accessibilityRole="header" style={[sectionLabel, { color: t.muted }]}>
        From My foods
      </Text>
      {foods.length === 0 ? (
        <Text style={[body, { color: t.muted }]}>No foods yet. Add them in Recipes › My foods.</Text>
      ) : (
        <>
          <TextInput
            accessibilityLabel="Search my foods"
            value={query}
            onChangeText={(v) => {
              setQuery(v);
              setPicked(null);
            }}
            placeholder="Search"
            placeholderTextColor={t.muted}
            autoCorrect={false}
            style={[styles.search, { color: t.text, borderColor: t.inputBorder, backgroundColor: t.surface }]}
          />
          <View accessibilityRole="radiogroup" accessibilityLabel="Food">
            {shown.length === 0 ? <Text style={[caption, { color: t.muted }]}>{`No food matches "${query.trim()}".`}</Text> : null}
            {shown.map((f) => {
              const on = picked?.clientId === f.clientId;
              const title = f.brand ? `${f.name} · ${f.brand}` : f.name;
              return (
                <Pressable
                  key={f.clientId}
                  accessibilityRole="radio"
                  accessibilityState={{ checked: on }}
                  accessibilityLabel={`${title}, ${foodNumbers(f)}`}
                  onPress={() => {
                    setPicked(f);
                    setServings(1);
                  }}
                  style={[styles.row, { borderColor: on ? t.accent : 'transparent', backgroundColor: on ? t.surfaceHi : 'transparent' }]}
                >
                  <Icon name={on ? 'radio_button_checked' : 'radio_button_unchecked'} size={20} color={on ? t.accent : t.muted} />
                  <View style={{ flex: 1, gap: 2 }}>
                    <Text numberOfLines={2} style={[styles.name, { color: t.text }]}>
                      {title}
                    </Text>
                    <Text style={[caption, { color: t.muted }]}>{foodNumbers(f)}</Text>
                  </View>
                </Pressable>
              );
            })}
          </View>
        </>
      )}

      {picked && item ? (
        <>
          <View style={styles.stepperRow}>
            <Text style={[body, { color: t.text, flex: 1 }]}>Servings eaten</Text>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Fewer servings"
              disabled={servings <= FOOD_SERVING_STEP}
              onPress={() => setServings((s) => Math.max(FOOD_SERVING_STEP, s - FOOD_SERVING_STEP))}
              style={styles.stepper}
            >
              <Icon name="remove" color={servings <= FOOD_SERVING_STEP ? t.muted : t.accent} />
            </Pressable>
            <Text testID="food-servings" accessibilityLabel={`${servingsText(servings)} servings`} style={[styles.count, { color: t.text }]}>
              {servingsText(servings)}
            </Text>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="More servings"
              disabled={servings >= MAX_FOOD_SERVINGS}
              onPress={() => setServings((s) => Math.min(MAX_FOOD_SERVINGS, s + FOOD_SERVING_STEP))}
              style={styles.stepper}
            >
              <Icon name="add" color={servings >= MAX_FOOD_SERVINGS ? t.muted : t.accent} />
            </Pressable>
          </View>
          <Text testID="food-pick-preview" accessibilityLiveRegion="polite" style={[body, { color: t.text, fontFamily: fonts.body600 }]}>
            {`= ${groupThousands(item.calories)} kcal · ${item.proteinG} g protein`}
          </Text>
          {item.nutrients ? <Text style={[caption, { color: t.muted }]}>{nutrientsText(item.nutrients)}</Text> : null}
        </>
      ) : null}

      <View style={styles.buttons}>
        <View style={{ flex: 1 }}>
          <Button variant="secondary" title="Cancel" onPress={onCancel} />
        </View>
        <View style={{ flex: 1 }}>
          <Button title="Add to meal" disabled={!item} onPress={() => item && onAdd(item)} />
        </View>
      </View>
    </View>
  );
}

/** The editor's entry to the picker, beside "Add item". */
export function AddFromFoods({ onPress }: { onPress: () => void }) {
  const { t } = useTheme();
  return (
    <Pressable accessibilityRole="button" accessibilityLabel="Add from My foods" onPress={onPress} style={styles.addFrom}>
      <Icon name="nutrition" size={20} color={t.accent} />
      <Text style={[label, { color: t.accent, fontFamily: fonts.body600 }]}>Add from My foods</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  box: { borderRadius: radii.md, borderWidth: 1, padding: 12, gap: 8 },
  search: { ...body, minHeight: 48, borderRadius: radii.sm, borderWidth: 1, paddingHorizontal: 12 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 10, minHeight: 56, paddingHorizontal: 8, borderRadius: radii.sm, borderWidth: 1 },
  name: { fontFamily: fonts.body600, fontSize: 15, lineHeight: 20 },
  stepperRow: { flexDirection: 'row', alignItems: 'center', gap: 4, minHeight: 48 },
  stepper: { width: 48, minHeight: 48, alignItems: 'center', justifyContent: 'center' },
  count: { width: 48, textAlign: 'center', fontFamily: fonts.numeral700, fontSize: 18, fontVariant: ['tabular-nums'] },
  buttons: { flexDirection: 'row', gap: 10, flexWrap: 'wrap' },
  addFrom: { flexDirection: 'row', alignItems: 'center', gap: 6, minHeight: 48, alignSelf: 'flex-start' },
});
