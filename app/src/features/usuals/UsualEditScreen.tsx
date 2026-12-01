import { Fragment, useEffect, useRef, useState } from 'react';
import { AccessibilityInfo, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { useRouter } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { Button } from '@/auth/ui/kit';
import { now } from '@/data/clock';
import { useDb } from '@/data/DbProvider';
import { useLive } from '@/data/live';
import { usualById, type UsualRow } from '@/data/queries';
import type { FoodUnit } from '@/data/schema';
import {
  amountOf,
  blankItem,
  draftFrom,
  draftTotals,
  gramsInput,
  kcalInput,
  MAX_ITEMS,
  needsRescaleConfirm,
  parseDraft,
  ratioText,
  rescaleItem,
  type ItemDraft,
} from '@/features/meal/logic';
import { groupThousands, SLOT_LABEL } from '@/features/today/logic';
import { deviceTimeZone } from '@/setup/profile';
import { useProfile } from '@/state/profile';
import { useTheme } from '@/theme/ThemeProvider';
import { radii } from '@/theme/tokens';
import { body, caption, fonts, label, sectionLabel } from '@/theme/type';
import { Icon } from '@/ui/Icon';
import { ScreenHeader } from '@/ui/ScreenHeader';

import { logUsual, MAX_NAME, saveUsual } from './logic';
import { usePendingUsualDelete } from './pendingDelete';

/** Route `/usual/[clientId]`: one usual's name and amounts (meal-finetune.md §D). */
export function UsualEditScreen({ clientId }: { clientId: string }) {
  const { t } = useTheme();
  const db = useDb();
  const usual = useLive(() => usualById(db, clientId), [db, clientId], ['saved_meals']);
  if (!usual) {
    return (
      <View style={{ flex: 1, backgroundColor: t.bg }}>
        <ScreenHeader title="Usual" back />
        <Text style={[body, { color: t.muted, padding: 20 }]}>This usual was deleted.</Text>
      </View>
    );
  }
  return <Editor key={usual.clientId} usual={usual} />;
}

type Pending = { i: number; calories: string; proteinG: string; quantity: number; unit: FoodUnit; ratio: number };

function Editor({ usual }: { usual: UsualRow }) {
  const { t } = useTheme();
  const db = useDb();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const tz = useProfile((s) => s.profile?.timezone) ?? deviceTimeZone();
  const [name, setName] = useState(usual.name);
  const [draft, setDraft] = useState(() => draftFrom({ ...usual, slot: 'lunch' }));
  // A ref: Enter and the blur after it both end the edit, and only the first may act.
  const portionBase = useRef<(ItemDraft & { i: number }) | null>(null);
  const [pending, setPending] = useState<Pending | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const leave = () => (router.canGoBack() ? router.back() : router.replace('/recipes'));

  const changeItem = (i: number, patch: Partial<ItemDraft>) =>
    setDraft((d) => ({ ...d, items: d.items.map((it, j) => (j === i ? { ...it, ...patch } : it)) }));
  const endPortion = (i: number) => {
    const before = portionBase.current?.i === i ? portionBase.current : null;
    portionBase.current = null;
    const now_ = draft.items[i];
    if (!before || !now_) return;
    const r = rescaleItem(before, now_.portion);
    if (!r || r.kind === 'mismatch') {
      if (now_.portion.trim() !== before.portion.trim()) changeItem(i, amountOf(now_.portion));
      return;
    }
    const next = { i, calories: r.calories, proteinG: r.proteinG, quantity: r.quantity, unit: r.unit, ratio: r.ratio };
    if (needsRescaleConfirm(r.ratio)) setPending(next);
    else changeItem(i, { calories: next.calories, proteinG: next.proteinG, quantity: next.quantity, unit: next.unit });
  };

  useEffect(() => {
    if (pending) AccessibilityInfo.announceForAccessibility(question(pending.ratio));
  }, [pending]);

  const total = draftTotals(draft);
  const hasItems = draft.items.some((it) => !blankItem(it));

  const save = async () => {
    const parsed = parseDraft(draft);
    if (!parsed.ok) return setMessage(parsed.message);
    if (!name.trim()) return setMessage('Give it a name.');
    if (parsed.calories == null) return setMessage('Add the calories first.');
    setBusy(true);
    try {
      await saveUsual(db, usual.clientId, { name, items: parsed.items ?? [], calories: parsed.calories, proteinG: parsed.proteinG ?? 0 });
      leave();
    } catch (e) {
      console.warn('usuals: could not save', e);
      setMessage("Couldn't save that. Check the numbers.");
      setBusy(false);
    }
  };
  /** Answer to a large rescale: change the numbers, or keep them (they now belong to the new amount). */
  const answer = (change: boolean) => {
    if (!pending) return;
    changeItem(
      pending.i,
      change
        ? { calories: pending.calories, proteinG: pending.proteinG, quantity: pending.quantity, unit: pending.unit }
        : { quantity: pending.quantity, unit: pending.unit },
    );
    setPending(null);
  };
  const logNow = () =>
    logUsual(db, usual, { tz, at: now() })
      .then(({ slot }) => setMessage(`Added to ${SLOT_LABEL[slot]}`))
      .catch((e: unknown) => {
        console.warn('usuals: could not log', e);
        setMessage("Couldn't log that. Try again.");
      });
  // Deferred, with Undo, on My usuals (as a meal's Delete is on its day)
  const remove = () => {
    usePendingUsualDelete.getState().request(usual.clientId);
    leave();
  };

  return (
    <View testID="usual-edit" style={{ flex: 1, backgroundColor: t.bg }}>
      <ScreenHeader title={usual.name} eyebrow="My usuals" back />
      <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={styles.content}>
        <View style={[styles.card, { backgroundColor: t.surface }]}>
          <Text accessibilityRole="header" style={[sectionLabel, { color: t.muted }]}>
            Name
          </Text>
          <TextInput
            accessibilityLabel="Name"
            value={name}
            onChangeText={setName}
            maxLength={MAX_NAME}
            style={[styles.nameInput, { color: t.text, borderColor: t.inputBorder, backgroundColor: t.surface2 }]}
          />
        </View>

        <View style={[styles.card, { backgroundColor: t.surface }]}>
          <View style={styles.itemRow}>
            <Text accessibilityRole="header" style={[sectionLabel, { color: t.muted, flex: 1 }]}>
              Amounts
            </Text>
            {/* Scale like the cells (to 1.3) so "protein g" wraps between words, never mid-word */}
            <Text maxFontSizeMultiplier={CELL_MAX_SCALE} style={[caption, styles.colHead, { color: t.muted }]}>
              kcal
            </Text>
            <Text maxFontSizeMultiplier={CELL_MAX_SCALE} style={[caption, styles.colHead, { color: t.muted }]}>
              protein g
            </Text>
          </View>
          {draft.items.map((it, i) => {
            const label_ = it.name.trim() || `Item ${i + 1}`;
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
                    style={[styles.cellText, { color: t.text }]}
                  />
                  <TextInput
                    accessibilityLabel={`${label_}, portion`}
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
                    style={[caption, styles.cellText, { color: t.muted }]}
                  />
                </View>
                <Cell label={`${label_}, calories`} value={it.calories} onChange={(v) => changeItem(i, { calories: kcalInput(v) })} integer />
                <Cell label={`${label_}, protein in grams`} value={it.proteinG} onChange={(v) => changeItem(i, { proteinG: gramsInput(v) })} />
              </View>
              {pending?.i === i ? <RescaleQuestion pending={pending} onAnswer={answer} /> : null}
              </Fragment>
            );
          })}
          {draft.items.length < MAX_ITEMS ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Add item"
              onPress={() => setDraft((d) => ({ ...d, items: [...d.items, { name: '', portion: '', calories: '', proteinG: '' }] }))}
              style={styles.addItem}
            >
              <Icon name="add" size={20} color={t.accent} />
              <Text style={[label, { color: t.accent, fontFamily: fonts.body600 }]}>Add item</Text>
            </Pressable>
          ) : null}
          <View style={[styles.itemRow, styles.totalRow, { borderTopColor: t.border }]}>
            <Text style={[body, { color: t.text, fontFamily: fonts.body600, flex: 1 }]}>Total</Text>
            {hasItems ? (
              <>
                {/* Capped like the cells, one line, shrinking to fit: never "1,0/54" at 200% (QA on #239) */}
                <Text testID="usual-total-kcal" maxFontSizeMultiplier={CELL_MAX_SCALE} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.6} style={[styles.total, { color: t.text }]}>
                  {total.calories != null ? groupThousands(total.calories) : '—'}
                </Text>
                <Text testID="usual-total-protein" maxFontSizeMultiplier={CELL_MAX_SCALE} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.6} style={[styles.total, { color: t.protein }]}>
                  {total.proteinG != null ? String(total.proteinG) : '—'}
                </Text>
              </>
            ) : (
              <>
                <Cell label="Calories" value={draft.calories} onChange={(v) => setDraft((d) => ({ ...d, calories: kcalInput(v) }))} integer />
                <Cell label="Protein in grams" value={draft.proteinG} onChange={(v) => setDraft((d) => ({ ...d, proteinG: gramsInput(v) }))} />
              </>
            )}
          </View>
          <Text style={[caption, { color: t.muted }]}>Change a portion and its numbers follow when the amount reads the same way.</Text>
        </View>


        {message ? (
          <View accessibilityLiveRegion="polite" style={styles.message}>
            <Icon name="info" size={16} color={t.text} />
            <Text style={[caption, { color: t.text, flex: 1 }]}>{message}</Text>
          </View>
        ) : null}

        <Button variant="secondary" title="Log it now" onPress={() => void logNow()} />
      </ScrollView>

      <View style={[styles.footer, { borderTopColor: t.border, paddingBottom: 12 + insets.bottom }]}>
        <Pressable accessibilityRole="button" accessibilityLabel="Delete usual" onPress={remove} style={styles.delete}>
          <Icon name="delete" size={20} color={t.muted} />
          <Text style={[label, { color: t.muted, fontFamily: fonts.body600 }]}>Delete</Text>
        </Pressable>
        <View style={{ flex: 1 }}>
          {/* Held while a large rescale is unanswered (QA on #228) */}
          <Button title="Save" busy={busy} disabled={pending != null} onPress={() => void save()} />
        </View>
      </View>
    </View>
  );
}

