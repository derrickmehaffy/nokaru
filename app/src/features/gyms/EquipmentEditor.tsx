/**
 * The equipment editor (brief §2): the preset cards (optional), "I'm not sure what's here",
 * and the 14-family checklist in three groups, with an attribute row under a ticked leg
 * curl, dumbbells, bench or treadmill. Controlled: the parent keeps the value (a store, so
 * it survives unfolding mid-edit) and saves it.
 *
 *  - When the ticks match a preset exactly, `preset` follows it; otherwise it stays the
 *    starting preset and the summary reads "Custom (from Big-box gym)" (§2.2).
 *  - Choosing a preset card after customising asks equip.preset.replace first (§2.1).
 *  - A family this app doesn't know shows as "Other equipment" and is kept (§6.5).
 *  - State is shown by a glyph and the words, never by colour alone; no red (spec §15).
 */
import { useState, type ReactNode } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { EQUIPMENT_FAMILIES, type PresetId } from '@nokaru/shared';

import { Button } from '@/auth/ui/kit';
import { useProfile } from '@/state/profile';
import { useTheme } from '@/theme/ThemeProvider';
import { radii } from '@/theme/tokens';
import { body, caption, fonts, label, sectionLabel } from '@/theme/type';
import { AdaptiveSheet } from '@/ui/AdaptiveSheet';
import { Icon } from '@/ui/Icon';
import { gfmt, gymsCopy } from './copy';
import {
  applyPreset,
  DUMBBELLS_MAX_LB,
  DUMBBELLS_MIN_LB,
  DUMBBELLS_STEP_LB,
  dumbbellsForDisplay,
  EQUIP_GROUPS,
  FAMILY_LABELS,
  INCLINE_MAX_PCT,
  INCLINE_MIN_PCT,
  matchingPreset,
  setAttr,
  toggleFamily,
  unknownFamilies,
  ATTR_FAMILIES,
  type AttrFamily,
} from './equipment';
import { isPlateFamily } from './plates';
import { PlateMachineRow, PlatesHaveRow, type PlatesEdit, type PlatesRowRef } from './PlatesEditor';
import { PresetCards } from './PresetCards';
import type { EquipmentProfileValue } from './schema';
import { isPresetEquipment, PRESET_LABELS, presetSummary } from './summary';

export interface EquipmentValue {
  preset: PresetId | null;
  equipment: EquipmentProfileValue;
}

/** After a checklist edit: the preset follows an exact match, else stays where it started. */
export function withEquipment(prev: EquipmentValue, equipment: EquipmentProfileValue): EquipmentValue {
  return { preset: matchingPreset(equipment) ?? prev.preset, equipment };
}

/** Whether the profile differs from its preset (a preset card would replace changes). */
export function isCustomised(v: EquipmentValue): boolean {
  return v.preset === null || !isPresetEquipment(v.preset, v.equipment);
}

/**
 * Choosing a preset card: at once, or after equip.preset.replace when the profile was
 * customised ("Keep mine" changes nothing). Put `sheet` last in the screen's overlay.
 */
export function usePresetSwitch(value: EquipmentValue, onChange: (v: EquipmentValue) => void) {
  const { t } = useTheme();
  const [asking, setAsking] = useState<PresetId | null>(null);
  const choose = (id: PresetId) => {
    if (isCustomised(value)) setAsking(id);
    else onChange(applyPreset(id));
  };
  const sheet = (
    <AdaptiveSheet
      open={asking !== null}
      onClose={() => setAsking(null)}
      cover="bottom"
      inner="side"
      title={asking ? PRESET_LABELS[asking] : ''}
      testID="preset-replace"
    >
      {asking ? (
        <>
          <Text style={[body, { color: t.text }]}>{gfmt('equip.preset.replace', { preset: PRESET_LABELS[asking] })}</Text>
          <Button
            variant="primary"
            title={gymsCopy['equip.preset.replace.yes']}
            onPress={() => {
              onChange(applyPreset(asking));
              setAsking(null);
            }}
          />
          <Button variant="plain" title={gymsCopy['equip.preset.replace.no']} onPress={() => setAsking(null)} />
        </>
      ) : null}
    </AdaptiveSheet>
  );
  return { choose, sheet };
}

