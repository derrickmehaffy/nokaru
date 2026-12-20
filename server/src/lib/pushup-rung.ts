/**
 * The push-up ladder's surface on the server (docs/contracts/profile.md `pushupRung`). Always on:
 * app-config announces it, the main connector lists `get_pushup_rung` and `set_pushup_rung`, and
 * `gym` goes up to write there, from the app's toggle only (mcp-one-connector.md §3). An app that
 * doesn't know the surface never sends the field and never asks for its changes.
 */

/**
 * The per-area consent wording with the gym write line (profile.md `pushupRung`): the version after
 * draft-E. Its screen names "Change your push-up surface" under Gym. With draft-G, the wordings
 * that named every type `gym` covers: the one-connector migration keeps gym on for these
 * (lib/mcp-one-connector.ts).
 */
export const PUSHUP_CONSENT_WORDING = { areas: 'draft-F-areas-2026-12-05', write: 'draft-F-areas-write-2026-12-05' } as const;
