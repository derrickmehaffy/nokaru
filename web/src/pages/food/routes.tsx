import { createRoute, lazyRouteComponent } from '@tanstack/react-router';
import { rootRoute } from '../../routes/root';

const DATE = /^\d{4}-\d{2}-\d{2}$/;
const ID = /^[A-Za-z0-9_-]{1,64}$/;

export interface FoodSearch {
  /** The day shown (YYYY-MM-DD); today when absent. */
  date?: string;
  /** A meal entry's documentId: its detail panel is open. */
  meal?: string;
}

/** Food: the routes this area owns. */
export const routes = [
  createRoute({
    getParentRoute: () => rootRoute,
    path: '/food',
    validateSearch: (s: Record<string, unknown>): FoodSearch => ({
      date: typeof s.date === 'string' && DATE.test(s.date) && !Number.isNaN(Date.parse(s.date)) ? s.date : undefined,
      meal: typeof s.meal === 'string' && ID.test(s.meal) ? s.meal : undefined,
    }),
    component: lazyRouteComponent(() => import('./FoodLog'), 'FoodLog'),
  }),
  createRoute({ getParentRoute: () => rootRoute, path: '/food/usuals', component: lazyRouteComponent(() => import('./UsualsPage'), 'UsualsPage') }),
  createRoute({ getParentRoute: () => rootRoute, path: '/food/foods', component: lazyRouteComponent(() => import('./FoodsPage'), 'FoodsPage') }),
];
