import { createRoute, lazyRouteComponent } from '@tanstack/react-router';
import { rootRoute } from '../../routes/root';
import type { HistorySearch } from './HistoryPage';

const FILTERS = ['logged', 'gym', 'off'] as const;

/** History: the routes this area owns. */
export const routes = [
  createRoute({
    getParentRoute: () => rootRoute,
    path: '/history',
    component: lazyRouteComponent(() => import('./HistoryPage'), 'HistoryPage'),
    validateSearch: (s: Record<string, unknown>): HistorySearch => ({
      view: s.view === 'calendar' ? 'calendar' : undefined,
      show: FILTERS.includes(s.show as (typeof FILTERS)[number]) ? (s.show as HistorySearch['show']) : undefined,
      month: typeof s.month === 'string' && /^\d{4}-\d{2}$/.test(s.month) ? s.month : undefined,
    }),
  }),
  createRoute({ getParentRoute: () => rootRoute, path: '/history/$date', component: lazyRouteComponent(() => import('./DayPage'), 'DayPage') }),
  createRoute({ getParentRoute: () => rootRoute, path: '/history/session/$id', component: lazyRouteComponent(() => import('./SessionPage'), 'SessionPage') }),
  createRoute({ getParentRoute: () => rootRoute, path: '/history/activity/$id', component: lazyRouteComponent(() => import('./ActivityPage'), 'ActivityPage') }),
];
