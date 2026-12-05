/**
 * Settings › Daily targets › Step ceiling (Research #522 S3, profile.md `stepRampCap`): how high the
 * automatic steps target may rise, 6,000–12,000 in steps of 1,000 (8,000 by default). Lowering it
 * below the current target never lowers the target: the ramp just holds there. The slow-loss
 * "+3,000 steps" offer is the user's own choice and keeps its own limit.
 */
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { Button } from '@/auth/ui/kit';
import { groupThousands } from '@/setup/targets';
import { useTheme } from '@/theme/ThemeProvider';
import { radii } from '@/theme/tokens';
import { body, caption, fonts, title as titleStyle } from '@/theme/type';
import { Icon } from '@/ui/Icon';
import { Sheet } from './ui';

export const STEP_CAP_DEFAULT = 8000;
export const STEP_CAP_CHOICES = [6000, 7000, 8000, 9000, 10000, 11000, 12000] as const;

export const stepCapCopy = {
  row: 'Step ceiling',
  rowSub: 'The steps target rises to at most this',
  title: 'Step ceiling',
  help: 'Every two weeks the steps target can rise by 1,000, up to this ceiling. Choosing a lower one never lowers your current target; it just stops rising.',
  choice: '{n} steps',
  default: '{n} steps (default)',
  cancel: 'Cancel',
} as const;

const label = (n: number) => (n === STEP_CAP_DEFAULT ? stepCapCopy.default : stepCapCopy.choice).replace('{n}', groupThousands(n));

export function StepCapSheet({ current, busy, onPick, onDismiss }: { current: number; busy: boolean; onPick: (n: number) => void; onDismiss: () => void }) {
  const { t } = useTheme();
  return (
    <Sheet onDismiss={() => (busy ? undefined : onDismiss())}>
      <Text accessibilityRole="header" style={[titleStyle, { color: t.text }]}>
        {stepCapCopy.title}
      </Text>
      <Text style={[caption, { color: t.muted }]}>{stepCapCopy.help}</Text>
      <View accessibilityRole="radiogroup" accessibilityLabel={stepCapCopy.title} style={{ gap: 6 }}>
        {STEP_CAP_CHOICES.map((n) => {
          const on = n === current;
          return (
            <Pressable
              key={n}
              testID={`step-cap-${n}`}
              accessibilityRole="radio"
              accessibilityLabel={label(n)}
              accessibilityState={{ checked: on, disabled: busy }}
              disabled={busy}
              onPress={() => onPick(n)}
              style={({ pressed }) => [styles.choice, { backgroundColor: on ? t.surfaceHi : t.surface2, opacity: pressed ? 0.85 : 1 }]}
            >
              <Text style={[body, { color: t.text, flex: 1, fontFamily: on ? fonts.body600 : fonts.body400 }]}>{label(n)}</Text>
              {on ? <Icon name="check" color={t.accent} /> : null}
            </Pressable>
          );
        })}
      </View>
      <Button variant="plain" title={stepCapCopy.cancel} disabled={busy} onPress={onDismiss} />
    </Sheet>
  );
}

const styles = StyleSheet.create({
  choice: { minHeight: 48, flexDirection: 'row', alignItems: 'center', gap: 8, borderRadius: radii.md, paddingHorizontal: 14 },
});
