import { useEffect, useState } from 'react';
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { useRouter, type Href } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { Button } from '@/auth/ui/kit';
import { useDb } from '@/data/DbProvider';
import { useLive } from '@/data/live';
import type { LabelPhotoSource } from '@/features/meal/labelPhoto';
import { useLabelPhotoRead } from '@/features/meal/useLabelPhotoRead';
import { useNetwork } from '@/state/network';
import { useTheme } from '@/theme/ThemeProvider';
import { radii } from '@/theme/tokens';
import { body, caption, fonts, label, sectionLabel } from '@/theme/type';
import { Icon } from '@/ui/Icon';
import { ScreenHeader } from '@/ui/ScreenHeader';
import { useKeyboardAwareScroll } from '@/ui/useKeyboardAwareScroll';

import {
  blankFood,
  draftFromFood,
  draftFromRead,
  gramsInput,
  kcalInput,
  MAX_BRAND,
  MAX_FOOD_NAME,
  MAX_SERVING_SIZE,
  NUTRIENT_FIELDS,
  nutrientInput,
  parseFood,
  type FoodDraft,
  type FoodSource,
} from './draft';
import { addFood, foodById, MAX_MY_FOODS, TooManyFoods, updateFood, usePendingFoodDelete } from './logic';
import type { MyFoodRow } from './schema';
import { ScanBarcodeButton } from './barcode/ScanBarcodeButton';
import type { CheckField } from './barcode/packagePhoto';
import { clearFoodPrefill, peekFoodPrefill, peekFoodPrefillCheck } from './prefill';
import { errorKind } from '@/features/meal/logSafe';

/** Routes `/foods/new` and `/foods/[clientId]`: one food of the user's own (my-foods.md §2). */
export function FoodEditScreen({ clientId }: { clientId: string | null }) {
  const { t } = useTheme();
  const db = useDb();
  const food = useLive(() => (clientId ? foodById(db, clientId) : undefined), [db, clientId], ['my_foods']);
  if (clientId && !food) {
    return (
      <View style={{ flex: 1, backgroundColor: t.bg }}>
        <ScreenHeader title="Food" eyebrow="My foods" back />
        <Text style={[body, { color: t.muted, padding: 20 }]}>This food was deleted.</Text>
      </View>
    );
  }
  return <Editor key={food?.clientId ?? 'new'} food={food ?? null} />;
}

const NUMBER_CELL_SCALE = 1.3;