const question = (ratio: number) => `That's ${ratioText(ratio)} the amount it was. Change the numbers to match?`;

/** A large rescale's question, right under its row, announced to TalkBack. */
function RescaleQuestion({ pending, onAnswer }: { pending: Pending; onAnswer: (change: boolean) => void }) {
  const { t } = useTheme();
  return (
    <View testID="rescale-confirm" accessibilityLiveRegion="assertive" style={[styles.confirm, { backgroundColor: t.surfaceHi, borderColor: t.border }]}>
      <Text style={[body, { color: t.text }]}>{question(pending.ratio)}</Text>
      <View style={styles.buttons}>
        <View style={{ flex: 1 }}>
          <Button variant="secondary" title="Keep numbers" onPress={() => onAnswer(false)} />
        </View>
        <View style={{ flex: 1 }}>
          <Button title="Change numbers" onPress={() => onAnswer(true)} />
        </View>
      </View>
    </View>
  );
}

function Cell({ label: a11y, value, onChange, integer }: { label: string; value: string; onChange: (v: string) => void; integer?: boolean }) {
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

const CELL = 64;
/** Number cells and their heads scale less than body text so 4 digits still fit at 200% (as on a meal). */
const CELL_MAX_SCALE = 1.3;
const styles = StyleSheet.create({
  content: { padding: 16, gap: 12, paddingBottom: 24 },
  card: { borderRadius: radii.lg, padding: 16, gap: 8 },
  nameInput: { ...body, minHeight: 48, borderRadius: radii.sm, borderWidth: 1, paddingHorizontal: 12 },
  itemRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  colHead: { width: CELL, textAlign: 'right' },
  cellText: { paddingVertical: 2, paddingHorizontal: 0, minHeight: 48 },
  cell: {
    width: CELL,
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
  totalRow: { borderTopWidth: StyleSheet.hairlineWidth, paddingTop: 10 },
  total: { width: CELL, textAlign: 'right', fontFamily: fonts.numeral700, fontSize: 18, lineHeight: 24, fontVariant: ['tabular-nums'] },
  confirm: { borderRadius: radii.md, borderWidth: 1, padding: 14, gap: 12 },
  buttons: { flexDirection: 'row', gap: 10, flexWrap: 'wrap' },
  message: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  footer: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 16, paddingTop: 12, borderTopWidth: StyleSheet.hairlineWidth },
  delete: { flexDirection: 'row', alignItems: 'center', gap: 6, minHeight: 48, minWidth: 48, paddingHorizontal: 8 },
});
