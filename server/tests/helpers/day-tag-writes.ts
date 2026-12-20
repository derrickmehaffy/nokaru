import path from 'node:path';

import { setDayTagWrites } from '../../src/lib/mcp-areas';
import { DIST_DIR } from './env';

// eslint-disable-next-line @typescript-eslint/no-require-imports -- the app's own build, typed from source
const served = require(path.join(DIST_DIR, 'src/lib/mcp-areas')) as typeof import('../../src/lib/mcp-areas');

/**
 * Turns Claude's day-tag writes on or off (day-tags.md §4, condition 5) in both copies of
 * lib/mcp-areas: the one a test imports from src/ and the one Strapi serves from dist/.
 */
export const dayTagWrites = (on: boolean): void => {
  setDayTagWrites(on);
  served.setDayTagWrites(on);
};
