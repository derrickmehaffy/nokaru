import { useEffect, useRef, useState, type ComponentRef } from 'react';
import { AccessibilityInfo, Pressable, ScrollView, StyleSheet, Text, useWindowDimensions, View } from 'react-native';
import { useRouter, type Href } from 'expo-router';
import { defaultSlot, type Recipe } from '@nokaru/shared';

import { Button } from '@/auth/ui/kit';
import { now } from '@/data/clock';
import { useDb } from '@/data/DbProvider';
import { useLive } from '@/data/live';
import type { Slot } from '@/data/schema';
import { deleteMeal, groupThousands, SLOT_LABEL, SLOTS } from '@/features/today/logic';
import { UndoToast, useUndoToast } from '@/features/today/UndoToast';
import { deviceTimeZone } from '@/setup/profile';
import { useProfile } from '@/state/profile';
import { useTheme } from '@/theme/ThemeProvider';
import { radii } from '@/theme/tokens';
import { body, caption, fonts, label, sectionLabel } from '@/theme/type';
import { AdaptiveSheet } from '@/ui/AdaptiveSheet';
import { Icon } from '@/ui/Icon';
import { WIDE_MIN_DP } from '@/ui/layout';
import { ScreenHeader } from '@/ui/ScreenHeader';

import { fitOf, fitText, madeThis, MAX_RECIPE_SERVINGS, RECIPE_SERVING_STEP, recipeAt, servingsText, TAG_LABEL } from './logic';
import { hideRecipe, toggleFavorite, useFavoriteIds } from './prefs';
import { CLAUDE_COPY, LOG_COPY } from './copy';
import { LogBar, SheetConfirm } from './LogBar';
import { useLeftToday } from './RecipesScreen';
import { deleteMyRecipe, isMine, reestimateMyRecipe, reestimateState } from './mine/data';
import { useMyRecipe } from './mine/use';
import { refreshRecipes, useRecipes } from './store';
import { COOK_FOR, cookFactor, type CookFor, cookingForLine, ingredientsHeader, scaleQty } from './scale';
import { errorKind } from '@/features/meal/logSafe';

/** Route `/recipe/[documentId]` (REC-01, REC-02): one recipe, and "I made this". */
export function RecipeDetailScreen({ documentId }: { documentId: string }) {
  const { t } = useTheme();
  const fromLibrary = useRecipes((s) => s.recipes.find((r) => r.documentId === documentId));
  // One of your own (user-recipes.md): a documentId, or `local:<clientId>` before it syncs
  const mine = useMyRecipe(documentId);
  const recipe = fromLibrary ?? mine ?? undefined;
  const loading = useRecipes((s) => s.loading);
  useEffect(() => {
    if (!recipe) void refreshRecipes();
  }, [recipe]);
  if (!recipe) {
    return (
      <View testID="recipe-detail" style={{ flex: 1, backgroundColor: t.bg }}>
        <ScreenHeader title="Recipe" back />
        <Text style={[body, { color: t.muted, padding: 20 }]}>{loading ? 'Loading…' : "This recipe isn't available."}</Text>
      </View>
    );
  }
  return <Detail key={recipe.documentId} recipe={recipe} />;
}

