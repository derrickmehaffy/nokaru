import { createRoute } from '@tanstack/react-router';
import { rootRoute } from '../../routes/root';
import { PageHead } from '../../ui/parts';

/** Food: the routes this area owns. */
export const routes = [
  createRoute({ getParentRoute: () => rootRoute, path: '/food', component: () => <PageHead title="Food" sub="Coming next." /> }),
];
