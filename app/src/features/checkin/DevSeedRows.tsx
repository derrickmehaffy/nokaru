/**
 * Developer options › Check-in (__DEV__ only): "Seed sample weeks" and "Remove sample weeks"
 * (devSeed.ts). Renders nothing outside __DEV__; DeveloperScreen also requires it lazily under
 * __DEV__, so release bundles drop it.
 */
import { useState } from 'react';
import { Text } from 'react-native';

import { now } from '@/data/clock';
import { useDb } from '@/data/DbProvider';
import { profileToday } from '@/features/gym/profileDate';
import { Row } from '@/features/settings/ui';
import { useTheme } from '@/theme/ThemeProvider';
import { label } from '@/theme/type';
import { hasSampleWeeks, removeSampleWeeks, seedSampleWeeks, type SampleSteps } from './devSeed';

const STEPS_LABEL: Record<SampleSteps, string> = { baseline: 'baseline', raise: 'raise', stepBack: 'step back' };

export function DevSeedRows() {
  const db = useDb();
  const { t } = useTheme();
  const [seeded, setSeeded] = useState(() => (__DEV__ ? hasSampleWeeks() : false));
  const [note, setNote] = useState<string | null>(null);
  if (!__DEV__) return null;
  return (
    <>
      <Row
        testID="dev-seed-weeks"
        icon="event_note"
        title="Seed sample weeks"
        sub="Four weeks of the sample user, on this device only"
        onPress={() => {
          try {
            seedSampleWeeks(db, profileToday(now()));
            setSeeded(true);
            setNote('Sample weeks added. This Monday is a week-4 check-in.');
          } catch (e) {
            setNote(e instanceof Error ? e.message : String(e));
          }
        }}
      />
      {(['baseline', 'raise', 'stepBack'] as const).map((v) => (
        <Row
          key={v}
          testID={`dev-seed-weeks-steps-${v}`}
          icon="directions_walk"
          title={`Seed sample weeks with steps: ${STEPS_LABEL[v]}`}
          sub="The same weeks, plus 28 days of steps and a starting steps target"
          onPress={() => {
            try {
              seedSampleWeeks(db, profileToday(now()), { steps: v });
              setSeeded(true);
              setNote(`Sample weeks with steps added (${STEPS_LABEL[v]}).`);
            } catch (e) {
              setNote(e instanceof Error ? e.message : String(e));
            }
          }}
          last={!seeded && v === 'stepBack'}
        />
      ))}
      {seeded ? (
        <Row
          testID="dev-remove-weeks"
          icon="undo"
          title="Remove sample weeks"
          onPress={() => {
            removeSampleWeeks(db);
            setSeeded(false);
            setNote('Sample weeks removed.');
          }}
          last
        />
      ) : null}
      {note ? <Text style={[label, { color: t.muted, padding: 12 }]}>{note}</Text> : null}
    </>
  );
}
