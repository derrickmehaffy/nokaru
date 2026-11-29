/**
 * Developer options › Health Connect (__DEV__ only): "Insert sample steps" and "Remove sample
 * steps" (devSteps.ts). Renders nothing outside __DEV__; DeveloperScreen also requires it lazily
 * under __DEV__, so release bundles drop it.
 */
import { useState } from 'react';
import { Text } from 'react-native';

import { now } from '@/data/clock';
import { useDb } from '@/data/DbProvider';
import { localToday } from '@/features/gym/readiness';
import { Row } from '@/features/settings/ui';
import { useTheme } from '@/theme/ThemeProvider';
import { label } from '@/theme/type';
import { hasSampleSteps, insertSampleSteps, removeSampleSteps } from './devSteps';

export function DevStepsRows() {
  const db = useDb();
  const { t } = useTheme();
  const [inserted, setInserted] = useState(() => (__DEV__ ? hasSampleSteps() : false));
  const [note, setNote] = useState<string | null>(null);
  if (!__DEV__) return null;
  return (
    <>
      <Row
        testID="dev-insert-steps"
        icon="directions_walk"
        title="Insert sample steps"
        sub="14 days ending today, on this device only"
        onPress={() => {
          try {
            insertSampleSteps(db, localToday(now()));
            setInserted(true);
            setNote('Sample steps added. Days that already had steps were kept.');
          } catch (e) {
            setNote(e instanceof Error ? e.message : String(e));
          }
        }}
        last={!inserted}
      />
      {inserted ? (
        <Row
          testID="dev-remove-steps"
          icon="undo"
          title="Remove sample steps"
          onPress={() => {
            removeSampleSteps(db);
            setInserted(false);
            setNote('Sample steps removed.');
          }}
          last
        />
      ) : null}
      {note ? <Text style={[label, { color: t.muted, padding: 12 }]}>{note}</Text> : null}
    </>
  );
}
