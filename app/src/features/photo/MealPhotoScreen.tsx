import { useEffect, useRef, useState } from 'react';
import { AccessibilityInfo, ActivityIndicator, Image, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { useRouter, type Href } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { answerAmount, defaultSlot, localDateOf, type AmountSize, type MealItem } from '@nokaru/shared';

import { Button } from '@/auth/ui/kit';
import { now } from '@/data/clock';
import { useDb } from '@/data/DbProvider';
import type { Slot } from '@/data/schema';
import { gramsInput, kcalInput } from '@/features/meal/logic';
import { useAppConfig } from '@/features/appConfig/appConfig';
import { AmountQuestion } from '@/features/meal/AmountQuestion';
import { AMOUNT_COPY, MEMORY_COPY } from '@/features/meal/copy';
import { MemoryNote } from '@/features/meal/MemoryNote';
import type { PreviewMemory } from './previewMemory';
import { pickLabelPhoto, prepareLabelPhoto, type LabelPhotoSource } from '@/features/meal/labelPhoto';
import { groupThousands, SLOT_LABEL, SLOTS } from '@/features/today/logic';
import { deviceTimeZone } from '@/setup/profile';
import { useLogDraft } from '@/state/draft';
import { useNetwork } from '@/state/network';
import { useProfile } from '@/state/profile';
import { useTheme } from '@/theme/ThemeProvider';
import { radii } from '@/theme/tokens';
import { body, caption, fonts, label, sectionLabel } from '@/theme/type';
import { Icon } from '@/ui/Icon';
import { ScreenHeader } from '@/ui/ScreenHeader';
import { useKeyboardAwareScroll } from '@/ui/useKeyboardAwareScroll';

import { adjustmentText, MAX_PHOTO_NOTE, queueMealPhoto, readMealPhoto, sameNumbers, saveMealPhoto, type MealRead } from './mealPhoto';
import { MAX_PLACE, readReceiptPhoto, RECEIPT_COPY, receiptDescription, saveReceiptMeal, type PhotoKind } from './receipt';
import { errorKind } from '@/features/meal/logSafe';

interface RowDraft {
  name: string;
  portion: string;
  kcal: string;
  protein: string;
  /** The estimate guessed this row's amount (portion-questions.md): asked here, before Save. */
  guess?: boolean;
  /**
   * Food memory (food-memory.md §4): the preview's note, kept while the row is as the preview gave
   * it and echoed on save (proof included). Any change to the row drops it.
   */
  memory?: PreviewMemory;
}
/**
 * A food photo's review keeps the photo (it is saved with the meal as a thumbnail). A receipt's
 * keeps nothing of it: `jpeg` and `preview` are absent and `place` is the restaurant, if read.
 */
type Reviewed = { read: MealRead; jpeg: Uint8Array; preview: string; receipt?: undefined } | { read: MealRead; jpeg?: undefined; preview?: undefined; receipt: { place: string | null } };
type Stage =
  /**
   * `later`: a photo the preview couldn't reach the server for, kept to queue if the user wants.
   * `asFood`: a photo read as a receipt that wasn't one, kept (in memory) to read as food instead.
   */
  | { kind: 'start'; message: string | null; later?: Uint8Array; asFood?: Uint8Array }
  | { kind: 'reading' }
  | ({ kind: 'review' } & Reviewed)
  | ({ kind: 'saving' } & Reviewed);

const rowsOf = (items: (MealItem & { memory?: PreviewMemory })[]): RowDraft[] =>
  items.map((it) => ({
    name: it.name,
    portion: it.portion,
    kcal: String(it.calories),
    protein: String(Math.round(it.proteinG * 10) / 10),
    ...(it.amountGuess === true && !it.fixed ? { guess: true } : {}),
    ...(it.memory && !it.fixed ? { memory: it.memory } : {}),
  }));

/**
 * An answer to "About how much?" on a reviewed row, with the shared rule (§2). The row then saves
 * like any other: a create never carries the mark, and a row left unanswered counts as Medium.
 */
export function answerRow(r: RowDraft, size: AmountSize): RowDraft {
  const kcal = Number.parseInt(r.kcal, 10);
  const protein = Number.parseFloat(r.protein);
  const out = answerAmount({ name: r.name, portion: r.portion, calories: Number.isFinite(kcal) ? kcal : 0, proteinG: Number.isFinite(protein) ? protein : 0 }, size);
  if (size === 'medium') return { ...r, guess: false };
  // New numbers aren't the remembered ones: the note goes (food-memory.md §4)
  const { memory: _m, ...rest } = r;
  return { ...rest, portion: out.portion, kcal: String(out.calories), protein: String(out.proteinG), guess: false };
}

/**
 * "Use estimate" on a reviewed row (food-memory.md §4): the model's numbers from the note, and no
 * note. On a create there's no stored row, so nothing else is sent. The row is null-safe: one with no
 * note comes back unchanged.
 */
export function estimateRow(r: RowDraft): RowDraft {
  if (!r.memory) return r;
  const { memory, ...rest } = r;
  return { ...rest, kcal: String(memory.estimate.calories), protein: String(Math.round(memory.estimate.proteinG * 10) / 10) };
}

/** The reviewed rows as items, or the first problem. */
export function itemsOf(rows: RowDraft[]): { ok: true; items: (MealItem & { memory?: PreviewMemory })[] } | { ok: false; message: string } {
  const items: (MealItem & { memory?: PreviewMemory })[] = [];
  for (const [i, r] of rows.entries()) {
    const name = r.name.trim();
    if (!name) return { ok: false, message: `Name item ${i + 1}, or remove it.` };
    const kcal = Number.parseInt(r.kcal, 10);
    const protein = r.protein.trim() === '' ? 0 : Number.parseFloat(r.protein);
    if (!Number.isFinite(kcal)) return { ok: false, message: `Add the calories for ${name}.` };
    if (!Number.isFinite(protein)) return { ok: false, message: `Check the protein for ${name}.` };
    items.push({
      name: name.slice(0, 200),
      portion: r.portion.trim().slice(0, 200) || '1 serving',
      calories: Math.min(kcal, 5000),
      proteinG: Math.min(Math.round(protein * 10) / 10, 500),
      // The preview's note, only on a row still as the preview gave it (any change dropped it)
      ...(r.memory ? { memory: r.memory } : {}),
    });
  }
  if (items.length === 0) return { ok: false, message: 'Add at least one item, or type the meal instead.' };
  return { ok: true, items };
}

const base64Of = (bytes: Uint8Array) => {
  let bin = '';
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
  return btoa(bin);
};

/** Route `/photo`: a meal from a photo (camera contract). The estimate is reviewed before saving. */
export function MealPhotoScreen() {
  const { t } = useTheme();
  const db = useDb();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const tz = useProfile((s) => s.profile?.timezone) ?? deviceTimeZone();
  const offline = useNetwork((s) => s.online === false);
  const { scrollRef, onScroll, padding: keyboardPadding } = useKeyboardAwareScroll();
  const [stage, setStage] = useState<Stage>({ kind: 'start', message: null });
  const [note, setNote] = useState('');
  // Food | Receipt, offered only when the server reads receipts (app-config `receiptPhoto`)
  const receiptOn = useAppConfig((s) => s.receiptPhoto);
  // "About how much?" on guessed rows (portion-questions.md), only once the server announces it
  const amountOn = useAppConfig((s) => s.amountQuestions);
  const [choice, setChoice] = useState<PhotoKind>('food');
  const photoKind: PhotoKind = receiptOn ? choice : 'food';
  // The restaurant as read, editable in the review (it goes in the description)
  const [place, setPlace] = useState('');
  const [rows, setRows] = useState<RowDraft[]>([]);
  const [slot, setSlot] = useState<Slot>(() => useLogDraft.getState().slot ?? defaultSlot(new Date(now()), tz));
  const [error, setError] = useState<string | null>(null);
  const inFlight = useRef<AbortController | null>(null);
  useEffect(() => () => inFlight.current?.abort(), []);
  const leave = () => (router.canGoBack() ? router.back() : router.replace('/'));

  const say = (message: string, later?: Uint8Array) => {
    setStage({ kind: 'start', message, later });
    AccessibilityInfo.announceForAccessibility(message);
  };

  // Offline: saved now with its photo, estimated by the server when it syncs (camera contract)
  const queueLater = async (jpeg: Uint8Array) => {
    const at = new Date(now());
    try {
      await queueMealPhoto(db, jpeg, { eatenAt: at.toISOString(), localDate: localDateOf(at, tz), slot, note });
      AccessibilityInfo.announceForAccessibility('Saved. It will be estimated when you are back online.');
      leave();
    } catch (e) {
      console.warn('meal photo: could not queue the photo', errorKind(e));
      say("Couldn't save that photo · try again or type the meal");
    }
  };

  const take = async (source: LabelPhotoSource) => {
    setError(null);
    const picked = await pickLabelPhoto(source);
    if (!picked.ok) {
      if (picked.reason === 'denied') say('Camera access is off · choose a photo instead');
      else if (picked.reason === 'failed') say("Couldn't open that · type the meal instead");
      return;
    }
    // A receipt is read online only: offline there'd be nothing to review, and its photo isn't kept
    if (photoKind === 'receipt' && offline) {
      say(RECEIPT_COPY.offline);
      return;
    }
    const controller = new AbortController();
    inFlight.current = controller;
    setStage({ kind: 'reading' });
    let jpeg: Uint8Array;
    try {
      jpeg = await prepareLabelPhoto(picked);
    } catch (e) {
      console.warn('meal photo: could not prepare the photo', errorKind(e));
      say("Couldn't use that photo · try another");
      return;
    }
    if (photoKind === 'receipt') {
      await readReceipt(jpeg, controller);
      return;
    }
    await readFood(jpeg, controller);
  };

  const readReceipt = async (jpeg: Uint8Array, controller: AbortController) => {
    const result = await readReceiptPhoto(jpeg, note, controller.signal);
    if (controller.signal.aborted || inFlight.current !== controller) return;
    inFlight.current = null;
    if (!result.ok) {
      // Not a receipt: offer to read the same photo as food. Nothing is queued for a receipt
      setStage({ kind: 'start', message: result.message, ...(result.notReceipt ? { asFood: jpeg } : {}) });
      AccessibilityInfo.announceForAccessibility(result.message);
      return;
    }
    setRows(rowsOf(result.read.items));
    setPlace(result.read.place ?? '');
    setStage({ kind: 'review', read: result.read, receipt: { place: result.read.place } });
    AccessibilityInfo.announceForAccessibility(RECEIPT_COPY.estimated(groupThousands(result.read.calories)));
  };

  const readFood = async (jpeg: Uint8Array, controller: AbortController) => {
    if (offline) {
      inFlight.current = null;
      await queueLater(jpeg);
      return;
    }
    const result = await readMealPhoto(jpeg, note, controller.signal);
    if (controller.signal.aborted || inFlight.current !== controller) return;
    inFlight.current = null;
    if (!result.ok) {
      // The server couldn't be reached: the photo can still be saved, to be estimated later
      say(result.message, result.offline ? jpeg : undefined);
      return;
    }
    setRows(rowsOf(result.read.items));
    setStage({ kind: 'review', read: result.read, jpeg, preview: `data:image/jpeg;base64,${base64Of(jpeg)}` });
    AccessibilityInfo.announceForAccessibility(`Estimated ${groupThousands(result.read.calories)} kcal. Check the items, then save.`);
  };
  const cancelRead = () => {
    inFlight.current?.abort();
    inFlight.current = null;
    setStage({ kind: 'start', message: null });
  };

  const save = async () => {
    if (stage.kind !== 'review') return;
    const parsed = itemsOf(rows);
    if (!parsed.ok) {
      setError(parsed.message);
      return;
    }
    setError(null);
    setStage({ ...stage, kind: 'saving' });
    const at = new Date(now());
    if (stage.receipt) {
      try {
        await saveReceiptMeal(db, { description: receiptDescription(place, parsed.items), items: parsed.items, slot, tz, at: at.getTime() });
        leave();
      } catch (e) {
        console.warn('receipt photo: could not save', errorKind(e));
        setStage({ ...stage, kind: 'review' });
        setError("Couldn't save that · try again");
      }
      return;
    }
    const description = (note.trim() || parsed.items.map((it) => it.name).join(', ')).slice(0, 500);
    const result = await saveMealPhoto(db, stage.jpeg, {
      eatenAt: at.toISOString(),
      localDate: localDateOf(at, tz),
      slot,
      description,
      items: parsed.items,
      // Kept only while the numbers are the preview's: an edited meal is a hand edit (no hint)
      adjustment: stage.read.adjustment && sameNumbers(stage.read, parsed.items) ? stage.read.adjustment : null,
    });
    if (result.ok) {
      leave();
      return;
    }
    setStage({ ...stage, kind: 'review' });
    setError(result.message);
  };

  // A hand change to a row settles its amount too: it stops asking
  const changeRow = (i: number, patch: Partial<RowDraft>) => {
    setError(null);
    // Any change makes the row the user's own: the memory note goes (food-memory.md §4)
    setRows((rs) =>
      rs.map((r, j) => {
        if (j !== i) return r;
        const { memory: _m, ...rest } = r;
        return { ...rest, ...patch, guess: false };
      }),
    );
  };
  const estimateAt = (i: number) => {
    const r = rows[i];
    if (!r?.memory) return;
    setError(null);
    setRows((rs) => rs.map((x, j) => (j === i ? estimateRow(x) : x)));
    AccessibilityInfo.announceForAccessibility(MEMORY_COPY.used(r.name.trim() || `Item ${i + 1}`));
  };
  const answerRowAt = (i: number, size: AmountSize) => {
    const r = rows[i];
    if (!r) return;
    setError(null);
    setRows((rs) => rs.map((x, j) => (j === i ? answerRow(x, size) : x)));
    AccessibilityInfo.announceForAccessibility(AMOUNT_COPY.answered(r.name.trim() || `Item ${i + 1}`, AMOUNT_COPY[size]));
  };
  const removeRow = (i: number) => setRows((rs) => rs.filter((_, j) => j !== i));
  const addRow = () => setRows((rs) => [...rs, { name: '', portion: '', kcal: '', protein: '' }]);

  const totals = rows.reduce(
    (a, r) => ({ kcal: a.kcal + (Number.parseInt(r.kcal, 10) || 0), protein: a.protein + (Number.parseFloat(r.protein) || 0) }),
    { kcal: 0, protein: 0 },
  );
  const reviewing = stage.kind === 'review' || stage.kind === 'saving';
  // The preview's own numbers still on screen: its range and "+20 %" describe them. Once a number is
  // edited (or a row added or removed) they don't, and the save stores no adjustment (QA 2 on #300)
  const asEstimated =
    reviewing &&
    rows.length === stage.read.items.length &&
    rows.every((r, i) => {
      const it = stage.read.items[i];
      return Number.parseInt(r.kcal, 10) === it.calories && Math.round((Number.parseFloat(r.protein) || 0) * 10) === Math.round(it.proteinG * 10);
    });

  return (
    <View testID="meal-photo" style={{ flex: 1, backgroundColor: t.bg }}>
      <ScreenHeader title={photoKind === 'receipt' ? RECEIPT_COPY.title : 'Meal from a photo'} back />
      <ScrollView
        ref={scrollRef}
        keyboardShouldPersistTaps="handled"
        onScroll={onScroll}
        scrollEventThrottle={32}
        contentContainerStyle={[styles.content, keyboardPadding(24)]}
      >
        {stage.kind === 'start' ? (
          <View style={[styles.card, { backgroundColor: t.surface }]}>
            {receiptOn ? (
              <View accessibilityRole="radiogroup" accessibilityLabel={RECEIPT_COPY.choiceLabel} style={styles.kinds}>
                {(['food', 'receipt'] as const).map((k) => {
                  const on = choice === k;
                  return (
                    <Pressable
                      key={k}
                      accessibilityRole="radio"
                      accessibilityLabel={k === 'food' ? RECEIPT_COPY.choiceFood : RECEIPT_COPY.choiceReceipt}
                      accessibilityState={{ checked: on }}
                      onPress={() => {
                        setChoice(k);
                        setStage({ kind: 'start', message: null });
                      }}
                      style={[styles.kind, { backgroundColor: on ? t.accent : t.surface2 }]}
                    >
                      <Icon name={k === 'food' ? 'restaurant' : 'receipt_long'} size={20} color={on ? t.onAccent : t.text} />
                      <Text style={[label, { fontFamily: fonts.body600, color: on ? t.onAccent : t.text }]}>
                        {k === 'food' ? RECEIPT_COPY.choiceFood : RECEIPT_COPY.choiceReceipt}
                      </Text>
                    </Pressable>
                  );
                })}
              </View>
            ) : null}
            <Text style={[label, { color: t.muted }]}>{photoKind === 'receipt' ? RECEIPT_COPY.noteLabel : "Anything the photo can't show? Optional"}</Text>
            <TextInput
              accessibilityLabel={photoKind === 'receipt' ? RECEIPT_COPY.noteA11y : 'Note for the photo, optional'}
              value={note}
              onChangeText={setNote}
              maxLength={MAX_PHOTO_NOTE}
              placeholder={photoKind === 'receipt' ? RECEIPT_COPY.notePlaceholder : 'Like "half of it" or "cooked in butter"'}
              placeholderTextColor={t.muted}
              multiline
              style={[styles.textInput, { color: t.text, borderColor: t.inputBorder, backgroundColor: t.surface2 }]}
            />
            <Button title="Take a photo" onPress={() => void take('camera')} />
            <Button variant="secondary" title="Choose a photo" onPress={() => void take('library')} />
            {photoKind === 'receipt' ? (
              // Offline: said once, by the message after a tap, or here before one
              stage.message === RECEIPT_COPY.offline ? null : (
                <Text style={[caption, { color: t.muted }]}>{offline ? RECEIPT_COPY.offline : RECEIPT_COPY.hint}</Text>
              )
            ) : offline ? (
              <Text style={[caption, { color: t.muted }]}>
                You&apos;re offline. The photo is saved now and estimated when you&apos;re back online, with no review.
              </Text>
            ) : (
              <Text style={[caption, { color: t.muted }]}>One photo counts as one estimate. You check the numbers before anything is saved.</Text>
            )}
            {stage.message ? (
              <View accessibilityLiveRegion="polite" style={styles.message}>
                <Icon name="info" size={18} color={t.text} />
                <Text testID="meal-photo-message" style={[body, { color: t.text, flex: 1 }]}>
                  {stage.message}
                </Text>
              </View>
            ) : null}
            {stage.asFood ? (
              <Button
                variant="secondary"
                title={RECEIPT_COPY.tryAsFood}
                onPress={() => {
                  const jpeg = stage.asFood;
                  if (!jpeg) return;
                  const controller = new AbortController();
                  inFlight.current = controller;
                  setChoice('food');
                  setStage({ kind: 'reading' });
                  void readFood(jpeg, controller);
                }}
              />
            ) : null}
            {photoKind === 'receipt' && stage.message ? (
              // Typed entry always works (photo.md: offline, or not a receipt): Today, its box focused
              <Button variant="secondary" title={RECEIPT_COPY.typeInstead} onPress={() => router.replace('/?focus=log' as Href)} />
            ) : null}
            {stage.later ? (
              <Button
                variant="secondary"
                title="Save it, estimate later"
                onPress={() => {
                  const jpeg = stage.later;
                  if (jpeg) void queueLater(jpeg);
                }}
              />
            ) : null}
          </View>
        ) : null}

        {stage.kind === 'reading' ? (
          <View testID="meal-photo-reading" style={[styles.card, styles.reading, { backgroundColor: t.surface }]}>
            <ActivityIndicator color={t.accent} />
            <Text style={[body, { color: t.text, flex: 1 }]}>{photoKind === 'receipt' ? RECEIPT_COPY.reading : 'Estimating the meal…'}</Text>
            <Button variant="secondary" title="Cancel" onPress={cancelRead} />
          </View>
        ) : null}

        {reviewing ? (
          <>
            {stage.preview ? (
              <Image testID="meal-photo-preview" accessibilityIgnoresInvertColors accessible={false} source={{ uri: stage.preview }} resizeMode="cover" style={[styles.photo, { backgroundColor: t.surface2 }]} />
            ) : null}
            <View style={[styles.card, { backgroundColor: t.surface }]}>
              <Text accessibilityRole="header" style={[sectionLabel, { color: t.muted }]}>
                Estimate
              </Text>
              <Text
                testID="photo-total"
                accessibilityLabel={`${groupThousands(totals.kcal)} kcal${asEstimated && stage.read.range ? `, likely ${stage.read.range.low} to ${stage.read.range.high}` : ''}`}
                style={[styles.total, { color: t.text }]}
              >
                {`${groupThousands(totals.kcal)} kcal`}
              </Text>
              {asEstimated && stage.read.range ? (
                <Text testID="photo-range" style={[caption, { color: t.muted }]}>
                  {`Likely ${groupThousands(stage.read.range.low)}–${groupThousands(stage.read.range.high)} kcal`}
                </Text>
              ) : null}
              {asEstimated && stage.read.adjustment ? (
                <Text testID="photo-adjustment" style={[caption, { color: t.text }]}>
                  {adjustmentText(stage.read.adjustment)}
                </Text>
              ) : null}
              <Text testID="photo-protein" style={[body, { color: t.text }]}>
                {`${Math.round(totals.protein * 10) / 10} g protein · check this`}
              </Text>
              <Text style={[caption, { color: t.muted }]}>Photos often miss protein. Change it if you know better.</Text>
              {stage.read.low ? <Text style={[caption, { color: t.text }]}>Hard to tell from this photo · check each item</Text> : null}
            </View>

            {stage.receipt ? (
              <View style={[styles.card, { backgroundColor: t.surface }]}>
                <Text style={[label, { color: t.muted }]}>{RECEIPT_COPY.placeLabel}</Text>
                <TextInput
                  accessibilityLabel={RECEIPT_COPY.placeA11y}
                  value={place}
                  onChangeText={setPlace}
                  maxLength={MAX_PLACE}
                  placeholder={RECEIPT_COPY.placePlaceholder}
                  placeholderTextColor={t.muted}
                  style={[styles.textInput, { color: t.text, borderColor: t.inputBorder, backgroundColor: t.surface2 }]}
                />
              </View>
            ) : null}

            <View style={[styles.card, { backgroundColor: t.surface }]}>
              <Text accessibilityRole="header" style={[sectionLabel, { color: t.muted }]}>
                Items
              </Text>
              {rows.map((r, i) => {
                const name = r.name.trim() || `Item ${i + 1}`;
                return (
                  <View key={i} style={[styles.itemCard, { borderColor: t.border }]}>
                    <View style={styles.itemRow}>
                      <TextInput
                        accessibilityLabel={`Item ${i + 1} name`}
                        value={r.name}
                        onChangeText={(v) => changeRow(i, { name: v })}
                        placeholder="Item"
                        placeholderTextColor={t.muted}
                        maxLength={200}
                        style={[styles.textInput, { flex: 1, color: t.text, borderColor: t.inputBorder, backgroundColor: t.surface2 }]}
                      />
                      <Pressable accessibilityRole="button" accessibilityLabel={`Remove ${name}`} onPress={() => removeRow(i)} style={styles.remove}>
                        <Icon name="close" size={20} color={t.muted} />
                      </Pressable>
                    </View>
                    {r.portion ? <Text style={[caption, { color: t.muted }]}>{r.portion}</Text> : null}
                    {r.memory ? (
                      <MemoryNote testID={`photo-memory-${i}`} item={name} memory={r.memory} onUseEstimate={() => estimateAt(i)} />
                    ) : null}
                    {amountOn && r.guess && !stage.receipt ? (
                      <AmountQuestion testID={`photo-amount-question-${i}`} item={name} onAnswer={(size) => answerRowAt(i, size)} />
                    ) : null}
                    <View style={styles.itemRow}>
                      <Cell label={`${name}, calories`} unit="kcal" value={r.kcal} integer onChange={(v) => changeRow(i, { kcal: kcalInput(v) })} />
                      <Cell label={`${name}, protein`} unit="g protein" value={r.protein} onChange={(v) => changeRow(i, { protein: gramsInput(v) })} />
                    </View>
                  </View>
                );
              })}
              <Pressable accessibilityRole="button" accessibilityLabel="Add item" onPress={addRow} style={styles.addItem}>
                <Icon name="add" size={20} color={t.accent} />
                <Text style={[label, { color: t.accent, fontFamily: fonts.body600 }]}>Add item</Text>
              </Pressable>
            </View>

            <View style={[styles.card, { backgroundColor: t.surface }]}>
              <Text accessibilityRole="header" style={[sectionLabel, { color: t.muted }]}>
                Meal
              </Text>
              <View accessibilityRole="radiogroup" style={styles.slots}>
                {SLOTS.map((s) => (
                  <Pressable
                    key={s}
                    accessibilityRole="radio"
                    accessibilityState={{ checked: slot === s }}
                    accessibilityLabel={SLOT_LABEL[s]}
                    onPress={() => setSlot(s)}
                    style={[styles.slot, { borderColor: slot === s ? t.accent : t.border, backgroundColor: slot === s ? t.surfaceHi : 'transparent' }]}
                  >
                    <Text style={[label, { color: t.text }]}>{SLOT_LABEL[s]}</Text>
                  </Pressable>
                ))}
              </View>
            </View>
          </>
        ) : null}
      </ScrollView>

      {reviewing ? (
        <>
          {error ? (
            <View accessibilityLiveRegion="polite" style={[styles.footerMessage, { borderTopColor: t.border }]}>
              <Icon name="error" size={18} color={t.text} />
              <Text testID="meal-photo-error" style={[body, { color: t.text, flex: 1 }]}>
                {error}
              </Text>
            </View>
          ) : null}
          <View style={[styles.footer, { borderTopColor: t.border, paddingBottom: 12 + insets.bottom }]}>
            <View style={{ flex: 1 }}>
              <Button variant="secondary" title="Retake" disabled={stage.kind === 'saving'} onPress={() => setStage({ kind: 'start', message: null })} />
            </View>
            <View style={{ flex: 1 }}>
              <Button title="Save" busy={stage.kind === 'saving'} onPress={() => void save()} />
            </View>
          </View>
        </>
      ) : null}
    </View>
  );
}

function Cell({ label: a11y, unit, value, onChange, integer }: { label: string; unit: string; value: string; onChange: (v: string) => void; integer?: boolean }) {
  const { t } = useTheme();
  return (
    <View style={styles.cellWrap}>
      <TextInput
        accessibilityLabel={a11y}
        value={value}
        onChangeText={onChange}
        keyboardType={integer ? 'number-pad' : 'decimal-pad'}
        inputMode={integer ? 'numeric' : 'decimal'}
        placeholder="0"
        placeholderTextColor={t.muted}
        selectTextOnFocus
        maxFontSizeMultiplier={1.3}
        style={[styles.cell, { color: t.text, borderColor: t.inputBorder, backgroundColor: t.surface2 }]}
      />
      <Text numberOfLines={1} maxFontSizeMultiplier={1.3} style={[caption, { color: t.muted, flexShrink: 1 }]}>
        {unit}
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  content: { padding: 16, gap: 12 },
  card: { borderRadius: radii.lg, padding: 16, gap: 10 },
  textInput: { ...body, minHeight: 48, borderRadius: radii.sm, borderWidth: 1, paddingHorizontal: 12 },
  reading: { flexDirection: 'row', alignItems: 'center', gap: 12, flexWrap: 'wrap' },
  photo: { width: '100%', aspectRatio: 4 / 3, borderRadius: radii.lg },
  total: { fontFamily: fonts.numeral700, fontSize: 28, lineHeight: 34 },
  itemCard: { borderTopWidth: StyleSheet.hairlineWidth, paddingTop: 10, gap: 6 },
  itemRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  remove: { width: 48, minHeight: 48, alignItems: 'center', justifyContent: 'center' },
  cellWrap: { flexDirection: 'row', alignItems: 'center', gap: 6, flex: 1 },
  cell: {
    width: 72,
    minHeight: 48,
    borderRadius: radii.sm,
    borderWidth: 1,
    paddingHorizontal: 8,
    textAlign: 'right',
    fontFamily: fonts.numeral700,
    fontSize: 15,
    fontVariant: ['tabular-nums'],
  },
  addItem: { flexDirection: 'row', alignItems: 'center', gap: 6, minHeight: 48, alignSelf: 'flex-start' },
  slots: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  kinds: { flexDirection: 'row', gap: 8 },
  kind: { flex: 1, minHeight: 48, borderRadius: radii.full, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6, paddingHorizontal: 12 },
  slot: { minHeight: 48, paddingHorizontal: 14, borderRadius: radii.md, borderWidth: 1, justifyContent: 'center' },
  message: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  footerMessage: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 16, paddingTop: 12, borderTopWidth: StyleSheet.hairlineWidth },
  footer: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 16, paddingTop: 12, borderTopWidth: StyleSheet.hairlineWidth },
});
