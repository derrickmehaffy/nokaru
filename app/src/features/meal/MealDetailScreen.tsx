import { Fragment, useEffect, useRef, useState } from 'react';
import { AccessibilityInfo, ActivityIndicator, Pressable, ScrollView, StyleSheet, Text, TextInput, type TextInputInstance, View, useWindowDimensions } from 'react-native';
import { useRouter, type Href } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { and, eq, isNull } from 'drizzle-orm';

import { Button } from '@/auth/ui/kit';
import type { Db } from '@/data/db';
import { useDb } from '@/data/DbProvider';
import { useLive } from '@/data/live';
import { mealsForDay, type MealRow } from '@/data/queries';
import { mealEntries, outbox, type FoodUnit, type Slot } from '@/data/schema';
import { dateLabel, groupThousands, SLOT_LABEL, SLOTS, timeLabel } from '@/features/today/logic';
import { MealList } from '@/features/today/MealList';
import { usePendingDelete } from '@/features/today/pendingDelete';
import { deviceTimeZone } from '@/setup/profile';
import { useNetwork } from '@/state/network';
import { useProfile } from '@/state/profile';
import { useTheme } from '@/theme/ThemeProvider';
import { radii } from '@/theme/tokens';
import { body, caption, fonts, label, sectionLabel } from '@/theme/type';
import { Icon } from '@/ui/Icon';
import { WIDE_BREAKPOINT } from '@/ui/navItems';
import { isFromReceipt, RECEIPT_COPY } from '@/features/photo/receipt';
import type { AmountSize } from '@nokaru/shared';
import { AmountQuestion } from '@/features/meal/AmountQuestion';
import { canSplitItems, moveItem, undoMove } from '@/features/meal/moveItem';
import { MOVE_COPY, MoveItemSheet } from '@/features/meal/MoveItemSheet';
import { MemoryNote } from '@/features/meal/MemoryNote';
import { AMOUNT_COPY, MEMORY_COPY } from '@/features/meal/copy';
import { ScreenHeader } from '@/ui/ScreenHeader';
import { TotalNumber } from '@/ui/TotalNumber';
import { useKeyboardAwareScroll } from '@/ui/useKeyboardAwareScroll';
import { adjustmentText } from '@/features/photo/mealPhoto';
import { MealThumbnail } from '@/features/photo/MealThumbnail';
import type { LabelPhotoSource } from '@/features/meal/labelPhoto';
import { useLabelPhotoRead } from '@/features/meal/useLabelPhotoRead';
import { useAppConfig } from '@/features/appConfig/appConfig';
import { AddFromFoods, FoodPicker } from '@/features/foods/FoodPicker';
import { itemDraftOf } from '@/features/foods/use';
import { canCopy, copyToToday, undoCopies } from '@/features/meal/copyToToday';
import { UndoToast, useUndoToast } from '@/features/today/UndoToast';
import { restSaved, restText, saveRest } from '@/features/leftovers/logic';
import { now } from '@/data/clock';
import {
  amountOf,
  applyLabel,
  blankItem,
  clearCorrection,
  answerItem,
  askAmount,
  buildUpdate,
  editItem,
  clearLabel,
  isLabelExact,
  labelDraftFrom,
  labelDraftFromRead,
  labelPreview,
  EATEN_CHOICES,
  EatenTooMuch,
  MAX_CORRECTION,
  MAX_SERVINGS,
  multiplierInput,
  needsRescaleConfirm,
  parseEatenMultiplier,
  parseLabelDraft,
  ratioText,
  rescaleItem,
  setEaten,
  servingsInput,
  type LabelDraft,
  clearStash,
  detailStatus,
  draftFrom,
  draftTotals,
  gramsInput,
  kcalInput,
  MAX_ITEMS,
  parseDraft,
  readStash,
  reestimates,
  saveAsQuickLog,
  sendCorrection,
  saveMealEdit,
  setRestaurantPortion,
  stashNumbers,
  type ItemDraft,
  type MealDraft,
  withItemBack,
  withoutItem,
  takeEstimateRow,
} from './logic';
import { errorKind } from '@/features/meal/logSafe';

/** Number cells: 64 dp wide (task D2), 48 dp tall. */
const CELL = 64;
/** Number cells scale less than body text so 4 digits still fit at 200% font. */
const CELL_MAX_SCALE = 1.3;

function useMeal(db: Db, clientId: string) {
  const meal = useLive(
    () =>
      db
        .select()
        .from(mealEntries)
        .where(and(eq(mealEntries.clientId, clientId), isNull(mealEntries.deletedAt)))
        .get(),
    [db, clientId],
    ['meal_entries'],
  );
  // A restaurant-portion change or a correction still on its way: the server re-estimates on receipt.
  const reestimating = useLive(
    () =>
      db
        .select({ payload: outbox.payload })
        .from(outbox)
        .where(and(eq(outbox.entity, 'meal_entries'), eq(outbox.clientId, clientId)))
        .all()
        .some((o) => reestimates(o.payload)),
    [db, clientId],
    ['outbox'],
  );
  return { meal, reestimating };
}

/** Route `/meal/[clientId]`: review and edit one meal (task D2). */
export function MealDetailScreen({ clientId }: { clientId: string }) {
  const { t } = useTheme();
  const db = useDb();
  const router = useRouter();
  const wide = useWindowDimensions().width >= WIDE_BREAKPOINT;
  const tz = useProfile((s) => s.profile?.timezone) ?? deviceTimeZone();
  const { meal, reestimating } = useMeal(db, clientId);
  const insets = useSafeAreaInsets();
  const offline = useNetwork((s) => s.online === false);
  // Unsaved edits in the editor: opening another meal asks first.
  const [dirty, setDirty] = useState(false);
  const [leaveTo, setLeaveTo] = useState<string | null>(null);
  const openOther = (id: string) => {
    if (!meal || id === meal.clientId) return;
    if (dirty) setLeaveTo(id);
    else router.replace(`/meal/${id}` as Href);
  };
  const dayMeals = useLive(
    () => (wide && meal ? mealsForDay(db, meal.localDate) : []),
    [db, wide, meal?.localDate],
    ['meal_entries'],
  );

  const leave = () => (router.canGoBack() ? router.back() : router.replace('/'));
  const remove = (id: string) => {
    // The day's screen (Today, or a past day in History) runs the deferred delete with Undo.
    usePendingDelete.getState().request(id, meal?.localDate ?? null);
    leave();
  };

  if (!meal) {
    return (
      <View style={{ flex: 1, backgroundColor: t.bg }}>
        <ScreenHeader title="Meal" back />
        <Text style={[body, { color: t.muted, padding: 20 }]}>This meal was deleted.</Text>
      </View>
    );
  }

  // Keyed by clientId: opening another meal (inner list) starts a fresh draft.
  const editor = (
    <MealEditor
      key={meal.clientId}
      db={db}
      meal={meal}
      reestimating={reestimating}
      onDone={leave}
      onDelete={() => remove(meal.clientId)}
      onDirtyChange={setDirty}
    />
  );

  return (
    <View testID="meal-detail" style={{ flex: 1, backgroundColor: t.bg }}>
      {wide ? (
        <View testID="meal-detail-wide" style={styles.columns}>
          <View style={styles.left}>
            <ScreenHeader title="Meals" eyebrow={dateLabel(Date.parse(meal.eatenAt), tz)} back />
            <ScrollView contentContainerStyle={{ paddingHorizontal: 16, paddingBottom: 24 }}>
              <MealList
                title="This day's meals"
                meals={dayMeals}
                tz={tz}
                offline={offline}
                selected={meal.clientId}
                onOpen={openOther}
                onDelete={remove}
              />
            </ScrollView>
            {leaveTo ? (
              <View style={{ paddingHorizontal: 16, paddingBottom: 16 }}>
              <Confirm
                message="This meal has changes you haven't saved. Leave without saving?"
                confirm="Leave"
                cancel="Stay"
                onConfirm={() => {
                  const id = leaveTo;
                  setLeaveTo(null);
                  setDirty(false);
                  router.replace(`/meal/${id}` as Href);
                }}
                onCancel={() => setLeaveTo(null)}
              />
              </View>
            ) : null}
          </View>
          <View style={[styles.right, { backgroundColor: t.surface, marginTop: insets.top + 12 }]}>{editor}</View>
        </View>
      ) : (
        <>
          <ScreenHeader title={`${SLOT_LABEL[meal.slot]} · ${timeLabel(meal.eatenAt, tz)}`} back />
          {editor}
        </>
      )}
    </View>
  );
}

