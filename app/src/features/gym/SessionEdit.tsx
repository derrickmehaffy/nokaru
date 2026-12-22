/**
 * Fixing a saved session's sets (spec 2026-12-02-per-set-weight-and-edit-design.md §4): the session
 * review in its edit state, opened by its "Edit sets" button (finished sessions only). The gym day's
 * set rows: each set's weight (its sheet, at screen level), reps, done, and its ⋯ actions (warm-up ⇄
 * working, remove); "Add a set" under each lift. The ⋯ sits in the label's column, so it adds no
 * target to the row and the row stays one line on the 360 dp cover at 1× (#544 follow-up): a
 * weighted set's weight target opens its sheet with the ⋯ actions under the weight; a set with no
 * weight has its label as the ⋯ target, as the gym day's warm-up row. Save and Cancel are pinned at the bottom. Cancel
 * (or Back) with changes asks once. Nothing is written until Save, which is one outbox update with
 * the whole `sets` (sessionEdit.ts), offline too.
 */
import { useRef, useState, type ReactNode } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, useWindowDimensions, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { exerciseLoad } from '@nokaru/shared';

import type { Db } from '@/data/db';
import { useTheme } from '@/theme/ThemeProvider';
import { radii } from '@/theme/tokens';
import { fonts, headline, label } from '@/theme/type';
import { AdaptiveSheet, useBackCloses } from '@/ui/AdaptiveSheet';
import { ConfirmSheet } from '@/ui/ConfirmSheet';
import { Icon } from '@/ui/Icon';
import { useIsWide } from '@/ui/layout';
import { ScreenHeader } from '@/ui/ScreenHeader';
import { copy, fmt } from './copy';
import { MAX_WEIGHT, spokenWeight, stepWeight } from './plan';
import {
  addEditSet,
  canAddSet,
  canRemove,
  editChanged,
  editLifts,
  removeEditSet,
  saveSessionEdit,
  setEditWeight,
  startEdit,
  stepEditReps,
  toggleEditDone,
  toggleEditWarmup,
  weightedLift,
  type EditLift,
  type EditSet,
  type SessionEdit as Edit,
} from './sessionEdit';
import type { WorkoutSessionRow } from './schema';
import { labelSlop, MenuItem, SET_LABEL_MIN, SetName } from './SetRowParts';
import { SetWeightSheet } from './SetWeightSheet';
import { dropStaleEdit } from './staleEdits';
import { GymButton, MIN_TARGET, Stepper } from './ui';

const setOfIn = (e: Edit, key: string) => e.sets.find((s) => s.key === key)!;

/** A set's names in its lift: "Set 2" (working sets numbered from 1) or "Warm-up 1". */
function namesOf(lift: EditLift): Map<string, { n: number; name: string }> {
  const out = new Map<string, { n: number; name: string }>();
  let w = 0;
  let n = 0;
  for (const s of lift.sets) {
    if (s.warmup) {
      w += 1;
      out.set(s.key, { n: w, name: fmt('warmups.tick', { n: w }) });
    } else {
      n += 1;
      out.set(s.key, { n, name: fmt('lift.set', { n }) });
    }
  }
  return out;
}

