import { createRoute } from '@tanstack/react-router';
import { rootRoute } from '../../routes/root';
import { PageHead } from '../../ui/parts';

/** Plans: the routes this area owns. */
export const routes = [
  createRoute({ getParentRoute: () => rootRoute, path: '/plans', component: () => <PageHead title="Plans" sub="Coming next." /> }),
];
