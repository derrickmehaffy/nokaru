import { createRoute } from '@tanstack/react-router';
import { rootRoute } from '../../routes/root';
import { Today } from './Today';

/** Today: the routes this area owns. */
export const routes = [createRoute({ getParentRoute: () => rootRoute, path: '/', component: Today })];