export function SessionEdit({
  db,
  row,
  eyebrow,
  onClose,
}: {
  db: Db;
  row: WorkoutSessionRow;
  eyebrow: string;
  /** Leaves the edit (saved, or cancelled). */
  onClose: () => void;
}) {
  const { t } = useTheme();
  const wide = useIsWide();
  const insets = useSafeAreaInsets();
  const stacked = useWindowDimensions().fontScale > 1.3;
  const [edit, setEdit] = useState<Edit>(() => startEdit(row));
  const [weightFor, setWeightFor] = useState<string | null>(null);
  const [menuFor, setMenuFor] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  const saving = useRef(false);
  const column = { width: '100%' as const, maxWidth: wide ? 720 : undefined, alignSelf: 'center' as const };

  const lifts = editLifts(edit);
  const liftOf = (key: string | null) => (key ? lifts.find((l) => l.sets.some((s) => s.key === key)) : undefined);
  const setOf = (key: string | null) => (key ? edit.sets.find((s) => s.key === key) : undefined);

  const cancel = () => {
    if (!editChanged(edit)) return onClose();
    // Asks in the app's own sheet (UX review 1.7), not the stock Android dialog
    setDiscardAsk(true);
  };
  const [discardAsk, setDiscardAsk] = useState(false);
  // Android Back is Cancel here (an open sheet takes it first: it was registered later)
  useBackCloses(true, cancel);

  const save = async () => {
    // One tap, one save: a second tap while the first is writing does nothing
    if (saving.current) return;
    saving.current = true;
    try {
      await saveSessionEdit(db, row.clientId, edit);
      // Redone on the newer sets: a refused edit's offer is dealt with (staleEdits.ts)
      dropStaleEdit(row.clientId);
      onClose();
    } catch {
      setFailed(true);
    } finally {
      saving.current = false;
    }
  };
  const change = (f: (e: Edit) => Edit) => {
    setFailed(false);
    setEdit(f);
  };

  // --- the sheets, at screen level (COMMON §3) -------------------------------
  // A set's ⋯ actions: in its weight sheet (a weighted lift) or in its own menu. Each closes the sheet.
  const actions = (key: string, close: () => void): ReactNode => {
    const s = setOf(key)!;
    const act = (f: (e: Edit, key: string) => Edit) => {
      close();
      change((e) => f(e, key));
    };
    return (
      <>
        <MenuItem
          testID={`edit-kind-${key}`}
          icon={s.warmup ? 'fitness_center' : 'self_improvement'}
          text={s.warmup ? copy['warmups.more.working'] : copy['edit.toWarmup']}
          hint={s.warmup ? copy['warmups.more.working.hint'] : copy['edit.toWarmup.hint']}
          onPress={() => act(toggleEditWarmup)}
        />
        {canRemove(edit, key) ? (
          <MenuItem
            testID={`edit-remove-${key}`}
            icon="remove_circle"
            text={copy['edit.remove']}
            hint={copy['warmups.more.remove.hint']}
            onPress={() => act(removeEditSet)}
          />
        ) : null}
      </>
    );
  };
  const wSet = setOf(weightFor);
  const wLift = liftOf(weightFor);
  const weightSheet =
    wSet && wLift ? (
      <SetWeightSheet
        machine={wLift.name}
        n={namesOf(wLift).get(wSet.key)!.n}
        warmup={wSet.warmup}
        assisted={exerciseLoad(wSet.swapId ?? wSet.exerciseId) === 'assisted'}
        weight={wSet.weight}
        unit={wSet.unit}
        onStep={(dir) => change((e) => setEditWeight(e, wSet.key, stepWeight(setOfIn(e, wSet.key).weight, dir, wSet.unit, MAX_WEIGHT)))}
        onType={(weight) => change((e) => setEditWeight(e, wSet.key, weight))}
        onClose={() => setWeightFor(null)}
      >
        {actions(wSet.key, () => setWeightFor(null))}
      </SetWeightSheet>
    ) : null;

  const mSet = setOf(menuFor);
  const mLift = liftOf(menuFor);
  const mName = mSet && mLift ? namesOf(mLift).get(mSet.key)!.name : '';
  const menu = (
    <AdaptiveSheet
      open={!!mSet && !!mLift}
      onClose={() => setMenuFor(null)}
      cover="bottom"
      inner="anchored"
      title={mLift ? fmt('edit.more.title', { machine: mLift.name, set: mName }) : ''}
      testID={`edit-menu-${menuFor ?? 'none'}`}
    >
      {mSet ? (
        <View style={{ gap: 8 }}>
          {actions(mSet.key, () => setMenuFor(null))}
          <GymButton testID="edit-menu-close" label={copy['lift.more.close']} onPress={() => setMenuFor(null)} />
        </View>
      ) : null}
    </AdaptiveSheet>
  );

  return (
    <View testID="session-edit" style={{ flex: 1, backgroundColor: t.bg }}>
      <ScreenHeader title={copy['edit.title']} eyebrow={eyebrow} back={false} />
      <ScrollView contentContainerStyle={[styles.content, column]}>
        {lifts.map((lift) => (
          <LiftCard
            key={lift.exerciseId}
            lift={lift}
            stacked={stacked}
            canAdd={canAddSet(edit, lift.exerciseId)}
            onWeight={(key) => setWeightFor(key)}
            onReps={(key, dir) => change((e) => stepEditReps(e, key, dir))}
            onDone={(key) => change((e) => toggleEditDone(e, key))}
            onMore={(key) => setMenuFor(key)}
            onAdd={() => change((e) => addEditSet(e, lift.exerciseId))}
          />
        ))}
      </ScrollView>
      {/* Pinned: always on the cover without a scroll; each a 56 dp target or more */}
      <View style={[styles.bar, column, { paddingBottom: Math.max(insets.bottom, 8), backgroundColor: t.bg }]}>
        {failed ? (
          <Text testID="edit-failed" accessibilityLiveRegion="polite" style={[label, { color: t.text, width: '100%' }]}>
            {copy['edit.failed']}
          </Text>
        ) : null}
        <GymButton testID="edit-cancel" label={copy['edit.cancel']} onPress={cancel} style={styles.barButton} />
        <GymButton testID="edit-save" primary label={copy['edit.save']} onPress={() => void save()} style={styles.barButton} />
      </View>
      {weightSheet}
      {menu}
      <ConfirmSheet
        open={discardAsk}
        title={copy['edit.discard.title']}
        confirm={copy['edit.discard.yes']}
        cancel={copy['edit.discard.no']}
        onConfirm={() => {
          setDiscardAsk(false);
          onClose();
        }}
        onCancel={() => setDiscardAsk(false)}
        testID="edit-discard-confirm"
      />
    </View>
  );
}

