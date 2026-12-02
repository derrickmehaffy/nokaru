/** Your recipes, live, only while the server has My recipes (app-config `userRecipes`, §7). */
import { useDb } from '@/data/DbProvider';
import { useLive } from '@/data/live';
import { useAppConfig } from '@/features/appConfig/appConfig';
import { myRecipeById, myRecipes, type MyRecipe } from './data';

const NONE: MyRecipe[] = [];

export const useMyRecipesOn = (): boolean => useAppConfig((s) => s.userRecipes);

export function useMyRecipes(): MyRecipe[] {
  const db = useDb();
  const on = useMyRecipesOn();
  const rows = useLive(() => (on ? myRecipes(db) : NONE), [db, on], ['user_recipes']);
  return on ? rows : NONE;
}

export function useMyRecipe(id: string): MyRecipe | null {
  const db = useDb();
  const on = useMyRecipesOn();
  return useLive(() => (on ? myRecipeById(db, id) : null), [db, on, id], ['user_recipes']);
}
