import { createRoute, lazyRouteComponent } from '@tanstack/react-router';
import { rootRoute } from '../../routes/root';
import { validateBrowseSearch } from './search';

/** Recipes: the routes this area owns. */
export const routes = [
  createRoute({ getParentRoute: () => rootRoute, path: '/recipes', validateSearch: validateBrowseSearch, component: lazyRouteComponent(() => import('./RecipesPage'), 'RecipesPage') }),
  createRoute({
    getParentRoute: () => rootRoute,
    path: '/recipes/new',
    validateSearch: (s: Record<string, unknown>): { import?: 1 } => (s.import === 1 || s.import === '1' ? { import: 1 } : {}),
    component: lazyRouteComponent(() => import('./RecipeEditor'), 'NewRecipePage'),
  }),
  createRoute({ getParentRoute: () => rootRoute, path: '/recipes/$id', component: lazyRouteComponent(() => import('./RecipePage'), 'RecipePage') }),
  createRoute({ getParentRoute: () => rootRoute, path: '/recipes/$id/edit', component: lazyRouteComponent(() => import('./RecipeEditor'), 'EditRecipePage') }),
];
