/**
 * Building blocks for setup steps 1–2 (mockups Setup1-cover, Setup2-cover,
 * Setup2-inner). Heights are minimums so 200% font scale grows them; touch
 * targets are ≥48 dp; selection always shows an icon as well as colour.
 */
import { type ComponentRef, type ReactNode, type Ref } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, TextInput, View, useWindowDimensions, type TextInputProps } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import type { Units } from '@nokaru/shared';

import { useTheme } from '@/theme/ThemeProvider';
import { radii } from '@/theme/tokens';
import { body, caption, fonts, label, sectionLabel } from '@/theme/type';
import { Icon } from '@/ui/Icon';
import { WIDE_BREAKPOINT } from '@/ui/navItems';

import type { RevealTarget } from './targets';

/**
 * Setup steps that exist in this phase. Spec §8.1 has five; 3–5 (Health
 * Connect, gym plan, reminders) arrive in later phases, and the counter
 * grows with them.
 */
export const SETUP_STEPS = 3;

/** Hero numbers stop growing here (constraints: maxFontSizeMultiplier 1.6). */
export const HERO_MAX_SCALE = 1.6;

export function useSetupLayout() {
  const { width, fontScale } = useWindowDimensions();
  return {
    wide: width >= WIDE_BREAKPOINT,
    /** Large text: side-by-side tiles stack so nothing clips at 360 dp. */
    stack: fontScale >= 1.3,
  };
}

/**
 * Scrolling frame. Cover: one 20 dp-padded column with the actions at the
 * bottom. Inner (≥600 dp): with `aside`, the Setup2-inner two-pane layout
 * (280 dp panel + form column); without, a centred column of at most 520 dp.
 */
export function SetupScreen({
  children,
  actions,
  aside,
  testID,
  scrollRef,
}: {
  children: ReactNode;
  actions: ReactNode;
  aside?: ReactNode;
  testID?: string;
  /** The scroll, for a step that brings a field into view (step 1's "Still to answer"). */
  scrollRef?: Ref<ComponentRef<typeof ScrollView>>;
}) {
  const { t } = useTheme();
  const insets = useSafeAreaInsets();
  const { wide } = useSetupLayout();
  const twoPane = wide && aside != null;

  // The actions are a sticky footer outside the scroll, so Continue / Finish are never
  // below the fold or under the navigation bar: it pads itself by the bottom inset
  // (two-pane: the frame already does), and the scroll content stops above it.
  const footerPad = (twoPane ? 0 : insets.bottom) + 12;
  const column = (
    <View style={{ flex: 1 }}>
      <ScrollView
        ref={scrollRef}
        testID="setup-scroll"
        style={{ flex: 1 }}
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={[
          styles.scroll,
          {
            paddingTop: (twoPane ? 0 : insets.top) + (twoPane ? 40 : 24),
            paddingBottom: 16,
            paddingLeft: twoPane ? 8 : 20,
            paddingRight: twoPane ? 24 : 20,
          },
        ]}
      >
        <View style={[styles.column, wide && !twoPane && { maxWidth: 520 }]}>{children}</View>
      </ScrollView>
      <View
        testID="setup-footer"
        style={{
          paddingTop: 12,
          paddingBottom: footerPad,
          paddingLeft: twoPane ? 8 : 20,
          paddingRight: twoPane ? 24 : 20,
          backgroundColor: t.bg,
        }}
      >
        <View style={[styles.column, { flexGrow: 0 }, wide && !twoPane && { maxWidth: 520 }]}>{actions}</View>
      </View>
    </View>
  );

  return (
    <View testID={testID} style={{ flex: 1, backgroundColor: t.bg }}>
      {twoPane ? (
        <View testID="setup-two-pane" style={[styles.twoPane, { paddingTop: insets.top, paddingBottom: insets.bottom }]}>
          <View style={styles.aside}>{aside}</View>
          {column}
        </View>
      ) : (
        column
      )}
    </View>
  );
}

/** The progress strip and "Step N of M" ("· optional" on a step that can be skipped). */
export function StepProgress({ step, optional = false }: { step: number; optional?: boolean }) {
  const { t } = useTheme();
  return (
    <View style={{ gap: 12 }} accessible accessibilityLabel={`Step ${step} of ${SETUP_STEPS}${optional ? ', optional' : ''}`}>
      <View style={{ flexDirection: 'row', gap: 6 }}>
        {Array.from({ length: SETUP_STEPS }, (_, i) => (
          <View key={i} style={[styles.bar, { backgroundColor: i < step ? t.accent : t.track }]} />
        ))}
      </View>
      <Text style={[sectionLabel, { color: t.muted }]}>{`Step ${step} of ${SETUP_STEPS}${optional ? ' · optional' : ''}`}</Text>
    </View>
  );
}

