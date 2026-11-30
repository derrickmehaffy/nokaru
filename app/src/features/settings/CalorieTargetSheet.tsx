/**
 * Settings › Daily targets › Calories: type a manual target (K6, A17), or go back to the computed
 * one. Saving is `saveCalorieTarget` (targets.ts); the screen shows what was saved
 * (`target.saved` / `target.clamped`).
 */
import { useState } from 'react';
import { Text } from 'react-native';

import { Button, Field } from '@/auth/ui/kit';
import { useTheme } from '@/theme/ThemeProvider';
import { body, title as titleStyle } from '@/theme/type';
import { settingsCopy } from './copy';
import { parseCalories } from './targets';
import { Sheet } from './ui';

export function CalorieTargetSheet({
  current,
  override,
  busy,
  onSave,
  onDismiss,
}: {
  /** The target shown now (kcal). */
  current: number | null;
  /** Whether a manual target is set (Use auto target is offered). */
  override: boolean;
  busy: boolean;
  onSave: (requested: number | null) => void;
  onDismiss: () => void;
}) {
  const { t } = useTheme();
  const [text, setText] = useState(current === null ? '' : String(current));
  const value = parseCalories(text);
  return (
    <Sheet onDismiss={() => (busy ? undefined : onDismiss())}>
      <Text accessibilityRole="header" style={[titleStyle, { color: t.text }]}>
        {settingsCopy['settings.calories.title']}
      </Text>
      <Text style={[body, { color: t.muted }]}>{settingsCopy['settings.calories.help']}</Text>
      <Field
        label={settingsCopy['settings.calories.field']}
        value={text}
        onChangeText={setText}
        keyboardType="number-pad"
        testID="calorie-input"
        maxLength={5}
        returnKeyType="done"
        onSubmitEditing={() => (value !== null ? onSave(value) : undefined)}
      />
      <Button title={settingsCopy['settings.calories.save']} busy={busy} disabled={value === null} onPress={() => value !== null && onSave(value)} />
      {override ? (
        <Button variant="secondary" title={settingsCopy['settings.calories.auto']} disabled={busy} onPress={() => onSave(null)} />
      ) : null}
      <Button variant="plain" title="Cancel" disabled={busy} onPress={onDismiss} />
    </Sheet>
  );
}
