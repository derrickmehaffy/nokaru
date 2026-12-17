import { createHashHistory, createRouter } from '@tanstack/react-router';
import { rootRoute } from './routes/root';
import { routes as today } from './pages/today/routes';
import { routes as food } from './pages/food/routes';
import { routes as recipes } from './pages/recipes/routes';
import { routes as move } from './pages/move/routes';
import { routes as history } from './pages/history/routes';
import { routes as progress } from './pages/progress/routes';
import { routes as settings } from './pages/settings/routes';
import { routes as plans } from './pages/plans/routes';

const routeTree = rootRoute.addChildren([...today, ...food, ...recipes, ...move, ...history, ...progress, ...settings, ...plans]);

/**
 * Hash routes (`/app/#/food`): GitHub Pages has no rewrites, and the path before `#` is always the
 * app's own index.html, so deep links and refresh work at any base path (docs/server-proposal.md §1).
 */
export const router = createRouter({
  routeTree,
  history: createHashHistory(),
  scrollRestoration: true,
  defaultPreload: 'intent',
});

declare module '@tanstack/react-router' {
  interface Register {
    router: typeof router;
  }
}