function MealEditor({
  db,
  meal,
  reestimating,
  onDone,
  onDelete,
  onDirtyChange,
}: {
  db: Db;
  meal: MealRow;
  reestimating: boolean;
  onDone: () => void;
  onDelete: () => void;
  onDirtyChange?: (dirty: boolean) => void;
}) {
  const { t } = useTheme();
  const insets = useSafeAreaInsets();
  // The focused field (an item, the label sheet, a fix) stays above the keyboard (edge to edge)
  const { scrollRef, onScroll, padding: keyboardPadding } = useKeyboardAwareScroll();
  const offline = useNetwork((s) => s.online === false);
  // null = untouched: show the row as it is now (an estimate arriving by sync shows at once).
  const [edit, setEdit] = useState<MealDraft | null>(null);
  const [quickLog, setQuickLog] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [confirmRestaurant, setConfirmRestaurant] = useState(false);
  // "Use the label numbers": the sheet's draft while it is open (null = closed).
  const [labelSheet, setLabelSheet] = useState<LabelDraft | null>(null);
  // A label photo being read (busy), and the line the sheet shows about it.
  const labelPhoto = useLabelPhotoRead();
  const labelExact = isLabelExact(meal);
  // "Add from My foods": the picker open under the items
  const [foodPicker, setFoodPicker] = useState(false);
  const myFoodsOn = useAppConfig((st) => st.myFoods);
  // "About how much?" on guessed items (portion-questions.md): only once the server announces it
  const amountOn = useAppConfig((st) => st.amountQuestions);
  // Each row's amount field, for "I'll type it"
  const portionRefs = useRef<(TextInputInstance | null)[]>([]);
  // Change an item's amount: the row as it was when its portion got focus, the line shown under
  // each row about its numbers, and a large rescale waiting for a yes.
  // A ref, not state: Enter and the blur that follows both end the edit, and only the first may act.
  const portionBase = useRef<(ItemDraft & { i: number }) | null>(null);
  const [rowNotes, setRowNotes] = useState<Record<number, string>>({});
  const [pendingRescale, setPendingRescale] = useState<(RescaleTo & { ratio: number }) | null>(null);
  // "Fix this": the correction being typed while the sheet is open (null = closed).
  const [fixText, setFixText] = useState<string | null>(null);
  // "Save the rest for later": the note once it's saved (this session, or earlier on this device).
  const [restNote, setRestNote] = useState<string | null>(null);
  const restSavedUntil = restNote ?? (restSaved(meal.clientId) ? 'The rest is saved for later · on Today' : null);
  // "Amount eaten": a choice waiting for a yes (it replaces unsaved edits).
  const [pendingEaten, setPendingEaten] = useState<number | null>(null);
  // A re-estimate that came back failed: offer the numbers the user had before it.
  const restored = !reestimating && meal.calories == null && meal.estimateStatus === 'failed' ? readStash(meal.clientId) : null;
  const base = restored ? { ...meal, items: restored.items, calories: restored.calories, proteinG: restored.proteinG } : meal;
  const draft = edit ?? draftFrom(base);
  const dirty = edit !== null || quickLog;
  useEffect(() => {
    onDirtyChange?.(dirty);
  }, [dirty, onDirtyChange]);
  // A good estimate arrived (not mid re-estimate): the kept numbers are no longer needed.
  useEffect(() => {
    if (!reestimating && meal.calories != null && meal.estimateStatus !== 'failed') clearStash(meal.clientId);
  }, [reestimating, meal.calories, meal.estimateStatus, meal.clientId]);
  const change = (patch: Partial<MealDraft>) => {
    setError(null);
    setEdit({ ...draft, ...patch });
  };
  // A real change to a guessed row drops its mark (editItem), as the server would
  const changeItem = (i: number, patch: Partial<ItemDraft>) =>
    change({ items: draft.items.map((it, j) => (j === i ? editItem(it, patch) : it)) });

  // Remove an item: gone from the draft at once, "Removed … · Undo", saved with the rest on Save.
  const { toast, show: showToast, undo } = useUndoToast();

  // "Move an item to another meal" (#973): only with no unsaved edits (it writes at once), and only
  // a meal whose items can leave on their own (moveItem.ts canSplitItems)
  const [moving, setMoving] = useState(false);
  const [moveBusy, setMoveBusy] = useState(false);
  const doMove = async (index: number, slot: Slot) => {
    const item = meal.items?.[index];
    if (!item) return;
    setMoveBusy(true);
    try {
      const moved = await moveItem(db, meal, index, slot);
      setMoving(false);
      showToast(MOVE_COPY.moved(item.name, SLOT_LABEL[slot]), () => {
        void undoMove(db, meal.clientId, moved).catch((e: unknown) => console.warn('meal: undo move failed', errorKind(e)));
      });
    } catch (e) {
      console.warn('meal: move failed', errorKind(e));
      setError(MOVE_COPY.failed);
      setMoving(false);
    } finally {
      setMoveBusy(false);
    }
  };

  // "Log again today" (#384 P2): the same numbers as a new meal, in the slot chosen, with Undo
  const [copySlot, setCopySlot] = useState<Slot | null>(null);
  const tz = useProfile((s) => s.profile?.timezone) ?? deviceTimeZone();
  const logAgain = async (slot: Slot) => {
    setCopySlot(null);
    try {
      const ids = await copyToToday(db, [meal], { tz, at: now(), slot });
      showToast(`Logged again today · ${SLOT_LABEL[slot]}`, () => {
        undoCopies(db, ids).catch((e: unknown) => console.warn('meal: undo of the copy failed', errorKind(e)));
      });
    } catch (e) {
      console.warn('meal: could not log it again', errorKind(e));
      setError("Couldn't log it again. Try again.");
    }
  };

  const removeItem = (i: number) => {
    const item = draft.items[i];
    if (!item) return;
    const name = item.name.trim() || `Item ${i + 1}`;
    setError(null);
    setRowNotes({});
    setPendingRescale(null);
    setEdit(withoutItem(draft, i));
    showToast(`Removed ${name}`, () => {
      setEdit((d) => withItemBack(d ?? draftFrom(base), item, i));
    });
  };

  // "Use estimate" on a row using the user's own numbers (food-memory.md §4): like an answer, one tap
  // saves it when nothing else is being edited; otherwise it joins the unsaved edits.
  const takeEstimate = (i: number) => {
    const item = draft.items[i];
    const next = takeEstimateRow(draft, i);
    if (!item || !next) return;
    const said = MEMORY_COPY.used(item.name.trim() || `Item ${i + 1}`);
    setError(null);
    if (edit !== null || quickLog) {
      setEdit(next);
      AccessibilityInfo.announceForAccessibility(`${said}. Save to keep it.`);
      return;
    }
    const parsed = parseDraft(next);
    if (!parsed.ok) {
      setEdit(next);
      return;
    }
    const update = buildUpdate(meal, next, parsed);
    (Object.keys(update).length > 0 ? saveMealEdit(db, meal.clientId, update) : Promise.resolve())
      .then(() => AccessibilityInfo.announceForAccessibility(said))
      .catch((e: unknown) => {
        console.warn('meal: could not use the estimate', errorKind(e));
        setError("Couldn't save that. Try again.");
      });
  };

  // An answer to "About how much?": one tap saves it when nothing else is being edited; otherwise
  // it joins the unsaved edits and goes with Save.
  const answer = (i: number, size: AmountSize) => {
    const item = draft.items[i];
    if (!item) return;
    const next = { ...draft, items: draft.items.map((it, j) => (j === i ? answerItem(it, size) : it)) };
    const said = AMOUNT_COPY.answered(item.name.trim() || `Item ${i + 1}`, AMOUNT_COPY[size]);
    setError(null);
    if (edit !== null || quickLog) {
      setEdit(next);
      AccessibilityInfo.announceForAccessibility(`${said}. Save to keep it.`);
      return;
    }
    const parsed = parseDraft(next);
    if (!parsed.ok) {
      setEdit(next);
      return;
    }
    const update = buildUpdate(meal, next, parsed);
    (Object.keys(update).length > 0 ? saveMealEdit(db, meal.clientId, update) : Promise.resolve())
      .then(() => AccessibilityInfo.announceForAccessibility(said))
      .catch((e: unknown) => {
        console.warn('meal: could not save the amount', errorKind(e));
        setError("Couldn't save that. Try again.");
      });
  };

  const note = (i: number, text: string | null) =>
    setRowNotes((n) => {
      const next = { ...n };
      if (text) next[i] = text;
      else delete next[i];
      return next;
    });
  const applyRescale = (r: RescaleTo) => {
    // A label row stays a label row on a rescale: saving checks it against its per-serving values,
    // as the server does (relabelRows), so its nutrients scale instead of being dropped
    changeItem(r.i, { calories: r.calories, proteinG: r.proteinG, quantity: r.quantity, unit: r.unit, fixed: draft.items[r.i]?.fixed === 'label' ? 'label' : 'hand' });
    note(r.i, `Numbers follow the amount (was ${r.from})`);
  };
  /** The numbers stay; they now belong to the new portion's amount (or to none). */
  const keepNumbers = (i: number, portion: string) => changeItem(i, amountOf(portion));
  /** A portion edit ended: rescale the row's numbers when the old and new amounts allow it. */
  // A large rescale waiting for a yes: TalkBack hears the question at once.
  useEffect(() => {
    if (pendingRescale) AccessibilityInfo.announceForAccessibility(rescaleQuestion(pendingRescale.ratio));
  }, [pendingRescale]);
  const endPortion = (i: number) => {
    const before = portionBase.current?.i === i ? portionBase.current : null;
    portionBase.current = null;
    const now = draft.items[i];
    if (!before || !now) return;
    const r = rescaleItem(before, now.portion);
    if (!r) {
      if (now.portion.trim() !== before.portion.trim()) keepNumbers(i, now.portion);
      return;
    }
    if (r.kind === 'mismatch') {
      keepNumbers(i, now.portion);
      note(i, 'A different kind of amount · numbers not changed');
      return;
    }
    if (needsRescaleConfirm(r.ratio)) setPendingRescale({ i, ...r });
    else applyRescale({ i, ...r });
  };

  const status = detailStatus(meal, { offline, reestimating });
  const total = draftTotals(draft);
  // Item rows are shown while any exist; totals are the sum only while one has content.
  const hasRows = draft.items.length > 0;
  // #973: a meal of many items (a recipe, a photo, a text estimate, Claude's) opens as one line,
  // "5 items · 640 kcal · 38 g protein"; tapping it shows the rows. Display only, per visit.
  // A meal built by hand stays open, and any edit (an added row) opens it.
  const [itemsOpen, setItemsOpen] = useState(() => !collapsesItems(meal));
  const showRows = hasRows && (itemsOpen || edit !== null);
  const hasItems = draft.items.some((it) => !blankItem(it));
  // "From label" only while the numbers on screen are still the label's (QA 1 on #268: a removed
  // row or a changed number makes it a hand edit at once, not only after Save)
  const exactShown =
    labelExact &&
    (edit === null ||
      (edit.items.length === (base.items?.length ?? 0) && total.calories === base.calories && total.proteinG === base.proteinG));
  const atCap = draft.items.length >= MAX_ITEMS;
  const hasNumbers = meal.calories != null;

  const applyRestaurant = () => {
    setConfirmRestaurant(false);
    const next = !meal.restaurantPortion;
    if (next) {
      // Keep the numbers the re-estimate replaces, so a failed one can be undone with one Save.
      if (meal.calories != null) {
        stashNumbers(meal.clientId, { items: meal.items ?? null, calories: meal.calories, proteinG: meal.proteinG });
      }
      setEdit(null);
    }
    setRestaurantPortion(db, meal.clientId, next).catch((e: unknown) => {
      console.warn('meal: could not change restaurant portion', errorKind(e));
      setError("Couldn't save that. Try again.");
    });
  };
  const toggleRestaurant = () => {
    // Turning it on replaces the numbers: ask first when there are unsaved edits.
    if (!meal.restaurantPortion && edit !== null) setConfirmRestaurant(true);
    else applyRestaurant();
  };

  const takeLabel = (servingsEaten?: number) => {
    const parsed = servingsEaten != null && meal.label
      ? ({ ok: true, label: { ...meal.label, servingsEaten } } as const)
      : labelSheet
        ? parseLabelDraft(labelSheet)
        : null;
    if (!parsed) return;
    if (!parsed.ok) {
      setError(parsed.message);
      return;
    }
    setError(null);
    setEdit(null);
    closeLabelSheet();
    applyLabel(db, meal, parsed.label).catch((e: unknown) => {
      console.warn('meal: could not use the label numbers', errorKind(e));
      setError("Couldn't save that. Try again.");
    });
  };
  const closeLabelSheet = () => {
    labelPhoto.stop();
    setLabelSheet(null);
  };
  // Photograph the label (or pick a photo of it): the numbers read fill the sheet, and the owner
  // saves them with "Use these numbers". Nothing is stored by the read itself.
  const photographLabel = (source: LabelPhotoSource) => {
    setError(null);
    return labelPhoto.take(
      source,
      (read) => setLabelSheet((d) => (d ? labelDraftFromRead(d, read) : d)),
      (read) =>
        read.low
          ? `Hard to read · check these against the label (per ${read.servingSize})`
          : `Read from the photo, per ${read.servingSize} · check them, then use them`,
    );
  };
  const dropLabel = () => {
    setError(null);
    clearLabel(db, meal.clientId).catch((e: unknown) => {
      console.warn('meal: could not clear the label', errorKind(e));
      setError("Couldn't save that. Try again.");
    });
  };

  const sendFix = () => {
    const text = (fixText ?? '').trim();
    if (!text) {
      setError('Say what to fix, in a few words.');
      return;
    }
    setError(null);
    setEdit(null);
    setFixText(null);
    sendCorrection(db, meal, text).catch(() => {
      // Never log the text, nor an error that might carry it.
      setError("Couldn't save that. Try again.");
    });
  };
  // The last fix couldn't be estimated (model, limit or budget): the numbers stayed as they were.
  const fixFailed = !reestimating && meal.correction != null && meal.estimateStatus === 'failed' && meal.calories != null;
  const retryFix = () => {
    if (!meal.correction) return;
    setError(null);
    sendCorrection(db, meal, meal.correction).catch(() => setError("Couldn't save that. Try again."));
  };
  const dropCorrection = () => {
    clearCorrection(db, meal.clientId).catch(() => setError("Couldn't save that. Try again."));
  };
  const applyEaten = (fraction: number) => {
    setPendingEaten(null);
    setError(null);
    setEdit(null);
    setEaten(db, meal, fraction).catch((e: unknown) => {
      if (e instanceof EatenTooMuch) {
        setError('A label meal holds up to 20 servings. Pick a smaller amount.');
        return;
      }
      console.warn('meal: could not change the amount eaten', errorKind(e));
      setError("Couldn't save that. Try again.");
    });
  };
  const saveTheRest = () => {
    setError(null);
    saveRest(db, meal, now())
      .then(({ expiresAt }) => setRestNote(`The rest is saved for later · on Today until ${expiryLabel(expiresAt)}`))
      .catch((e: unknown) => {
        console.warn('meal: could not save the rest', errorKind(e));
        setError("Couldn't save the rest. Try again.");
      });
  };
  const chooseEaten = (fraction: number) => {
    if (Math.abs(fraction - meal.servings) < 0.005) return;
    if (edit !== null) setPendingEaten(fraction);
    else applyEaten(fraction);
  };

  const save = async () => {
    const parsed = parseDraft(draft);
    if (!parsed.ok) {
      setError(parsed.message);
      return;
    }
    if (quickLog && parsed.calories == null) {
      setError('Add the numbers first to save it as a quick-log.');
      return;
    }
    setBusy(true);
    try {
      const update = buildUpdate(meal, draft, parsed);
      // One update for every edit on this screen.
      if (Object.keys(update).length > 0) await saveMealEdit(db, meal.clientId, update);
      clearStash(meal.clientId);
      if (quickLog && parsed.calories != null) {
        await saveAsQuickLog(db, {
          description: meal.description,
          items: parsed.items,
          calories: parsed.calories,
          proteinG: parsed.proteinG ?? 0,
        });
      }
      onDone();
    } catch (e) {
      console.warn('meal: could not save', errorKind(e));
      setError("Couldn't save that. Check the numbers.");
      setBusy(false);
    }
  };

  return (
    <View style={{ flex: 1 }}>
      {/* The content area: the toast sits at its bottom, above the Save bar */}
      <View style={{ flex: 1 }}>
      <ScrollView
        ref={scrollRef}
        testID="meal-scroll"
        keyboardShouldPersistTaps="handled"
        onScroll={onScroll}
        scrollEventThrottle={32}
        contentContainerStyle={[styles.content, keyboardPadding(24)]}
      >
        {meal.hasPhoto && meal.documentId ? <MealThumbnail documentId={meal.documentId} /> : null}
        <Text accessibilityRole="header" style={[sectionLabel, { color: t.muted }]}>
          What you ate
        </Text>
        <View style={[styles.box, { backgroundColor: t.surface2 }]}>
          <Text style={[body, { color: t.text }]}>{meal.description}</Text>
          {meal.correction ? (
            <View testID="meal-correction" style={styles.fixedRow}>
              <Text style={[caption, { color: t.muted, flex: 1 }]}>{`Fixed: ${meal.correction}`}</Text>
              <Pressable accessibilityRole="button" accessibilityLabel="Remove the fix note" onPress={dropCorrection} style={styles.stepper}>
                <Icon name="close" size={18} color={t.muted} />
              </Pressable>
            </View>
          ) : null}
        </View>

        <View accessibilityRole="radiogroup" accessibilityLabel="Meal" style={styles.slots}>
          {SLOTS.map((s: Slot) => {
            const on = s === draft.slot;
            return (
              <Pressable
                key={s}
                accessibilityRole="radio"
                accessibilityLabel={SLOT_LABEL[s]}
                accessibilityState={{ checked: on }}
                onPress={() => change({ slot: s })}
                style={[styles.slot, { backgroundColor: on ? t.accent : t.surface2 }]}
              >
                {on ? <Icon name="check" size={16} color={t.onAccent} /> : null}
                <Text style={[label, { fontFamily: fonts.body600, color: on ? t.onAccent : t.text }]}>{SLOT_LABEL[s]}</Text>
              </Pressable>
            );
          })}
        </View>

        <View style={[styles.card, { backgroundColor: t.surface }]}>
          <View style={styles.cardHead}>
            <Icon name="auto_awesome" size={18} color={t.accent} />
            {/* Its natural width, never squeezed: a long badge wraps to the next line instead (it broke "ESTIMA/TE" on the cover) */}
            <Text accessibilityRole="header" style={[sectionLabel, { color: t.muted, flexGrow: 1, flexShrink: 0 }]}>
              {meal.source === 'ai' || meal.source === 'photo' ? 'Estimate' : 'Numbers'}
            </Text>
            {exactShown ? (
              <View accessibilityLiveRegion="polite" style={[styles.badge, { backgroundColor: t.surfaceHi }]}>
                <Text style={[caption, { color: t.text, fontFamily: fonts.body600 }]}>From label</Text>
              </View>
            ) : status ? (
              <View accessibilityLiveRegion="polite" style={[styles.badge, { backgroundColor: t.surfaceHi }]}>
                {/* A settled receipt meal says where it came from; any other state ("Re-estimating…") wins */}
                <Text style={[caption, { color: t.text, fontFamily: fonts.body600 }]}>
                  {status === 'Estimate' && isFromReceipt(meal) ? RECEIPT_COPY.fromReceipt : status}
                </Text>
              </View>
            ) : null}
          </View>

          {/* Camera contract S2: the server raised a photo's calories; shown while the numbers are its own */}
          {meal.estimateAdjustment != null && meal.estimateAdjustment > 1 && edit === null ? (
            <Text testID="meal-adjustment" style={[caption, { color: t.text }]}>
              {adjustmentText(meal.estimateAdjustment)}
            </Text>
          ) : null}

          <View style={styles.itemRow}>
            <Text style={[caption, { color: t.muted, flex: 1 }]}>{hasItems ? 'Item' : ''}</Text>
            {/* Column heads scale like the cells (to 1.3) and wrap: "protein / g" fits 64 dp on two lines */}
            <Text maxFontSizeMultiplier={CELL_MAX_SCALE} style={[caption, styles.colHead, { color: t.muted }]}>
              kcal
            </Text>
            <Text maxFontSizeMultiplier={CELL_MAX_SCALE} style={[caption, styles.colHead, { color: t.muted }]}>
              protein g
            </Text>
            {/* Lines the heads up with the cells when rows have a remove button */}
            {hasRows ? <View style={styles.removeItemSpace} /> : null}
          </View>
          {hasRows && !showRows ? (
            <Pressable
              testID="items-collapsed"
              accessibilityRole="button"
              accessibilityState={{ expanded: false }}
              accessibilityLabel={`${collapsedLine(draft.items.length, total, true)}. Show the items`}
              onPress={() => setItemsOpen(true)}
              style={styles.collapsed}
            >
              <Icon name="expand_more" size={20} color={t.accent} />
              <Text style={[body, { color: t.text, flex: 1, fontFamily: fonts.body600 }]}>{collapsedLine(draft.items.length, total)}</Text>
            </Pressable>
          ) : null}
          {showRows ? (
            <>
              {draft.items.map((it, i) => {
                const name = it.name.trim() || `Item ${i + 1}`;
                return (
                  <Fragment key={i}>
                  <View style={styles.itemRow}>
                    <View style={{ flex: 1, minWidth: 0 }}>
                      <TextInput
                        accessibilityLabel={`Item ${i + 1} name`}
                        value={it.name}
                        placeholder="Item"
                        placeholderTextColor={t.muted}
                        maxLength={200}
                        onChangeText={(v) => changeItem(i, { name: v })}
                        style={[styles.nameInput, { color: t.text }]}
                      />
                      <TextInput
                        ref={(r) => {
                          portionRefs.current[i] = r;
                        }}
                        accessibilityLabel={`${name}, portion`}
                        value={it.portion}
                        placeholder="Portion"
                        placeholderTextColor={t.muted}
                        maxLength={200}
                        onChangeText={(v) => changeItem(i, { portion: v })}
                        onFocus={() => {
                          portionBase.current = { ...it, i };
                        }}
                        onSubmitEditing={() => endPortion(i)}
                        onBlur={() => endPortion(i)}
                        returnKeyType="done"
                        style={[styles.portionInput, { color: t.muted }]}
                      />
                      {rowNotes[i] ? (
                        <Text testID={`row-note-${i}`} accessibilityLiveRegion="polite" style={[caption, { color: t.muted }]}>
                          {rowNotes[i]}
                        </Text>
                      ) : null}
                    </View>
                    <NumberCell label={`${name}, calories`} value={it.calories} onChange={(v) => changeItem(i, { calories: kcalInput(v), fixed: 'hand' })} integer />
                    <NumberCell label={`${name}, protein in grams`} value={it.proteinG} onChange={(v) => changeItem(i, { proteinG: gramsInput(v), fixed: 'hand' })} />
                    <Pressable
                      accessibilityRole="button"
                      accessibilityLabel={`Remove ${name}`}
                      onPress={() => removeItem(i)}
                      style={styles.removeItem}
                    >
                      <Icon name="close" size={20} color={t.muted} />
                    </Pressable>
                  </View>
                  {it.memory && !it.fixed ? (
                    <MemoryNote testID={`memory-note-${i}`} item={name} memory={it.memory} onUseEstimate={() => takeEstimate(i)} />
                  ) : null}
                  {askAmount(it, amountOn) ? (
                    <AmountQuestion testID={`amount-question-${i}`} item={name} onAnswer={(size) => answer(i, size)} onType={() => portionRefs.current[i]?.focus()} />
                  ) : null}
                  {pendingRescale?.i === i ? (
                    // Right under the row it asks about, so it's on screen where the edit was made.
                    <Confirm
                      testID="rescale-confirm"
                      live="assertive"
                      message={rescaleQuestion(pendingRescale.ratio)}
                      confirm="Change numbers"
                      cancel="Keep numbers"
                      onConfirm={() => {
                        applyRescale(pendingRescale);
                        setPendingRescale(null);
                      }}
                      onCancel={() => {
                        keepNumbers(pendingRescale.i, draft.items[pendingRescale.i]?.portion ?? '');
                        note(pendingRescale.i, 'Numbers not changed');
                        setPendingRescale(null);
                      }}
                    />
                  ) : null}
                  </Fragment>
                );
              })}
            </>
          ) : null}

          {atCap ? (
            <Text style={[caption, { color: t.muted }]}>{`That's the most one meal can hold (${MAX_ITEMS} items).`}</Text>
          ) : foodPicker ? (
            <FoodPicker
              onCancel={() => setFoodPicker(false)}
              onAdd={(item) => {
                setFoodPicker(false);
                change({ items: [...draft.items, itemDraftOf(item)] });
                AccessibilityInfo.announceForAccessibility(`Added ${item.name}. Save to keep it.`);
              }}
            />
          ) : (
            <View style={styles.addRow}>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Add item"
                onPress={() => change({ items: [...draft.items, { name: '', portion: '', calories: '', proteinG: '' }] })}
                style={styles.addItem}
              >
                <Icon name="add" size={20} color={t.accent} />
                <Text style={[label, { color: t.accent, fontFamily: fonts.body600 }]}>Add item</Text>
              </Pressable>
              {/* My foods (my-foods.md §3): only once the server announces it */}
              {myFoodsOn ? <AddFromFoods onPress={() => setFoodPicker(true)} /> : null}
            </View>
          )}
          {!dirty && canSplitItems(meal) ? (
            <Pressable testID="move-item-button" accessibilityRole="button" accessibilityLabel={MOVE_COPY.button} onPress={() => setMoving(true)} style={styles.addItem}>
              <Icon name="move_down" size={20} color={t.accent} />
              <Text style={[label, { color: t.accent, fontFamily: fonts.body600 }]}>{MOVE_COPY.button}</Text>
            </Pressable>
          ) : null}

          <View
            testID="total-row"
            // With items, the total is read-only: one stop, with its units (the cells are labelled inputs otherwise)
            accessible={hasItems}
            accessibilityLabel={
              hasItems
                ? `Total ${total.calories != null ? `${groupThousands(total.calories)} kcal` : 'kcal not set'}, ${
                    total.proteinG != null ? `${total.proteinG} g protein` : 'protein not set'
                  }`
                : // Empty, not undefined: Android keeps the last label otherwise (QA 1 on #268)
                  ''
            }
            style={[styles.totalRow, { borderTopColor: t.border }]}
          >
            <Text style={[body, { color: t.text, fontFamily: fonts.body600, flex: 1 }]}>Total</Text>
            {hasItems ? (
              <>
                <TotalNumber testID="total-kcal" color={t.text}>
                  {total.calories != null ? groupThousands(total.calories) : '—'}
                </TotalNumber>
                <TotalNumber testID="total-protein" color={t.protein}>
                  {total.proteinG != null ? String(total.proteinG) : '—'}
                </TotalNumber>
              </>
            ) : (
              <>
                <NumberCell label="Calories" value={draft.calories} onChange={(v) => change({ calories: kcalInput(v) })} integer />
                <NumberCell label="Protein in grams" value={draft.proteinG} onChange={(v) => change({ proteinG: gramsInput(v) })} />
              </>
            )}
            {hasRows ? <View style={styles.removeItemSpace} /> : null}
          </View>
          {restored && edit === null ? (
            <View style={styles.error} accessibilityLiveRegion="polite">
              <Icon name="history" size={16} color={t.muted} />
              <Text style={[caption, { color: t.text, flex: 1 }]}>Your earlier numbers are filled in · Save to keep them</Text>
            </View>
          ) : null}
          <Text style={[caption, { color: t.muted }]}>
            {exactShown ? 'Changing a number makes it a hand edit' : 'Tap a number to change it'}
          </Text>
        </View>

        <EatenCard servings={meal.servings} onChoose={chooseEaten} />
        {meal.servings < 1 ? (
          restSavedUntil ? (
            <View testID="rest-saved" accessibilityLiveRegion="polite" style={styles.error}>
              <Icon name="check_circle" size={16} color={t.text} />
              <Text style={[caption, { color: t.text, flex: 1 }]}>{restSavedUntil}</Text>
            </View>
          ) : (
            <Button
              variant="secondary"
              icon="takeout_dining"
              title="Save the rest for later"
              detail={`· ${restText(1 - meal.servings)} left`}
              accessibilityLabel={`Save the rest for later, ${restText(1 - meal.servings)} of the meal. It shows on Today for 3 days.`}
              onPress={saveTheRest}
            />
          )
        ) : null}
        {pendingEaten != null ? (
          <Confirm
            message="Changing how much you ate replaces the changes you haven't saved."
            confirm="Change it"
            cancel="Keep editing"
            onConfirm={() => applyEaten(pendingEaten)}
            onCancel={() => setPendingEaten(null)}
          />
        ) : null}

        {fixFailed ? (
          <View testID="fix-failed" accessibilityLiveRegion="polite" style={[styles.confirm, { backgroundColor: t.surfaceHi, borderColor: t.border }]}>
            <Text style={[body, { color: t.text }]}>
              {meal.estimateError === 'daily_limit'
                ? "Today's estimates are used up · your numbers are kept"
                : "Couldn't re-estimate with your fix · your numbers are kept"}
            </Text>
            {meal.estimateError === 'daily_limit' ? null : <Button variant="secondary" title="Try again" onPress={retryFix} />}
          </View>
        ) : null}

        {!labelExact && !labelSheet ? (
          <FixCard
            text={fixText}
            busy={reestimating}
            unsaved={edit !== null}
            onOpen={() => {
              setError(null);
              setFixText('');
            }}
            onChange={setFixText}
            onCancel={() => setFixText(null)}
            onSend={sendFix}
          />
        ) : null}

        <LabelCard
          exact={exactShown}
          servings={meal.label?.servingsEaten ?? 1}
          sheet={labelSheet}
          description={meal.description}
          unsaved={edit !== null}
          onOpen={() => {
            setError(null);
            setLabelSheet(labelDraftFrom(labelExact ? meal.label : null));
          }}
          onChange={setLabelSheet}
          onCancel={closeLabelSheet}
          reading={labelPhoto.busy}
          photoNote={labelPhoto.note}
          offline={offline}
          onPhoto={(source) => void photographLabel(source)}
          onUse={() => takeLabel()}
          onServings={(n) => takeLabel(n)}
          onClear={dropLabel}
        />

        <View style={[styles.card, { backgroundColor: t.surface, paddingVertical: 4 }]}>
          {meal.source === 'ai' && !labelExact ? (
            <ToggleRow
              role="switch"
              title="Restaurant portion"
              sub="On for restaurant and takeout meals. They're usually bigger than home portions."
              note={hasNumbers && !meal.restaurantPortion ? 'Re-estimates and replaces these numbers' : undefined}
              on={meal.restaurantPortion}
              onPress={toggleRestaurant}
            />
          ) : null}
          <ToggleRow
            role="checkbox"
            title="Save as quick-log"
            sub="Shows as a chip on Today"
            on={quickLog}
            onPress={() => setQuickLog((q) => !q)}
          />
        </View>

        {canCopy(meal) ? (
          <View testID="meal-log-again" style={[styles.card, { backgroundColor: t.surface }]}>
            {copySlot == null ? (
              <Button variant="secondary" icon="replay" title="Log again today" onPress={() => setCopySlot(meal.slot)} />
            ) : (
              <>
                <Text accessibilityRole="header" style={[label, { color: t.muted }]}>
                  Log again today as
                </Text>
                <View accessibilityRole="radiogroup" accessibilityLabel="Meal to log it as" style={styles.slots}>
                  {SLOTS.map((s: Slot) => {
                    const on = s === copySlot;
                    return (
                      <Pressable
                        key={s}
                        accessibilityRole="radio"
                        accessibilityLabel={SLOT_LABEL[s]}
                        accessibilityState={{ checked: on }}
                        onPress={() => setCopySlot(s)}
                        style={[styles.slot, { backgroundColor: on ? t.accent : t.surface2 }]}
                      >
                        {on ? <Icon name="check" size={16} color={t.onAccent} /> : null}
                        <Text style={[label, { fontFamily: fonts.body600, color: on ? t.onAccent : t.text }]}>{SLOT_LABEL[s]}</Text>
                      </Pressable>
                    );
                  })}
                </View>
                <Text style={[caption, { color: t.muted }]}>The same numbers, as a new meal. Nothing is estimated again.</Text>
                <Button title="Log it" onPress={() => void logAgain(copySlot)} />
                <Button variant="plain" title="Cancel" onPress={() => setCopySlot(null)} />
              </>
            )}
          </View>
        ) : null}

        {meal.notes ? (
          <View style={{ gap: 4 }}>
            <Text accessibilityRole="header" style={[sectionLabel, { color: t.muted }]}>
              What we assumed
            </Text>
            <Text style={[label, { color: t.muted }]}>{meal.notes}</Text>
          </View>
        ) : null}


        {confirmRestaurant ? (
          <Confirm
            message="Re-estimating replaces the numbers, including the changes you haven't saved."
            confirm="Re-estimate"
            cancel="Keep editing"
            onConfirm={applyRestaurant}
            onCancel={() => setConfirmRestaurant(false)}
          />
        ) : null}

        {error ? (
          <View style={styles.error} accessibilityLiveRegion="polite">
            <Icon name="error" size={16} color={t.text} />
            <Text style={[caption, { color: t.text, flex: 1 }]}>{error}</Text>
          </View>
        ) : null}
      </ScrollView>
      <UndoToast toast={toast} onUndo={undo} />
      </View>

      <View testID="meal-footer" style={[styles.footer, { borderTopColor: t.border, paddingBottom: 12 + insets.bottom }]}>
        <Pressable accessibilityRole="button" accessibilityLabel="Delete meal" onPress={onDelete} style={styles.delete}>
          <Icon name="delete" size={20} color={t.muted} />
          <Text style={[label, { color: t.muted, fontFamily: fonts.body600 }]}>Delete</Text>
        </Pressable>
        <View style={{ flex: 1 }}>
          {/* Held while a large rescale is unanswered: saving would store the new portion with the old numbers */}
          <Button title="Save" busy={busy} disabled={pendingRescale != null} onPress={() => void save()} />
        </View>
      </View>
      {/* Last in the screen, outside the ScrollView: inside it the sheet drew in the scrolled content, clipped on the cover screen */}
      <MoveItemSheet open={moving} items={meal.items ?? []} from={meal.slot} busy={moveBusy} onMove={(i, s) => void doMove(i, s)} onClose={() => setMoving(false)} />
    </View>
  );
}