function LiftCard({
  lift,
  stacked,
  canAdd,
  onWeight,
  onReps,
  onDone,
  onMore,
  onAdd,
}: {
  lift: EditLift;
  stacked: boolean;
  canAdd: boolean;
  onWeight: (key: string) => void;
  onReps: (key: string, dir: 1 | -1) => void;
  onDone: (key: string) => void;
  onMore: (key: string) => void;
  onAdd: () => void;
}) {
  const { t } = useTheme();
  const names = namesOf(lift);
  const weighted = weightedLift(lift.variant);
  return (
    <View testID={`edit-lift-${lift.exerciseId}`} style={[styles.card, { backgroundColor: t.surface }]}>
      <Text accessibilityRole="header" style={[label, { color: t.text, fontFamily: fonts.body600 }]}>
        {lift.name}
      </Text>
      {lift.sets.map((s) => (
        <SetRow key={s.key} s={s} lift={lift} n={names.get(s.key)!.n} name={names.get(s.key)!.name} weighted={weighted} stacked={stacked} onWeight={onWeight} onReps={onReps} onDone={onDone} onMore={onMore} />
      ))}
      {canAdd ? (
        <GymButton
          testID={`edit-add-${lift.exerciseId}`}
          icon="add"
          label={copy['edit.addSet']}
          accessibilityLabel={fmt('edit.addSet.a11y', { machine: lift.name })}
          accessibilityHint={copy['edit.addSet.hint']}
          onPress={onAdd}
        />
      ) : null}
    </View>
  );
}

