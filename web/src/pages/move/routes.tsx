import { createRoute, lazyRouteComponent } from '@tanstack/react-router';
import { rootRoute } from '../../routes/root';

/** Move: the hub, the live workout and the lift library. */
export const routes = [
  createRoute({ getParentRoute: () => rootRoute, path: '/move', component: lazyRouteComponent(() => import('./MoveHub'), 'MoveHub') }),
  createRoute({ getParentRoute: () => rootRoute, path: '/move/workout', component: lazyRouteComponent(() => import('./Workout'), 'WorkoutPage') }),
  createRoute({ getParentRoute: () => rootRoute, path: '/move/library', component: lazyRouteComponent(() => import('./Library'), 'LibraryPage') }),
];