export function StepTitle({ title, sub, big }: { title: string; sub: string; big?: boolean }) {
  const { t } = useTheme();
  return (
    <View style={{ gap: 8 }}>
      <Text
        accessibilityRole="header"
        maxFontSizeMultiplier={HERO_MAX_SCALE}
        style={{ fontFamily: fonts.numeral700, fontSize: big ? 40 : 26, lineHeight: big ? 44 : 30, color: t.text }}
      >
        {title}
      </Text>
      <Text style={[body, { color: t.muted }]}>{sub}</Text>
    </View>
  );
}

export function Card({ children, style }: { children: ReactNode; style?: object }) {
  const { t } = useTheme();
  return <View style={[styles.card, { backgroundColor: t.surface }, style]}>{children}</View>;
}

export function CardLabel({ children, color }: { children: string; color?: string }) {
  const { t } = useTheme();
  return (
    <Text style={[sectionLabel, { color: color ?? t.muted }]} accessible={false} importantForAccessibility="no">
      {children}
    </Text>
  );
}

export interface Choice<T extends string> {
  value: T;
  label: string;
  accessibilityLabel?: string;
}

/** Pill segmented radio group (Sex, Units). The selected pill is filled and has a check. */
export function Segmented<T extends string>({
  label: groupLabel,
  choices,
  value,
  onChange,
  compact,
}: {
  label: string;
  choices: readonly Choice<T>[];
  value: T | null;
  onChange: (v: T) => void;
  compact?: boolean;
}) {
  const { t } = useTheme();
  return (
    <View accessibilityRole="radiogroup" accessibilityLabel={groupLabel} style={[styles.segmented, { backgroundColor: t.surface2 }]}>
      {choices.map((c) => {
        const on = c.value === value;
        return (
          <Pressable
            key={c.value}
            accessibilityRole="radio"
            accessibilityLabel={c.accessibilityLabel ?? c.label}
            accessibilityState={{ checked: on }}
            onPress={() => onChange(c.value)}
            style={[styles.segment, compact && { minHeight: 48 }, { backgroundColor: on ? t.accent : 'transparent' }]}
          >
            {on ? <Icon name="check" size={18} color={t.onAccent} /> : null}
            <Text style={[compact ? label : body, styles.segmentText, { color: on ? t.onAccent : t.text }]}>{c.label}</Text>
          </Pressable>
        );
      })}
    </View>
  );
}

const UNIT_CHOICES: readonly Choice<Units>[] = [
  // No-break spaces: at large font a label never splits ("lb ·" over "ft", QA 2 on #869)
  { value: 'imperial', label: 'lb · ft', accessibilityLabel: 'Imperial units' },
  { value: 'metric', label: 'kg · cm', accessibilityLabel: 'Metric units' },
];

export function UnitsToggle({ value, onChange }: { value: Units; onChange: (u: Units) => void }) {
  const { t } = useTheme();
  return (
    <View style={styles.unitsRow}>
      <Text style={[label, { color: t.muted, flexShrink: 1 }]}>Units</Text>
      {/* Grows to its own full line once the row wraps, so each label keeps its width */}
      <View style={{ minWidth: 200, flexGrow: 1 }}>
        <Segmented label="Units" choices={UNIT_CHOICES} value={value} onChange={onChange} compact />
      </View>
    </View>
  );
}

/** A big option row (activity at work): icon, title, sub, radio mark. */
export function OptionRow({
  icon,
  title,
  sub,
  selected,
  onPress,
}: {
  icon: string;
  title: string;
  sub: string;
  selected: boolean;
  onPress: () => void;
}) {
  const { t } = useTheme();
  return (
    <Pressable
      accessibilityRole="radio"
      accessibilityLabel={`${title}. ${sub}`}
      accessibilityState={{ checked: selected }}
      onPress={onPress}
      style={[
        styles.option,
        { backgroundColor: selected ? t.surfaceHi : t.surface2 },
        selected && { borderColor: t.accentSoft, borderWidth: 1 },
      ]}
    >
      <Icon name={icon} color={selected ? t.accent : t.muted} />
      <View style={{ flex: 1, gap: 2 }}>
        <Text style={[body, { color: t.text, fontFamily: fonts.body600 }]}>{title}</Text>
        <Text style={[caption, { color: t.muted }]}>{sub}</Text>
      </View>
      <Icon name={selected ? 'radio_button_checked' : 'radio_button_unchecked'} color={selected ? t.accent : t.muted} />
    </Pressable>
  );
}

