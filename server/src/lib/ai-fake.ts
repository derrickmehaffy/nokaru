import type { Core } from '@strapi/strapi';

import { fakeEstimator, fakePhotoEstimator } from '../services/estimator/fake';
import { fakePackagePhotoEstimator } from '../services/estimator/package-photo';
import { fakeRecipePhotoEstimator } from '../services/estimator/recipe-photo';
import { publicUrlFrom } from './public-url';

type Env = Record<string, string | undefined>;

/** Whether `AI_FAKE` asks for the fake estimators (camera contract S3). */
export const aiFakeRequested = (env: Env = process.env): boolean => /^(1|true|yes)$/i.test((env.AI_FAKE ?? '').trim());

const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '10.0.2.2', '[::1]', '::1']);

/**
 * A deploy real users reach: the public URL (NOKARU_PUBLIC_URL, CLOUD_APP_URL, PUBLIC_URL) is https
 * on a host that isn't this machine or the Android emulator's alias for it (security, on #283: a
 * self-hosted or staging server running NODE_ENV=development).
 */
const publiclyServed = (env: Env): boolean => {
  const { url } = publicUrlFrom(env);
  if (!url) return false;
  try {
    const parsed = new URL(url);
    return parsed.protocol === 'https:' && !LOCAL_HOSTS.has(parsed.hostname);
  } catch {
    return false;
  }
};

/** Why a fake (AI_FAKE, OFF_FAKE) may not run here, or null. */
export const fakeRefusal = (env: Env): string | null => {
  if (env.NODE_ENV === 'production') return 'NODE_ENV=production';
  if ((env.CLOUD_APP_URL ?? '').trim() !== '') return 'Strapi Cloud';
  if (publiclyServed(env)) return 'a public https address';
  return null;
};

/**
 * Refuses to start with `AI_FAKE` set in production: under `NODE_ENV=production`, or on Strapi
 * Cloud (`CLOUD_APP_URL`, which Cloud always sets) whatever `NODE_ENV` says. A startup error that
 * names the variable, never a silent ignore, so a misconfigured deploy fails loudly instead of
 * answering canned estimates. Also refused behind a public https address, whatever NODE_ENV says.
 */
export function assertAiFakeAllowed(env: Env = process.env): void {
  if (!aiFakeRequested(env)) return;
  const why = fakeRefusal(env);
  if (why) throw new Error(`AI_FAKE is set: the fake estimators are refused here (${why}). Unset AI_FAKE.`);
}

/** Whether the fake estimators are on in this process (requested, and allowed: startup checked). */
export const aiFakeOn = (env: Env = process.env): boolean => aiFakeRequested(env) && fakeRefusal(env) === null;

/** Installs the fake text and photo estimators (bootstrap), with a warning. Never a network client. */
export function installAiFake(strapi: Core.Strapi): void {
  const service = strapi.service('api::estimator.estimator') as unknown as { use(e: unknown): void; usePhoto(e: unknown): void; useRecipe(e: unknown): void; usePackage(e: unknown): void };
  service.use(fakeEstimator());
  service.usePhoto(fakePhotoEstimator());
  service.useRecipe(fakeRecipePhotoEstimator());
  service.usePackage(fakePackagePhotoEstimator());
  strapi.log.warn('[estimator] AI_FAKE is on: every estimate is a canned answer (local runs and e2e only).');
}
