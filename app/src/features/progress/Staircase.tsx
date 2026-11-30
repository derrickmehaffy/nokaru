import { StyleSheet, Text, View } from 'react-native';

import { useTheme } from '@/theme/ThemeProvider';
import { radii } from '@/theme/tokens';
import { body, caption, fonts, sectionLabel } from '@/theme/type';
import type { StaircaseView } from './staircase';

const TALLEST = 58;

/** The milestone staircase card (Progress mockups); the maths is staircase.ts. */
export function Staircase({ view, goalDate }: { view: StaircaseView; goalDate: string | null }) {
  const { t } = useTheme();
  return (
    <View style={[styles.card, { backgroundColor: t.surface }]}>
      <View style={styles.head}>
        <Text accessibilityRole="header" style={[sectionLabel, { color: t.muted }]}>
          Milestones
        </Text>
        <Text style={[caption, { color: t.muted, fontSize: 13 }]}>
          Goal <Text style={{ color: t.text, fontFamily: fonts.numeral600 }}>{view.goalLabel}</Text>
          {goalDate ? ` · ${goalDate}` : ''}
        </Text>
      </View>
      <View testID="staircase" accessible accessibilityRole="image" accessibilityLabel={view.spoken} style={styles.stairs}>
        {view.stairs.map((s, i) => (
          <View key={i} style={styles.col}>
            <View testID={`stair-${s.state}`} style={[styles.step, { height: TALLEST * s.height, backgroundColor: t.track }]}>
              <View style={{ width: `${s.fill * 100}%`, backgroundColor: s.goal ? t.gold : t.accent }} />
            </View>
          </View>
        ))}
      </View>
      <View style={styles.labels} importantForAccessibility="no-hide-descendants" accessibilityElementsHidden>
        {view.stairs.map((s, i) => (
          <Text
            key={i}
            numberOfLines={1}
            style={[caption, styles.label, { color: s.state === 'next' ? t.text : t.muted }]}
            maxFontSizeMultiplier={1.3}
          >
            {s.label}
          </Text>
        ))}
      </View>
      <Text testID="staircase-next" style={[body, { color: t.text }]}>
        {view.nextLabel ? (
          <>
            Next <Text style={{ fontFamily: fonts.numeral700 }}>{view.nextLabel}</Text> ·{' '}
            <Text style={{ fontFamily: fonts.numeral500 }}>{view.toGo}</Text> to go
          </>
        ) : (
          view.nextLine
        )}
      </Text>
      {view.bestLine ? <Text style={[caption, { color: t.muted }]}>{view.bestLine}</Text> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  card: { borderRadius: radii.lg, padding: 16, gap: 10 },
  head: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'baseline', gap: 8, flexWrap: 'wrap' },
  stairs: { flexDirection: 'row', alignItems: 'flex-end', gap: 4, height: TALLEST },
  col: { flex: 1 },
  step: { borderRadius: radii.sm, overflow: 'hidden', flexDirection: 'row' },
  labels: { flexDirection: 'row', gap: 4 },
  label: { flex: 1, textAlign: 'center', fontVariant: ['tabular-nums'] },
});