const EATEN_LABEL: Record<number, string> = { 0.25: '¼', 0.5: '½', 0.75: '¾', 1: 'All', 1.5: '1½', 2: '2×' };
const EATEN_A11Y: Record<number, string> = {
  0.25: 'A quarter',
  0.5: 'Half',
  0.75: 'Three quarters',
  1: 'All of it',
  1.5: 'One and a half times',
  2: 'Twice the meal',
};
const multiplierText = (n: number) => String(Math.round(n * 100) / 100);

/**
 * "Amount eaten" (meal-finetune.md §H): ¼, ½, ¾, All, 1½, 2× or Other (a multiplier, 0.1–10).
 * Each choice scales every item and the totals from the whole meal, on the device.
 */
function EatenCard({ servings, onChoose }: { servings: number; onChoose: (fraction: number) => void }) {
  const { t } = useTheme();
  const preset = EATEN_CHOICES.find((c) => Math.abs(c - servings) < 0.005);
  const [other, setOther] = useState<string | null>(preset == null ? multiplierText(servings) : null);
  const otherOn = other != null;
  const parsed = other == null ? null : parseEatenMultiplier(other);
  const apply = () => {
    if (parsed != null) onChoose(parsed);
  };
  return (
    <View testID="eaten-card" style={[styles.card, { backgroundColor: t.surface }]}>
      <Text accessibilityRole="header" style={[sectionLabel, { color: t.muted }]}>
        Amount eaten
      </Text>
      <View accessibilityRole="radiogroup" accessibilityLabel="Amount eaten" style={styles.slots}>
        {EATEN_CHOICES.map((c) => {
          const on = !otherOn && preset === c;
          return (
            <Pressable
              key={c}
              accessibilityRole="radio"
              accessibilityLabel={EATEN_A11Y[c]}
              accessibilityState={{ checked: on }}
              onPress={() => {
                setOther(null);
                onChoose(c);
              }}
              style={[styles.slot, { backgroundColor: on ? t.accent : t.surface2 }]}
            >
              {on ? <Icon name="check" size={16} color={t.onAccent} /> : null}
              <Text style={[label, { fontFamily: fonts.body600, color: on ? t.onAccent : t.text }]}>{EATEN_LABEL[c]}</Text>
            </Pressable>
          );
        })}
        <Pressable
          accessibilityRole="radio"
          accessibilityLabel="Other amount, times the meal"
          accessibilityState={{ checked: otherOn }}
          onPress={() => setOther(multiplierText(servings))}
          style={[styles.slot, { backgroundColor: otherOn ? t.accent : t.surface2 }]}
        >
          {otherOn ? <Icon name="check" size={16} color={t.onAccent} /> : null}
          <Text style={[label, { fontFamily: fonts.body600, color: otherOn ? t.onAccent : t.text }]}>Other</Text>
        </Pressable>
      </View>
      {otherOn ? (
        <View style={styles.itemRow}>
          <Text style={[body, { color: t.text, flex: 1 }]}>Times the meal</Text>
          <NumberCell label="Times the meal" value={other} onChange={(v) => setOther(multiplierInput(v))} />
          <Button variant="secondary" title="Apply" disabled={parsed == null} onPress={apply} />
        </View>
      ) : null}
      {otherOn && other !== '' && parsed == null ? (
        <Text style={[caption, { color: t.text }]}>From 0.1 to 10 times the meal.</Text>
      ) : null}
      <Text style={[caption, { color: t.muted }]}>Less than the meal, all of it, or more. Every item scales, always from the whole meal.</Text>
    </View>
  );
}

