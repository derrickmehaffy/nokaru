import { createRoute } from '@tanstack/react-router';
import { rootRoute } from '../../routes/root';
import { PageHead } from '../../ui/parts';

/** Settings: the routes this area owns. */
export const routes = [
  createRoute({ getParentRoute: () => rootRoute, path: '/settings', component: () => <PageHead title="Settings" sub="Coming next." /> }),
];
