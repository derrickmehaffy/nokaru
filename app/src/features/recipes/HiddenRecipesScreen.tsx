import { useEffect } from 'react';
import { AccessibilityInfo, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';

import { useTheme } from '@/theme/ThemeProvider';
import { radii } from '@/theme/tokens';
import { body, caption, fonts, label } from '@/theme/type';
import { ScreenHeader } from '@/ui/ScreenHeader';

import { restoreRecipe, useHiddenIds } from './prefs';
import { refreshRecipes, useRecipes } from './store';

/** Settings › Hidden recipes (REC-04): the "Not for me" recipes, each with Restore. */
export function HiddenRecipesScreen() {
  const { t } = useTheme();
  const hidden = useHiddenIds();
  const recipes = useRecipes((s) => s.recipes);
  useEffect(() => {
    void refreshRecipes();
  }, []);
  const byId = new Map(recipes.map((r) => [r.documentId, r]));

  const restore = (id: string, title: string) => {
    if (restoreRecipe(id)) AccessibilityInfo.announceForAccessibility(`${title} is back in Recipes`);
  };

  return (
    <View testID="hidden-recipes" style={{ flex: 1, backgroundColor: t.bg }}>
      <ScreenHeader title="Hidden recipes" eyebrow="Settings" back />
      <ScrollView contentContainerStyle={styles.content}>
        <Text style={[caption, { color: t.muted, paddingHorizontal: 6 }]}>
          Recipes you marked &quot;Not for me&quot;. Restore one to see it in Recipes again.
        </Text>
        <View style={[styles.card, { backgroundColor: t.surface }]}>
          {hidden.length === 0 ? (
            <Text accessibilityLiveRegion="polite" style={[body, { color: t.muted }]}>
              Nothing hidden.
            </Text>
          ) : null}
          {hidden.map((id) => {
            // A recipe no longer in the library: still listed, so it can be cleared
            const title = byId.get(id)?.title ?? 'A recipe no longer in the library';
            return (
              <View key={id} style={styles.row}>
                <Text numberOfLines={2} style={[body, { color: t.text, flex: 1 }]}>
                  {title}
                </Text>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={`Restore ${title}`}
                  onPress={() => restore(id, title)}
                  style={[styles.restore, { backgroundColor: t.surface2 }]}
                >
                  <Text style={[label, { color: t.text, fontFamily: fonts.body600 }]}>Restore</Text>
                </Pressable>
              </View>
            );
          })}
        </View>
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  content: { padding: 16, gap: 12, paddingBottom: 32 },
  card: { borderRadius: radii.lg, padding: 16, gap: 4 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 8, minHeight: 56 },
  restore: { minHeight: 48, paddingHorizontal: 16, borderRadius: radii.full, alignItems: 'center', justifyContent: 'center' },
});
