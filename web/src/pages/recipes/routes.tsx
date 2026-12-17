import { createRoute } from '@tanstack/react-router';
import { rootRoute } from '../../routes/root';
import { RecipesPage } from './RecipesPage';
import { RecipePage } from './RecipePage';
import { NewRecipePage, EditRecipePage } from './RecipeEditor';
import { validateBrowseSearch } from './search';

/** Recipes: the routes this area owns. */
export const routes = [
  createRoute({ getParentRoute: () => rootRoute, path: '/recipes', validateSearch: validateBrowseSearch, component: RecipesPage }),
  createRoute({
    getParentRoute: () => rootRoute,
    path: '/recipes/new',
    validateSearch: (s: Record<string, unknown>): { import?: 1 } => (s.import === 1 || s.import === '1' ? { import: 1 } : {}),
    component: NewRecipePage,
  }),
  createRoute({ getParentRoute: () => rootRoute, path: '/recipes/$id', component: RecipePage }),
  createRoute({ getParentRoute: () => rootRoute, path: '/recipes/$id/edit', component: EditRecipePage }),
];
