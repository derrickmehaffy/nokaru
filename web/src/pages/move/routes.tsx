import { createRoute } from '@tanstack/react-router';
import { rootRoute } from '../../routes/root';
import { PageHead } from '../../ui/parts';

/** Move: the routes this area owns. */
export const routes = [
  createRoute({ getParentRoute: () => rootRoute, path: '/move', component: () => <PageHead title="Move" sub="Coming next." /> }),
];
