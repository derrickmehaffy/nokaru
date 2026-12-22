/** Settings › Gym › Rate each set (#950): the synced preference's switch, while the server stores set effort. */
import { useAppConfig } from '@/features/appConfig/appConfig';
import { SwitchRow } from '@/features/gyms/ui';
import { changePref } from '@/features/preferences/prefs';
import { copy } from './copy';
import { useRateSets } from './rateSets';

export function RateSetsRow() {
  const on = useRateSets();
  const stored = useAppConfig((s) => s.setEffort);
  if (!stored) return null;
  return <SwitchRow testID="rate-sets-row" title={copy['settings.rateSets']} sub={copy['settings.rateSets.sub']} on={on} onChange={(v) => changePref('rateSets', v)} />;
}
