import path from 'node:path';

import { setFoodProfileConnector } from '../../src/lib/mcp-areas';
import { DIST_DIR } from './env';

// eslint-disable-next-line @typescript-eslint/no-require-imports -- the app's own build, typed from source
const served = require(path.join(DIST_DIR, 'src/lib/mcp-areas')) as typeof import('../../src/lib/mcp-areas');

/**
 * Turns Claude's food-profile area on or off (mcp-food-profile.md §1, FOOD_PROFILE_CONNECTOR) in both
 * copies of lib/mcp-areas, the one a test imports from src/ and the one Strapi serves from dist/.
 * The area also needs the food profile on (FOOD_PROFILE_LIVE, tests/helpers/food-profile-live.ts).
 */
export const foodProfileConnector = (on: boolean): void => {
  setFoodProfileConnector(on);
  served.setFoodProfileConnector(on);
};
