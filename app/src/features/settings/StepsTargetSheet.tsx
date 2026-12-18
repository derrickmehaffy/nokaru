/**
 * Settings › Daily targets › Steps (preferences.md §6): type the daily steps target by hand,
 * 0–100,000 as on the web. Saved like any profile change (offline too); the server records the
 * week of the change (`stepsChangedWeekOf`), so that week's automatic change isn't applied on top,
 * and the ramp carries on from here. A target above the step ceiling stands: it isn't clamped.
 */
import { useState } from 'react';
import { Text } from 'react-native';

import { Button, Field } from '@/auth/ui/kit';
import { useTheme } from '@/theme/ThemeProvider';
import { body, title as titleStyle } from '@/theme/type';
import { Sheet } from './ui';

export const STEPS_TARGET_MAX = 100_000;

export const stepsTargetCopy = {
  // App copy, new for sign-off (preferences.md §6)
  row: 'Steps',
  rowSub: 'Your daily steps target',
  notSet: 'Not set',
  title: 'Steps target',
  help: 'Set it by hand. Every two weeks it can still rise by 1,000, up to your step ceiling.',
  field: 'Steps a day',
  save: 'Save',
  cancel: 'Cancel',
} as const;

/** The typed target as a whole number of steps (commas and spaces allowed), or null when it's out of range. */
export function parseStepsTarget(text: string): number | null {
  const digits = text.replace(/[,\s]/g, '');
  if (!/^\d{1,6}$/.test(digits)) return null;
  const n = Number(digits);
  return n <= STEPS_TARGET_MAX ? n : null;
}

export function StepsTargetSheet({ current, busy, onSave, onDismiss }: { current: number | null; busy: boolean; onSave: (n: number) => void; onDismiss: () => void }) {
  const { t } = useTheme();
  const [text, setText] = useState(current === null ? '' : String(current));
  const value = parseStepsTarget(text);
  return (
    <Sheet onDismiss={() => (busy ? undefined : onDismiss())}>
      <Text accessibilityRole="header" style={[titleStyle, { color: t.text }]}>
        {stepsTargetCopy.title}
      </Text>
      <Text style={[body, { color: t.muted }]}>{stepsTargetCopy.help}</Text>
      <Field
        label={stepsTargetCopy.field}
        value={text}
        onChangeText={setText}
        keyboardType="number-pad"
        testID="steps-target-input"
        maxLength={7}
        returnKeyType="done"
        onSubmitEditing={() => (value !== null ? onSave(value) : undefined)}
      />
      <Button title={stepsTargetCopy.save} busy={busy} disabled={value === null} onPress={() => value !== null && onSave(value)} />
      <Button variant="plain" title={stepsTargetCopy.cancel} disabled={busy} onPress={onDismiss} />
    </Sheet>
  );
}