type RescaleTo = { i: number; calories: string; proteinG: string; from: string; quantity: number; unit: FoodUnit };

/**
 * "Fix this" (meal-finetune.md §C): a button, or a short text field that re-estimates the meal
 * with the user's correction ("2 tbsp creamer, not 1"). Hidden on a label-exact meal.
 */
function FixCard({
  text,
  busy,
  unsaved,
  onOpen,
  onChange,
  onCancel,
  onSend,
}: {
  text: string | null;
  busy: boolean;
  unsaved: boolean;
  onOpen: () => void;
  onChange: (v: string) => void;
  onCancel: () => void;
  onSend: () => void;
}) {
  const { t } = useTheme();
  const pair = usePairStyle();
  if (text == null) {
    return (
      <Pressable
        accessibilityRole="button"
        accessibilityLabel="Fix this. Say what's off and it re-estimates."
        accessibilityState={{ disabled: busy }}
        disabled={busy}
        onPress={onOpen}
        style={[styles.card, styles.labelButton, { backgroundColor: t.surface }]}
      >
        <Icon name="edit_note" color={busy ? t.muted : t.accent} />
        <View style={{ flex: 1, gap: 2 }}>
          <Text style={[body, { color: busy ? t.muted : t.text }]}>Fix this</Text>
          <Text style={[caption, { color: t.muted }]}>Say what&apos;s off and it re-estimates</Text>
        </View>
        <Icon name="chevron_right" color={t.muted} />
      </Pressable>
    );
  }
  return (
    <View testID="fix-sheet" style={[styles.card, { backgroundColor: t.surface }]}>
      <Text accessibilityRole="header" style={[sectionLabel, { color: t.muted }]}>
        Fix this
      </Text>
      <TextInput
        accessibilityLabel="What to fix"
        value={text}
        onChangeText={onChange}
        placeholder={'e.g. "2 tbsp creamer, not 1"'}
        placeholderTextColor={t.muted}
        maxLength={MAX_CORRECTION}
        multiline
        autoFocus
        style={[styles.fixInput, { backgroundColor: t.surface2, borderColor: t.inputBorder, color: t.text }]}
      />
      <Text style={[caption, { color: t.muted }]}>Counts as one of today&apos;s estimates. Rows you changed by hand stay as they are.</Text>
      {unsaved ? <Text style={[caption, { color: t.text }]}>Re-estimating replaces changes you haven&apos;t saved.</Text> : null}
      <View style={styles.confirmButtons}>
        <View style={pair}>
          <Button variant="secondary" title="Cancel" onPress={onCancel} />
        </View>
        <View style={pair}>
          <Button title="Re-estimate" onPress={onSend} />
        </View>
      </View>
    </View>
  );
}

