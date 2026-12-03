/** Settings › Gym › Warm-up sets: Auto (on) or Off, the device preference's switch (gym/warmupSetting.ts). */
import { copy } from '@/features/gym/copy';
import { setWarmupMode, useWarmupMode } from '@/features/gym/warmupSetting';
import { SwitchRow } from '@/features/gyms/ui';

export function WarmupSetsRow() {
  const mode = useWarmupMode();
  return (
    <SwitchRow
      testID="warmup-sets-row"
      title={copy['settings.warmups']}
      sub={copy['settings.warmups.sub']}
      on={mode === 'auto'}
      onChange={(on) => setWarmupMode(on ? 'auto' : 'off')}
    />
  );
}
