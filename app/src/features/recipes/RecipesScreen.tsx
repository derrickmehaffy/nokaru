import { useEffect, useState } from 'react';
import { FlatList, Pressable, StyleSheet, Text, View } from 'react-native';
import { useRouter, type Href } from 'expo-router';
import type { Recipe } from '@nokaru/shared';

import { Button } from '@/auth/ui/kit';
import { useDb } from '@/data/DbProvider';
import { useLive } from '@/data/live';
import { mealsForDay } from '@/data/queries';
import { dailyTargets, groupThousands, totals } from '@/features/today/logic';
import { useLocalDate } from '@/features/today/useTodayData';
import { UsualsScreen } from '@/features/usuals/UsualsScreen';
import { deviceTimeZone } from '@/setup/profile';
import { useProfile } from '@/state/profile';
import { useTheme } from '@/theme/ThemeProvider';
import { radii } from '@/theme/tokens';
import { body, caption, fonts, label } from '@/theme/type';
import { Icon } from '@/ui/Icon';
import { ScreenHeader } from '@/ui/ScreenHeader';

import { fitOf, fitText, shownRecipes, TAG_CHIPS, type Left, type RecipeTag } from './logic';
import { isMine } from './mine/data';
import { IMPORT_COPY } from './import/copy';
import { useRecipeImportOn, useRecipeImportPhotoOn } from './import/use';
import { useMyRecipes, useMyRecipesOn } from './mine/use';
import { useFavoriteIds, useHiddenIds } from './prefs';
import { refreshRecipes, useRecipes } from './store';
import { FILL_COPY } from './fill/copy';

/** What is left today: the day's targets less what is logged. Null without a profile basis. */
export function useLeftToday(): Left | null {
  const db = useDb();
  const profile = useProfile((s) => s.profile);
  const tz = profile?.timezone ?? deviceTimeZone();
  const localDate = useLocalDate(tz);
  const meals = useLive(() => mealsForDay(db, localDate), [db, localDate], ['meal_entries']);
  const targets = profile ? dailyTargets(profile, localDate) : null;
  if (!targets) return null;
  const sum = totals(meals);
  return { calories: Math.round(targets.calories - sum.calories), proteinG: Math.round((targets.proteinG - sum.proteinG) * 10) / 10 };
}

type Segment = 'recipes' | 'usuals';

/** The Recipes tab (REC-01): the recipe library, and My usuals beside it. */
export function RecipesScreen() {
  const { t } = useTheme();
  const [segment, setSegment] = useState<Segment>('recipes');
  return (
    <View testID="recipes" style={{ flex: 1, backgroundColor: t.bg }}>
      <ScreenHeader title={segment === 'recipes' ? 'Recipes' : 'My usuals'} />
      <View accessibilityRole="tablist" style={[styles.segments, { backgroundColor: t.surface2 }]}>
        {(['recipes', 'usuals'] as const).map((s) => {
          const on = segment === s;
          return (
            <Pressable
              key={s}
              accessibilityRole="tab"
              accessibilityState={{ selected: on }}
              accessibilityLabel={s === 'recipes' ? 'Recipes' : 'My usuals'}
              onPress={() => setSegment(s)}
              style={[styles.segment, on ? { backgroundColor: t.accent } : null]}
            >
              <Text style={[label, { fontFamily: fonts.body600, color: on ? t.onAccent : t.text }]}>{s === 'recipes' ? 'Recipes' : 'My usuals'}</Text>
            </Pressable>
          );
        })}
      </View>
      {segment === 'recipes' ? <RecipeLibrary /> : <UsualsScreen embedded />}
    </View>
  );
}

