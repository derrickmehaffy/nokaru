/**
 * Setup's last step saves the profile (moved out of step 2 when the reminders step joined as
 * step 3). One hook, so the save, its retry and its error routing live in one place.
 */
import { useState } from 'react';
import { useRouter } from 'expo-router';

import { profileSaved } from '@/auth/state';
import { now } from '@/data/clock';
import { useDb } from '@/data/DbProvider';
import { seedStartWeighIn } from '@/features/progress/logic';
import { setProfile } from '@/state/profile';
import { useSettings } from '@/state/settings';
import { useSetupDraft } from '@/state/setupDraft';
import { buildProfileInput, saveProfile } from './profile';

export type SaveState = 'idle' | 'saving' | 'failed';

export function useFinishSetup() {
  const router = useRouter();
  const db = useDb();
  const theme = useSettings((s) => s.themePreference);
  const [save, setSave] = useState<SaveState>('idle');
  const [saved, setSaved] = useState(false);

  const finish = async () => {
    setSave('saving');
    const input = buildProfileInput(useSetupDraft.getState(), { theme });
    const result = await saveProfile(input);
    if (result.ok) {
      setSaved(true);
      // The start weight is the first weigh-in (once per account; a setup re-run adds none).
      if (input.startWeightKg != null && input.timezone) {
        seedStartWeighIn(db, { startWeightKg: input.startWeightKg, timezone: input.timezone, at: now() }).catch(
          (e: unknown) => console.warn('setup: could not log the start weigh-in', e),
        );
      }
      // Today needs the profile at once (offline too); /api/me refreshes it later.
      if (result.profile) setProfile(result.profile, { fromServer: true });
      // Status becomes member at once; the /api/me refresh runs in the background.
      void profileSaved();
      router.replace('/');
      useSetupDraft.getState().reset();
      return;
    }
    if (result.kind === 'invalid') {
      // The fields are on step 2: show them there
      useSetupDraft.getState().setFieldErrors(result.fieldErrors);
      setSave('idle');
      router.replace('/setup/2');
      return;
    }
    // signedOut: the gate is already routing to sign-in.
    setSave(result.kind === 'retry' ? 'failed' : 'idle');
  };

  return { save, saved, finish };
}
