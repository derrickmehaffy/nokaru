import { Pressable, StyleSheet, Text, View } from 'react-native';

import { useTheme } from '@/theme/ThemeProvider';
import { radii } from '@/theme/tokens';
import { caption, display, fonts, label } from '@/theme/type';
import { Icon } from '@/ui/Icon';
import { groupThousands, HERO_MAX_SCALE, type HeroState } from './logic';
import { ProteinBar } from './ProteinBar';
import { SegmentBar } from './SegmentBar';
import { weekAverageCopy, type WeekAverage } from './weekAverage';


/**
 * "830 kcal left" / "~200 over" / "Right around your target", the meal-segment bar
 * and the protein bar. Over target is the plain text colour, never red (spec §4).
 */
export function Hero({
  state,
  eaten,
  target,
  segments,
  proteinG,
  proteinTarget,
  week,
  onOpen,
}: {
  state: HeroState | null;
  eaten: number;
  target: number | null;
  segments: number[];
  proteinG: number;
  proteinTarget: number | null;
  /** The past 7 days' average against the target (weekly-budget.md K1); null with too few logged days. */
  week?: WeekAverage | null;
  /** Tapping the total opens the nutrition details (owner request). */
  onOpen?: () => void;
}) {
  const { t } = useTheme();
  let big: string;
  let unit: string;
  if (!state || target == null) {
    big = groupThousands(eaten);
    unit = 'kcal eaten';
  } else if (state.kind === 'left') {
    big = groupThousands(state.n);
    unit = 'kcal left';
  } else if (state.kind === 'over') {
    big = `~${groupThousands(state.n)}`;
    unit = 'over';
  } else {
    big = '';
    unit = 'Right around your target';
  }
  const a11y = big ? `${big} ${unit}` : unit;
  const ratioA11y = target != null ? `${groupThousands(eaten)} of ${groupThousands(target)} kcal` : null;
  const topInner = (
    <>
      <View accessible accessibilityLabel={a11y} style={styles.headline}>
        {big ? (
          <Text testID="hero-number" maxFontSizeMultiplier={HERO_MAX_SCALE} style={[styles.number, { color: t.text }]}>
            {big}
          </Text>
        ) : null}
        <Text maxFontSizeMultiplier={HERO_MAX_SCALE} style={[big ? styles.unit : styles.atText, { color: big ? t.muted : t.text }]}>
          {unit}
        </Text>
      </View>
      {target != null ? (
        <Text
          maxFontSizeMultiplier={HERO_MAX_SCALE}
          accessibilityLabel={ratioA11y ?? undefined}
          style={[styles.ratio, { color: t.muted }]}
        >
          {groupThousands(eaten)} / {groupThousands(target)}
        </Text>
      ) : null}
    </>
  );

  return (
    <View
      testID="hero"
      style={[styles.card, { backgroundColor: t.surfaceHi, borderColor: t.accentSoft }]}
    >
      {onOpen ? (
        <Pressable
          testID="hero-open"
          accessibilityRole="button"
          accessibilityLabel={[a11y, ratioA11y].filter(Boolean).join(', ')}
          accessibilityHint="Opens nutrition details"
          onPress={onOpen}
          style={styles.top}
        >
          {topInner}
          <Icon name="chevron_right" size={20} color={t.muted} />
        </Pressable>
      ) : (
        <View style={styles.top}>{topInner}</View>
      )}
      <SegmentBar segments={segments} target={target} />
      {state?.kind === 'over' ? (
        <Text maxFontSizeMultiplier={HERO_MAX_SCALE} style={[caption, { color: t.muted }]}>
          The week is what counts.
        </Text>
      ) : null}
      {week && target != null ? (
        <Text
          testID="hero-week"
          maxFontSizeMultiplier={HERO_MAX_SCALE}
          accessibilityLabel={weekAverageCopy.a11y(groupThousands(week.avgKcal), week.days, groupThousands(target))}
          style={[caption, { color: t.muted }]}
        >
          {weekAverageCopy.line(groupThousands(week.avgKcal), week.days, groupThousands(target))}
        </Text>
      ) : null}
      <ProteinBar proteinG={proteinG} target={proteinTarget} />
    </View>
  );
}

const styles = StyleSheet.create({
  card: { borderRadius: radii.lg, borderWidth: 1, padding: 20, gap: 14 },
  top: { flexDirection: 'row', alignItems: 'flex-end', justifyContent: 'space-between', flexWrap: 'wrap', gap: 8 },
  headline: { flexDirection: 'row', alignItems: 'baseline', flexWrap: 'wrap', gap: 8, flexShrink: 1 },
  number: { ...display },
  unit: { fontFamily: fonts.body500, fontSize: 18, lineHeight: 24 },
  atText: { fontFamily: fonts.numeral600, fontSize: 26, lineHeight: 32 },
  ratio: { ...label, fontFamily: fonts.numeral500, fontVariant: ['tabular-nums'], paddingBottom: 6 },
});