/** The editor: the summary line, optionally the preset cards, then the checklist. */
export function EquipmentEditor({
  value,
  onChange,
  onChoosePreset,
  onNotSure,
  presets,
  plates,
  platesRowRef,
}: {
  value: EquipmentValue;
  onChange: (v: EquipmentValue) => void;
  onChoosePreset: (id: PresetId) => void;
  /** "I'm not sure what's here"; omitted, the link isn't offered. */
  onNotSure?: () => void;
  /** Show the preset cards above the checklist. */
  presets: boolean;
  /** The plate controls (1.5): given only while the server stores plates (app-config `gymPlates`). */
  plates?: PlatesEdit;
  /** The "Plates you have" row's ref (focus returns there from the checklist). */
  platesRowRef?: PlatesRowRef;
}) {
  const { t } = useTheme();
  return (
    <View style={{ gap: 20 }} testID="equipment-editor">
      <Text testID="equipment-summary" style={[body, { color: t.text, fontFamily: fonts.body600 }]}>
        {presetSummary(value)}
      </Text>
      {presets ? (
        <View style={{ gap: 8 }} testID="equipment-presets">
          <Text accessibilityRole="header" style={[sectionLabel, { color: t.muted }]}>
            {gymsCopy['gyms.preset.label']}
          </Text>
          {/* With the summary on "Custom (from …)" no card is checked: the profile is none of them. */}
          <PresetCards value={isCustomised(value) ? null : value.preset} onChange={onChoosePreset} />
        </View>
      ) : null}
      <EquipmentChecklist value={value} onChange={onChange} onNotSure={onNotSure} plates={plates} />
      {plates ? <PlatesHaveRow edit={plates} rowRef={platesRowRef} /> : null}
    </View>
  );
}

/** "I'm not sure what's here", then the three groups and "Other equipment". */
export function EquipmentChecklist({
  value,
  onChange,
  onNotSure,
  plates,
}: {
  value: EquipmentValue;
  onChange: (v: EquipmentValue) => void;
  /** "I'm not sure what's here"; omitted, the link isn't offered. */
  onNotSure?: () => void;
  /** The "Plate-loaded" switch under each ticked plate-loadable family; omitted, none. */
  plates?: PlatesEdit;
}) {
  const { t } = useTheme();
  const units = useProfile((s) => s.profile?.units) ?? 'imperial';
  const eq = value.equipment as Record<string, Record<string, unknown> | undefined>;
  const edit = (next: EquipmentProfileValue) => onChange(withEquipment(value, next));
  const others = unknownFamilies(value.equipment);

  const group = (title: string, families: readonly (typeof EQUIPMENT_FAMILIES)[number][]) => (
    <View style={{ gap: 8 }} key={title}>
      <Text accessibilityRole="header" style={[sectionLabel, { color: t.muted, paddingHorizontal: 6 }]}>
        {title}
      </Text>
      <View style={[styles.card, { backgroundColor: t.surface }]}>
        {families.map((f, i) => {
          const on = eq[f] !== undefined;
          return (
            <View key={f} style={i < families.length - 1 ? { borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: t.border } : null}>
              <Pressable
                testID={`family-${f}`}
                accessibilityRole="checkbox"
                accessibilityLabel={FAMILY_LABELS[f]}
                accessibilityState={{ checked: on }}
                onPress={() => edit(toggleFamily(value.equipment, f, !on, value.preset))}
                style={({ pressed }) => [styles.check, { opacity: pressed ? 0.85 : 1 }]}
              >
                <Icon name={on ? 'check_box' : 'check_box_outline_blank'} filled={on} color={on ? t.accent : t.muted} />
                <Text style={[body, { color: t.text, flex: 1, fontFamily: on ? fonts.body600 : fonts.body500 }]}>{FAMILY_LABELS[f]}</Text>
              </Pressable>
              {on && isAttrFamily(f) ? (
                <AttrRow
                  family={f}
                  attrs={eq[f] ?? {}}
                  units={units}
                  onSet={(v) => edit(setAttr(value.equipment, f, v, value.preset))}
                />
              ) : null}
              {on && plates && isPlateFamily(f) ? <PlateMachineRow family={f} edit={plates} /> : null}
            </View>
          );
        })}
      </View>
    </View>
  );

  return (
    <View style={{ gap: 20 }} testID="equipment-checklist">
      {onNotSure ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={gymsCopy['equip.notSure']}
          onPress={onNotSure}
          style={({ pressed }) => [styles.link, { opacity: pressed ? 0.85 : 1 }]}
        >
          <Icon name="help" size={20} color={t.accent} />
          <Text style={[label, { color: t.accent, fontFamily: fonts.body600, flexShrink: 1, textDecorationLine: 'underline' }]}>
            {gymsCopy['equip.notSure']}
          </Text>
        </Pressable>
      ) : null}
      {group(gymsCopy['equip.group.machines'], EQUIP_GROUPS.machines)}
      {group(gymsCopy['equip.group.free'], EQUIP_GROUPS.free)}
      {group(gymsCopy['equip.group.cardio'], EQUIP_GROUPS.cardio)}
      {others.length > 0 ? (
        <View style={{ gap: 8 }} testID="equipment-other">
          <Text accessibilityRole="header" style={[sectionLabel, { color: t.muted, paddingHorizontal: 6 }]}>
            {gymsCopy['equip.other']}
          </Text>
          <View style={[styles.card, styles.other, { backgroundColor: t.surface }]} accessible>
            <Text style={[caption, { color: t.muted }]}>{gymsCopy['equip.other.kept']}</Text>
          </View>
        </View>
      ) : null}
    </View>
  );
}

