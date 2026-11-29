import fs from 'node:fs';
import path from 'node:path';

import { compileStrapi } from '@strapi/strapi';

import { APP_DIR, DIST_DIR, applyTestEnv } from './env';

/**
 * Once per run, before any test file boots Strapi from `dist/`:
 * - empties the dev mailbox (.tmp/emails), so `latestEmail` reads only this run's emails;
 * - removes the old `dist/` (tsc never deletes the output of a source file that was removed),
 *   then compiles the TypeScript app.
 */
export default async function globalSetup(): Promise<void> {
  applyTestEnv();
  fs.rmSync(path.join(APP_DIR, '.tmp', 'emails'), { recursive: true, force: true });
  fs.rmSync(DIST_DIR, { recursive: true, force: true });
  await compileStrapi({ appDir: APP_DIR });
}
