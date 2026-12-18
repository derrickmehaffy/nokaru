import { createRootRoute } from '@tanstack/react-router';
import { Shell } from '../ui/Shell';

function NotFound() {
  return <p className="empty">There’s no page here.</p>;
}

/** The root: the shell (navigation, sign-in gate) around every screen. */
export const rootRoute = createRootRoute({ component: Shell, notFoundComponent: NotFound });
