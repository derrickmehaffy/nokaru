/**
 * Every chart's frame (docs/reference/accessible-charts.md §3, Research #503; PM 2026-12-02: required
 * for every new chart from 1.7):
 *
 * ```
 * [Section header]            accessibilityRole="header"
 * [Range switch, if any]      a radiogroup
 * [extra lines, if any]
 * [Chart drawing]             ONE accessible image; label = the summary; the drawing's parts hidden
 * [Summary sentence]          visible Text, uncapped: it scales to 200%
 * [Show as list]              48 dp; the values as plain uncapped rows, in order
 * ```
 *
 * - **One source of truth:** the summary is both the image's label and the visible line.
 * - **The list** carries every value, so the drawing's capped labels are acceptable (WCAG 1.1.1,
 *   1.3.1, 1.4.4) and colour is never the only way to read a value (1.4.1).
 * - The drawing is the caller's (react-native-svg primitives only, SEC-038); the frame wraps it in a
 *   `View` that holds the role and label and hides the SVG's descendants, since react-native-svg
 *   documents no accessibility props.
 */
import { useState, type ReactNode } from 'react';
import { Pressable, StyleSheet, Text, useWindowDimensions, View } from 'react-native';

import { useTheme } from '@/theme/ThemeProvider';
import { radii } from '@/theme/tokens';
import { body, fonts, label, sectionLabel } from '@/theme/type';
import { Icon } from '@/ui/Icon';
import { spokenText } from '@/units/display';

/** From this font scale the range switch gets its own row under the title (QA on #108). */
export const RANGE_STACK_FONT_SCALE = 1.3;

export interface ChartRangeOption<K extends string> {
  key: K;
  /** On the switch: "30d". */
  label: string;
  /** Spoken, and the header when `titleFromRange`: "Last 30 days". */
  title: string;
}

export interface ChartRow {
  key: string;
  /** "Nov 12", "Week of Nov 30", "Back". */
  label: string;
  /** "66.5 kg", "8,200 steps". */
  value: string;
  /** What a screen reader says for `value`, when it isn't the text (units in words); else the text, brackets never read. */
  spoken?: string;
}

export const chartFrameCopy = {
  showList: 'Show as list',
  hideList: 'Hide list',
  empty: 'Nothing to list yet.',
} as const;

