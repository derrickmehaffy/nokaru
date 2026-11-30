import type { Core } from '@strapi/strapi';

/**
 * The end-users Sign-in settings Nokaru depends on. The plugin keeps them in the database so an
 * administrator can change them while the app runs; these are set again on every start so the
 * deployed behaviour is what the code says:
 * - sign-up is open (the Pending role is the gate, see roles.ts);
 * - a new account must verify its email before it can sign in;
 * - email and password and email codes are on;
 * - two-factor (an authenticator app) can be turned on (phase 4), and only a verified address can
 *   be changed, so neither admin default can drift.
 */
export async function ensureAuthSettings(strapi: Core.Strapi): Promise<void> {
  const settings = strapi.plugin('end-users').service('settings');
  await settings.set({
    signUp: { enabled: true, requireEmailVerification: true },
    methods: { emailPassword: true, emailOtp: true, twoFactor: true },
    account: { allowUnverifiedEmailChange: false },
  });
}