/** Servings step on a label-exact meal (no model call: the totals rescale exactly). */
const SERVING_STEP = 0.5;

/**
 * "Use the label numbers" (meal-finetune.md §A): a button that opens a small sheet, or, on a
 * label-exact meal, the servings eaten with − / +, "Edit label numbers" and "Clear label".
 */
function LabelCard({
  exact,
  servings,
  sheet,
  description,
  unsaved,
  onOpen,
  onChange,
  onCancel,
  onUse,
  onServings,
  onClear,
  reading,
  photoNote,
  offline,
  onPhoto,
}: {
  exact: boolean;
  servings: number;
  sheet: LabelDraft | null;
  description: string;
  unsaved: boolean;
  onOpen: () => void;
  onChange: (d: LabelDraft) => void;
  onCancel: () => void;
  onUse: () => void;
  onServings: (n: number) => void;
  onClear: () => void;
  reading: boolean;
  photoNote: string | null;
  offline: boolean;
  onPhoto: (source: LabelPhotoSource) => void;
}) {
  const { t } = useTheme();
  const pair = usePairStyle();
  if (sheet) {
    const parsed = parseLabelDraft(sheet);
    const preview = parsed.ok ? labelPreview(parsed.label, description) : null;
    return (
      <View testID="label-sheet" style={[styles.card, { backgroundColor: t.surface }]}>
        <Text accessibilityRole="header" style={[sectionLabel, { color: t.muted }]}>
          Label numbers
        </Text>
        <Text style={[caption, { color: t.muted }]}>Per serving, from the package. Only have the totals? Type them and keep 1 serving.</Text>
        <View style={styles.confirmButtons}>
          <PhotoAction icon="photo_camera" title="Photograph the label" disabled={reading || offline} onPress={() => onPhoto('camera')} />
          <PhotoAction icon="photo_library" title="Choose a photo" disabled={reading || offline} onPress={() => onPhoto('library')} />
        </View>
        {reading ? (
          <View testID="label-reading" style={styles.reading}>
            <ActivityIndicator color={t.accent} />
            <Text style={[body, { color: t.text }]}>Reading the label…</Text>
          </View>
        ) : null}
        {offline && !reading ? <Text style={[caption, { color: t.muted }]}>Reading a photo needs a connection. You can still type the numbers.</Text> : null}
        {photoNote ? (
          <Text testID="label-photo-note" accessibilityLiveRegion="polite" style={[caption, { color: t.text }]}>
            {photoNote}
          </Text>
        ) : null}
        <SheetField label="Calories per serving" value={sheet.kcal} onChange={(v) => onChange({ ...sheet, kcal: kcalInput(v) })} integer />
        <SheetField label="Protein per serving, g" value={sheet.protein} onChange={(v) => onChange({ ...sheet, protein: gramsInput(v) })} />
        <SheetField label="Servings eaten" value={sheet.servings} onChange={(v) => onChange({ ...sheet, servings: servingsInput(v) })} />
        <Text testID="label-preview" accessibilityLiveRegion="polite" style={[body, { color: t.text, fontFamily: fonts.body600 }]}>
          {preview ? `= ${groupThousands(preview.calories)} kcal · ${preview.proteinG} g protein` : ' '}
        </Text>
        {unsaved ? <Text style={[caption, { color: t.text }]}>Replaces the numbers above, including changes you haven&apos;t saved.</Text> : null}
        <View style={styles.confirmButtons}>
          <View style={pair}>
            <Button variant="secondary" title="Cancel" onPress={onCancel} />
          </View>
          <View style={pair}>
            <Button title="Use these numbers" onPress={onUse} />
          </View>
        </View>
      </View>
    );
  }
  if (exact) {
    const fewer = Math.max(SERVING_STEP, Math.round((servings - SERVING_STEP) * 100) / 100);
    const more = Math.min(MAX_SERVINGS, Math.round((servings + SERVING_STEP) * 100) / 100);
    const n = String(Math.round(servings * 100) / 100);
    return (
      <View testID="label-card" style={[styles.card, { backgroundColor: t.surface }]}>
        <Text accessibilityRole="header" style={[sectionLabel, { color: t.muted }]}>
          From the label
        </Text>
        <Text style={[caption, { color: t.muted }]}>Exact numbers. A re-estimate never replaces them.</Text>
        <View style={styles.itemRow}>
          <Text style={[body, { color: t.text, flex: 1 }]}>Servings eaten</Text>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Fewer servings"
            disabled={servings <= SERVING_STEP}
            onPress={() => onServings(fewer)}
            style={styles.stepper}
          >
            <Icon name="remove" color={servings <= SERVING_STEP ? t.muted : t.accent} />
          </Pressable>
          <Text testID="label-servings" accessibilityLabel={`${n} servings`} style={[styles.total, { color: t.text, width: 48, textAlign: 'center' }]}>
            {n}
          </Text>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="More servings"
            disabled={servings >= MAX_SERVINGS}
            onPress={() => onServings(more)}
            style={styles.stepper}
          >
            <Icon name="add" color={servings >= MAX_SERVINGS ? t.muted : t.accent} />
          </Pressable>
        </View>
        <View style={styles.confirmButtons}>
          <Pressable accessibilityRole="button" accessibilityLabel="Edit label numbers" onPress={onOpen} style={styles.addItem}>
            <Icon name="edit" size={20} color={t.accent} />
            <Text style={[label, { color: t.accent, fontFamily: fonts.body600 }]}>Edit label numbers</Text>
          </Pressable>
          <Pressable accessibilityRole="button" accessibilityLabel="Clear label" onPress={onClear} style={styles.addItem}>
            <Icon name="close" size={20} color={t.muted} />
            <Text style={[label, { color: t.muted, fontFamily: fonts.body600 }]}>Clear label</Text>
          </Pressable>
        </View>
      </View>
    );
  }
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel="Use the label numbers. Type or photograph the calories and protein from a package label."
      onPress={onOpen}
      style={[styles.card, styles.labelButton, { backgroundColor: t.surface }]}
    >
      <Icon name="receipt_long" color={t.accent} />
      <View style={{ flex: 1, gap: 2 }}>
        <Text style={[body, { color: t.text }]}>Use the label numbers</Text>
        <Text style={[caption, { color: t.muted }]}>Type or photograph them from a package label</Text>
      </View>
      <Icon name="chevron_right" color={t.muted} />
    </Pressable>
  );
}

