/**
 * New recipe / Edit recipe (docs/contracts/user-recipes.md): routes `/recipe/new` and
 * `/recipe/edit/[clientId]`. Saved through the outbox, so it works offline; calories and protein left
 * blank are estimated by the server when the recipe syncs (§3).
 */
import { and, eq, isNull } from 'drizzle-orm';
import { useEffect, useState } from 'react';
import { AccessibilityInfo, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { useRouter, type Href } from 'expo-router';

import { Button } from '@/auth/ui/kit';
import { useDb } from '@/data/DbProvider';
import { useLive } from '@/data/live';
import { useTheme } from '@/theme/ThemeProvider';
import { radii } from '@/theme/tokens';
import { body, caption, fonts, label, sectionLabel } from '@/theme/type';
import { useBackCloses } from '@/ui/AdaptiveSheet';
import { Icon } from '@/ui/Icon';
import { ConfirmSheet } from '@/ui/ConfirmSheet';
import { ScreenHeader } from '@/ui/ScreenHeader';
import { useKeyboardAwareScroll } from '@/ui/useKeyboardAwareScroll';

import { IMPORT_COPY } from '../import/copy';
import { useRecipeImportOn } from '../import/use';
import { clearRecipePrefill, peekRecipePrefill } from '../import/prefill';
import { FORM_TAG_CHIPS, type RecipeTag } from '../logic';
import { MAX_USER_RECIPES, USER_RECIPE_LIMITS as C } from '@nokaru/shared';
import { createMyRecipe, LOCAL_PREFIX, TooManyRecipesError, updateMyRecipe } from './data';
import { editPatch, EMPTY_FIELDS, fieldsOf, recipeDraft, type FieldKey, type RecipeFields } from './form';
import { userRecipes, type UserRecipeRow } from './schema';

export function RecipeFormScreen({ clientId }: { clientId: string | null }) {
  const db = useDb();
  const { t } = useTheme();
  const row = useLive(
    () => (clientId ? (db.select().from(userRecipes).where(and(eq(userRecipes.clientId, clientId), isNull(userRecipes.deletedAt))).get() ?? null) : null),
    [db, clientId],
    ['user_recipes'],
  );
  if (clientId && !row) {
    return (
      <View testID="recipe-form" style={{ flex: 1, backgroundColor: t.bg }}>
        <ScreenHeader title="Edit recipe" back />
        <Text style={[body, { color: t.muted, padding: 20 }]}>{"This recipe isn't on this phone."}</Text>
      </View>
    );
  }
  return <Form key={row?.clientId ?? 'new'} row={row} />;
}

function Form({ row }: { row: UserRecipeRow | null }) {
  const db = useDb();
  const { t } = useTheme();
  const router = useRouter();
  const { scrollRef, onScroll, padding: keyboardPadding } = useKeyboardAwareScroll();
  // A new recipe may start from an import (recipe import design): taken once, cleared once mounted
  const [f, setF] = useState<RecipeFields>(() => (row ? fieldsOf(row) : (peekRecipePrefill()?.fields ?? EMPTY_FIELDS)));
  const [banner] = useState<string | null>(() => (row ? null : (peekRecipePrefill()?.banner ?? null)));
  useEffect(() => {
    if (!row) clearRecipePrefill();
  }, [row]);
  const importOn = useRecipeImportOn();
  const [errors, setErrors] = useState<Partial<Record<FieldKey, string>>>({});
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const set = <K extends keyof RecipeFields>(k: K, v: RecipeFields[K]) => setF((cur) => ({ ...cur, [k]: v }));

  // An imported recipe is filled in for you: Back asks before throwing it away (the owner's UX fixes).
  // The banner is there exactly when the form started from an import.
  const fromImport = banner != null;
  const leave = () => (router.canGoBack() ? router.back() : router.replace('/'));
  // In the app's own sheet, not the stock Android dialog (UX review 1.7)
  const [asking, setAsking] = useState(false);
  const askDiscard = () => setAsking(true);
  // Android Back too; not while saving (saving leaves by itself). While asking, Back closes the sheet.
  useBackCloses(fromImport && !busy && !asking, askDiscard);

  const save = async () => {
    const r = recipeDraft(f);
    if ('errors' in r) {
      setErrors(r.errors);
      AccessibilityInfo.announceForAccessibility(Object.values(r.errors)[0] ?? 'Check the recipe.');
      return;
    }
    setErrors({});
    setBusy(true);
    try {
      let clientId = row?.clientId;
      if (row) await updateMyRecipe(db, row.clientId, editPatch(r.draft, row));
      else clientId = await createMyRecipe(db, r.draft);
      AccessibilityInfo.announceForAccessibility(row ? 'Recipe saved' : 'Recipe added');
      const id = row?.documentId ?? `${LOCAL_PREFIX}${clientId}`;
      if (row && router.canGoBack()) router.back();
      else router.replace(`/recipe/${id}` as Href);
    } catch (e) {
      setBusy(false);
      setError(e instanceof TooManyRecipesError ? `You have ${MAX_USER_RECIPES} recipes, the most there's room for. Delete one to add another.` : "Couldn't save that. Try again.");
    }
  };

  const toggleTag = (tag: RecipeTag) => set('tags', f.tags.includes(tag) ? f.tags.filter((x) => x !== tag) : [...f.tags, tag]);

  return (
    <View testID="recipe-form" style={{ flex: 1, backgroundColor: t.bg }}>
      <ScreenHeader title={row ? 'Edit recipe' : 'New recipe'} back onBack={fromImport ? askDiscard : undefined} />
      <ScrollView ref={scrollRef} onScroll={onScroll} scrollEventThrottle={32} keyboardShouldPersistTaps="handled" contentContainerStyle={[styles.content, keyboardPadding(32)]}>
        {banner ? (
          <View testID="recipe-import-banner" accessibilityLiveRegion="polite" style={[styles.banner, { backgroundColor: t.surface2 }]}>
            <Icon name="info" size={20} color={t.muted} />
            <Text style={[body, { color: t.text, flex: 1 }]}>{banner}</Text>
          </View>
        ) : null}
        <Field label="Name" error={errors.title}>
          <Input testID="recipe-title" value={f.title} onChangeText={(v) => set('title', v)} maxLength={C.title} accessibilityLabel="Name" />
        </Field>
        <Field label="About it (optional)">
          <Input testID="recipe-summary" value={f.summary} onChangeText={(v) => set('summary', v)} maxLength={C.summary} multiline accessibilityLabel="About it, optional" />
        </Field>
        <View style={styles.row2}>
          <Field label="Servings it makes" error={errors.servings} flex>
            <Input testID="recipe-servings-made" value={f.servings} onChangeText={(v) => set('servings', v)} keyboardType="decimal-pad" accessibilityLabel="Servings it makes" />
          </Field>
          <Field label="Prep minutes" error={errors.prepMinutes} flex>
            <Input testID="recipe-prep" value={f.prepMinutes} onChangeText={(v) => set('prepMinutes', v)} keyboardType="number-pad" accessibilityLabel="Prep minutes" />
          </Field>
        </View>

        <Text accessibilityRole="header" style={[sectionLabel, { color: t.muted }]}>
          Ingredients
        </Text>
        {errors.ingredients ? <Text style={[caption, { color: t.text }]}>{errors.ingredients}</Text> : null}
        {f.ingredients.map((ing, i) => (
          <View key={i} style={styles.ingredient}>
            <Input
              testID={`recipe-qty-${i}`}
              value={ing.qty}
              onChangeText={(v) => set('ingredients', f.ingredients.map((x, n) => (n === i ? { ...x, qty: v } : x)))}
              maxLength={C.ingredientQty}
              placeholder="Amount"
              accessibilityLabel={`Ingredient ${i + 1} amount`}
              style={{ width: 110 }}
            />
            <Input
              testID={`recipe-ing-${i}`}
              value={ing.name}
              onChangeText={(v) => set('ingredients', f.ingredients.map((x, n) => (n === i ? { ...x, name: v } : x)))}
              maxLength={C.ingredientName}
              placeholder="Ingredient"
              accessibilityLabel={`Ingredient ${i + 1}`}
              style={{ flex: 1 }}
            />
            <RemoveButton label={`Remove ingredient ${i + 1}`} disabled={f.ingredients.length === 1} onPress={() => set('ingredients', f.ingredients.filter((_, n) => n !== i))} />
          </View>
        ))}
        {f.ingredients.length < C.ingredients ? (
          <Button variant="plain" icon="add" title="Add an ingredient" onPress={() => set('ingredients', [...f.ingredients, { qty: '', name: '' }])} />
        ) : null}

        <Text accessibilityRole="header" style={[sectionLabel, { color: t.muted }]}>
          Steps (optional)
        </Text>
        {errors.steps ? <Text style={[caption, { color: t.text }]}>{errors.steps}</Text> : null}
        {f.steps.map((step, i) => (
          <View key={i} style={styles.ingredient}>
            <Text style={[label, { color: t.accent, fontFamily: fonts.body600, width: 20 }]}>{i + 1}</Text>
            <Input
              testID={`recipe-step-${i}`}
              value={step}
              onChangeText={(v) => set('steps', f.steps.map((x, n) => (n === i ? v : x)))}
              maxLength={C.step}
              multiline
              accessibilityLabel={`Step ${i + 1}`}
              style={{ flex: 1 }}
            />
            <RemoveButton label={`Remove step ${i + 1}`} disabled={f.steps.length === 1} onPress={() => set('steps', f.steps.filter((_, n) => n !== i))} />
          </View>
        ))}
        {f.steps.length < C.steps ? <Button variant="plain" icon="add" title="Add a step" onPress={() => set('steps', [...f.steps, ''])} /> : null}

        <Text accessibilityRole="header" style={[sectionLabel, { color: t.muted }]}>
          Tags
        </Text>
        <View style={styles.chips}>
          {FORM_TAG_CHIPS.map((c) => {
            const on = f.tags.includes(c.tag);
            return (
              <Pressable
                key={c.tag}
                accessibilityRole="checkbox"
                accessibilityState={{ checked: on }}
                accessibilityLabel={c.label}
                onPress={() => toggleTag(c.tag)}
                style={[styles.chip, { backgroundColor: on ? t.accent : t.surface2 }]}
              >
                {on ? <Icon name="check" size={16} color={t.onAccent} /> : null}
                <Text style={[label, { fontFamily: fonts.body600, color: on ? t.onAccent : t.text }]}>{c.label}</Text>
              </Pressable>
            );
          })}
        </View>

        <Text accessibilityRole="header" style={[sectionLabel, { color: t.muted }]}>
          A serving
        </Text>
        <Text style={[caption, { color: t.muted }]}>Leave both blank and Nokaru estimates them from the ingredients.</Text>
        <View style={styles.row2}>
          <Field label="Calories" error={errors.calories} flex>
            <Input testID="recipe-kcal" value={f.calories} onChangeText={(v) => set('calories', v)} keyboardType="number-pad" accessibilityLabel="Calories a serving" />
          </Field>
          <Field label="Protein (g)" error={errors.protein} flex>
            <Input testID="recipe-protein" value={f.protein} onChangeText={(v) => set('protein', v)} keyboardType="decimal-pad" accessibilityLabel="Protein a serving, in grams" />
          </Field>
        </View>

        {importOn || f.source !== '' ? (
          <Field label={IMPORT_COPY.sourceLabel}>
            <Input testID="recipe-source" value={f.source} onChangeText={(v) => set('source', v)} maxLength={C.source} accessibilityLabel={IMPORT_COPY.sourceA11y} />
          </Field>
        ) : null}

        {error ? (
          <Text accessibilityLiveRegion="polite" style={[caption, { color: t.text }]}>
            {error}
          </Text>
        ) : null}
        <Button title={row ? 'Save recipe' : 'Add recipe'} busy={busy} onPress={() => void save()} />
      </ScrollView>
      <ConfirmSheet
        open={asking}
        title={IMPORT_COPY.discardTitle}
        message={IMPORT_COPY.discardBody}
        confirm={IMPORT_COPY.discardYes}
        cancel={IMPORT_COPY.discardNo}
        onConfirm={() => {
          setAsking(false);
          leave();
        }}
        onCancel={() => setAsking(false)}
        testID="recipe-discard"
      />
    </View>
  );
}

function Field({ label: text, error, flex, children }: { label: string; error?: string; flex?: boolean; children: React.ReactNode }) {
  const { t } = useTheme();
  return (
    <View style={[{ gap: 4 }, flex ? { flex: 1 } : null]}>
      <Text style={[label, { color: t.muted }]}>{text}</Text>
      {children}
      {error ? (
        <Text accessibilityLiveRegion="polite" style={[caption, { color: t.text }]}>
          {error}
        </Text>
      ) : null}
    </View>
  );
}

function Input({ style, ...props }: React.ComponentProps<typeof TextInput>) {
  const { t } = useTheme();
  return <TextInput placeholderTextColor={t.muted} {...props} style={[styles.input, { color: t.text, borderColor: t.border, backgroundColor: t.surface }, style]} />;
}

function RemoveButton({ label: text, disabled, onPress }: { label: string; disabled: boolean; onPress: () => void }) {
  const { t } = useTheme();
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={text} accessibilityState={{ disabled }} disabled={disabled} onPress={onPress} style={styles.remove}>
      <Icon name="close" color={disabled ? t.border : t.muted} />
    </Pressable>
  );
}

const styles = StyleSheet.create({
  content: { padding: 16, gap: 10 },
  banner: { flexDirection: 'row', alignItems: 'flex-start', gap: 8, padding: 12, borderRadius: radii.md },
  row2: { flexDirection: 'row', gap: 12, flexWrap: 'wrap' },
  input: { minHeight: 48, borderWidth: 1, borderRadius: radii.md, paddingHorizontal: 12, paddingVertical: 10, ...body },
  ingredient: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  chip: { flexDirection: 'row', alignItems: 'center', gap: 4, minHeight: 48, paddingHorizontal: 14, borderRadius: radii.full },
  remove: { width: 48, height: 48, alignItems: 'center', justifyContent: 'center' },
});
