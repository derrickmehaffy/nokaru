/**
 * Settings › Appearance & units › Units (settings audit 2026-12-17, G): moved here from Profile,
 * where it sat above personal data. Saved like any profile change (offline too).
 */
import { useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import type { Profile } from '@nokaru/shared';

import { useOptionalDb } from '@/data/DbProvider';
import { PROFILE_COPY } from '@/features/profile/copy';
import { errorKind } from '@/features/meal/logSafe';
import { UnitsToggle } from '@/setup/ui';
import { useProfile } from '@/state/profile';
import { useTheme } from '@/theme/ThemeProvider';
import { caption } from '@/theme/type';
import { saveProfileChange, type SaveResult } from './targets';
import { Section } from './ui';

type Units = Profile['units'];
const NOTE: Record<SaveResult, string> = { sent: PROFILE_COPY.saved, pending: PROFILE_COPY.pending, invalid: PROFILE_COPY.invalid, failed: PROFILE_COPY.failed };

export function UnitsSetting() {
  const { t } = useTheme();
  const db = useOptionalDb();
  const units = useProfile((s) => s.profile?.units ?? null);
  const [note, setNote] = useState<string | null>(null);
  if (!units) return null;
  const choose = (u: Units) => {
    if (u === units) return;
    saveProfileChange(db ?? null, { units: u })
      .then((r) => setNote(NOTE[r]))
      .catch((e: unknown) => {
        console.warn('settings: could not save the units', errorKind(e));
        setNote(PROFILE_COPY.failed);
      });
  };
  return (
    <View style={{ gap: 4 }}>
      <Section title="Units">
        <View testID="settings-units" style={styles.pad}>
          <UnitsToggle value={units} onChange={choose} />
        </View>
      </Section>
      {note ? (
        <Text testID="settings-units-note" accessibilityLiveRegion="polite" style={[caption, { color: t.muted, paddingHorizontal: 6 }]}>
          {note}
        </Text>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({ pad: { padding: 12 } });
