import { StyleSheet, View } from 'react-native';

import { useTheme } from '@/theme/ThemeProvider';
import { radii } from '@/theme/tokens';

const STRIPES = 24;

/**
 * The meal-segment bar: one segment per meal (seg1–4 tints, cycling) up to a target
 * tick. Past the target the bar continues as a neutral hatched segment, never red.
 */
export function SegmentBar({ segments, target }: { segments: number[]; target: number | null }) {
  const { t } = useTheme();
  const tints = [t.seg1, t.seg2, t.seg3, t.seg4];
  const eaten = segments.reduce((a, b) => a + b, 0);
  const scale = Math.max(target ?? 0, eaten, 1);
  const pct = (n: number) => `${(n / scale) * 100}%` as const;

  // Segments are cut at the target; whatever lies past it is the hatched overflow.
  let used = 0;
  const parts: { w: number; tint: string }[] = [];
  segments.forEach((kcal, i) => {
    const room = target == null ? kcal : Math.max(0, target - used);
    const w = Math.min(kcal, room);
    used += kcal;
    if (w > 0) parts.push({ w, tint: tints[i % tints.length] });
  });
  const overflow = target != null && eaten > target ? eaten - target : 0;

  return (
    // Decorative: the hero's label carries the numbers.
    <View testID="segment-track" accessible={false} style={[styles.track, { backgroundColor: t.track }]}>
      {parts.map((p, i) => (
        // The 2 px divider is a border inside the segment's own width, so widths sum to 100%.
        <View
          key={i}
          testID="segment"
          style={[
            styles.segment,
            { width: pct(p.w), backgroundColor: p.tint, borderRightColor: t.track },
            (i < parts.length - 1 || overflow > 0) && styles.divider,
          ]}
        />
      ))}
      {overflow > 0 ? (
        <View testID="segment-overflow" style={[styles.segment, styles.hatch, { width: pct(overflow), backgroundColor: t.surface2 }]}>
          {Array.from({ length: STRIPES }, (_, i) => (
            <View key={i} style={[styles.stripe, { left: i * 8 - 8, backgroundColor: t.muted }]} />
          ))}
        </View>
      ) : null}
      {target != null ? (
        <View testID="target-tick" style={[styles.tick, { left: pct(target), backgroundColor: t.text }]} />
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  track: { height: 16, borderRadius: radii.sm, flexDirection: 'row', overflow: 'hidden' },
  segment: { height: '100%' },
  divider: { borderRightWidth: 2 },
  hatch: { overflow: 'hidden' },
  stripe: { position: 'absolute', top: -6, width: 3, height: 28, opacity: 0.55, transform: [{ rotate: '35deg' }] },
  tick: { position: 'absolute', top: 0, bottom: 0, width: 2, marginLeft: -1 },
});
