/**
 * Settings › Appearance & units › Units (settings audit 2026-12-17, G): moved here from Profile,
 * where it sat above personal data. Saved like any profile change (offline too).
 *
 * With synced preferences (app-config `preferences`), Show both sits under it: `showBothUnits`,
 * sent as its own PATCH (features/preferences/prefs.ts), never in the profile's PUT.
 */
import { useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import type { Profile } from '@nokaru/shared';

import { useOptionalDb } from '@/data/DbProvider';
import { useAppConfig } from '@/features/appConfig/appConfig';
import { SwitchRow } from '@/features/gyms/ui';
import { changePref, useShowBothUnits } from '@/features/preferences/prefs';
import { PROFILE_COPY } from '@/features/profile/copy';
import { errorKind } from '@/features/meal/logSafe';
import { UnitsToggle } from '@/setup/ui';
import { useProfile } from '@/state/profile';
import { useTheme } from '@/theme/ThemeProvider';
import { caption } from '@/theme/type';
import { settingsCopy } from './copy';
import { saveProfileChange, type SaveResult } from './targets';
import { Section } from './ui';

type Units = Profile['units'];
const NOTE: Record<SaveResult, string> = { sent: PROFILE_COPY.saved, pending: PROFILE_COPY.pending, invalid: PROFILE_COPY.invalid, failed: PROFILE_COPY.failed };

export function UnitsSetting() {
  const { t } = useTheme();
  const db = useOptionalDb();
  const units = useProfile((s) => s.profile?.units ?? null);
  const synced = useAppConfig((s) => s.preferences);
  const showBoth = useShowBothUnits();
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
        {synced ? (
          <SwitchRow
            testID="settings-show-both"
            title={settingsCopy['units.showBoth']}
            sub={settingsCopy['units.showBoth.sub']}
            on={showBoth}
            onChange={(on) => changePref('showBothUnits', on)}
          />
        ) : null}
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