function PhotoAction({ icon, title, disabled, onPress }: { icon: string; title: string; disabled: boolean; onPress: () => void }) {
  const { t } = useTheme();
  const color = disabled ? t.muted : t.accent;
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={title} accessibilityState={{ disabled }} disabled={disabled} onPress={onPress} style={styles.addItem}>
      <Icon name={icon} size={20} color={color} />
      <Text style={[label, { color, fontFamily: fonts.body600 }]}>{title}</Text>
    </Pressable>
  );
}

function SheetField({ label: a11y, value, onChange, integer }: { label: string; value: string; onChange: (v: string) => void; integer?: boolean }) {
  const { t } = useTheme();
  return (
    <View style={styles.itemRow}>
      <Text style={[body, { color: t.text, flex: 1 }]}>{a11y}</Text>
      <NumberCell label={a11y} value={value} onChange={onChange} integer={integer} />
    </View>
  );
}

function NumberCell({
  label: a11y,
  value,
  onChange,
  integer,
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  integer?: boolean;
}) {
  const { t } = useTheme();
  return (
    <TextInput
      accessibilityLabel={a11y}
      value={value}
      onChangeText={onChange}
      keyboardType={integer ? 'number-pad' : 'decimal-pad'}
      inputMode={integer ? 'numeric' : 'decimal'}
      placeholder="0"
      placeholderTextColor={t.muted}
      selectTextOnFocus
      maxFontSizeMultiplier={CELL_MAX_SCALE}
      style={[styles.cell, { backgroundColor: t.surface2, borderColor: t.inputBorder, color: t.text }]}
    />
  );
}