function Editor({ food }: { food: MyFoodRow | null }) {
  const { t } = useTheme();
  const db = useDb();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { scrollRef, onScroll, padding: keyboardPadding } = useKeyboardAwareScroll();
  // A new food may start from another screen's values (the barcode result's "Add the rest?")
  const [draft, setDraft] = useState<FoodDraft>(() => (food ? draftFromFood(food) : { ...blankFood('label'), ...(peekFoodPrefill() ?? {}) }));
  // Package photos (package-photos.md §2): the fields the read wasn't sure of, marked until edited
  const [checks, setChecks] = useState<ReadonlySet<CheckField>>(() => new Set(food ? [] : peekFoodPrefillCheck().check));
  const [readNote] = useState<string | null>(() => (food ? null : peekFoodPrefillCheck().note));
  useEffect(() => {
    if (!food) clearFoodPrefill();
  }, [food]);
  const [error, setError] = useState<{ field: string; message: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const offline = useNetwork((s) => s.online === false);
  // Read the label from a photo (#277): it fills the form, and Save is still the user's
  const photo = useLabelPhotoRead();
  const readLabel = (source: LabelPhotoSource) => {
    setError(null);
    void photo.take(
      source,
      (read) => setDraft((d) => draftFromRead(d, read)),
      (read) =>
        read.low
          ? `Hard to read · check these against the label (per ${read.servingSize})`
          : `Read from the photo, per ${read.servingSize} · check them, then save`,
    );
  };
  const leave = () => (router.canGoBack() ? router.back() : router.replace('/foods' as Href));
  const change = (patch: Partial<FoodDraft>, edited?: CheckField) => {
    setError(null);
    setDraft((d) => ({ ...d, ...patch }));
    if (edited && checks.has(edited)) setChecks((c) => new Set([...c].filter((x) => x !== edited)));
  };
  const setSource = (source: FoodSource) => change({ source });

  const save = async () => {
    const parsed = parseFood(draft);
    if (!parsed.ok) {
      setError({ field: parsed.field, message: parsed.message });
      return;
    }
    setBusy(true);
    try {
      if (food) await updateFood(db, food, parsed.food);
      // A scanned food keeps its barcode (foods-barcode.md §4): only as a label food, as the server requires
      // (package photos send no dataSource, package-photos.md §3)
      else
        await addFood(
          db,
          draft.barcode && parsed.food.source === 'label'
            ? { ...parsed.food, barcode: draft.barcode, ...(draft.dataSource ? { dataSource: draft.dataSource } : {}) }
            : parsed.food,
        );
      leave();
    } catch (e) {
      if (e instanceof TooManyFoods) {
        setError({ field: 'name', message: `My foods holds up to ${MAX_MY_FOODS}. Delete one you no longer use first.` });
      } else {
        console.warn('foods: could not save', errorKind(e));
        setError({ field: 'name', message: "Couldn't save that. Try again." });
      }
    } finally {
      setBusy(false);
    }
  };
  // Deferred, with Undo, on My foods (as a usual's Delete is)
  const remove = () => {
    if (!food) return;
    usePendingFoodDelete.getState().request(food.clientId);
    leave();
  };

  const fieldError = (f: string) => (error?.field === f ? error.message : null);

  return (
    <View testID="food-edit" style={{ flex: 1, backgroundColor: t.bg }}>
      <ScreenHeader title={food ? food.name : 'Add a food'} eyebrow="My foods" back />
      <ScrollView
        ref={scrollRef}
        keyboardShouldPersistTaps="handled"
        onScroll={onScroll}
        scrollEventThrottle={32}
        contentContainerStyle={[styles.content, keyboardPadding(24)]}
      >
        {checks.size > 0 || readNote ? (
          <View testID="food-package-note" accessibilityLiveRegion="polite" style={[styles.card, { backgroundColor: t.surface }]}>
            <Text style={[body, { color: t.text }]}>Read from your photos. Check the marked fields against the pack, then add the food.</Text>
            {readNote ? <Text style={[caption, { color: t.muted }]}>{readNote}</Text> : null}
          </View>
        ) : null}
        <View style={[styles.card, { backgroundColor: t.surface }]}>
          <TextField label="Name" value={draft.name} maxLength={MAX_FOOD_NAME} error={fieldError('name')} check={checks.has('name')} onChange={(name) => change({ name }, 'name')} />
          <TextField label="Brand, optional" value={draft.brand} maxLength={MAX_BRAND} error={fieldError('brand')} check={checks.has('brand')} onChange={(brand) => change({ brand }, 'brand')} />
        </View>

        <View style={[styles.card, { backgroundColor: t.surface }]}>
          <Text accessibilityRole="header" style={[sectionLabel, { color: t.muted }]}>
            Numbers from
          </Text>
          <View accessibilityRole="radiogroup" style={styles.choices}>
            <Choice title="The label" selected={draft.source === 'label'} onPress={() => setSource('label')} />
            <Choice title="My own numbers" selected={draft.source === 'manual'} onPress={() => setSource('manual')} />
          </View>
          <Text style={[caption, { color: t.muted }]}>
            {draft.source === 'label'
              ? 'Per serving, as the package prints them.'
              : 'Calories and protein only. Label nutrients come from a label.'}
          </Text>
          {draft.source === 'label' ? (
            <>
              <View style={styles.photoActions}>
                <PhotoAction icon="photo_camera" title="Photograph the label" disabled={photo.busy || offline} onPress={() => readLabel('camera')} />
                <PhotoAction icon="photo_library" title="Choose a photo" disabled={photo.busy || offline} onPress={() => readLabel('library')} />
              </View>
              {/* A new food only: a scanned one opens its own result screen (#384 P9) */}
              {food == null ? <ScanBarcodeButton /> : null}
              {photo.busy ? (
                <View testID="food-reading" style={styles.reading}>
                  <ActivityIndicator color={t.accent} />
                  <Text style={[body, { color: t.text }]}>Reading the label…</Text>
                </View>
              ) : null}
              {offline && !photo.busy ? (
                <Text style={[caption, { color: t.muted }]}>Reading a photo needs a connection. You can still type the numbers.</Text>
              ) : null}
              {photo.note ? (
                <Text testID="food-photo-note" accessibilityLiveRegion="polite" style={[caption, { color: t.text }]}>
                  {photo.note}
                </Text>
              ) : null}
            </>
          ) : null}
          <TextField
            label="Serving"
            placeholder={'Like "1 bar (40 g)"'}
            value={draft.servingSize}
            maxLength={MAX_SERVING_SIZE}
            error={fieldError('servingSize')}
            check={checks.has('servingSize')}
            onChange={(servingSize) => change({ servingSize }, 'servingSize')}
          />
          <NumberRow label="Calories per serving" unit="kcal" value={draft.kcal} integer error={fieldError('kcal')} check={checks.has('kcal')} onChange={(v) => change({ kcal: kcalInput(v) }, 'kcal')} />
          <NumberRow label="Protein per serving" unit="g" value={draft.protein} error={fieldError('protein')} check={checks.has('protein')} onChange={(v) => change({ protein: gramsInput(v) }, 'protein')} />
        </View>

        {draft.source === 'label' ? (
          <View style={[styles.card, { backgroundColor: t.surface }]}>
            <Text accessibilityRole="header" style={[sectionLabel, { color: t.muted }]}>
              Label nutrients, optional
            </Text>
            <Text style={[caption, { color: t.muted }]}>Only what the label prints. Leave the rest empty.</Text>
            {NUTRIENT_FIELDS.map(({ key, label: name, unit }) => (
              <NumberRow
                key={key}
                label={name}
                unit={unit}
                value={draft.nutrients[key]}
                integer={unit === 'mg'}
                error={fieldError(key)}
                check={checks.has(key)}
                onChange={(v) => change({ nutrients: { ...draft.nutrients, [key]: nutrientInput(key, v) } }, key)}
              />
            ))}
          </View>
        ) : null}

      </ScrollView>

      {/* Above the button, always in sight: the field it names may be scrolled away (cover screen) */}
      {error ? (
        <View accessibilityLiveRegion="polite" style={[styles.message, { borderTopColor: t.border }]}>
          <Icon name="error" size={18} color={t.text} />
          <Text testID="food-error" style={[body, { color: t.text, flex: 1 }]}>
            {error.message}
          </Text>
        </View>
      ) : null}
      <View style={[styles.footer, { borderTopColor: t.border, paddingBottom: 12 + insets.bottom }]}>
        {food ? (
          <Pressable accessibilityRole="button" accessibilityLabel="Delete food" onPress={remove} style={styles.delete}>
            <Icon name="delete" size={20} color={t.muted} />
            <Text style={[label, { color: t.muted, fontFamily: fonts.body600 }]}>Delete</Text>
          </Pressable>
        ) : null}
        <View style={{ flex: 1 }}>
          <Button title={food ? 'Save' : 'Add food'} busy={busy} onPress={() => void save()} />
        </View>
      </View>
    </View>
  );
}

function PhotoAction({ icon, title, disabled, onPress }: { icon: string; title: string; disabled: boolean; onPress: () => void }) {
  const { t } = useTheme();
  const color = disabled ? t.muted : t.accent;
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={title} accessibilityState={{ disabled }} disabled={disabled} onPress={onPress} style={styles.photoAction}>
      <Icon name={icon} size={20} color={color} />
      <Text style={[label, { color, fontFamily: fonts.body600 }]}>{title}</Text>
    </Pressable>
  );
}

