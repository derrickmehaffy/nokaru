import path from 'node:path';

import { setGoalConnector } from '../../src/lib/mcp-areas';
import { DIST_DIR } from './env';

// eslint-disable-next-line @typescript-eslint/no-require-imports -- the app's own build, typed from source
const served = require(path.join(DIST_DIR, 'src/lib/mcp-areas')) as typeof import('../../src/lib/mcp-areas');

/**
 * Turns Claude's weight-goal area on or off (mcp-set-goal.md §1, GOAL_CONNECTOR) in both copies of
 * lib/mcp-areas: the one a test imports from src/ and the one Strapi serves from dist/.
 */
export const goalConnector = (on: boolean): void => {
  setGoalConnector(on);
  served.setGoalConnector(on);
};
