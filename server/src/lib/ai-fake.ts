import type { Core } from '@strapi/strapi';

import { fakeEstimator, fakePhotoEstimator } from '../services/estimator/fake';

type Env = Record<string, string | undefined>;

/** Whether `AI_FAKE` asks for the fake estimators (camera contract S3). */
export const aiFakeRequested = (env: Env = process.env): boolean => /^(1|true|yes)$/i.test((env.AI_FAKE ?? '').trim());

/**
 * Refuses to start with `AI_FAKE` set in production: under `NODE_ENV=production`, or on Strapi
 * Cloud (`CLOUD_APP_URL`, which Cloud always sets) whatever `NODE_ENV` says. A startup error that
 * names the variable, never a silent ignore, so a misconfigured deploy fails loudly instead of
 * answering canned estimates.
 */
export function assertAiFakeAllowed(env: Env = process.env): void {
  if (!aiFakeRequested(env)) return;
  if (env.NODE_ENV === 'production' || (env.CLOUD_APP_URL ?? '').trim() !== '') {
    throw new Error('AI_FAKE is set: the fake estimators are refused in production and on Strapi Cloud. Unset AI_FAKE.');
  }
}

/** Whether the fake estimators are on in this process (requested, and allowed: startup checked). */
export const aiFakeOn = (env: Env = process.env): boolean => aiFakeRequested(env) && env.NODE_ENV !== 'production' && (env.CLOUD_APP_URL ?? '').trim() === '';

/** Installs the fake text and photo estimators (bootstrap), with a warning. Never a network client. */
export function installAiFake(strapi: Core.Strapi): void {
  const service = strapi.service('api::estimator.estimator') as unknown as { use(e: unknown): void; usePhoto(e: unknown): void };
  service.use(fakeEstimator());
  service.usePhoto(fakePhotoEstimator());
  strapi.log.warn('[estimator] AI_FAKE is on: every estimate is a canned answer (local runs and e2e only).');
}
