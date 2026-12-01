/** Settings › Gym › One exercise at a time: the device preference's switch (gym/onePage.ts). */
import { copy } from '@/features/gym/copy';
import { setOnePage, useOnePage } from '@/features/gym/onePage';
import { SwitchRow } from '@/features/gyms/ui';

export function OnePageRow() {
  const on = useOnePage();
  return (
    <SwitchRow
      testID="one-page-row"
      title={copy['settings.onePage']}
      sub={copy['settings.onePage.sub']}
      on={on}
      onChange={setOnePage}
    />
  );
}
