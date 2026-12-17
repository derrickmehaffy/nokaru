import { createRoute } from '@tanstack/react-router';
import { rootRoute } from '../../routes/root';
import { SettingsLayout, SettingsOverview } from './Layout';
import { ProfilePage } from './Profile';
import { TargetsPage } from './Targets';
import { AppearancePage } from './Appearance';
import { GymsPage } from './Gyms';
import { GymDetailPage } from './GymDetail';
import { AddedLiftsPage } from './AddedLifts';
import { ClaudePage } from './Claude';
import { FoodProfilePage } from './FoodProfile';
import { HiddenRecipesPage } from './HiddenRecipes';
import { AccountPage } from './Account';

const settings = createRoute({ getParentRoute: () => rootRoute, path: '/settings', component: SettingsLayout });

/** Settings: the routes this area owns. */
export const routes = [
  settings.addChildren([
    createRoute({ getParentRoute: () => settings, path: '/', component: SettingsOverview }),
    createRoute({ getParentRoute: () => settings, path: 'profile', component: ProfilePage }),
    createRoute({ getParentRoute: () => settings, path: 'targets', component: TargetsPage }),
    createRoute({ getParentRoute: () => settings, path: 'appearance', component: AppearancePage }),
    createRoute({ getParentRoute: () => settings, path: 'gyms', component: GymsPage }),
    createRoute({ getParentRoute: () => settings, path: 'gyms/$id', component: GymDetailPage }),
    createRoute({ getParentRoute: () => settings, path: 'added-lifts', component: AddedLiftsPage }),
    createRoute({ getParentRoute: () => settings, path: 'claude', component: ClaudePage }),
    createRoute({ getParentRoute: () => settings, path: 'food-profile', component: FoodProfilePage }),
    createRoute({ getParentRoute: () => settings, path: 'hidden-recipes', component: HiddenRecipesPage }),
    createRoute({ getParentRoute: () => settings, path: 'account', component: AccountPage }),
  ]),
];
