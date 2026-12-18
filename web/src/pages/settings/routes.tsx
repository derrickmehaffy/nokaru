import { createRoute, lazyRouteComponent } from '@tanstack/react-router';
import { rootRoute } from '../../routes/root';

const settings = createRoute({ getParentRoute: () => rootRoute, path: '/settings', component: lazyRouteComponent(() => import('./Layout'), 'SettingsLayout') });

/** Settings: the routes this area owns. */
export const routes = [
  settings.addChildren([
    createRoute({ getParentRoute: () => settings, path: '/', component: lazyRouteComponent(() => import('./Layout'), 'SettingsOverview') }),
    createRoute({ getParentRoute: () => settings, path: 'profile', component: lazyRouteComponent(() => import('./Profile'), 'ProfilePage') }),
    createRoute({ getParentRoute: () => settings, path: 'targets', component: lazyRouteComponent(() => import('./Targets'), 'TargetsPage') }),
    createRoute({ getParentRoute: () => settings, path: 'appearance', component: lazyRouteComponent(() => import('./Appearance'), 'AppearancePage') }),
    createRoute({ getParentRoute: () => settings, path: 'gyms', component: lazyRouteComponent(() => import('./Gyms'), 'GymsPage') }),
    createRoute({ getParentRoute: () => settings, path: 'gyms/$id', component: lazyRouteComponent(() => import('./GymDetail'), 'GymDetailPage') }),
    createRoute({ getParentRoute: () => settings, path: 'added-lifts', component: lazyRouteComponent(() => import('./AddedLifts'), 'AddedLiftsPage') }),
    createRoute({ getParentRoute: () => settings, path: 'claude', component: lazyRouteComponent(() => import('./Claude'), 'ClaudePage') }),
    createRoute({ getParentRoute: () => settings, path: 'food-profile', component: lazyRouteComponent(() => import('./FoodProfile'), 'FoodProfilePage') }),
    createRoute({ getParentRoute: () => settings, path: 'hidden-recipes', component: lazyRouteComponent(() => import('./HiddenRecipes'), 'HiddenRecipesPage') }),
    createRoute({ getParentRoute: () => settings, path: 'account', component: lazyRouteComponent(() => import('./Account'), 'AccountPage') }),
  ]),
];
