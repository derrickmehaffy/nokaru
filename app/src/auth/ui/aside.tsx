/** Left panels of the inner (unfolded) auth layouts: Login-inner and SignUp-inner. */
import { StyleSheet, Text, View } from 'react-native';

import { useTheme } from '@/theme/ThemeProvider';
import { radii } from '@/theme/tokens';
import { body, caption, fonts, label } from '@/theme/type';
import { BrandMark } from './kit';

function Tagline({ sub }: { sub: string }) {
  const { t } = useTheme();
  return (
    <View style={{ gap: 10 }}>
      <Text maxFontSizeMultiplier={1.6} style={[styles.tagline, { color: t.text }]}>
        {'Numbers first.\nNo noise, no guilt.'}
      </Text>
      <Text style={[body, { color: t.muted }]}>{sub}</Text>
    </View>
  );
}

/**
 * Decorative rings (calories, protein, steps) built from bordered circles:
 * colour arcs come from per-side border colours, rotated. No SVG dependency.
 */
function Rings() {
  const { t } = useTheme();
  const ring = (size: number, width: number, color: string, sides: number, rotate: number, track: string) => (
    <View
      style={{
        position: 'absolute',
        width: size,
        height: size,
        borderRadius: radii.full,
        borderWidth: width,
        borderColor: track,
        borderTopColor: color,
        borderRightColor: sides > 1 ? color : track,
        borderBottomColor: sides > 2 ? color : track,
        transform: [{ rotate: `${rotate}deg` }],
      }}
    />
  );
  return (
    <View style={styles.rings} accessible={false} importantForAccessibility="no-hide-descendants">
      {ring(208, 14, t.seg1, 2, 45, t.track)}
      {ring(150, 5, t.protein, 3, 0, t.track)}
      {ring(122, 5, t.steps, 2, -30, 'transparent')}
    </View>
  );
}

export function LoginAside() {
  return (
    <View style={styles.fill}>
      <BrandMark size={40} />
      <View style={styles.center}>
        <Rings />
      </View>
      <Tagline sub="Log a meal in two taps, follow a gym plan, and watch the trend, not the daily swings." />
    </View>
  );
}

const STEPS = [
  { n: 1, title: 'Create your account', sub: 'You are here.' },
  { n: 2, title: 'Verify your email', sub: 'We send a link to the address you give.' },
  { n: 3, title: 'Wait for approval', sub: 'Whoever runs this server lets you in.' },
];

export function SignUpAside() {
  const { t } = useTheme();
  return (
    <View style={styles.fill}>
      <BrandMark size={40} />
      <View style={[styles.center, { alignItems: 'stretch', gap: 8 }]}>
        {STEPS.map((s) => {
          const current = s.n === 1;
          return (
            <View
              key={s.n}
              accessible
              accessibilityLabel={`Step ${s.n} of 3: ${s.title}. ${s.sub}${current ? ' Current step.' : ''}`}
              style={[
                styles.step,
                current && { backgroundColor: t.surfaceHi, borderColor: t.accentSoft, borderWidth: 1 },
              ]}
            >
              <View style={[styles.stepNum, { backgroundColor: current ? t.accent : t.surface2 }]}>
                <Text style={[label, { fontFamily: fonts.numeral600, color: current ? t.onAccent : t.muted }]}>
                  {s.n}
                </Text>
              </View>
              <View style={{ flex: 1, gap: 2 }}>
                <Text style={[label, { fontSize: 15, lineHeight: 20, fontFamily: fonts.body600, color: t.text }]}>
                  {s.title}
                </Text>
                <Text style={[caption, { color: t.muted }]}>{s.sub}</Text>
              </View>
            </View>
          );
        })}
      </View>
      <Tagline sub="Your log lives on this server, not with us." />
    </View>
  );
}

const styles = StyleSheet.create({
  // flexGrow, not flex: a section never shrinks below its content (at 200% the tagline overlapped
  // the steps); the panel scrolls instead (kit.tsx)
  fill: { flexGrow: 1, gap: 24 },
  center: { flexGrow: 1, alignItems: 'center', justifyContent: 'center' },
  rings: { width: 208, height: 208, alignItems: 'center', justifyContent: 'center' },
  tagline: { fontFamily: fonts.numeral700, fontSize: 26, lineHeight: 30 },
  step: { flexDirection: 'row', gap: 12, padding: 14, borderRadius: radii.md, borderWidth: 1, borderColor: 'transparent' },
  // Grows with large text instead of clipping its number (was a fixed 32 × 32)
  stepNum: {
    minWidth: 32,
    minHeight: 32,
    paddingHorizontal: 6,
    // Its own size at the top of the step, not stretched to the step's height
    alignSelf: 'flex-start',
    borderRadius: radii.full,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
