import { useEffect, useRef, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { useRouter, type Href } from 'expo-router';

import { Button } from '@/auth/ui/kit';
import { useDb } from '@/data/DbProvider';
import { useLive } from '@/data/live';
import { useAppConfig } from '@/features/appConfig/appConfig';
import { UndoToast, useUndoToast } from '@/features/today/UndoToast';
import { useTheme } from '@/theme/ThemeProvider';
import { radii } from '@/theme/tokens';
import { body, caption, fonts, label } from '@/theme/type';
import { Icon } from '@/ui/Icon';
import { ScreenHeader } from '@/ui/ScreenHeader';

import { foodNumbers, nutrientsText } from './draft';
import { deleteFood, filterFoods, foodsList, foodUsesText, MAX_MY_FOODS, usePendingFoodDelete } from './logic';
import { ScanBarcodeButton } from './barcode/ScanBarcodeButton';
import { errorKind } from '@/features/meal/logSafe';

/** Route `/foods`: My foods, most used first, with search (my-foods.md §2). */
export function FoodsScreen() {
  const { t } = useTheme();
  const db = useDb();
  const router = useRouter();
  const enabled = useAppConfig((s) => s.myFoods);
  const foods = useLive(() => foodsList(db), [db], ['my_foods']);
  const [query, setQuery] = useState('');
  // A Delete from a food's edit screen: hide the row, "Food deleted · Undo", tombstone when the toast goes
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
    showToast('Food deleted', unhide, () => {
      deleteFood(db, id)
        .catch((e: unknown) => {
          console.warn('foods: could not delete', errorKind(e));
          unhide();
        });
    });
  };
  const removeRef = useRef(remove);
  useEffect(() => {
    removeRef.current = remove;
  });
  const pending = usePendingFoodDelete((s) => s.clientId);
  useEffect(() => {
    if (!pending) return;
    const id = usePendingFoodDelete.getState().take();
    if (id) removeRef.current(id);
  }, [pending]);

  if (!enabled) {
    return (
      <View testID="foods" style={{ flex: 1, backgroundColor: t.bg }}>
        <ScreenHeader title="My foods" back />
        <Text style={[body, { color: t.muted, padding: 20 }]}>My foods isn&apos;t on this server yet.</Text>
      </View>
    );
  }

  const live = foods.filter((f) => !hidden.has(f.clientId));
  const shown = filterFoods(live, query);
  const full = live.length >= MAX_MY_FOODS;

  return (
    <View testID="foods" style={{ flex: 1, backgroundColor: t.bg }}>
      <ScreenHeader title="My foods" back />
      <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={styles.content}>
        <Button
          title="Add a food"
          disabled={full}
          onPress={() => router.push('/foods/new' as Href)}
        />
        <ScanBarcodeButton />
        {full ? (
          <Text style={[caption, { color: t.muted }]}>{`My foods holds up to ${MAX_MY_FOODS}. Delete one you no longer use to add another.`}</Text>
        ) : null}

        {live.length > 0 ? (
          <View style={[styles.search, { backgroundColor: t.surface2, borderColor: t.inputBorder }]}>
            <Icon name="search" size={20} color={t.muted} />
            <TextInput
              accessibilityLabel="Search my foods"
              value={query}
              onChangeText={setQuery}
              placeholder="Search"
              placeholderTextColor={t.muted}
              autoCorrect={false}
              style={[body, styles.searchInput, { color: t.text }]}
            />
            {query ? (
              <Pressable accessibilityRole="button" accessibilityLabel="Clear search" onPress={() => setQuery('')} style={styles.clear}>
                <Icon name="close" size={20} color={t.muted} />
              </Pressable>
            ) : null}
          </View>
        ) : null}

        <View style={[styles.card, { backgroundColor: t.surface }]}>
          {live.length === 0 ? (
            <Text style={[label, { color: t.muted }]}>
              Nothing here yet. Add the foods you buy often, from their label or with your own numbers, to put them in a meal in a few taps.
            </Text>
          ) : shown.length === 0 ? (
            <Text accessibilityLiveRegion="polite" style={[label, { color: t.muted }]}>{`No food matches "${query.trim()}".`}</Text>
          ) : null}
          {shown.map((f) => {
            const numbers = foodNumbers(f);
            const extra = nutrientsText(f.nutrients);
            const title = f.brand ? `${f.name} · ${f.brand}` : f.name;
            return (
              <Pressable
                key={f.clientId}
                accessibilityRole="button"
                accessibilityLabel={`${title}, ${numbers}, ${foodUsesText(f.useCount)}`}
                accessibilityHint="Opens it to change or delete it"
                onPress={() => router.push(`/foods/${f.clientId}` as Href)}
                style={styles.row}
              >
                <Text numberOfLines={2} style={[styles.name, { color: t.text }]}>
                  {title}
                </Text>
                <Text style={[caption, { color: t.muted }]}>{numbers}</Text>
                {extra ? <Text style={[caption, { color: t.muted }]}>{extra}</Text> : null}
                <Text style={[caption, { color: t.muted }]}>{foodUsesText(f.useCount)}</Text>
              </Pressable>
            );
          })}
        </View>
      </ScrollView>
      <UndoToast toast={toast} onUndo={undo} />
    </View>
  );
}

const styles = StyleSheet.create({
  content: { padding: 16, gap: 12, paddingBottom: 96 },
  card: { borderRadius: radii.lg, padding: 16, gap: 4 },
  search: { flexDirection: 'row', alignItems: 'center', gap: 8, borderRadius: radii.md, borderWidth: 1, paddingLeft: 12, minHeight: 48 },
  searchInput: { flex: 1, minHeight: 48, paddingVertical: 0 },
  clear: { width: 48, minHeight: 48, alignItems: 'center', justifyContent: 'center' },
  row: { minHeight: 64, paddingVertical: 8, gap: 2, justifyContent: 'center' },
  name: { fontFamily: fonts.body600, fontSize: 15, lineHeight: 20 },
});
