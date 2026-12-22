/**
 * The server-owned marker of an MCP write (M7b, docs/contracts/mcp-write.md §6, requirement 18):
 * - `addedBy: 'mcp'` on an entry an MCP tool created;
 * - `lastEditedBy: 'mcp'` while an MCP edit or delete is the latest change;
 * - `byClient`: the connection's host, plain text (the app never makes it a link).
 *
 * Only the MCP writers (lib/mcp-write.ts) set them. The app's create and update, and so the sync
 * push and an outbox replay, can't: strip-owner drops them as it drops `owner`, and an app update
 * clears `lastEditedBy` (middlewares/mcp-marker.ts), because the app's edit is now the latest.
 */
export const MARKED_UIDS = ['api::meal-entry.meal-entry', 'api::weight-entry.weight-entry', 'api::day-off.day-off', 'api::water-entry.water-entry', 'api::user-recipe.user-recipe', 'api::saved-meal.saved-meal', 'api::my-food.my-food', 'api::day-tag.day-tag', 'api::pause.pause'] as const;
export type MarkedUid = (typeof MARKED_UIDS)[number];
export const isMarked = (uid: string | undefined): uid is MarkedUid => (MARKED_UIDS as readonly string[]).includes(uid ?? '');

export const MARKER_FIELDS = ['addedBy', 'lastEditedBy', 'byClient'] as const;
