/**
 * Settings › Gym › One exercise at a time: the device preference's switch (gym/onePage.ts). With
 * synced preferences it's part of the gym-day layout row instead (preferences.md §4), so not shown.
 */
import { useAppConfig } from '@/features/appConfig/appConfig';
import { copy } from '@/features/gym/copy';
import { setOnePage, useOnePage } from '@/features/gym/onePage';
import { SwitchRow } from '@/features/gyms/ui';
import { changePref, deviceGymDayLayout } from '@/features/preferences/prefs';

export function OnePageRow() {
  const on = useOnePage();
  const synced = useAppConfig((s) => s.preferences);
  if (synced) return null;
  return (
    <SwitchRow
      testID="one-page-row"
      title={copy['settings.onePage']}
      sub={copy['settings.onePage.sub']}
      on={on}
      onChange={(v) => {
        // Kept even under Swipe, then counted as the user's layout choice (§4)
        setOnePage(v);
        changePref('gymDayLayout', deviceGymDayLayout());
      }}
    />
  );
}
