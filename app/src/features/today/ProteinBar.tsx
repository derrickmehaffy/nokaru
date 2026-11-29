import { StyleSheet, Text, View } from 'react-native';

import { useTheme } from '@/theme/ThemeProvider';
import { radii } from '@/theme/tokens';
import { fonts, label } from '@/theme/type';
import { HERO_MAX_SCALE } from './logic';

/** "95 / 145 g" with a thin bar (copy: today.protein). */
export function ProteinBar({ proteinG, target }: { proteinG: number; target: number | null }) {
  const { t } = useTheme();
  const p = Math.round(proteinG);
  const share = target ? Math.min(1, p / target) : 0;
  return (
    <View
      accessible
      accessibilityLabel={target ? `Protein ${p} of ${target} grams` : `Protein ${p} grams`}
      style={{ gap: 6 }}
    >
      <View style={styles.row}>
        <Text maxFontSizeMultiplier={HERO_MAX_SCALE} style={[label, { color: t.muted }]}>
          Protein
        </Text>
        <Text maxFontSizeMultiplier={HERO_MAX_SCALE} style={[styles.value, { color: t.muted }]}>
          <Text style={{ color: t.text, fontFamily: fonts.numeral700 }}>{p}</Text>
          {target ? ` / ${target} g` : ' g'}
        </Text>
      </View>
      <View style={[styles.track, { backgroundColor: t.track }]}>
        <View style={[styles.fill, { width: `${share * 100}%`, backgroundColor: t.protein }]} />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'baseline' },
  value: { ...label, fontFamily: fonts.numeral500, fontVariant: ['tabular-nums'] },
  track: { height: 6, borderRadius: radii.full, overflow: 'hidden' },
  fill: { height: '100%', borderRadius: radii.full },
});