function Detail({ recipe }: { recipe: Recipe }) {
  const { t } = useTheme();
  const db = useDb();
  const router = useRouter();
  const tz = useProfile((s) => s.profile?.timezone) ?? deviceTimeZone();
  const left = useLeftToday();
  const [servings, setServings] = useState(1);
  // "Cooking for": opens on 1 every time; never stored or synced, and logging stays per person
  const [cookFor, setCookFor] = useState<CookFor>(1);
  const factor = cookFactor(cookFor, servings, recipe.servings);
  // The meal for the time of day, like every other way to log; changeable below before saving.
  const [slot, setSlot] = useState<Slot>(() => defaultSlot(new Date(now()), tz));
  const [busy, setBusy] = useState(false);
  // Logging is two deliberate taps: the bar opens this sheet, and "I made this" in it logs
  const [logOpen, setLogOpen] = useState(false);
  const openRef = useRef<ComponentRef<typeof View>>(null);
  const { toast, show: showToast, undo } = useUndoToast();
  const [error, setError] = useState<string | null>(null);
  const favorite = useFavoriteIds().includes(recipe.documentId);
  const own = isMine(recipe) ? recipe.mine : null;
  // Your recipe before it syncs can't be a favorite or logged yet; without numbers it can't be logged (§4, §5)
  const canStar = !own || own.synced;
  const canLog = !own || (own.synced && own.numbers);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const reestimate = useLive(() => (own ? reestimateState(db, own.clientId) : 'none'), [db, own?.clientId], ['outbox']);
  const at = recipeAt(recipe, servings);
  const fit = left ? fitOf(recipe, left, servings) : null;
  // The inner screen (UX fixes, item 3): ingredients beside the steps, so both stay in view while
  // cooking. Only with room for both: steps to show, and the width still wide at this text size,
  // so large text keeps the one column (and the cover always does).
  const { width, fontScale } = useWindowDimensions();
  const sideBySide = recipe.steps.length > 0 && width / Math.max(fontScale, 1) >= WIDE_MIN_DP;

  const made = async () => {
    setBusy(true);
    setError(null);
    const t0 = now();
    try {
      const id = await madeThis(db, recipe, servings, { slot, tz, at: t0 });
      // Stay on the recipe with Undo (QA 2's UX audit): a mistaken log is one tap to take back
      setLogOpen(false);
      setServings(1);
      showToast(LOG_COPY.added(SLOT_LABEL[slot]), () => {
        deleteMeal(db, id).catch((e: unknown) => console.warn('recipes: undo failed', errorKind(e)));
      });
      AccessibilityInfo.announceForAccessibility(`Added ${recipe.title} to ${SLOT_LABEL[slot]}`);
    } catch (e) {
      console.warn('recipes: could not log it', errorKind(e));
      setError("Couldn't log that. Try again.");
    }
    setBusy(false);
  };

  const remove = async () => {
    if (!isMine(recipe)) return;
    try {
      await deleteMyRecipe(db, recipe);
      AccessibilityInfo.announceForAccessibility(`${recipe.title} deleted`);
      if (router.canGoBack()) router.back();
      else router.replace('/recipes');
    } catch (e) {
      console.warn('recipes: could not delete', errorKind(e));
      setError("Couldn't delete that. Try again.");
    }
  };
  const estimateAgain = async () => {
    if (!own) return;
    try {
      await reestimateMyRecipe(db, own.clientId);
      AccessibilityInfo.announceForAccessibility('Estimating again. The numbers show when it is done.');
    } catch {
      setError("Couldn't ask for an estimate. Try again.");
    }
  };

  const star = () => {
    if (!canStar) return;
    if (!toggleFavorite(recipe.documentId)) {
      setError("Couldn't save that. Try again.");
      return;
    }
    AccessibilityInfo.announceForAccessibility(favorite ? 'Removed from favorites' : 'Added to favorites. It shows on Today.');
  };
  const hide = () => {
    if (!hideRecipe(recipe.documentId)) {
      setError("Couldn't save that. Try again.");
      return;
    }
    AccessibilityInfo.announceForAccessibility(`${recipe.title} hidden. Bring it back in Settings.`);
    if (router.canGoBack()) router.back();
    else router.replace('/recipes');
  };

  return (
    <View testID="recipe-detail" style={{ flex: 1, backgroundColor: t.bg }}>
      <ScreenHeader
        title={recipe.title}
        eyebrow={own ? 'Your recipe' : 'Recipe'}
        back
        right={
          <Pressable
            accessibilityRole="switch"
            accessibilityLabel="Favorite"
            accessibilityState={{ checked: favorite, disabled: !canStar }}
            disabled={!canStar}
            onPress={star}
            // Disabled looks it: your recipe can be a favorite once it has synced (QA 2)
            style={[styles.headerBtn, !canStar && styles.disabled]}
          >
            <Icon name="star" filled={favorite} color={favorite ? t.accent : t.muted} />
          </Pressable>
        }
      />
      <ScrollView contentContainerStyle={styles.content}>
        {recipe.tags.length > 0 ? (
          <View style={styles.tags}>
            {recipe.tags.map((tag) => (
              <View key={tag} style={[styles.tag, { backgroundColor: t.surface2 }]}>
                <Text style={[caption, { color: t.text }]}>{TAG_LABEL[tag]}</Text>
              </View>
            ))}
          </View>
        ) : null}
        {own?.byClaude ? (
          <View testID="recipe-added-by" style={[styles.byClaude, { backgroundColor: t.surface2 }]}>
            <Icon name="auto_awesome" size={16} color={t.accent} />
            <Text style={[caption, { color: t.text }]}>{CLAUDE_COPY.addedBy}</Text>
          </View>
        ) : null}
        {recipe.summary ? <Text style={[body, { color: t.text }]}>{recipe.summary}</Text> : null}
        {own?.source ? (
          <Text testID="recipe-source-line" style={[caption, { color: t.muted }]}>
            {own.source}
          </Text>
        ) : null}

        {own && !own.numbers ? (
          <View testID="recipe-no-numbers" style={[styles.card, { backgroundColor: t.surface }]}>
            <Text style={[body, { color: t.text }]}>
              {!own.synced
                ? 'Calories come when your phone is online.'
                : own.estimate?.status === 'failed'
                  ? "Couldn't estimate the calories. Add them yourself, or try again."
                  : 'No calories yet.'}
            </Text>
            <Button variant="secondary" icon="edit" title="Add calories" onPress={() => router.push(`/recipe/edit/${own.clientId}` as Href)} />
            {own.synced && reestimate === 'none' ? <Button variant="plain" icon="refresh" title="Estimate again" onPress={() => void estimateAgain()} /> : null}
            {reestimate !== 'none' ? (
              <Text testID="recipe-reestimate" accessibilityLiveRegion="polite" style={[caption, { color: t.muted }]}>
                {reestimate === 'waiting' ? 'Estimating again…' : "Couldn't estimate right now (today's limit may be used up). It tries again later."}
              </Text>
            ) : null}
          </View>
        ) : (
          <View
            accessible
            accessibilityLabel={`A serving: ${recipe.caloriesPerServing} kcal, ${recipe.proteinPerServing} g protein, ${recipe.prepMinutes} minutes`}
            style={[styles.stats, { backgroundColor: t.surface }]}
          >
            <Stat value={groupThousands(recipe.caloriesPerServing)} unit="kcal" />
            <Stat value={String(Math.round(recipe.proteinPerServing))} unit="g protein" color={t.protein} />
            <Stat value={String(recipe.prepMinutes)} unit="min prep" />
          </View>
        )}

        <View accessibilityRole="radiogroup" accessibilityLabel="Cooking for" testID="recipe-cook-for" style={styles.cookFor}>
          <Text style={[body, { color: t.text, flexShrink: 1 }]}>Cooking for</Text>
          <View style={styles.cookForOptions}>
            {COOK_FOR.map((n) => {
              const on = n === cookFor;
              return (
                <Pressable
                  key={n}
                  testID={`recipe-cook-for-${n}`}
                  accessibilityRole="radio"
                  accessibilityLabel={n === 1 ? '1 person' : `${n} people`}
                  accessibilityState={{ checked: on }}
                  onPress={() => setCookFor(n)}
                  style={[styles.cookForOption, { backgroundColor: on ? t.accent : t.surface2 }]}
                >
                  {/* Selected shows a tick as well as the colour */}
                  {on ? <Icon name="check" size={18} color={t.onAccent} /> : null}
                  <Text style={[label, { fontFamily: fonts.body600, color: on ? t.onAccent : t.text }]}>{n}</Text>
                </Pressable>
              );
            })}
          </View>
        </View>

        <View testID="recipe-columns" style={sideBySide ? styles.columns : styles.stack}>
          <View testID="recipe-ingredients" style={[styles.card, sideBySide && styles.ingredientsCol, { backgroundColor: t.surface }]}>
            <Text accessibilityRole="header" style={[sectionLabel, { color: t.muted }]}>
              {ingredientsHeader(cookFor, servings, recipe.servings)}
            </Text>
            {recipe.ingredients.map((i, n) => (
              <View key={n} style={styles.ingredient}>
                <Text style={[body, styles.qty, { color: t.muted }]}>{scaleQty(i.qty, factor)}</Text>
                <Text style={[body, { color: t.text, flex: 1 }]}>{i.name}</Text>
              </View>
            ))}
          </View>

          {/* Steps are optional on your own recipes: no empty card (QA 2) */}
          {recipe.steps.length > 0 ? (
            <View testID="recipe-steps" style={[styles.card, sideBySide && styles.stepsCol, { backgroundColor: t.surface }]}>
              <Text accessibilityRole="header" style={[sectionLabel, { color: t.muted }]}>
                Steps
              </Text>
              {recipe.steps.map((step, n) => (
                <View key={n} style={styles.step}>
                  <Text style={[label, styles.stepN, { color: t.accent, fontFamily: fonts.body600 }]}>{n + 1}</Text>
                  <Text style={[body, { color: t.text, flex: 1 }]}>{step}</Text>
                </View>
              ))}
            </View>
          ) : null}
        </View>

        {own ? (
          <View style={{ gap: 8 }}>
            <Button variant="secondary" icon="edit" title="Edit recipe" onPress={() => router.push(`/recipe/edit/${own.clientId}` as Href)} />
            {confirmDelete ? (
              <View testID="recipe-delete-confirm" style={[styles.card, { backgroundColor: t.surface }]}>
                <Text accessibilityLiveRegion="polite" style={[body, { color: t.text }]}>
                  Delete this recipe? Meals you logged from it stay.
                </Text>
                <Button title="Delete recipe" onPress={() => void remove()} />
                <Button variant="plain" title="Keep it" onPress={() => setConfirmDelete(false)} />
              </View>
            ) : (
              <Button variant="plain" icon="delete" title="Delete recipe" onPress={() => setConfirmDelete(true)} />
            )}
          </View>
        ) : (
          <Pressable accessibilityRole="button" accessibilityLabel="Not for me. Hide this recipe" onPress={hide} style={styles.hide}>
            <Icon name="visibility_off" size={20} color={t.muted} />
            <Text style={[body, { color: t.muted, flexShrink: 1 }]}>Not for me. Hide this recipe</Text>
          </Pressable>
        )}
      </ScrollView>

      {canLog ? (
        <LogBar
          testID="recipe-log-bar"
          action={
            <View ref={openRef} collapsable={false}>
              <Button
                title={LOG_COPY.open}
                accessibilityLabel={LOG_COPY.openLabel}
                onPress={() => {
                  setError(null);
                  setLogOpen(true);
                }}
              />
            </View>
          }
          summary={`${LOG_COPY.servings(servingsText(servings), servings === 1)} · ${groupThousands(at.calories)} kcal · ${at.proteinG} g`}
          notice={
            // Favorite, hide and delete errors show here; a log error shows in the sheet
            error && !logOpen ? (
              <Text accessibilityLiveRegion="polite" style={[caption, { color: t.text }]}>
                {error}
              </Text>
            ) : null
          }
        />
      ) : (
        <LogBar
          testID="recipe-cant-log"
          action={null}
          summary={own && !own.synced ? 'Saving your recipe… You can log it once it has synced.' : 'Add calories to log this recipe.'}
          notice={
            error ? (
              <Text accessibilityLiveRegion="polite" style={[caption, { color: t.text }]}>
                {error}
              </Text>
            ) : null
          }
        />
      )}
      <UndoToast toast={toast} onUndo={undo} />
      <AdaptiveSheet
        open={logOpen}
        onClose={() => setLogOpen(false)}
        cover="bottom"
        inner="side"
        title={LOG_COPY.sheetTitle(recipe.title)}
        testID="recipe-log-sheet"
        returnFocusRef={openRef}
      >
        <View style={styles.sheet}>
          <View accessibilityRole="radiogroup" accessibilityLabel="Meal" style={styles.slots}>
            {SLOTS.map((s) => {
              const on = s === slot;
              return (
                <Pressable
                  key={s}
                  accessibilityRole="radio"
                  accessibilityLabel={SLOT_LABEL[s]}
                  accessibilityState={{ checked: on }}
                  onPress={() => setSlot(s)}
                  style={[styles.slot, { backgroundColor: on ? t.accent : t.surface2 }]}
                >
                  <Text
                    numberOfLines={1}
                    adjustsFontSizeToFit
                    maxFontSizeMultiplier={1.3}
                    style={[label, { fontFamily: fonts.body600, color: on ? t.onAccent : t.text }]}
                  >
                    {SLOT_LABEL[s]}
                  </Text>
                </Pressable>
              );
            })}
          </View>
          <View style={styles.stepperRow}>
            <Text style={[body, { color: t.text, flex: 1 }]}>Servings eaten</Text>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Fewer servings"
              disabled={servings <= RECIPE_SERVING_STEP}
              onPress={() => setServings((s) => Math.max(RECIPE_SERVING_STEP, s - RECIPE_SERVING_STEP))}
              style={styles.stepper}
            >
              <Icon name="remove" color={servings <= RECIPE_SERVING_STEP ? t.muted : t.accent} />
            </Pressable>
            <Text testID="recipe-servings" accessibilityLabel={`${servingsText(servings)} servings`} style={[styles.count, { color: t.text }]}>
              {servingsText(servings)}
            </Text>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="More servings"
              disabled={servings >= MAX_RECIPE_SERVINGS}
              onPress={() => setServings((s) => Math.min(MAX_RECIPE_SERVINGS, s + RECIPE_SERVING_STEP))}
              style={styles.stepper}
            >
              <Icon name="add" color={servings >= MAX_RECIPE_SERVINGS ? t.muted : t.accent} />
            </Pressable>
          </View>
          <Text testID="recipe-total" accessibilityLiveRegion="polite" style={[body, { color: t.text, fontFamily: fonts.body600 }]}>
            {`= ${groupThousands(at.calories)} kcal · ${at.proteinG} g protein${fit ? ` · ${fitText(fit)}` : ''}`}
          </Text>
          {cookFor !== 1 ? (
            <Text testID="recipe-cooking-for-line" style={[caption, { color: t.muted }]}>
              {cookingForLine(cookFor, servings)}
            </Text>
          ) : null}
          {error ? (
            <Text accessibilityLiveRegion="polite" style={[caption, { color: t.text }]}>
              {error}
            </Text>
          ) : null}
          <SheetConfirm>
            <Button title={LOG_COPY.made} busy={busy} onPress={() => void made()} />
          </SheetConfirm>
        </View>
      </AdaptiveSheet>
    </View>
  );
}

