import { useRouter, type Href } from 'expo-router';

import { Row } from '@/features/settings/ui';

import { useHiddenIds } from './prefs';

/** Settings › Food: the recipes marked "Not for me", with how many. */
export function HiddenRecipesRow() {
  const router = useRouter();
  const n = useHiddenIds().length;
  return (
    <Row
      icon="visibility_off"
      title="Hidden recipes"
      sub={n === 0 ? 'None hidden' : `${n} hidden · restore them here`}
      onPress={() => router.push('/settings/hidden-recipes' as Href)}
    />
  );
}
