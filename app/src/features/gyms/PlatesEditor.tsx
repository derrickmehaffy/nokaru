/**
 * The equipment editor's plate controls (plates spec §5; contract gym.md "Plates"). Shown only while
 * the server stores plates (app-config `gymPlates`); the parent decides that and passes `PlatesEdit`.
 *
 *  - PlateMachineRow, under a ticked plate-loadable family: a "Plate-loaded" switch and, when it's
 *    on, "Empty weight (sled)": a stepper of 0.5 in the plates' unit, 0–500, whose value can also be
 *    typed (a 90 lb sled is one entry, not 180 taps). 0 means unknown. A drag that starts on the
 *    typed field scrolls the page (see SledStepper).
 *  - PlatesHaveRow, one per gym: "Plates you have" with the sizes ticked; it opens a checklist
 *    sheet with the unit (lb or kg) and the sizes, the defaults pre-ticked, at most 12.
 *
 * Every control is at least 48 dp and says what it is in words ("Empty weight, 90 pounds"). State
 * is shown by a glyph or a switch position and the words, never by colour alone.
 */
import { useEffect, useRef, useState, type ComponentRef, type RefObject } from 'react';
import { Pressable, StyleSheet, Switch, Text, TextInput, View } from 'react-native';
import type { WeightUnit } from '@nokaru/shared';

import { Button } from '@/auth/ui/kit';
import { formatWeight, spokenUnit, spokenWeight } from '@/features/gym/plan';
import { useTheme } from '@/theme/ThemeProvider';
import { radii } from '@/theme/tokens';
import { body, caption, fonts, label, sectionLabel } from '@/theme/type';
import { AdaptiveSheet } from '@/ui/AdaptiveSheet';
import { Icon } from '@/ui/Icon';
import { gfmt, gymsCopy } from './copy';
import { FAMILY_LABELS } from './equipment';
import {
  canAddSize,
  newPlates,
  platesOffered,
  setBase,
  setMachine,
  setPlateUnit,
  SLED_MAX,
  SLED_MIN,
  SLED_STEP,
  snapBase,
  toggleSize,
  type GymPlates,
  type PlateFamily,
} from './plates';

/** What the editor needs to show and change a gym's plates. */
export interface PlatesEdit {
  value: GymPlates | null;
  onChange: (plates: GymPlates | null) => void;
  /** The unit for a gym with no plates yet: the profile's weight unit. */
  defaultUnit: WeightUnit;
  /** Opens the sizes checklist (PlateSizesSheet, which the screen puts in its overlay). */
  onOpenSizes: () => void;
}

/** The "Plates you have" row's ref: focus goes back there when the checklist closes. */
export type PlatesRowRef = RefObject<ComponentRef<typeof View> | null>;

const unitOf = (edit: PlatesEdit): WeightUnit => edit.value?.unit ?? edit.defaultUnit;
/** What the checklist shows: the gym's plates, or (none yet) the defaults in its unit, pre-ticked. */
const shownOf = (edit: PlatesEdit): GymPlates => edit.value ?? newPlates(unitOf(edit));

/** "Plate-loaded" and, when on, the sled weight, under one ticked plate-loadable family. */
export function PlateMachineRow({ family, edit }: { family: PlateFamily; edit: PlatesEdit }) {
  const { t } = useTheme();
  const unit = unitOf(edit);
  const machine = edit.value?.machines[family];
  const on = machine !== undefined;
  return (
    <View testID={`plates-machine-${family}`} style={styles.machine}>
      <Pressable
        testID={`plates-switch-${family}`}
        accessibilityRole="switch"
        accessibilityLabel={gfmt('plates.machine.a11y', { family: FAMILY_LABELS[family] })}
        accessibilityState={{ checked: on }}
        onPress={() => edit.onChange(setMachine(edit.value, family, !on, unit))}
        style={({ pressed }) => [styles.switchRow, { opacity: pressed ? 0.85 : 1 }]}
      >
        <Text style={[label, { color: t.text, flex: 1, fontFamily: fonts.body500 }]}>{gymsCopy['plates.machine']}</Text>
        <View pointerEvents="none" accessible={false} importantForAccessibility="no-hide-descendants">
          <Switch value={on} trackColor={{ false: t.track, true: t.accentSoft }} thumbColor={on ? t.accent : t.muted} />
        </View>
      </Pressable>
      {on ? (
        <SledStepper
          family={family}
          base={machine.base}
          unit={unit}
          onSet={(base) => edit.onChange(setBase(edit.value, family, base))}
        />
      ) : null}
    </View>
  );
}