/** A small error line under a field: icon + text in the text colour (never red alone). */
export function FieldError({ message }: { message?: string | null }) {
  const { t } = useTheme();
  if (!message) return null;
  return (
    <View style={styles.fieldError} accessibilityLiveRegion="polite">
      <Icon name="error" size={16} color={t.text} />
      <Text style={[caption, { color: t.text, flex: 1 }]}>{message}</Text>
    </View>
  );
}

/** A borderless numeric input in the numeral font (inside a tile). */
export function NumberInput({ size = 20, style, ...props }: TextInputProps & { size?: number }) {
  const { t } = useTheme();
  return (
    <TextInput
      keyboardType="decimal-pad"
      inputMode="decimal"
      maxFontSizeMultiplier={HERO_MAX_SCALE}
      placeholderTextColor={t.muted}
      selectionColor={t.accent}
      style={[
        {
          fontFamily: fonts.numeral700,
          fontSize: size,
          color: t.text,
          paddingVertical: 4,
          paddingHorizontal: 0,
          minHeight: 48,
          fontVariant: ['tabular-nums'],
          // The tile is borderless, so an underline marks the field (3:1, WCAG 1.4.11)
          borderBottomWidth: 1,
          borderBottomColor: t.inputBorder,
        },
        style,
      ]}
      {...props}
    />
  );
}

/** The targets reveal. `inner` is the Setup2-inner side panel (label above value). */
export function TargetsCard({
  targets,
  inner,
  placeholder,
}: {
  targets: RevealTarget[] | null;
  inner?: boolean;
  placeholder: string;
}) {
  const { t } = useTheme();
  const colorFor = (key: RevealTarget['key']) => (key === 'calories' ? t.accent : key === 'protein' ? t.protein : t.steps);
  return (
    <View
      accessibilityLabel="Your starting targets"
      style={[
        styles.targets,
        inner && styles.targetsInner,
        { backgroundColor: t.surfaceHi, borderColor: t.accentSoft },
      ]}
    >
      <Text style={[sectionLabel, { color: t.accent }]}>Your starting targets</Text>
      {targets == null ? (
        <View style={{ flexDirection: 'row', gap: 12, alignItems: 'center' }}>
          <Icon name="edit" color={t.muted} />
          <Text style={[body, { color: t.muted, flex: 1 }]}>{placeholder}</Text>
        </View>
      ) : (
        targets.map((g) => {
          const color = colorFor(g.key);
          const words = g.unit === '';
          const valueText = (
            <Text style={{ flexWrap: 'wrap' }}>
              <Text
                maxFontSizeMultiplier={HERO_MAX_SCALE}
                style={{
                  fontFamily: fonts.numeral700,
                  fontSize: words && !inner ? 26 : 40,
                  lineHeight: words && !inner ? 32 : 44,
                  color,
                  fontVariant: ['tabular-nums'],
                }}
              >
                {inner && words ? 'Baseline' : g.value}
              </Text>
              {g.unit ? (
                <Text maxFontSizeMultiplier={HERO_MAX_SCALE} style={{ fontFamily: fonts.body400, fontSize: 18, color: t.muted }}>
                  {` ${g.unit}`}
                </Text>
              ) : null}
            </Text>
          );
          const why = <Text style={[inner ? body : label, { color: t.muted }]}>{g.why}</Text>;
          return inner ? (
            <View key={g.key} style={{ gap: 6 }} accessible accessibilityLabel={`${g.label}: ${g.value} ${g.unit}. ${g.why}`}>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                <Icon name={g.icon} size={20} color={color} />
                <Text style={[sectionLabel, { color: t.muted }]}>{g.label}</Text>
              </View>
              {valueText}
              {why}
            </View>
          ) : (
            <View key={g.key} style={styles.targetRow} accessible accessibilityLabel={`${g.label}: ${g.value} ${g.unit}. ${g.why}`}>
              <View style={{ marginTop: 8 }}>
                <Icon name={g.icon} color={color} />
              </View>
              <View style={{ flex: 1, gap: 4 }}>
                {valueText}
                {why}
              </View>
            </View>
          );
        })
      )}
      {inner ? <View style={{ flexGrow: 1 }} /> : null}
      {inner ? (
        <View style={[styles.tune, { backgroundColor: t.surface }]}>
          <Icon name="tune" size={20} color={t.muted} />
          <Text style={[label, { color: t.muted, flex: 1 }]}>{ADJUST_NOTE}</Text>
        </View>
      ) : (
        <Text style={[caption, { color: t.muted }]}>{ADJUST_NOTE}</Text>
      )}
    </View>
  );
}

