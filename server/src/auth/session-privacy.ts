/**
 * SEC-046: a sign-in session keeps no IP address. Better Auth stores the client's address on every
 * session (`ipAddress`) and keeps it until the row is deleted; nothing reads it back (rate limiting
 * reads the request's own address). A project Better Auth plugin, added through `defineAuth` in
 * config/plugins.ts: its `databaseHooks` add to the end-users plugin's own, which stays unpatched
 * (docs/end-users-feedback.md, EU-027). Rows from before are nulled by the migration
 * database/migrations/2026.11.30T00.00.00.sessions-no-ip.js; expired rows are deleted daily
 * (src/lib/session-purge.ts).
 */
import type { BetterAuthPlugin } from 'better-auth';

type Plain = Record<string, unknown>;

export const sessionPrivacy = (): BetterAuthPlugin => ({
  id: 'nokaru-session-privacy',
  init() {
    return {
      options: {
        databaseHooks: {
          session: {
            create: { before: async (session: Plain) => ({ data: { ...session, ipAddress: null } }) },
            update: {
              before: async (session: Plain) => ('ipAddress' in session ? { data: { ...session, ipAddress: null } } : undefined),
            },
          },
        },
      },
    };
  },
});