function RecipeLibrary() {
  const { t } = useTheme();
  const router = useRouter();
  const { recipes: library, loading, paging, incomplete, failed, fetchedAt } = useRecipes();
  // Your own recipes beside the library (user-recipes.md), when the server has them
  const mine = useMyRecipes();
  const mineOn = useMyRecipesOn();
  const importOn = useRecipeImportOn();
  const importPhotoOn = useRecipeImportPhotoOn();
  const recipes = mine.length > 0 ? [...library, ...mine] : library;
  const left = useLeftToday();
  const favorites = useFavoriteIds();
  const hidden = useHiddenIds();
  const [tags, setTags] = useState<ReadonlySet<RecipeTag>>(new Set());
  const [fitsToday, setFitsToday] = useState(false);
  useEffect(() => {
    void refreshRecipes();
  }, []);

  const toggleTag = (tag: RecipeTag) =>
    setTags((cur) => {
      const next = new Set(cur);
      if (next.has(tag)) next.delete(tag);
      else next.add(tag);
      return next;
    });
  // "Not for me" recipes are left out (Settings brings them back)
  const visible = hidden.length > 0 ? recipes.filter((r) => !hidden.includes(r.documentId)) : recipes;
  // A recipe of yours without numbers yet neither fits nor is over (§4): out of Fits today
  const shown = shownRecipes(fitsToday ? visible.filter((r) => !isMine(r) || r.mine.numbers) : visible, { tags, fitsToday, left });

  const header = (
    <View style={styles.header}>
      {mineOn ? <Button variant="secondary" icon="add" title="New recipe" onPress={() => router.push('/recipe/new' as Href)} /> : null}
      {mineOn && importOn ? <Button variant="secondary" icon={importPhotoOn ? 'photo_camera' : 'link'} title={IMPORT_COPY.entry} onPress={() => router.push('/recipe/import' as Href)} /> : null}
      {left ? (
        <Text testID="recipes-left" style={[caption, { color: t.muted }]}>
          {left.calories > 0
            ? `${groupThousands(left.calories)} kcal and ${Math.max(0, Math.round(left.proteinG))} g protein left today`
            : `Today's calories are used up${left.proteinG > 0 ? ` · ${Math.round(left.proteinG)} g protein left` : ''}`}
        </Text>
      ) : null}
      {/* Pick foods, and Nokaru sizes them to what's left (protein first): only with calories left */}
      {left && left.calories > 0 ? (
        <Button variant="secondary" title={FILL_COPY.entry} onPress={() => router.push('/fill' as Href)} />
      ) : null}

      <View style={styles.chips}>
        {left ? <Chip label="Fits today" on={fitsToday} onPress={() => setFitsToday((v) => !v)} /> : null}
        {TAG_CHIPS.map((c) => (
          <Chip key={c.tag} label={c.label} on={tags.has(c.tag)} onPress={() => toggleTag(c.tag)} />
        ))}
      </View>

      {visible.length > 0 ? (
        // The card's top: the list's rows follow inside the same card
        <View style={[styles.cardTop, { backgroundColor: t.surface }]}>
          {failed && fetchedAt ? <Text style={[caption, { color: t.muted }]}>Offline · showing the recipes saved on this phone</Text> : null}
          {incomplete && !loading ? (
            // A first run that lost the connection partway: say the list is partial and offer the rest
            <View testID="recipes-incomplete" style={{ gap: 8 }}>
              <Text accessibilityLiveRegion="polite" style={[caption, { color: t.muted }]}>
                Only some recipes loaded. The rest need a connection.
              </Text>
              <Button variant="secondary" title="Load the rest" onPress={() => void refreshRecipes({ force: true })} />
            </View>
          ) : null}
          {shown.length === 0 ? (
            <Text accessibilityLiveRegion="polite" style={[body, { color: t.muted }]}>
              {fitsToday ? 'Nothing here fits what is left today. Turn off "Fits today" to see them all.' : 'No recipe has all of these tags.'}
            </Text>
          ) : null}
        </View>
      ) : null}
    </View>
  );

  const empty = (
    <View style={[styles.card, { backgroundColor: t.surface }]}>
      {loading ? (
        <Text style={[body, { color: t.muted }]}>Loading recipes…</Text>
      ) : (
        <>
          <Text style={[body, { color: t.text }]}>
            {failed && recipes.length === 0
              ? "Couldn't load the recipes. They need a connection the first time."
              : recipes.length > 0
                ? 'Every recipe is hidden. Bring them back in Settings.'
                : 'No recipes yet.'}
          </Text>
          {recipes.length === 0 ? <Button variant="secondary" title="Try again" onPress={() => void refreshRecipes({ force: true })} /> : null}
        </>
      )}
    </View>
  );

  return (
    // Windowed: rows render as the list scrolls, so a library of hundreds stays light
    <FlatList
      testID="recipes-list"
      data={visible.length > 0 ? shown : []}
      keyExtractor={(r) => r.documentId}
      renderItem={({ item }) => <RecipeRow recipe={item} left={left} favorite={favorites.includes(item.documentId)} />}
      ListHeaderComponent={header}
      ListEmptyComponent={visible.length === 0 ? empty : undefined}
      ListFooterComponent={
        visible.length > 0 ? (
          // The card's bottom; while a first read is still fetching pages, a line keeps its place
          <View style={[styles.cardBottom, { backgroundColor: t.surface }]}>
            {paging ? (
              <Text testID="recipes-paging" accessibilityLiveRegion="polite" style={[caption, { color: t.muted }]}>
                Loading more recipes…
              </Text>
            ) : null}
          </View>
        ) : undefined
      }
      contentContainerStyle={styles.content}
      initialNumToRender={12}
      windowSize={7}
    />
  );
}

