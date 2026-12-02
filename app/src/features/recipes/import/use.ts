import { useAppConfig } from '@/features/appConfig/appConfig';

/** Import shows only when the server reads recipe photos and has My recipes (recipe import design). */
export const useRecipeImportOn = (): boolean => useAppConfig((s) => s.userRecipes && s.recipeImportPhoto);