/**
 * "Empty weight (sled)": − [typed value] +, 0–500 in 0.5 steps; the hint says 0 is fine.
 *
 * The typed field is left-aligned and sized to its text, centred in its box. Not `textAlign:
 * 'center'`: on Android a single-line EditText with centred gravity lays its text out VERY_WIDE
 * (TextView.computeHorizontalScrollRange), so it always reports it can scroll sideways, and
 * ReactEditText then keeps the ScrollView from taking a drag that starts on it: the page wouldn't
 * scroll (QA on #402, 2× text on the cover). A left-aligned field that fits its text can't scroll,
 * so ReactEditText hands the drag to the page. The box around it is the 48 dp tap target: a tap
 * anywhere in it focuses the field.
 */
function SledStepper({ family, base, unit, onSet }: { family: PlateFamily; base: number; unit: WeightUnit; onSet: (base: number) => void }) {
  const { t } = useTheme();
  const [text, setText] = useState(formatWeight(base));
  const focused = useRef(false);
  const input = useRef<ComponentRef<typeof TextInput>>(null);
  // While typing, the field keeps what's typed; otherwise it follows the stored value.
  useEffect(() => {
    if (!focused.current) setText(formatWeight(base));
  }, [base]);
  const name = gymsCopy['plates.base.label'];
  const spoken = gfmt('plates.base.a11y', { weight: spokenWeight(base, unit) });
  const button = (icon: string, word: string, enabled: boolean, next: number, id: string) => (
    <Pressable
      testID={`plates-base-${id}-${family}`}
      accessibilityRole="button"
      accessibilityLabel={`${word}, ${name}`}
      accessibilityState={{ disabled: !enabled }}
      disabled={!enabled}
      onPress={() => onSet(next)}
      style={({ pressed }) => [styles.round, { backgroundColor: t.surfaceHi, opacity: enabled ? (pressed ? 0.85 : 1) : 0.4 }]}
    >
      <Icon name={icon} color={t.text} />
    </Pressable>
  );
  return (
    <View style={styles.sled}>
      <Text style={[caption, { color: t.muted }]}>{name}</Text>
      <View style={styles.stepper}>
        {button('remove', gymsCopy['plates.base.less'], base > SLED_MIN, snapBase(base - SLED_STEP), 'less')}
        <Pressable
          testID={`plates-base-box-${family}`}
          accessible={false}
          importantForAccessibility="no"
          onPress={() => input.current?.focus()}
          style={[styles.inputBox, { backgroundColor: t.surface2 }]}
        >
          <TextInput
            ref={input}
            testID={`plates-base-${family}`}
            accessibilityLabel={spoken}
            accessibilityHint={gfmt('plates.base.input.a11y', { unit: spokenUnit(unit) })}
            value={text}
            keyboardType="decimal-pad"
            inputMode="decimal"
            selectTextOnFocus
            maxFontSizeMultiplier={1.6}
            onFocus={() => {
              focused.current = true;
            }}
            onChangeText={(s) => {
              setText(s);
              const n = Number(s.replace(',', '.'));
              if (s.trim() !== '' && Number.isFinite(n)) onSet(snapBase(n));
            }}
            onBlur={() => {
              focused.current = false;
              setText(formatWeight(base));
            }}
            style={[body, styles.input, { color: t.text, fontFamily: fonts.numeral600, fontVariant: ['tabular-nums'] }]}
          />
          <Text accessible={false} importantForAccessibility="no" style={[label, { color: t.muted }]}>
            {unit}
          </Text>
        </Pressable>
        {button('add', gymsCopy['plates.base.more'], base < SLED_MAX, snapBase(base + SLED_STEP), 'more')}
      </View>
      <Text style={[caption, { color: t.muted }]}>{gymsCopy['plates.base.hint']}</Text>
    </View>
  );
}

