import { compileStrapi } from '@strapi/strapi';

import { APP_DIR, applyTestEnv } from './env';

/** Compiles the TypeScript app once per run; every test file then boots Strapi from `dist/`. */
export default async function globalSetup(): Promise<void> {
  applyTestEnv();
  await compileStrapi({ appDir: APP_DIR });
}
