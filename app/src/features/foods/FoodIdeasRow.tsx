/**
 * Settings › Food › "Hide food suggestions": the profile's `eatingDisorderSafe` (profile.md,
 * food-ideas.md Q2). Shown only when the server announces it (app-config `eatingDisorderSafe`): an
 * older server's PATCH refuses the key and its PUT drops it. A switch, like the other on/off rows
 * in Settings; a tap turns it on or off through the offline profile patch, so it applies on this phone at once (foodIdeas.tsx reads the patched
 * profile) and is sent when Nokaru can reach the server.
 */
import { useRef, useState } from 'react';
import { Text } from 'react-native';

import type { Db } from '@/data/db';
import { useAppConfig } from '@/features/appConfig/appConfig';
import { checkinCopy } from '@/features/checkin/copy';
import { saveProfileChange } from '@/features/settings/targets';
import { SwitchRow } from '@/features/gyms/ui';
import { settingsCopy } from '@/features/settings/copy';
import { useProfile } from '@/state/profile';
import { useProfilePatch } from '@/state/profilePatch';
import { useTheme } from '@/theme/ThemeProvider';
import { label } from '@/theme/type';

import { FOOD_IDEAS_COPY } from './copy';
import { foodIdeasHidden } from './foodIdeas';

/** Whether the row shows: the server stores the setting. */
export const useFoodIdeasRowShown = (): boolean => useAppConfig((c) => c.eatingDisorderSafe);

export function FoodIdeasRow({ db }: { db: Db | null }) {
  const { t } = useTheme();
  const on = useProfile((s) => foodIdeasHidden(s.profile));
  const pending = useProfilePatch((s) => !!s.record && 'eatingDisorderSafe' in s.record.patch);
  // One change at a time: a second tap while the first is saving is ignored
  const busy = useRef(false);
  const [note, setNote] = useState<string | null>(null);
  const toggle = async (turnOn: boolean) => {
    if (busy.current) return;
    busy.current = true;
    try {
      const r = await saveProfileChange(db, { eatingDisorderSafe: turnOn });
      setNote(r === 'invalid' || r === 'failed' ? checkinCopy['checkin.saveFailed'] : turnOn ? FOOD_IDEAS_COPY.onNote : FOOD_IDEAS_COPY.offNote);
    } finally {
      busy.current = false;
    }
  };
  return (
    <>
      <SwitchRow
        testID="food-ideas-row"
        title={FOOD_IDEAS_COPY.title}
        sub={pending ? settingsCopy['settings.savePending'] : FOOD_IDEAS_COPY.sub}
        on={on}
        onChange={(next) => void toggle(next)}
      />
      {note ? (
        <Text accessibilityLiveRegion="polite" style={[label, { color: t.muted, paddingHorizontal: 12, paddingBottom: 12 }]}>
          {note}
        </Text>
      ) : null}
    </>
  );
}