function RecipeRow({ recipe: r, left, favorite: fav }: { recipe: Recipe; left: Left | null; favorite: boolean }) {
  const { t } = useTheme();
  const router = useRouter();
  const own = isMine(r) ? r.mine : null;
  const known = !own || own.numbers;
  const fit = left && known ? fitText(fitOf(r, left)) : null;
  const numbers = known
    ? `${r.prepMinutes} min · ${groupThousands(r.caloriesPerServing)} kcal · ${Math.round(r.proteinPerServing)} g protein`
    : `${r.prepMinutes} min · ${own?.synced ? 'Add calories' : 'Calories when online'}`;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${r.title}${own ? ', your recipe' : ''}${fav ? ', favorite' : ''}, ${numbers}${known ? ' a serving' : ''}${fit ? `, ${fit}` : ''}`}
      onPress={() => router.push(`/recipe/${r.documentId}` as Href)}
      style={[styles.row, { backgroundColor: t.surface }]}
    >
      <View style={{ flex: 1, gap: 2 }}>
        <Text numberOfLines={2} style={[styles.title, { color: t.text }]}>
          {r.title}
        </Text>
        {own ? <Text style={[caption, { color: t.accent }]}>Your recipe</Text> : null}
        <Text style={[caption, { color: t.muted }]}>{numbers}</Text>
        {fit ? <Text style={[caption, { color: t.text }]}>{fit}</Text> : null}
      </View>
      {fav ? <Icon name="star" filled size={20} color={t.accent} /> : null}
      <Icon name="chevron_right" color={t.muted} />
    </Pressable>
  );
}

function Chip({ label: text, on, onPress }: { label: string; on: boolean; onPress: () => void }) {
  const { t } = useTheme();
  return (
    <Pressable
      accessibilityRole="checkbox"
      accessibilityState={{ checked: on }}
      accessibilityLabel={text}
      onPress={onPress}
      style={[styles.chip, { backgroundColor: on ? t.accent : t.surface2 }]}
    >
      {on ? <Icon name="check" size={16} color={t.onAccent} /> : null}
      <Text style={[label, { fontFamily: fonts.body600, color: on ? t.onAccent : t.text }]}>{text}</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  segments: { flexDirection: 'row', marginHorizontal: 16, marginBottom: 4, borderRadius: radii.md, padding: 4, gap: 4 },
  segment: { flex: 1, minHeight: 48, borderRadius: radii.sm, alignItems: 'center', justifyContent: 'center' },
  content: { padding: 16, paddingBottom: 32 },
  header: { gap: 12 },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  chip: { flexDirection: 'row', alignItems: 'center', gap: 4, minHeight: 48, paddingHorizontal: 14, borderRadius: radii.full },
  card: { borderRadius: radii.lg, padding: 16, gap: 4, marginTop: 12 },
  cardTop: { marginTop: 0, borderTopLeftRadius: radii.lg, borderTopRightRadius: radii.lg, paddingHorizontal: 16, paddingTop: 16, gap: 4 },
  cardBottom: { borderBottomLeftRadius: radii.lg, borderBottomRightRadius: radii.lg, paddingHorizontal: 16, paddingBottom: 16, minHeight: 16 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 8, minHeight: 72, paddingVertical: 8, paddingHorizontal: 16 },
  title: { fontFamily: fonts.body600, fontSize: 15, lineHeight: 20 },
});
