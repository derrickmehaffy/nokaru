/** Settings › Gym › Big number pad (#964): the device preference's switch (gym/numberPad.ts). */
import { SwitchRow } from '@/features/gyms/ui';
import { copy } from './copy';
import { setNumberPad, useNumberPad } from './numberPad';

export function NumberPadRow() {
  const on = useNumberPad();
  return <SwitchRow testID="number-pad-row" title={copy['settings.numberPad']} sub={copy['settings.numberPad.sub']} on={on} onChange={setNumberPad} />;
}
