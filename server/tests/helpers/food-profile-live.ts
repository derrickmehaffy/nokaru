import path from 'node:path';

import { setFoodProfileLive } from '../../src/lib/food-profile';
import { DIST_DIR } from './env';

// eslint-disable-next-line @typescript-eslint/no-require-imports -- the app's own build, typed from source
const served = require(path.join(DIST_DIR, 'src/lib/food-profile')) as typeof import('../../src/lib/food-profile');

/**
 * Turns the food profile on or off (food-profile.md §6, FOOD_PROFILE_LIVE) in both copies of
 * lib/food-profile: the one a test imports from src/ and the one Strapi serves from dist/.
 */
export const foodProfileLive = (on: boolean): void => {
  setFoodProfileLive(on);
  served.setFoodProfileLive(on);
};
