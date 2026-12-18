import { createRoute, lazyRouteComponent } from '@tanstack/react-router';
import { rootRoute } from '../../routes/root';
import type { ProgressSearch } from './ProgressPage';

/** Progress: the routes this area owns. */
export const routes = [
  createRoute({
    getParentRoute: () => rootRoute,
    path: '/progress',
    component: lazyRouteComponent(() => import('./ProgressPage'), 'ProgressPage'),
    validateSearch: (s: Record<string, unknown>): ProgressSearch => ({
      range: s.range === '12w' || s.range === 'all' ? s.range : undefined,
      lift: typeof s.lift === 'string' && s.lift.length <= 64 ? s.lift : undefined,
    }),
  }),
];
