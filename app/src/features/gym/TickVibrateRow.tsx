/** Settings › Gym › Vibrate when you tick a set: the device preference's switch (gym/tickVibrate.ts). */
import { copy } from './copy';
import { changePref } from '@/features/preferences/prefs';
import { useTickVibrate } from './tickVibrate';
import { SwitchRow } from '@/features/gyms/ui';

export function TickVibrateRow() {
  const on = useTickVibrate();
  return (
    <SwitchRow
      testID="tick-vibrate-row"
      title={copy['settings.tickVibrate']}
      sub={copy['settings.tickVibrate.sub']}
      on={on}
      onChange={(on) => changePref('tickVibrate', on)}
    />
  );
}
