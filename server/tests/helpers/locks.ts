import path from 'node:path';

import { setInProcessLocks } from '../../src/lib/owner-lock';
import { DIST_DIR } from './env';

// eslint-disable-next-line @typescript-eslint/no-require-imports -- the app's own build, typed from source
const served = require(path.join(DIST_DIR, 'src/lib/owner-lock')) as typeof import('../../src/lib/owner-lock');

/**
 * Turns the in-process lock queue on or off in both copies of lib/owner-lock: the one a test file
 * imports from src/ (for code it calls directly) and the one Strapi serves from dist/ (for requests),
 * which is a module of its own. Turning off only the first leaves the server's queue on, so a race
 * "with only the database lock" would really be serialized in this process (found with the water-cap
 * race; QA 3 on #578).
 */
export const inProcessLocks = (on: boolean): void => {
  setInProcessLocks(on);
  served.setInProcessLocks(on);
};
