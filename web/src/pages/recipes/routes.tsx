import { createRoute } from '@tanstack/react-router';
import { rootRoute } from '../../routes/root';
import { PageHead } from '../../ui/parts';

/** Recipes: the routes this area owns. */
export const routes = [
  createRoute({ getParentRoute: () => rootRoute, path: '/recipes', component: () => <PageHead title="Recipes" sub="Coming next." /> }),
];
