import path from 'node:path';

import { setBreakWrites } from '../../src/lib/mcp-areas';
import { DIST_DIR } from './env';

// eslint-disable-next-line @typescript-eslint/no-require-imports -- the app's own build, typed from source
const served = require(path.join(DIST_DIR, 'src/lib/mcp-areas')) as typeof import('../../src/lib/mcp-areas');

/**
 * Turns Claude's break writes on or off (mcp-plan-break.md §1, BREAK_WRITES_LIVE) in both copies of
 * lib/mcp-areas: the one a test imports from src/ and the one Strapi serves from dist/.
 */
export const breakWrites = (on: boolean): void => {
  setBreakWrites(on);
  served.setBreakWrites(on);
};
