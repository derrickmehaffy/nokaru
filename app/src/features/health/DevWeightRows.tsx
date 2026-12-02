/**
 * Developer options › Health Connect (__DEV__ only; Security on P3): "Insert sample weigh-ins" writes
 * three obviously synthetic weigh-ins (70.0, 70.4, 69.8 kg at 07:00) into THIS emulator's Health
 * Connect, so the scale import can be device-checked; "Delete sample weigh-ins" removes them by the
 * clientRecordIds it set. Needs a dev prebuild with NOKARU_HC_DEV_WRITE=1 (WRITE_WEIGHT in the debug
 * manifest only). Renders nothing outside __DEV__; DeveloperScreen requires it lazily under __DEV__.
 */
import { useState } from 'react';
import { Text } from 'react-native';

import { now } from '@/data/clock';
import { Row } from '@/features/settings/ui';
import { useTheme } from '@/theme/ThemeProvider';
import { label } from '@/theme/type';
import { deleteSampleWeights, insertSampleWeights } from './hc';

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
        last
      />
      {note ? <Text style={[label, { color: t.muted, padding: 12 }]}>{note}</Text> : null}
    </>
  );
}