export function ChartFrame<K extends string>({
  testID,
  title,
  ranges,
  summary,
  rows,
  extra,
  chartTestID,
  height,
  onWidth,
  children,
  footer,
  bare,
}: {
  testID: string;
  /** Inside another card (the body card's per-site trends): no card of its own. */
  bare?: boolean;
  title: string;
  ranges?: { options: readonly ChartRangeOption<K>[]; value: K; onChange: (k: K) => void; groupLabel: string; optionLabel?: (o: ChartRangeOption<K>) => string; optionTestID?: (k: K) => string };
  /** What the chart shows, in a sentence: the image's label and the visible line. */
  summary: string;
  /** The chart's values, in reading order, for "Show as list". */
  rows: readonly ChartRow[];
  /** Lines between the header and the drawing (a caller's own summary numbers). */
  extra?: ReactNode;
  /** The drawing's wrapper testID (kept from before the frame, for tests and QA). */
  chartTestID?: string;
  /** The drawing's height; omit for content-sized drawings (plain Views). */
  height?: number;
  /** Measured drawing width, for SVG geometry. */
  onWidth?: (w: number) => void;
  children: ReactNode;
  /** Lines under the list button (an info line). */
  footer?: ReactNode;
}) {
  const { t } = useTheme();
  const stacked = useWindowDimensions().fontScale >= RANGE_STACK_FONT_SCALE;
  const [open, setOpen] = useState(false);

  return (
    <View testID={testID} style={bare ? styles.bare : [styles.card, { backgroundColor: t.surface }]}>
      <View testID={`${testID}-head`} style={[styles.head, stacked && styles.headStacked]}>
        <Text accessibilityRole="header" style={[sectionLabel, { color: t.muted }]}>
          {title}
        </Text>
        {ranges ? (
          <View accessibilityRole="radiogroup" accessibilityLabel={ranges.groupLabel} style={[styles.switch, { backgroundColor: t.surface2 }]}>
            {ranges.options.map((r) => {
              const on = r.key === ranges.value;
              return (
                <Pressable
                  key={r.key}
                  testID={ranges.optionTestID?.(r.key)}
                  accessibilityRole="radio"
                  accessibilityLabel={ranges.optionLabel ? ranges.optionLabel(r) : r.title}
                  accessibilityState={{ checked: on }}
                  onPress={() => ranges.onChange(r.key)}
                  style={[styles.option, on && { backgroundColor: t.surfaceHi }]}
                >
                  <Text style={[label, { color: on ? t.text : t.muted, fontFamily: on ? fonts.body600 : fonts.body500 }]}>{r.label}</Text>
                </Pressable>
              );
            })}
          </View>
        ) : null}
      </View>
      {extra}
      <View
        testID={chartTestID ?? `${testID}-chart`}
        accessible
        accessibilityRole="image"
        accessibilityLabel={summary}
        onLayout={onWidth ? (e) => onWidth(Math.floor(e.nativeEvent.layout.width)) : undefined}
        style={height != null ? { height } : undefined}
      >
        <View importantForAccessibility="no-hide-descendants" accessibilityElementsHidden style={height != null ? { flex: 1 } : undefined}>
          {children}
        </View>
      </View>
      {/* The same sentence, visible and uncapped (no maxFontSizeMultiplier): it scales fully */}
      <Text testID={`${testID}-summary`} style={[body, { color: t.text }]}>
        {summary}
      </Text>
      <Pressable
        testID={`${testID}-list-toggle`}
        accessibilityRole="button"
        accessibilityLabel={open ? chartFrameCopy.hideList : chartFrameCopy.showList}
        accessibilityState={{ expanded: open }}
        onPress={() => setOpen((o) => !o)}
        style={({ pressed }) => [styles.toggle, { opacity: pressed ? 0.7 : 1 }]}
      >
        <Text style={[body, { color: t.accent, fontFamily: fonts.body600 }]}>{open ? chartFrameCopy.hideList : chartFrameCopy.showList}</Text>
        <Icon name={open ? 'expand_less' : 'expand_more'} color={t.accent} />
      </Pressable>
      {open ? (
        <View testID={`${testID}-list`} style={styles.list}>
          {rows.length === 0 ? (
            <Text style={[body, { color: t.muted }]}>{chartFrameCopy.empty}</Text>
          ) : (
            rows.map((r) => (
              <View key={r.key} accessible accessibilityLabel={`${r.label}, ${r.spoken ?? spokenText(r.value)}`} style={[styles.row, { borderColor: t.border }]}>
                <Text style={[body, { color: t.muted, flexShrink: 1 }]}>{r.label}</Text>
                <Text style={[body, { color: t.text, fontFamily: fonts.body600, flexShrink: 1, textAlign: 'right' }]}>{r.value}</Text>
              </View>
            ))
          )}
        </View>
      ) : null}
      {footer}
    </View>
  );
}

const styles = StyleSheet.create({
  card: { borderRadius: radii.lg, padding: 16, gap: 10 },
  bare: { gap: 6 },
  head: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 8, flexWrap: 'wrap' },
  headStacked: { flexDirection: 'column', alignItems: 'flex-start' },
  switch: { flexDirection: 'row', flexWrap: 'wrap', gap: 4, borderRadius: radii.full, padding: 4 },
  // 48 dp, the tap target itself (UX deep dive A1: 32 dp plus hitSlop measured 32 to TalkBack)
  option: { minHeight: 48, minWidth: 48, paddingHorizontal: 12, borderRadius: radii.full, alignItems: 'center', justifyContent: 'center' },
  toggle: { minHeight: 48, minWidth: 48, flexDirection: 'row', alignItems: 'center', gap: 4, alignSelf: 'flex-start' },
  list: { gap: 0 },
  row: { flexDirection: 'row', justifyContent: 'space-between', gap: 12, paddingVertical: 10, borderTopWidth: StyleSheet.hairlineWidth, flexWrap: 'wrap' },
});
