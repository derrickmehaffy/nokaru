import { useRouter, type Href } from 'expo-router';

import { useAppConfig } from '@/features/appConfig/appConfig';
import { useFoodIdeaShown } from '@/features/foods/foodIdeas';
import { Row } from '@/features/settings/ui';

import { FOOD_PROFILE_COPY as C } from './copy';
import { useFoodProfile, useShownFoodProfile } from './store';

/**
 * Whether Settings › Food shows the food questions: only on a server with the type (app-config
 * `foodProfile: true`, food-profile.md §6) and while the eating-disorder setting is off (§1, #601's
 * `tasteProfile` kind).
 */
export function useFoodProfileRowShown(): boolean {
  const on = useAppConfig((c) => c.foodProfile);
  const allowed = useFoodIdeaShown('tasteProfile');
  return on && allowed;
}

/** Settings › Food: the food questions, with whether there are answers. */
export function FoodProfileRow() {
  const router = useRouter();
  const shown = useShownFoodProfile();
  const pending = useFoodProfile((s) => s.record !== null);
  return (
    <Row
      icon="restaurant"
      title={C.rowTitle}
      sub={pending ? C.rowSubPending : shown ? C.rowSubSome : C.rowSubNone}
      onPress={() => router.push('/settings/food-profile' as Href)}
    />
  );
}
