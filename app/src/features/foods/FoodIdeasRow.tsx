/**
 * Settings › Food › "Hide food suggestions": the profile's `eatingDisorderSafe` (profile.md,
 * food-ideas.md Q2). Shown only when the server announces it (app-config `eatingDisorderSafe`): an
 * older server's PATCH refuses the key and its PUT drops it. A tap turns it on or off through the
 * offline profile patch, so it applies on this phone at once (foodIdeas.tsx reads the patched
 * profile) and is sent when Nokaru can reach the server.
 */
import { useState } from 'react';
import { Text } from 'react-native';

import type { Db } from '@/data/db';
import { useAppConfig } from '@/features/appConfig/appConfig';
import { checkinCopy } from '@/features/checkin/copy';
import { saveProfileChange } from '@/features/settings/targets';
import { settingsCopy } from '@/features/settings/copy';
import { Row } from '@/features/settings/ui';
import { useProfile } from '@/state/profile';
import { useProfilePatch } from '@/state/profilePatch';
import { useTheme } from '@/theme/ThemeProvider';
import { label } from '@/theme/type';

import { FOOD_IDEAS_COPY } from './copy';
import { foodIdeasHidden } from './foodIdeas';

/** Whether the row shows: the server stores the setting. */
export const useFoodIdeasRowShown = (): boolean => useAppConfig((c) => c.eatingDisorderSafe);

export function FoodIdeasRow({ db, last }: { db: Db | null; last?: boolean }) {
  const { t } = useTheme();
  const on = useProfile((s) => foodIdeasHidden(s.profile));
  const pending = useProfilePatch((s) => !!s.record && 'eatingDisorderSafe' in s.record.patch);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const toggle = async () => {
    setBusy(true);
    try {
      const turnOn = !on;
      const r = await saveProfileChange(db, { eatingDisorderSafe: turnOn });
      setNote(r === 'invalid' || r === 'failed' ? checkinCopy['checkin.saveFailed'] : turnOn ? FOOD_IDEAS_COPY.onNote : FOOD_IDEAS_COPY.offNote);
    } finally {
      setBusy(false);
    }
  };
  return (
    <>
      <Row
        testID="food-ideas-row"
        icon="visibility_off"
        title={FOOD_IDEAS_COPY.title}
        sub={pending ? settingsCopy['settings.savePending'] : FOOD_IDEAS_COPY.sub}
        value={on ? FOOD_IDEAS_COPY.on : FOOD_IDEAS_COPY.off}
        accessibilityLabel={`${FOOD_IDEAS_COPY.title}, ${on ? 'on' : 'off'}`}
        disabled={busy}
        onPress={() => void toggle()}
        last={last && !note}
      />
      {note ? (
        <Text accessibilityLiveRegion="polite" style={[label, { color: t.muted, paddingHorizontal: 12, paddingBottom: 12 }]}>
          {note}
        </Text>
      ) : null}
    </>
  );
}
