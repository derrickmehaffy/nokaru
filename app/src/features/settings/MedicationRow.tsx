/**
 * Settings › "Weight-loss medication" (K6; spec §8.7, §10; copy deck "Medication mode"). Shown
 * only when MEDICATION_MODE_ENABLED (off until phase 3, checkin/flags.ts) AND the server's profile
 * carries `medicationMode` (an older server doesn't). A tap turns it on or off through the offline
 * profile patch; turning it on the first time also sets the start date to today (the profile's
 * zone). The deck's note for the change shows under the row.
 *
 * PM ruling for when MEDICATION_MODE_ENABLED flips (not built yet; no behaviour change here): each
 * off → on sets the start date to today (a date picker may come later), and turning it off clears
 * the date. Today's code sets the date only when there is none and leaves it on off.
 */
import { useState } from 'react';
import { Text } from 'react-native';
import { localDateOf } from '@nokaru/shared';

import { now } from '@/data/clock';
import type { Db } from '@/data/db';
import { checkinCopy } from '@/features/checkin/copy';
import { MEDICATION_MODE_ENABLED } from '@/features/checkin/flags';
import { useTheme } from '@/theme/ThemeProvider';
import { label } from '@/theme/type';
import { saveProfileChange } from './targets';
import { Row, Section } from './ui';

/** Whether the row shows: the flag, and a server profile that has the field. */
export function medicationRowShown(serverProfile: Record<string, unknown> | null | undefined): boolean {
  return MEDICATION_MODE_ENABLED && typeof serverProfile?.medicationMode === 'boolean';
}

export function MedicationRow({
  db,
  profile,
}: {
  db: Db | null;
  /** The profile as this device knows it (a pending change on top). */
  profile: { medicationMode?: unknown; medicationStartDate?: unknown; timezone?: unknown } | null;
}) {
  const { t } = useTheme();
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const on = profile?.medicationMode === true;
  const toggle = async () => {
    setBusy(true);
    try {
      const turnOn = !on;
      let start: string | undefined;
      if (turnOn && !profile?.medicationStartDate) {
        try {
          start = localDateOf(new Date(now()), typeof profile?.timezone === 'string' ? profile.timezone : 'UTC');
        } catch {
          start = new Date(now()).toISOString().slice(0, 10);
        }
      }
      const r = await saveProfileChange(db, { medicationMode: turnOn, ...(start ? { medicationStartDate: start } : {}) });
      setNote(r === 'invalid' || r === 'failed' ? checkinCopy['checkin.saveFailed'] : checkinCopy[turnOn ? 'med.on.note' : 'med.off.note']);
    } finally {
      setBusy(false);
    }
  };
  return (
    <Section title="Health">
      <Row
        testID="medication-row"
        icon="medication"
        title={checkinCopy['med.title']}
        sub={checkinCopy['med.help']}
        value={on ? 'On' : 'Off'}
        accessibilityLabel={`${checkinCopy['med.title']}, ${on ? 'on' : 'off'}`}
        disabled={busy}
        onPress={() => void toggle()}
        last={!note}
      />
      {note ? (
        <Text accessibilityLiveRegion="polite" style={[label, { color: t.muted, padding: 12 }]}>
          {note}
        </Text>
      ) : null}
    </Section>
  );
}
