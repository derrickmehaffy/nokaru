/**
 * The goal weight sheet, shared by Settings › Profile and the check-in's "Go back to losing weight"
 * offer (QA 2 on #1066, PM 2026-12-21). With `toLose` it is the switch from steady to losing: it
 * asks for a goal below the current weight, as steady's goal weight is the current weight itself.
 */
import { useState } from 'react';
import { Text } from 'react-native';
import { emaTrend, type Profile } from '@nokaru/shared';

import { Button, Field } from '@/auth/ui/kit';
import type { Db } from '@/data/db';
import { useLive } from '@/data/live';
import { latestWeighIn, weighInWindow } from '@/data/queries';
import { useProfileToday } from '@/features/gym/profileDate';
import { Sheet } from '@/features/settings/ui';
import { FieldError } from '@/setup/ui';
import { kgToWeightText } from '@/state/setupDraft';
import { useTheme } from '@/theme/ThemeProvider';
import { body, title as titleStyle } from '@/theme/type';
import { PROFILE_COPY as C } from './copy';
import { parseGoal, steadyCentreKg } from './logic';

type Units = Profile['units'];

/** The current weight a goal switch uses (maintenance.md §1): the trend, else the latest weigh-in, else the start weight. */
export function useCurrentWeightKg(db: Db, startWeightKg: number): number {
  const latest = useLive(() => latestWeighIn(db), [db], ['weight_entries']);
  const today = useProfileToday();
  const trendKg = useLive(() => emaTrend(weighInWindow(db, today)).at(-1)?.trendKg ?? null, [db, today], ['weight_entries']);
  return steadyCentreKg(trendKg, latest?.weightKg ?? null, startWeightKg);
}

/** The goal weight; with `toLose`, the switch to losing (above). */
export function GoalSheet({
  units,
  kg,
  busy,
  toLose,
  onSave,
  onDismiss,
}: {
  units: Units;
  kg: number;
  busy: boolean;
  toLose?: { belowKg: number; now: string };
  onSave: (kg: number) => void;
  onDismiss: () => void;
}) {
  const { t } = useTheme();
  const [text, setText] = useState(kgToWeightText(kg, units));
  const parsed = parseGoal(text, units);
  const notBelow = toLose != null && parsed !== null && parsed >= toLose.belowKg;
  const value = notBelow ? null : parsed;
  return (
    <Sheet onDismiss={() => (busy ? undefined : onDismiss())}>
      <Text accessibilityRole="header" style={[titleStyle, { color: t.text }]}>
        {toLose ? C.toLoseTitle : C.goalTitle}
      </Text>
      {toLose ? <Text style={[body, { color: t.text }]}>{C.toLoseMessage}</Text> : null}
      <Field label={units === 'imperial' ? 'Pounds' : 'Kilograms'} testID="profile-goal-input" value={text} onChangeText={setText} keyboardType="decimal-pad" maxLength={6} />
      <FieldError message={parsed === null ? C.goalError : notBelow ? C.toLoseBelow(toLose.now) : null} />
      <Button title={toLose ? C.toLoseConfirm : C.save} busy={busy} disabled={value === null} onPress={() => value !== null && onSave(value)} />
      <Button variant="plain" title={toLose ? C.keepAsIs : C.cancel} disabled={busy} onPress={onDismiss} />
    </Sheet>
  );
}
