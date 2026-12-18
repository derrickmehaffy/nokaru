/** Settings › Gym › Music buttons on gym screens: the device preference's switch (gym/musicButtons.ts). */
import { copy } from './copy';
import { changePref } from '@/features/preferences/prefs';
import { useMusicButtons } from './musicButtons';
import { SwitchRow } from '@/features/gyms/ui';

export function MusicButtonsRow() {
  const on = useMusicButtons();
  return (
    <SwitchRow
      testID="music-buttons-row"
      title={copy['settings.music']}
      sub={copy['settings.music.sub']}
      on={on}
      onChange={(on) => changePref('musicButtons', on)}
    />
  );
}
