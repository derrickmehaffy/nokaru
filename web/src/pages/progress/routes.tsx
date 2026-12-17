import { createRoute } from '@tanstack/react-router';
import { rootRoute } from '../../routes/root';
import { PageHead } from '../../ui/parts';

/** Progress: the routes this area owns. */
export const routes = [
  createRoute({ getParentRoute: () => rootRoute, path: '/progress', component: () => <PageHead title="Progress" sub="Coming next." /> }),
];
