import { createRoute } from '@tanstack/react-router';
import { rootRoute } from '../../routes/root';
import { PageHead } from '../../ui/parts';

/** History: the routes this area owns. */
export const routes = [
  createRoute({ getParentRoute: () => rootRoute, path: '/history', component: () => <PageHead title="History" sub="Coming next." /> }),
];