function SetRow({
  s,
  lift,
  n,
  name,
  weighted,
  stacked,
  onWeight,
  onReps,
  onDone,
  onMore,
}: {
  s: EditSet;
  lift: EditLift;
  n: number;
  name: string;
  weighted: boolean;
  stacked: boolean;
  onWeight: (key: string) => void;
  onReps: (key: string, dir: 1 | -1) => void;
  onDone: (key: string) => void;
  onMore: (key: string) => void;
}) {
  const { t } = useTheme();
  const shownName = s.warmup ? copy['lift.warmupSet.short'] : name;
  // The label line's laid-out height at large text: its slop makes up the rest of 48 dp.
  const [labelH, setLabelH] = useState<number | null>(null);
  return (
    <View testID={`edit-set-${s.key}`} style={[styles.row, { backgroundColor: s.done ? t.surfaceHi : t.surface2 }]}>
      {weighted ? (
        <SetName
          exId="edit"
          rowIndex={s.key}
          n={n}
          setName={name}
          shownName={shownName}
          optionalLabel={null}
          weight={s.weight}
          unit={s.unit}
          stacked={stacked}
          assisted={exerciseLoad(lift.variant) === 'assisted'}
          spoken={s.warmup ? fmt('edit.warmupWeight.a11y', { n, weight: spokenWeight(s.weight, s.unit) }) : undefined}
          more
          onPress={() => onWeight(s.key)}
        />
      ) : (
        // The label is the ⋯ target, in its own place (the gym day's warm-up row): at 1× the label's
        // column at the row's height, the ⋯ under the word (so "Warm-up" never breaks); at large text
        // its own line, the ⋯ after the word, with a measured slop to 48 dp.
        <Pressable
          testID={`edit-more-${s.key}`}
          accessibilityRole="button"
          accessibilityLabel={fmt('edit.more.a11y', { machine: lift.name, set: name })}
          onPress={() => onMore(s.key)}
          hitSlop={stacked ? labelSlop(labelH) : undefined}
          onLayout={stacked ? (ev) => setLabelH(ev.nativeEvent.layout.height) : undefined}
          style={({ pressed }) => [
            stacked
              ? { width: '100%', flexDirection: 'row', alignItems: 'center', gap: 4 }
              : { flex: 1, minWidth: SET_LABEL_MIN, alignSelf: 'stretch', minHeight: MIN_TARGET, justifyContent: 'center' },
            { opacity: pressed ? 0.7 : 1 },
          ]}
        >
          <Text testID={`set-label-edit-${s.key}`} accessibilityLabel={name} style={[label, { color: t.muted, flexShrink: 1 }]}>
            {shownName}
          </Text>
          <Icon name="more_horiz" size={18} color={t.muted} />
        </Pressable>
      )}
      <Stepper compact minusLabel={`${name} reps down`} plusLabel={`${name} reps up`} onMinus={() => onReps(s.key, -1)} onPlus={() => onReps(s.key, 1)}>
        <Text
          testID={`edit-reps-${s.key}`}
          maxFontSizeMultiplier={1.6}
          style={[headline, { color: s.done ? t.text : t.muted, textAlign: 'center' }]}
          accessibilityLabel={`${s.reps} ${copy['lift.reps']}`}
        >
          {s.reps}
        </Text>
      </Stepper>
      {/* Done by the icon and the checked state, never colour alone (as the gym day) */}
      <GymButton
        testID={`edit-done-${s.key}`}
        iconOnly
        icon={s.done ? 'check_circle' : 'radio_button_unchecked'}
        iconFilled={s.done}
        label={s.done ? copy['lift.done'] : copy['lift.notDone']}
        accessibilityLabel={`${lift.name} ${name}`}
        accessibilityState={{ checked: s.done }}
        onPress={() => onDone(s.key)}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  content: { paddingHorizontal: 16, paddingBottom: 24, gap: 10 },
  card: { borderRadius: radii.lg, padding: 12, gap: 8 },
  row: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 4, padding: 4, paddingLeft: 8, borderRadius: radii.md },
  bar: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, paddingHorizontal: 16, paddingTop: 8 },
  barButton: { flexGrow: 1, flexBasis: 120 },
});