const isAttrFamily = (f: string): f is AttrFamily => (ATTR_FAMILIES as readonly string[]).includes(f);

/** One family's attribute row: chips or a stepper, plus "Not sure" (keeps the preset's value, else D10's). */
function AttrRow({
  family,
  attrs,
  units,
  onSet,
}: {
  family: AttrFamily;
  attrs: Record<string, unknown>;
  units: 'imperial' | 'metric';
  onSet: (v: unknown) => void;
}) {
  const { t } = useTheme();
  const notSure = <Chip key="notSure" text={gymsCopy['equip.attr.notSure']} on={false} role="button" onPress={() => onSet('notSure')} />;
  let title: string;
  let control: ReactNode;
  if (family === 'leg-curl') {
    title = gymsCopy['equip.legCurl.label'];
    const v = (attrs.variants as string[] | undefined) ?? [];
    const current = v.length === 2 ? 'both' : v[0];
    control = (
      <View accessibilityRole="radiogroup" accessibilityLabel={title} style={styles.chips}>
        {(['seated', 'lying', 'both'] as const).map((k) => (
          <Chip key={k} text={gymsCopy[`equip.legCurl.${k}`]} on={current === k} onPress={() => onSet(k)} />
        ))}
        {notSure}
      </View>
    );
  } else if (family === 'bench') {
    title = gymsCopy['equip.bench.label'];
    const adj = attrs.adjustable;
    control = (
      <View accessibilityRole="radiogroup" accessibilityLabel={title} style={styles.chips}>
        <Chip text={gymsCopy['equip.bench.yes']} on={adj === true} onPress={() => onSet(true)} />
        <Chip text={gymsCopy['equip.bench.no']} on={adj === false} onPress={() => onSet(false)} />
        {notSure}
      </View>
    );
  } else if (family === 'calf-raise') {
    title = gymsCopy['equip.calfRaise.label'];
    const v = (attrs.variants as string[] | undefined) ?? [];
    const current = v.length === 2 ? 'both' : v[0];
    control = (
      <View accessibilityRole="radiogroup" accessibilityLabel={title} style={styles.chips}>
        {(['standing', 'seated', 'both'] as const).map((k) => (
          <Chip key={k} text={gymsCopy[`equip.calfRaise.${k}`]} on={current === k} onPress={() => onSet(k)} />
        ))}
        {notSure}
      </View>
    );
  } else if (family === 'rack') {
    title = gymsCopy['equip.rack.label'];
    const s = attrs.safeties;
    control = (
      <View accessibilityRole="radiogroup" accessibilityLabel={title} style={styles.chips}>
        <Chip text={gymsCopy['equip.rack.yes']} on={s === true} onPress={() => onSet(true)} />
        <Chip text={gymsCopy['equip.rack.no']} on={s === false} onPress={() => onSet(false)} />
        {/* Not sure is a stored answer here (safeties unset), so it shows as picked */}
        <Chip key="notSure" text={gymsCopy['equip.attr.notSure']} on={s !== true && s !== false} onPress={() => onSet('notSure')} />
      </View>
    );
  } else if (family === 'dumbbells' || family === 'kettlebells') {
    const kb = family === 'kettlebells';
    title = gymsCopy[kb ? 'equip.kettlebells.label' : 'equip.dumbbells.label'];
    const lb = typeof attrs.maxLb === 'number' ? attrs.maxLb : null;
    const shown = lb === null ? null : dumbbellsForDisplay(lb, units);
    // Steps are 5 lb in the stored value; kg users see each step rounded to 2 kg.
    const base = lb ?? (kb ? 35 : 50);
    control = (
      <View style={styles.chips}>
        <Stepper
          title={title}
          text={shown ? `${shown.value} ${shown.unit}` : '—'}
          less={gymsCopy[kb ? 'equip.kettlebells.less' : 'equip.dumbbells.less']}
          more={gymsCopy[kb ? 'equip.kettlebells.more' : 'equip.dumbbells.more']}
          canLess={base > DUMBBELLS_MIN_LB}
          canMore={base < DUMBBELLS_MAX_LB}
          onLess={() => onSet(base - DUMBBELLS_STEP_LB)}
          onMore={() => onSet(base + DUMBBELLS_STEP_LB)}
        />
        {notSure}
      </View>
    );
  } else {
    title = gymsCopy['equip.treadmill.label'];
    const pct = typeof attrs.maxInclinePct === 'number' ? attrs.maxInclinePct : null;
    const base = pct ?? 12;
    control = (
      <View style={styles.chips}>
        <Stepper
          title={title}
          text={pct === null ? '—' : `${pct}%`}
          less={gymsCopy['equip.treadmill.less']}
          more={gymsCopy['equip.treadmill.more']}
          canLess={base > INCLINE_MIN_PCT}
          canMore={base < INCLINE_MAX_PCT}
          onLess={() => onSet(base - 1)}
          onMore={() => onSet(base + 1)}
        />
        {notSure}
      </View>
    );
  }
  return (
    <View testID={`attr-${family}`} style={styles.attr}>
      <Text style={[caption, { color: t.muted }]}>{title}</Text>
      {control}
    </View>
  );
}

