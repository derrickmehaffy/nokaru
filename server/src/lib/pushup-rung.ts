/**
 * The push-up ladder's surface on the server (docs/contracts/profile.md `pushupRung`).
 *
 * NOKARU_PUSHUP_RUNG turns the feature on, read per request so it needs no restart. Off (the
 * default), nothing about it is live: app-config doesn't announce it, the connector lists neither
 * tool, `gym` stays read-only on the main connector, and consent keeps today's wording version. Turn
 * it on only once the privacy page's lines are live and the draft-E consent wording has shipped,
 * since its screen is draft-E's with the gym write line.
 *
 * The profile field itself is always stored and answered (`null` until set): an app sends it only
 * after app-config announces it.
 */
export const pushupRungOn = (env: NodeJS.ProcessEnv = process.env): boolean => /^(1|true|yes|on)$/i.test((env.NOKARU_PUSHUP_RUNG ?? '').trim());

/**
 * The per-area consent wording with the gym write line (profile.md `pushupRung`): the version after
 * draft-E. Its screen names "Change your push-up surface" under Gym. Listed in
 * ACTIVITY_CONSENT_VERSIONS, so grants consented on it keep reading activity sessions.
 */
export const PUSHUP_CONSENT_WORDING = { areas: 'draft-F-areas-2026-12-05', write: 'draft-F-areas-write-2026-12-05' } as const;

/** What `gym: write` allows on the main connector, as the consent screen says it. */
export const PUSHUP_WRITE_LINE = 'Change your push-up surface';
