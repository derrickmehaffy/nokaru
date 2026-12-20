import { z } from 'zod';

import { DAY_TAGS, NEUTRAL_DAY_TAGS } from '../shared/day-tags';
import { ClientIdArg, LocalDateArg, NO_DIAGNOSIS, READ_SCOPE, ToolError, WRITE_SCOPE, daysBetween, type Ctx } from './common';

const DAY_TAG = 'api::day-tag.day-tag';
/** At most every tag on every day of the longest range. */
const MAX_ROWS = 31 * DAY_TAGS.length;

/** What each stored key means, for the descriptions (day-tags.md §1). Keys only ever reach Claude. */
export const DAY_TAGS_NOTE =
  'The user’s own tags on a day, as stored keys: creatine (started creatine), travel, saltyMeal, lateMeal, shortNight, sore, and, only when the user shares them, newMedicine and alcohol. A tag is a note the user made, not a diagnosis; don’t infer more from it.';

/** Keys in the app's display order (DAY_TAGS), each once. */
export const sortTags = (tags: string[]): string[] => [...new Set(tags)].sort((a, b) => DAY_TAGS.indexOf(a as never) - DAY_TAGS.indexOf(b as never));

const NeutralTag = z.enum(NEUTRAL_DAY_TAGS).describe('One of the neutral tags. Medicine and alcohol tags are never changed by Claude.');

/** Day tags (day-tags.md §4): read the tags the grant may see; tag and untag a day with a neutral key. */
export const dayTagTools = () => [
  {
    name: 'get_day_tags',
    title: 'Day tags',
    description: `The user’s day tags from \`from\` to \`to\` (at most 31 days, user-local dates): only days with a tag. ${DAY_TAGS_NOTE} ${NO_DIAGNOSIS}`,
    scope: READ_SCOPE,
    annotations: { readOnlyHint: true },
    inputSchema: z.object({ from: LocalDateArg, to: LocalDateArg }),
    outputSchema: z.object({ days: z.array(z.object({ date: z.string(), tags: z.array(z.string()) })) }),
    handler: async (args: { from: string; to: string }, ctx: Ctx) => {
      const dates = daysBetween(args.from, args.to);
      const rows = await ctx.read.listAll(DAY_TAG, { fields: ['localDate', 'tag'], where: { localDate: { $gte: args.from, $lte: args.to } }, orderBy: 'localDate', max: MAX_ROWS });
      const days = dates
        .map((date) => ({ date, tags: sortTags(rows.filter((r) => r.localDate === date).map((r) => r.tag as string)) }))
        .filter((d) => d.tags.length > 0);
      return { days };
    },
  },
  {
    name: 'tag_day',
    title: 'Tag a day',
    description:
      'Adds a neutral tag to one of the user’s own dates (`localDate`, today by default): at most 30 days back, never in the future. Tags: creatine (started creatine), travel, saltyMeal, lateMeal, shortNight, sore. A water-shift tag (creatine, travel, saltyMeal) can hold back the weekly check-in’s "eat less" suggestion, so only tag what the user said. A date that already has the tag answers `existing`. The user can see and undo it in the app. Resending the same `clientId` returns the first result.',
    scope: WRITE_SCOPE,
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true },
    inputSchema: z.object({ clientId: ClientIdArg, tag: NeutralTag, localDate: LocalDateArg.optional() }),
    outputSchema: z.object({ documentId: z.string().nullable(), date: z.string(), tag: z.string(), status: z.enum(['created', 'existing']) }),
    handler: async (args: { clientId: string; tag: (typeof NEUTRAL_DAY_TAGS)[number]; localDate?: string }, ctx: Ctx) => {
      const write = ctx.write?.tagDay;
      if (!write) throw new ToolError('Not allowed.', 'not_allowed');
      const done = await write({ clientId: args.clientId, localDate: args.localDate, tag: args.tag });
      return { documentId: done.documentId, date: done.localDate, tag: done.tag, status: done.status as 'created' | 'existing' };
    },
  },
  {
    name: 'untag_day',
    title: 'Untag a day',
    description:
      'Removes a neutral tag (creatine, travel, saltyMeal, lateMeal, shortNight, sore) from one of the user’s own dates: at most 30 days back, never in the future. Only when the user asked. A date without the tag answers `absent`. The user can undo it in the app.',
    scope: WRITE_SCOPE,
    annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true },
    inputSchema: z.object({ tag: NeutralTag, localDate: LocalDateArg }),
    outputSchema: z.object({ date: z.string(), tag: z.string(), status: z.enum(['removed', 'absent']) }),
    handler: async (args: { tag: (typeof NEUTRAL_DAY_TAGS)[number]; localDate: string }, ctx: Ctx) => {
      const write = ctx.write?.untagDay;
      if (!write) throw new ToolError('Not allowed.', 'not_allowed');
      const done = await write({ localDate: args.localDate, tag: args.tag });
      return { date: done.localDate, tag: done.tag, status: done.status as 'removed' | 'absent' };
    },
  },
];