function Stat({ value, unit, color }: { value: string; unit: string; color?: string }) {
  const { t } = useTheme();
  return (
    <View style={styles.stat}>
      <Text maxFontSizeMultiplier={1.3} numberOfLines={1} adjustsFontSizeToFit style={[styles.statValue, { color: color ?? t.text }]}>
        {value}
      </Text>
      <Text maxFontSizeMultiplier={1.3} style={[caption, { color: t.muted, textAlign: 'center' }]}>
        {unit}
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  content: { padding: 16, gap: 12, paddingBottom: 24 },
  tags: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  tag: { borderRadius: radii.full, paddingHorizontal: 10, paddingVertical: 4 },
  byClaude: { flexDirection: 'row', alignItems: 'center', gap: 6, alignSelf: 'flex-start', borderRadius: radii.full, paddingHorizontal: 10, paddingVertical: 4 },
  stats: { flexDirection: 'row', borderRadius: radii.lg, padding: 12 },
  stat: { flex: 1, alignItems: 'center', gap: 2 },
  statValue: { fontFamily: fonts.numeral700, fontSize: 24, lineHeight: 30, fontVariant: ['tabular-nums'] },
  card: { borderRadius: radii.lg, padding: 16, gap: 8 },
  stack: { gap: 12 },
  cookFor: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', columnGap: 12, rowGap: 4 },
  cookForOptions: { flexDirection: 'row', gap: 4 },
  cookForOption: { flexDirection: 'row', gap: 4, minWidth: 64, minHeight: 48, borderRadius: radii.full, paddingHorizontal: 14, alignItems: 'center', justifyContent: 'center' },
  // Top-aligned, so a short list doesn't stretch to the steps' height
  columns: { flexDirection: 'row', gap: 12, alignItems: 'flex-start' },
  ingredientsCol: { flex: 2 },
  stepsCol: { flex: 3 },
  ingredient: { flexDirection: 'row', gap: 12, alignItems: 'flex-start' },
  qty: { width: 88 },
  step: { flexDirection: 'row', gap: 12, alignItems: 'flex-start' },
  stepN: { width: 20 },
  sheet: { gap: 8 },
  headerBtn: { width: 48, height: 48, alignItems: 'center', justifyContent: 'center' },
  disabled: { opacity: 0.4 },
  hide: { flexDirection: 'row', alignItems: 'center', gap: 8, minHeight: 48, alignSelf: 'center', paddingHorizontal: 8 },
  slots: { flexDirection: 'row', gap: 4 },
  slot: { flex: 1, minHeight: 48, borderRadius: radii.full, paddingHorizontal: 6, alignItems: 'center', justifyContent: 'center' },
  stepperRow: { flexDirection: 'row', alignItems: 'center', gap: 4, minHeight: 48 },
  stepper: { width: 48, minHeight: 48, alignItems: 'center', justifyContent: 'center' },
  count: { width: 48, textAlign: 'center', fontFamily: fonts.numeral700, fontSize: 18, fontVariant: ['tabular-nums'] },
});
