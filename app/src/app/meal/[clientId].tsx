import { useState } from 'react';
import { ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { and, eq, isNull } from 'drizzle-orm';

import { Button } from '@/auth/ui/kit';
import { useDb } from '@/data/DbProvider';
import { useLive } from '@/data/live';
import { enqueue } from '@/data/outbox';
import { mealEntries } from '@/data/schema';
import { mealStatus, SLOT_LABEL, statusLine, timeLabel } from '@/features/today/logic';
import { deviceTimeZone } from '@/setup/profile';
import { useNetwork } from '@/state/network';
import { useProfile } from '@/state/profile';
import { useTheme } from '@/theme/ThemeProvider';
import { radii } from '@/theme/tokens';
import { body, caption, label, title } from '@/theme/type';
import { ScreenHeader } from '@/ui/ScreenHeader';

const digits = (s: string) => s.replace(/[^0-9.]/g, '');

/**
 * Minimal meal screen until the full meal detail (D-b): the meal, its status, and
 * the totals, which can be typed in (the way out of "Couldn't estimate · add numbers").
 */
export default function MealDetail() {
  const { t } = useTheme();
  const db = useDb();
  const router = useRouter();
  const { clientId } = useLocalSearchParams<{ clientId: string }>();
  const tz = useProfile((s) => s.profile?.timezone) ?? deviceTimeZone();
  const offline = useNetwork((s) => s.online === false);
  const meal = useLive(
    () =>
      db
        .select()
        .from(mealEntries)
        .where(and(eq(mealEntries.clientId, String(clientId)), isNull(mealEntries.deletedAt)))
        .get(),
    [db, clientId],
    ['meal_entries'],
  );
  const [kcal, setKcal] = useState<string | null>(null);
  const [protein, setProtein] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  if (!meal) {
    return (
      <View style={{ flex: 1, backgroundColor: t.bg }}>
        <ScreenHeader title="Meal" back />
        <Text style={[body, { color: t.muted, padding: 20 }]}>This meal was deleted.</Text>
      </View>
    );
  }

  const kcalText = kcal ?? (meal.calories != null ? String(meal.calories) : '');
  const proteinText = protein ?? (meal.proteinG != null ? String(Math.round(meal.proteinG)) : '');
  const kcalN = Number.parseInt(kcalText, 10);
  const proteinN = Number.parseFloat(proteinText);
  const valid = Number.isFinite(kcalN) && kcalN >= 0 && kcalN <= 10000 && Number.isFinite(proteinN) && proteinN >= 0 && proteinN <= 1000;

  const save = () => {
    if (!valid) {
      setError('Add calories and protein as numbers.');
      return;
    }
    enqueue(db, {
      entity: 'meal_entries',
      clientId: meal.clientId,
      op: 'update',
      payload: { calories: kcalN, proteinG: proteinN },
    })
      .then(() => (router.canGoBack() ? router.back() : router.replace('/')))
      .catch(() => setError("Couldn't save that. Check the numbers."));
  };

  const status = statusLine(mealStatus(meal, offline), meal);
  return (
    <View style={{ flex: 1, backgroundColor: t.bg }}>
      <ScreenHeader title="Meal" eyebrow={`${SLOT_LABEL[meal.slot]} · ${timeLabel(meal.eatenAt, tz)}`} back />
      <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={styles.content}>
        <View style={[styles.card, { backgroundColor: t.surface }]}>
          <Text style={[title, { color: t.text }]}>{meal.description}</Text>
          <Text style={[label, { color: t.muted }]}>{status}</Text>
          {(meal.items ?? []).map((it, i) => (
            <Text key={i} style={[caption, { color: t.muted }]}>
              {`${it.name} · ${it.portion} · ${it.calories} kcal · ${Math.round(it.proteinG)} g`}
            </Text>
          ))}
        </View>
        <View style={[styles.card, { backgroundColor: t.surface }]}>
          <Text style={[label, { color: t.muted }]}>Totals (tap a number to change it)</Text>
          <View style={styles.fields}>
            <View style={{ flex: 1, gap: 4 }}>
              <Text style={[caption, { color: t.muted }]}>kcal</Text>
              <TextInput
                accessibilityLabel="Calories"
                keyboardType="number-pad"
                value={kcalText}
                onChangeText={(v) => setKcal(digits(v).replace('.', ''))}
                style={[styles.input, { backgroundColor: t.surface2, color: t.text }]}
              />
            </View>
            <View style={{ flex: 1, gap: 4 }}>
              <Text style={[caption, { color: t.muted }]}>g protein</Text>
              <TextInput
                accessibilityLabel="Protein in grams"
                keyboardType="decimal-pad"
                value={proteinText}
                onChangeText={(v) => setProtein(digits(v))}
                style={[styles.input, { backgroundColor: t.surface2, color: t.text }]}
              />
            </View>
          </View>
          {error ? <Text style={[caption, { color: t.text }]}>{error}</Text> : null}
          <Button title="Save" onPress={save} disabled={!valid} />
        </View>
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  content: { padding: 16, gap: 12 },
  card: { borderRadius: radii.lg, padding: 16, gap: 8 },
  fields: { flexDirection: 'row', gap: 12 },
  input: { ...body, minHeight: 48, borderRadius: radii.md, paddingHorizontal: 14 },
});
