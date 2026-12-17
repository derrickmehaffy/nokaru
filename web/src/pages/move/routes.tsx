import { createRoute } from '@tanstack/react-router';
import { rootRoute } from '../../routes/root';
import { MoveHub } from './MoveHub';
import { WorkoutPage } from './Workout';
import { LibraryPage } from './Library';

/** Move: the hub, the live workout and the lift library. */
export const routes = [
  createRoute({ getParentRoute: () => rootRoute, path: '/move', component: MoveHub }),
  createRoute({ getParentRoute: () => rootRoute, path: '/move/workout', component: WorkoutPage }),
  createRoute({ getParentRoute: () => rootRoute, path: '/move/library', component: LibraryPage }),
];
