import { FoodIdea } from '@/features/foods/foodIdeas';
import { FoodProfileScreen } from '@/features/foodProfile/FoodProfileScreen';

/** Settings › Food you like: the ten food questions (food-profile.md §3). Hidden by the eating-disorder setting. */
export default function FoodProfile() {
  return (
    <FoodIdea kind="tasteProfile">
      <FoodProfileScreen />
    </FoodIdea>
  );
}