function Chip({ text, on, onPress, role = 'radio' }: { text: string; on: boolean; onPress: () => void; role?: 'radio' | 'button' }) {
  const { t } = useTheme();
  return (
    <Pressable
      accessibilityRole={role}
      accessibilityLabel={text}
      accessibilityState={role === 'radio' ? { checked: on } : undefined}
      onPress={onPress}
      style={({ pressed }) => [
        styles.chip,
        { backgroundColor: on ? t.surfaceHi : t.surface2, borderColor: on ? t.accent : 'transparent', opacity: pressed ? 0.85 : 1 },
      ]}
    >
      {on ? <Icon name="check" size={18} color={t.accent} /> : null}
      <Text style={[label, { color: t.text, fontFamily: on ? fonts.body600 : fonts.body500 }]}>{text}</Text>
    </Pressable>
  );
}

function Stepper({
  title,
  text,
  less,
  more,
  canLess,
  canMore,
  onLess,
  onMore,
}: {
  title: string;
  text: string;
  less: string;
  more: string;
  canLess: boolean;
  canMore: boolean;
  onLess: () => void;
  onMore: () => void;
}) {
  const { t } = useTheme();
  const button = (name: string, word: string, enabled: boolean, onPress: () => void) => (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${word}, ${title}`}
      accessibilityState={{ disabled: !enabled }}
      disabled={!enabled}
      onPress={onPress}
      style={({ pressed }) => [styles.round, { backgroundColor: t.surfaceHi, opacity: enabled ? (pressed ? 0.85 : 1) : 0.4 }]}
    >
      <Icon name={name} color={t.text} />
    </Pressable>
  );
  return (
    <View style={styles.stepper}>
      {button('remove', less, canLess, onLess)}
      <Text
        accessibilityLabel={`${title}, ${text}`}
        maxFontSizeMultiplier={1.6}
        style={[body, styles.stepValue, { color: t.text, fontFamily: fonts.numeral600, fontVariant: ['tabular-nums'] }]}
      >
        {text}
      </Text>
      {button('add', more, canMore, onMore)}
    </View>
  );
}

const styles = StyleSheet.create({
  card: { borderRadius: radii.lg, overflow: 'hidden' },
  other: { paddingHorizontal: 18, paddingVertical: 12, gap: 2, minHeight: 56, justifyContent: 'center' },
  check: { flexDirection: 'row', alignItems: 'center', gap: 14, paddingHorizontal: 18, paddingVertical: 10, minHeight: 52 },
  link: { flexDirection: 'row', alignItems: 'center', gap: 8, minHeight: 48, paddingHorizontal: 6 },
  attr: { paddingLeft: 56, paddingRight: 18, paddingBottom: 14, gap: 8 },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, alignItems: 'center' },
  chip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    borderRadius: radii.full,
    borderWidth: 2,
    paddingHorizontal: 14,
    minHeight: 48,
  },
  stepper: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  stepValue: { minWidth: 64, textAlign: 'center' },
  round: { width: 48, height: 48, borderRadius: radii.full, alignItems: 'center', justifyContent: 'center' },
});