/** "45, 35, 25 lb" and its spoken "45, 35, 25 pounds"; "None ticked" when empty. */
function sizesText(plates: GymPlates, unit: WeightUnit): { shown: string; spoken: string } {
  const sizes = plates.available;
  if (sizes.length === 0) return { shown: gymsCopy['plates.have.none'], spoken: gymsCopy['plates.have.noneSpoken'] };
  const list = sizes.map(formatWeight).join(', ');
  return { shown: gfmt('plates.have.value', { sizes: list, unit }), spoken: `${list} ${spokenUnit(unit)}` };
}

/** "Plates you have": one row per gym; it opens the sizes checklist (in the screen's overlay). */
export function PlatesHaveRow({ edit, rowRef }: { edit: PlatesEdit; rowRef?: PlatesRowRef }) {
  const { t } = useTheme();
  const unit = unitOf(edit);
  const { shown, spoken } = sizesText(shownOf(edit), unit);
  return (
    <View style={{ gap: 8 }} testID="plates-have">
      <Text accessibilityRole="header" style={[sectionLabel, { color: t.muted, paddingHorizontal: 6 }]}>
        {gymsCopy['plates.have.title']}
      </Text>
      <Pressable
        ref={rowRef}
        testID="plates-have-row"
        accessibilityRole="button"
        accessibilityLabel={gfmt('plates.have.a11y', { sizes: spoken })}
        onPress={edit.onOpenSizes}
        style={({ pressed }) => [styles.haveRow, { backgroundColor: t.surface, opacity: pressed ? 0.85 : 1 }]}
      >
        <View style={{ flex: 1, gap: 2 }}>
          <Text style={[body, { color: t.text, fontFamily: fonts.body500 }]}>{gymsCopy['plates.have.title']}</Text>
          <Text testID="plates-have-value" style={[caption, { color: t.muted }]}>
            {shown}
          </Text>
        </View>
        <Icon name="chevron_right" color={t.muted} />
      </Pressable>
    </View>
  );
}

/**
 * The checklist: the unit, then each size as a checkbox; at most 12 ticked. Put it in the screen's
 * overlay (a sheet measures the area it covers from where it's mounted).
 */
