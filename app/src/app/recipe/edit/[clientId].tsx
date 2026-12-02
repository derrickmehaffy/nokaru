import { useLocalSearchParams } from 'expo-router';

import { RecipeFormScreen } from '@/features/recipes/mine/RecipeFormScreen';

/** Edit one of your recipes (My recipes, user-recipes.md). */
export default function EditRecipe() {
  const { clientId } = useLocalSearchParams<{ clientId: string }>();
  return <RecipeFormScreen clientId={String(clientId)} />;
}
