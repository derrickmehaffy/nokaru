import { createRoute } from '@tanstack/react-router';
import { rootRoute } from '../../routes/root';
import { PageHead } from '../../ui/parts';

/** Today: the routes this area owns. */
export const routes = [
  createRoute({ getParentRoute: () => rootRoute, path: '/', component: () => <PageHead title="Today" sub="Coming next." /> }),
];