export function PlateSizesSheet({
  open,
  onClose,
  edit,
  returnFocusRef,
}: {
  open: boolean;
  onClose: () => void;
  edit: PlatesEdit;
  returnFocusRef?: PlatesRowRef;
}) {
  const { t } = useTheme();
  const unit = unitOf(edit);
  const value = shownOf(edit);
  const ticked = new Set(value.available);
  const full = !canAddSize(value);
  return (
    <AdaptiveSheet
      open={open}
      onClose={onClose}
      cover="bottom"
      inner="side"
      title={gymsCopy['plates.have.title']}
      testID="plates-sizes-sheet"
      returnFocusRef={returnFocusRef}
    >
      {open ? (
        <View style={{ gap: 16 }}>
          <View style={{ gap: 8 }}>
            <Text style={[caption, { color: t.muted }]}>{gymsCopy['plates.unit.label']}</Text>
            <View accessibilityRole="radiogroup" accessibilityLabel={gymsCopy['plates.unit.label']} style={styles.chips}>
              {(['lb', 'kg'] as const).map((u) => {
                const on = unit === u;
                return (
                  <Pressable
                    key={u}
                    testID={`plates-unit-${u}`}
                    accessibilityRole="radio"
                    accessibilityLabel={gymsCopy[u === 'lb' ? 'plates.unit.lb.a11y' : 'plates.unit.kg.a11y']}
                    accessibilityState={{ checked: on }}
                    onPress={() => edit.onChange(setPlateUnit(edit.value, u))}
                    style={({ pressed }) => [
                      styles.chip,
                      { backgroundColor: on ? t.surfaceHi : t.surface2, borderColor: on ? t.accent : 'transparent', opacity: pressed ? 0.85 : 1 },
                    ]}
                  >
                    {on ? <Icon name="check" size={18} color={t.accent} /> : null}
                    <Text style={[label, { color: t.text, fontFamily: on ? fonts.body600 : fonts.body500 }]}>
                      {gymsCopy[u === 'lb' ? 'plates.unit.lb' : 'plates.unit.kg']}
                    </Text>
                  </Pressable>
                );
              })}
            </View>
          </View>
          <Text testID="plates-sizes-note" style={[caption, { color: t.muted }]}>
            {full ? gymsCopy['plates.sizes.max'] : gymsCopy['plates.sizes.help']}
          </Text>
          <View style={[styles.card, { backgroundColor: t.surface }]}>
            {platesOffered(value, unit).map((size, i, all) => {
              const on = ticked.has(size);
              const enabled = on || !full;
              return (
                <Pressable
                  key={size}
                  testID={`plates-size-${formatWeight(size)}`}
                  accessibilityRole="checkbox"
                  accessibilityLabel={spokenWeight(size, unit)}
                  accessibilityState={{ checked: on, disabled: !enabled }}
                  disabled={!enabled}
                  onPress={() => edit.onChange(toggleSize(value, size, unit))}
                  style={({ pressed }) => [
                    styles.check,
                    i < all.length - 1 ? { borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: t.border } : null,
                    { opacity: enabled ? (pressed ? 0.85 : 1) : 0.4 },
                  ]}
                >
                  <Icon name={on ? 'check_box' : 'check_box_outline_blank'} filled={on} color={on ? t.accent : t.muted} />
                  <Text style={[body, { color: t.text, flex: 1, fontFamily: on ? fonts.body600 : fonts.body500 }]}>
                    {gfmt('plates.size', { size: formatWeight(size), unit })}
                  </Text>
                </Pressable>
              );
            })}
          </View>
          <Button title={gymsCopy['plates.done']} onPress={onClose} />
        </View>
      ) : null}
    </AdaptiveSheet>
  );
}

/** "Check your sled weights": the one-time note after the plates' unit was switched (PM ruling). */
export function CheckSledNote() {
  const { t } = useTheme();
  return (
    <View
      testID="plates-check-sled"
      accessible
      accessibilityRole="alert"
      accessibilityLabel={gymsCopy['plates.checkSled']}
      style={[styles.note, { backgroundColor: t.surface }]}
    >
      <Icon name="info" color={t.accent} />
      <Text style={[body, { color: t.text, flex: 1, fontFamily: fonts.body500 }]}>{gymsCopy['plates.checkSled']}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  note: { flexDirection: 'row', alignItems: 'center', gap: 12, borderRadius: radii.lg, paddingHorizontal: 18, paddingVertical: 12, minHeight: 48 },
  machine: { paddingLeft: 56, paddingRight: 18, paddingBottom: 12, gap: 8 },
  switchRow: { flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 48 },
  sled: { gap: 8 },
  stepper: { flexDirection: 'row', alignItems: 'center', gap: 10, flexWrap: 'wrap' },
  round: { width: 48, height: 48, borderRadius: radii.full, alignItems: 'center', justifyContent: 'center' },
  inputBox: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    borderRadius: radii.md,
    paddingHorizontal: 12,
    minWidth: 96,
    minHeight: 48,
  },
  // Left-aligned, sized to its text: never 'center' or 'right' (see SledStepper)
  input: { minWidth: 16, minHeight: 48, paddingVertical: 8, paddingHorizontal: 4, textAlign: 'left' },
  haveRow: { flexDirection: 'row', alignItems: 'center', gap: 14, borderRadius: radii.lg, paddingHorizontal: 18, paddingVertical: 10, minHeight: 56 },
  card: { borderRadius: radii.lg, overflow: 'hidden' },
  check: { flexDirection: 'row', alignItems: 'center', gap: 14, paddingHorizontal: 18, paddingVertical: 10, minHeight: 52 },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, alignItems: 'center' },
  chip: { flexDirection: 'row', alignItems: 'center', gap: 6, borderRadius: radii.full, borderWidth: 2, paddingHorizontal: 14, minHeight: 48 },
});
