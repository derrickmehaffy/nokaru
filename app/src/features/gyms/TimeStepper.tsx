/**
 * A time stepper for the hours editor (brief §1.6): Earlier / Later in 15-minute steps,
 * 48 dp buttons, the value in the locale's clock. The opening stepper runs 00:00–23:45;
 * the closing one 00:15–24:00, with 24:00 shown as "Midnight (end of day)". Hours past
 * midnight are the interval's own toggle, not a later step here.
 */
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { useTheme } from '@/theme/ThemeProvider';
import { radii } from '@/theme/tokens';
import { body, fonts, sectionLabel } from '@/theme/type';
import { Icon } from '@/ui/Icon';
import { gymsCopy } from './copy';
import { formatTime, TIME_STEPS } from './hours';

const OPEN_STEPS = TIME_STEPS.slice(0, -1);
const CLOSE_STEPS = TIME_STEPS.slice(1);

/** How a stepper shows a time: 24:00 is "Midnight (end of day)". */
export function stepperTime(v: string, uses24h: boolean): string {
  return v === '24:00' ? gymsCopy['hours.midnight'] : formatTime(v, uses24h, true);
}

export function TimeStepper({
  kind,
  value,
  uses24h,
  onChange,
  testID,
}: {
  kind: 'open' | 'close';
  value: string;
  uses24h: boolean;
  onChange: (v: string) => void;
  testID?: string;
}) {
  const { t } = useTheme();
  const steps = kind === 'open' ? OPEN_STEPS : CLOSE_STEPS;
  // A stored value off the 15-minute grid steps to its neighbours on it.
  const at = steps.indexOf(value);
  const upper = at >= 0 ? at + 1 : steps.findIndex((s) => s > value);
  const lower = at >= 0 ? at - 1 : (upper >= 0 ? upper : steps.length) - 1;
  const canEarlier = lower >= 0;
  const canLater = upper >= 0 && upper < steps.length;
  const name = gymsCopy[kind === 'open' ? 'hours.open.label' : 'hours.close.label'];
  const shown = stepperTime(value, uses24h);
  return (
    <View style={{ gap: 6 }} testID={testID}>
      <Text style={[sectionLabel, { color: t.muted }]} accessible={false} importantForAccessibility="no">
        {name}
      </Text>
      <View style={[styles.stepper, { backgroundColor: t.surface2 }]}>
        <StepButton
          icon="remove"
          label={gymsCopy[kind === 'open' ? 'hours.open.earlier' : 'hours.close.earlier']}
          disabled={!canEarlier}
          onPress={() => onChange(steps[lower])}
        />
        <Text
          accessibilityLabel={`${name}, ${shown}`}
          maxFontSizeMultiplier={1.6}
          style={[body, styles.value, { color: t.text, fontFamily: fonts.numeral600, fontVariant: ['tabular-nums'] }]}
        >
          {shown}
        </Text>
        <StepButton
          icon="add"
          label={gymsCopy[kind === 'open' ? 'hours.open.later' : 'hours.close.later']}
          disabled={!canLater}
          onPress={() => onChange(steps[upper])}
        />
      </View>
    </View>
  );
}

function StepButton({ icon, label, disabled, onPress }: { icon: string; label: string; disabled: boolean; onPress: () => void }) {
  const { t } = useTheme();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled }}
      disabled={disabled}
      onPress={onPress}
      style={styles.btn}
    >
      <Icon name={icon} color={disabled ? t.muted : t.text} />
    </Pressable>
  );
}

const styles = StyleSheet.create({
  stepper: { flexDirection: 'row', alignItems: 'center', borderRadius: radii.md },
  btn: { minWidth: 48, minHeight: 48, alignItems: 'center', justifyContent: 'center' },
  value: { flex: 1, textAlign: 'center', paddingVertical: 6 },
});
