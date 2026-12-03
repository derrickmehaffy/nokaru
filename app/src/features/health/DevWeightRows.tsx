/**
 * Developer options › Health Connect (__DEV__ only; Security on P3): "Insert sample weigh-ins" writes
 * three obviously synthetic weigh-ins (70.0, 70.4, 69.8 kg at 07:00) into THIS emulator's Health
 * Connect, so the scale import can be device-checked; "Delete sample weigh-ins" removes them by the
 * clientRecordIds it set. Needs a dev prebuild with NOKARU_HC_DEV_WRITE=1 (WRITE_WEIGHT in the debug
 * manifest only). Renders nothing outside __DEV__; DeveloperScreen requires it lazily under __DEV__.
 *
 * The sample nights (P7) sit here too: three nights ending 06:30 on the last three mornings, 7 h 30 m
 * in bed (two staged, the last unstaged), written and deleted the same way (WRITE_SLEEP, debug only).
 * So do the sample resting heart rates (P11): 20 steady mornings, then 2 raised, so the recovery hint
 * shows (WRITE_RESTING_HEART_RATE, debug only).
 */
import { useState } from 'react';
import { Text } from 'react-native';

import { now } from '@/data/clock';
import { Row } from '@/features/settings/ui';
import { useTheme } from '@/theme/ThemeProvider';
import { label } from '@/theme/type';
import { deleteSampleRecovery, deleteSampleSleep, deleteSampleWeights, insertSampleRecovery, insertSampleSleep, insertSampleWeights } from './hc';

export function DevWeightRows() {
  const { t } = useTheme();
  const [note, setNote] = useState<string | null>(null);
  if (!__DEV__) return null;
  return (
    <>
      <Row
        testID="dev-insert-weights"
        icon="monitor_weight"
        title="Insert sample weigh-ins"
        sub="70.0, 70.4 and 69.8 kg into this emulator's Health Connect"
        onPress={() => {
          insertSampleWeights(now())
            .then((n) => setNote(`${n} sample weigh-ins written to Health Connect. Turn on Weight from your scale, then Sync.`))
            .catch((e: unknown) => setNote(e instanceof Error ? e.message : 'Could not write the samples.'));
        }}
      />
      <Row
        testID="dev-delete-weights"
        icon="undo"
        title="Delete sample weigh-ins"
        onPress={() => {
          deleteSampleWeights()
            .then(() => setNote('Sample weigh-ins deleted from Health Connect.'))
            .catch((e: unknown) => setNote(e instanceof Error ? e.message : 'Could not delete the samples.'));
        }}
      />
      <Row
        testID="dev-insert-sleep"
        icon="bedtime"
        title="Insert sample nights"
        sub="Two weeks of nights, 23:00 to 06:30, into this emulator's Health Connect"
        onPress={() => {
          insertSampleSleep(now())
            .then((n) => setNote(`${n} sample nights written to Health Connect. Turn on Sleep from your watch, then Sync.`))
            .catch((e: unknown) => setNote(e instanceof Error ? e.message : 'Could not write the samples.'));
        }}
      />
      <Row
        testID="dev-delete-sleep"
        icon="undo"
        title="Delete sample nights"
        onPress={() => {
          deleteSampleSleep()
            .then(() => setNote('Sample nights deleted from Health Connect.'))
            .catch((e: unknown) => setNote(e instanceof Error ? e.message : 'Could not delete the samples.'));
        }}
      />
      <Row
        testID="dev-insert-recovery"
        icon="monitor_heart"
        title="Insert sample resting heart rates"
        sub="20 steady mornings, then 2 raised, into this emulator's Health Connect"
        onPress={() => {
          insertSampleRecovery(now())
            .then((n) => setNote(`${n} sample resting heart rates written to Health Connect. Turn on the recovery hint, then Sync.`))
            .catch((e: unknown) => setNote(e instanceof Error ? e.message : 'Could not write the samples.'));
        }}
      />
      <Row
        testID="dev-delete-recovery"
        icon="undo"
        title="Delete sample resting heart rates"
        onPress={() => {
          deleteSampleRecovery()
            .then(() => setNote('Sample resting heart rates deleted from Health Connect.'))
            .catch((e: unknown) => setNote(e instanceof Error ? e.message : 'Could not delete the samples.'));
        }}
        last
      />
      {note ? <Text style={[label, { color: t.muted, padding: 12 }]}>{note}</Text> : null}
    </>
  );
}