/** The question a large rescale asks (QA: shown under the row and announced). */
const rescaleQuestion = (ratio: number) => `That's ${ratioText(ratio)} the amount it was. Change the numbers to match?`;

/** A button's place in a pair: side by side, or stacked from 1.3× text. */
/** "Thu 7:30 PM": when a leftover leaves Today. */
const expiryLabel = (iso: string) =>
  new Date(iso).toLocaleString('en-US', { weekday: 'short', hour: 'numeric', minute: '2-digit' });

function usePairStyle() {
  return useWindowDimensions().fontScale >= PAIR_STACK_SCALE ? styles.pairStacked : styles.pairButton;
}
const PAIR_STACK_SCALE = 1.3;

function Confirm({
  message,
  confirm,
  cancel,
  onConfirm,
  onCancel,
  testID,
  live = 'polite',
}: {
  message: string;
  confirm: string;
  cancel: string;
  onConfirm: () => void;
  onCancel: () => void;
  testID?: string;
  live?: 'polite' | 'assertive';
}) {
  const { t } = useTheme();
  const pair = usePairStyle();
  return (
    <View testID={testID} accessibilityLiveRegion={live} style={[styles.confirm, { backgroundColor: t.surfaceHi, borderColor: t.border }]}>
      <Text style={[body, { color: t.text }]}>{message}</Text>
      <View style={styles.confirmButtons}>
        <View style={pair}>
          <Button variant="secondary" title={cancel} onPress={onCancel} />
        </View>
        <View style={pair}>
          <Button title={confirm} onPress={onConfirm} />
        </View>
      </View>
    </View>
  );
}

