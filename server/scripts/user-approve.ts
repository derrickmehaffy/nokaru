/**
 * npm run user:approve -- <email> [--role Member|Pending] [--force]
 *
 * Boots Strapi without its HTTP server (as `strapi console` does), gives the end user with that
 * email the role (Member by default) through the end-users services, prints the result and exits.
 * Refuses NODE_ENV=production unless --force. For local end-to-end runs and approving test users.
 */
import path from 'node:path';

import 'dotenv/config';
import { compileStrapi, createStrapi } from '@strapi/strapi';

import { approveUser, parseApproveArgs } from '../src/lib/approve-user';

async function main(): Promise<void> {
  const parsed = parseApproveArgs(process.argv.slice(2), process.env);
  if (!parsed.ok) {
    console.error(parsed.message);
    process.exit(2);
  }
  const appDir = path.resolve(__dirname, '..');
  const { distDir } = await compileStrapi({ appDir });
  const strapi = await createStrapi({ appDir, distDir: distDir ?? path.join(appDir, 'dist'), autoReload: false, serveAdminPanel: false }).load();
  try {
    const result = await approveUser(strapi, parsed.email, parsed.role);
    console.log(`${result.email}: ${result.before.join(', ') || '(no role)'} -> ${result.after.join(', ')}`);
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  } finally {
    await strapi.destroy();
  }
  process.exit(process.exitCode ?? 0);
}

void main();
