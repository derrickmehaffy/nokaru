/**
 * Settings › Daily targets › Protein (1.8): type a manual daily protein target in grams, or go back
 * to the computed one, like the calorie target (CalorieTargetSheet). Saving is `saveProteinTarget`
 * (targets.ts); the protein day follows the target (proteinDayFor), as the check-in counts it.
 */
import { useState } from 'react';
import { Text } from 'react-native';

import { Button, Field } from '@/auth/ui/kit';
import { useTheme } from '@/theme/ThemeProvider';
import { body, title as titleStyle } from '@/theme/type';
import { settingsCopy } from './copy';
import { parseProtein } from './targets';
import { Sheet } from './ui';

export function ProteinTargetSheet({
  current,
  override,
  busy,
  onSave,
  onDismiss,
}: {
  /** The target shown now (grams). */
  current: number | null;
  /** Whether a manual target is set (Use Nokaru's target is offered). */
  override: boolean;
  busy: boolean;
  onSave: (requested: number | null) => void;
  onDismiss: () => void;
}) {
  const { t } = useTheme();
  const [text, setText] = useState(current === null ? '' : String(current));
  const value = parseProtein(text);
  return (
    <Sheet onDismiss={() => (busy ? undefined : onDismiss())}>
      <Text accessibilityRole="header" style={[titleStyle, { color: t.text }]}>
        {settingsCopy['settings.protein.title']}
      </Text>
      <Text style={[body, { color: t.muted }]}>{settingsCopy['settings.protein.help']}</Text>
      <Field
        label={settingsCopy['settings.protein.field']}
        value={text}
        onChangeText={setText}
        keyboardType="number-pad"
        testID="protein-input"
        maxLength={4}
        returnKeyType="done"
        onSubmitEditing={() => (value !== null ? onSave(value) : undefined)}
      />
      <Button title={settingsCopy['settings.protein.save']} busy={busy} disabled={value === null} onPress={() => value !== null && onSave(value)} />
      {override ? (
        <Button variant="secondary" title={settingsCopy['settings.protein.auto']} disabled={busy} onPress={() => onSave(null)} />
      ) : null}
      <Button variant="plain" title="Cancel" disabled={busy} onPress={onDismiss} />
    </Sheet>
  );
}