function Choice({ title, selected, onPress }: { title: string; selected: boolean; onPress: () => void }) {
  const { t } = useTheme();
  return (
    <Pressable
      accessibilityRole="radio"
      accessibilityState={{ checked: selected }}
      accessibilityLabel={title}
      onPress={onPress}
      style={[styles.choice, { borderColor: selected ? t.accent : t.border, backgroundColor: selected ? t.surfaceHi : 'transparent' }]}
    >
      <Icon name={selected ? 'radio_button_checked' : 'radio_button_unchecked'} size={20} color={selected ? t.accent : t.muted} />
      <Text style={[body, { color: t.text, flexShrink: 1 }]}>{title}</Text>
    </Pressable>
  );
}

function TextField({
  label: name,
  value,
  onChange,
  maxLength,
  placeholder,
  error,
  check = false,
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  maxLength: number;
  placeholder?: string;
  error: string | null;
  /** Package photos: the read wasn't sure of this one (package-photos.md §2). */
  check?: boolean;
}) {
  const { t } = useTheme();
  return (
    <View style={{ gap: 4 }}>
      <Text style={[label, { color: t.muted }]}>{name}</Text>
      <TextInput
        accessibilityLabel={name}
        // Its problem, read with the field by TalkBack
        accessibilityHint={error ?? (check ? CHECK_THIS : undefined)}
        value={value}
        onChangeText={onChange}
        maxLength={maxLength}
        placeholder={placeholder}
        placeholderTextColor={t.muted}
        style={[styles.textInput, { color: t.text, borderColor: error || check ? t.text : t.inputBorder, backgroundColor: t.surface2 }]}
      />
      {check ? <CheckMark /> : null}
    </View>
  );
}

