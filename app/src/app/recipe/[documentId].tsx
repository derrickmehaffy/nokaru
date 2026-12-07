import { useLocalSearchParams } from 'expo-router';

import { RecipeDetailScreen } from '@/features/recipes/RecipeDetailScreen';

/** One recipe from the library (REC-01, REC-02). */
export default function RecipeDetail() {
  const { documentId } = useLocalSearchParams<{ documentId: string }>();
  return <RecipeDetailScreen documentId={String(documentId)} />;
}