const ADJUST_NOTE =
  'You can change any of these in Settings. From week 4, the app may suggest small adjustments based on your trend, and you decide.';

/** The milestone staircase (inner): one step per milestone, tallest first. Decorative bars. */
export function Staircase({ count, startLabel, goalLabel, line }: { count: number; startLabel: string; goalLabel: string; line: string }) {
  const { t } = useTheme();
  const bars = Math.min(count, 24);
  return (
    <Card style={{ gap: 12 }}>
      <CardLabel>Milestones, every 5 lb</CardLabel>
      <View
        accessible
        accessibilityRole="image"
        accessibilityLabel={`${count} milestones from ${startLabel} to ${goalLabel}`}
        style={{ flexDirection: 'row', alignItems: 'flex-end', gap: 6, height: 120 }}
      >
        {Array.from({ length: bars }, (_, i) => (
          <View
            key={i}
            style={{
              flex: 1,
              height: 120 - (i * 100) / Math.max(bars, 1),
              borderTopLeftRadius: radii.sm,
              borderTopRightRadius: radii.sm,
              backgroundColor: t.track,
            }}
          />
        ))}
      </View>
      <View style={{ flexDirection: 'row', justifyContent: 'space-between' }} importantForAccessibility="no-hide-descendants">
        <Text style={[caption, { color: t.muted, fontFamily: fonts.numeral500 }]}>{startLabel}</Text>
        <Text style={[caption, { color: t.muted, fontFamily: fonts.numeral500 }]}>{goalLabel}</Text>
      </View>
      <Text style={[label, { color: t.muted }]}>{line}</Text>
    </Card>
  );
}

/** Square 56 dp back button (Setup2's bottom row). */
export function SquareBack({ onPress }: { onPress: () => void }) {
  const { t } = useTheme();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel="Back"
      onPress={onPress}
      style={[styles.squareBack, { backgroundColor: t.surface }]}
    >
      <Icon name="arrow_back" color={t.text} />
    </Pressable>
  );
}

const styles = StyleSheet.create({
  scroll: { flexGrow: 1 },
  column: { flexGrow: 1, width: '100%', alignSelf: 'center', gap: 20 },
  twoPane: { flex: 1, flexDirection: 'row' },
  aside: { width: 280, margin: 24, marginRight: 16 },
  bar: { flex: 1, height: 4, borderRadius: radii.full },
  card: { borderRadius: radii.md, paddingVertical: 14, paddingHorizontal: 18, gap: 8 },
  segmented: { flexDirection: 'row', gap: 6, padding: 4, borderRadius: radii.md },
  segment: {
    flex: 1,
    minHeight: 48,
    borderRadius: radii.md,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    paddingHorizontal: 8,
    paddingVertical: 6,
  },
  segmentText: { fontFamily: fonts.body600, textAlign: 'center', flexShrink: 1 },
  unitsRow: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
  option: {
    minHeight: 56,
    borderRadius: radii.md,
    paddingVertical: 10,
    paddingHorizontal: 14,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    borderWidth: 1,
    borderColor: 'transparent',
  },
  fieldError: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  targets: { borderRadius: radii.lg, borderWidth: 1, paddingVertical: 18, paddingLeft: 16, paddingRight: 18, gap: 14 },
  targetsInner: { flex: 1, paddingVertical: 32, paddingHorizontal: 28, gap: 28 },
  targetRow: { flexDirection: 'row', gap: 12, alignItems: 'flex-start' },
  tune: { flexDirection: 'row', gap: 10, alignItems: 'flex-start', padding: 14, borderRadius: radii.md },
  squareBack: { width: 56, height: 56, borderRadius: radii.md, alignItems: 'center', justifyContent: 'center' },
});
