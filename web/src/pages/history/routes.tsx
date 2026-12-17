import { createRoute } from '@tanstack/react-router';
import { rootRoute } from '../../routes/root';
import { HistoryPage, type HistorySearch } from './HistoryPage';
import { DayPage } from './DayPage';
import { SessionPage } from './SessionPage';
import { ActivityPage } from './ActivityPage';

const FILTERS = ['logged', 'gym', 'off'] as const;

/** History: the routes this area owns. */
export const routes = [
  createRoute({
    getParentRoute: () => rootRoute,
    path: '/history',
    component: HistoryPage,
    validateSearch: (s: Record<string, unknown>): HistorySearch => ({
      view: s.view === 'calendar' ? 'calendar' : undefined,
      show: FILTERS.includes(s.show as (typeof FILTERS)[number]) ? (s.show as HistorySearch['show']) : undefined,
      month: typeof s.month === 'string' && /^\d{4}-\d{2}$/.test(s.month) ? s.month : undefined,
    }),
  }),
  createRoute({ getParentRoute: () => rootRoute, path: '/history/$date', component: DayPage }),
  createRoute({ getParentRoute: () => rootRoute, path: '/history/session/$id', component: SessionPage }),
  createRoute({ getParentRoute: () => rootRoute, path: '/history/activity/$id', component: ActivityPage }),
];