const CHECK_THIS = 'Check this against the pack';

/** The mark under a field a package read wasn't sure of: an icon and words, never colour alone. */
function CheckMark() {
  const { t } = useTheme();
  return (
    <View testID="food-check" style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
      <Icon name="help" size={16} color={t.text} />
      <Text style={[caption, { color: t.text, flexShrink: 1 }]}>{CHECK_THIS}</Text>
    </View>
  );
}

function NumberRow({
  label: name,
  unit,
  value,
  onChange,
  integer,
  error,
  check = false,
}: {
  label: string;
  unit: string;
  value: string;
  onChange: (v: string) => void;
  integer?: boolean;
  error: string | null;
  check?: boolean;
}) {
  const { t } = useTheme();
  const row = (
    <View style={styles.numberRow}>
      <Text style={[body, { color: t.text, flex: 1 }]}>{name}</Text>
      <TextInput
        accessibilityLabel={`${name}, ${unit}`}
        accessibilityHint={error ?? (check ? CHECK_THIS : undefined)}
        value={value}
        onChangeText={onChange}
        keyboardType={integer ? 'number-pad' : 'decimal-pad'}
        inputMode={integer ? 'numeric' : 'decimal'}
        placeholder="—"
        placeholderTextColor={t.muted}
        selectTextOnFocus
        maxFontSizeMultiplier={NUMBER_CELL_SCALE}
        style={[styles.cell, { color: t.text, borderColor: error || check ? t.text : t.inputBorder, backgroundColor: t.surface2 }]}
      />
      {/* Its own width, one line: a fixed width broke "kcal" in two at 200% (cover screen) */}
      <Text numberOfLines={1} maxFontSizeMultiplier={NUMBER_CELL_SCALE} style={[caption, styles.unit, { color: t.muted }]}>
        {unit}
      </Text>
    </View>
  );
  return check ? (
    <View style={{ gap: 4 }}>
      {row}
      <CheckMark />
    </View>
  ) : (
    row
  );
}

const styles = StyleSheet.create({
  content: { padding: 16, gap: 12 },
  card: { borderRadius: radii.lg, padding: 16, gap: 10 },
  choices: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  // The meal's label sheet's spacing: both fit one row on the cover (360 dp)
  photoActions: { flexDirection: 'row', flexWrap: 'wrap', gap: 10 },
  photoAction: { flexDirection: 'row', alignItems: 'center', gap: 6, minHeight: 48 },
  reading: { flexDirection: 'row', alignItems: 'center', gap: 10, minHeight: 48 },
  choice: { flexDirection: 'row', alignItems: 'center', gap: 8, minHeight: 48, paddingHorizontal: 12, borderRadius: radii.md, borderWidth: 1 },
  textInput: { ...body, minHeight: 48, borderRadius: radii.sm, borderWidth: 1, paddingHorizontal: 12 },
  numberRow: { flexDirection: 'row', alignItems: 'center', gap: 8, minHeight: 48 },
  cell: {
    width: 80,
    minHeight: 48,
    borderRadius: radii.sm,
    borderWidth: 1,
    paddingHorizontal: 8,
    textAlign: 'right',
    fontFamily: fonts.numeral700,
    fontSize: 15,
    fontVariant: ['tabular-nums'],
  },
  unit: { minWidth: 28, flexShrink: 0 },
  message: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 16, paddingTop: 12, borderTopWidth: StyleSheet.hairlineWidth },
  footer: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 16, paddingTop: 12, borderTopWidth: StyleSheet.hairlineWidth },
  delete: { flexDirection: 'row', alignItems: 'center', gap: 6, minHeight: 48, minWidth: 48, paddingHorizontal: 8 },
});
