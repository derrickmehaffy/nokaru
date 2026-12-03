import { useAppConfig } from '@/features/appConfig/appConfig';

/** Photo import: the server reads recipe photos and has My recipes (recipe-import.md §2). */
export const useRecipeImportPhotoOn = (): boolean => useAppConfig((s) => s.userRecipes && s.recipeImportPhoto);
/** Link import: the server imports from a link and has My recipes (recipe-import.md §5). */
export const useRecipeImportUrlOn = (): boolean => useAppConfig((s) => s.userRecipes && s.recipeImportUrl);
/** Any import: the Import a recipe entry, and the recipe's Source field. */
export const useRecipeImportOn = (): boolean => useAppConfig((s) => s.userRecipes && (s.recipeImportPhoto || s.recipeImportUrl));
