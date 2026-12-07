/**
 * The push-up ladder's surface on the server (docs/contracts/profile.md `pushupRung`). Always on:
 * app-config announces it, the main connector lists `get_pushup_rung` and `set_pushup_rung`, `gym`
 * goes up to write there (new consents only), and the main screen is logged as draft-F. An app that
 * doesn't know the surface never sends the field and never asks for its changes.
 */

/**
 * The per-area consent wording with the gym write line (profile.md `pushupRung`): the version after
 * draft-E. Its screen names "Change your push-up surface" under Gym. Listed in
 * ACTIVITY_CONSENT_VERSIONS, so grants consented on it keep reading activity sessions.
 */
export const PUSHUP_CONSENT_WORDING = { areas: 'draft-F-areas-2026-12-05', write: 'draft-F-areas-write-2026-12-05' } as const;

/** What `gym: write` allows on the main connector, as the consent screen says it. */
export const PUSHUP_WRITE_LINE = 'Change your push-up surface';