function ToggleRow({
  role,
  title,
  sub,
  note,
  on,
  onPress,
}: {
  role: 'switch' | 'checkbox';
  title: string;
  sub: string;
  /** An extra line in the text colour (what turning it on does). */
  note?: string;
  on: boolean;
  onPress: () => void;
}) {
  const { t } = useTheme();
  return (
    <Pressable
      accessibilityRole={role}
      accessibilityLabel={`${title}. ${sub}${note ? ` ${note}.` : ''}`}
      accessibilityState={{ checked: on }}
      onPress={onPress}
      style={styles.toggle}
    >
      <View style={{ flex: 1, gap: 2 }}>
        <Text style={[body, { color: t.text }]}>{title}</Text>
        <Text style={[caption, { color: t.muted }]}>{sub}</Text>
        {note ? <Text style={[caption, { color: t.text }]}>{note}</Text> : null}
      </View>
      {/* The glyph matches what TalkBack says it is: a switch or a checkbox */}
      <Icon
        name={role === 'switch' ? (on ? 'toggle_on' : 'toggle_off') : on ? 'check_box' : 'check_box_outline_blank'}
        filled={on}
        size={role === 'switch' ? 32 : undefined}
        color={on ? t.accent : t.muted}
      />
    </Pressable>
  );
}

/** More items than this from a recipe, photo or estimate open as one line (#973). */
export const COLLAPSE_OVER = 3;
/** Whether a meal's items open collapsed: many of them, and not built by hand. */
export const collapsesItems = (m: Pick<MealRow, 'items' | 'source'>): boolean => (m.items?.length ?? 0) > COLLAPSE_OVER && m.source !== 'manual';
/**
 * "5 items · 640 kcal · 38 g protein" (a number not set is left out). `spoken`: the same parts with
 * commas, as other spoken labels have them (QA 2 on #1095).
 */
export function collapsedLine(n: number, total: { calories: number | null; proteinG: number | null }, spoken = false): string {
  return [`${n} items`, total.calories != null ? `${groupThousands(total.calories)} kcal` : null, total.proteinG != null ? `${total.proteinG} g protein` : null]
    .filter(Boolean)
    .join(spoken ? ', ' : ' · ');
}

const styles = StyleSheet.create({
  collapsed: { flexDirection: 'row', alignItems: 'center', gap: 8, minHeight: 48 },
  columns: { flex: 1, flexDirection: 'row', gap: 16, paddingRight: 16, paddingBottom: 16 },
  left: { flex: 1 },
  right: { flex: 1.25, borderRadius: radii.lg, overflow: 'hidden' },
  content: { padding: 16, gap: 12, paddingBottom: 24 },
  box: { borderRadius: radii.md, paddingHorizontal: 14, paddingVertical: 12 },
  slots: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  slot: {
    minHeight: 48,
    borderRadius: radii.full,
    paddingHorizontal: 16,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
  },
  card: { borderRadius: radii.lg, padding: 16, gap: 8 },
  cardHead: { flexDirection: 'row', alignItems: 'center', gap: 6, flexWrap: 'wrap' },
  badge: { borderRadius: radii.full, paddingHorizontal: 10, paddingVertical: 4, maxWidth: '100%' },
  itemRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  colHead: { width: CELL, textAlign: 'right' },
  // 48 dp touch targets (were 32 and 24)
  nameInput: { ...body, paddingVertical: 2, paddingHorizontal: 0, minHeight: 48 },
  portionInput: { ...caption, paddingVertical: 0, paddingHorizontal: 0, minHeight: 48 },
  cell: {
    width: CELL,
    minHeight: 48,
    borderRadius: radii.sm,
    // A visible edge (3:1): the fill alone barely differs from the card
    borderWidth: 1,
    paddingHorizontal: 8,
    textAlign: 'right',
    fontFamily: fonts.numeral700,
    fontSize: 15,
    fontVariant: ['tabular-nums'],
  },
  // 48 dp target for an item's remove button, and the same space in the head and total rows
  removeItem: { width: 48, minHeight: 48, alignItems: 'center', justifyContent: 'center' },
  removeItemSpace: { width: 48 },
  addRow: { flexDirection: 'row', flexWrap: 'wrap', columnGap: 16 },
  addItem: { flexDirection: 'row', alignItems: 'center', gap: 6, minHeight: 48, alignSelf: 'flex-start' },
  totalRow: { flexDirection: 'row', alignItems: 'center', gap: 8, borderTopWidth: StyleSheet.hairlineWidth, paddingTop: 10 },
  total: { width: CELL, textAlign: 'right', fontFamily: fonts.numeral700, fontSize: 18, lineHeight: 24, fontVariant: ['tabular-nums'] },
  toggle: { flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 56, paddingVertical: 8 },
  error: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  confirm: { borderRadius: radii.md, borderWidth: 1, padding: 14, gap: 12, margin: 0 },
  confirmButtons: { flexDirection: 'row', gap: 10, flexWrap: 'wrap' },
  reading: { flexDirection: 'row', alignItems: 'center', gap: 10, minHeight: 48 },
  // Side by side at normal text; from 1.3× text the pair stacks full width, so no label breaks
  // mid-word ("Re-esti/mate" at 200% on the cover)
  pairButton: { flexGrow: 1, flexBasis: 140 },
  pairStacked: { flexBasis: '100%' },
  footer: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingHorizontal: 16,
    paddingTop: 12,
    borderTopWidth: StyleSheet.hairlineWidth,
  },
  fixedRow: { flexDirection: 'row', alignItems: 'center', gap: 4, marginTop: 4 },
  fixInput: { ...body, minHeight: 72, borderRadius: radii.sm, borderWidth: 1, padding: 10, textAlignVertical: 'top' },
  stepper: { minWidth: 48, minHeight: 48, alignItems: 'center', justifyContent: 'center' },
  labelButton: { flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 56 },
  delete: { flexDirection: 'row', alignItems: 'center', gap: 6, minHeight: 48, minWidth: 48, paddingHorizontal: 8 },
});
