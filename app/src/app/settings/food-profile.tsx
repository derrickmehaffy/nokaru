import { useFoodProfileRowShown } from '@/features/foodProfile/FoodProfileRow';
import { FoodProfileScreen } from '@/features/foodProfile/FoodProfileScreen';

/**
 * Settings › Food you like: the ten food questions (food-profile.md §3). Renders nothing, and so
 * never calls the server, unless the server announces the food profile (app-config `foodProfile`)
 * and the eating-disorder setting is off: the same rule as the Settings row, so a deep link can't
 * reach it either.
 */
export default function FoodProfile() {
  return useFoodProfileRowShown() ? <FoodProfileScreen /> : null;
}
