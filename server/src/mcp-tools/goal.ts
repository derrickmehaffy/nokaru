import { z } from 'zod';

import { ClientIdArg, ToolError, WRITE_SCOPE, type Ctx } from './common';

/**
 * The weight goal through Claude (docs/contracts/mcp-set-goal.md, #1047): lose or keep steady, and
 * the goal weight in lose mode. Always confirmed with the calorie change stated. The area is `goal`;
 * the user's eating-disorder setting masks it to none before any of this runs.
 */
export const goalTools = () => [
  {
    name: 'set_goal',
    title: 'Change the weight goal',
    description: [
      'Switches the user’s weight goal between losing weight (`lose`) and keeping it steady (`maintain`), or changes the goal weight in lose mode (`goalWeightKg`, in kg; convert pounds first: 1 lb = 0.45359237 kg).',
      'Use it only when the user asks to change their goal. Never suggest a goal change, a goal weight or a lower calorie target.',
      'Keeping steady uses the user’s current weight; there’s no weight to send.',
      'Every change is confirmed: the first call answers `needs_confirmation` with `say` (what changes, and the daily calorie target before and after) and a `confirmToken`, and changes nothing. Read `say` to the user, then call again with the same goal and goal weight and the token, only after their yes.',
      'The user can see and undo it in the app.',
    ].join(' '),
    scope: WRITE_SCOPE,
    // §3: the first call previews; only the confirmed call is a write
    confirm: true,
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true },
    inputSchema: z
      .object({
        clientId: ClientIdArg,
        goal: z.enum(['lose', 'maintain']),
        goalWeightKg: z.number().optional(),
        confirmToken: z.string().min(1).max(100).optional().describe('The token from the needs_confirmation answer, only after the user said yes.'),
      })
      .strict(),
    outputSchema: z.object({
      status: z.enum(['saved', 'needs_confirmation']),
      say: z.string(),
      goal: z.enum(['lose', 'maintain']),
      goalWeightKg: z.number(),
      calorieTarget: z.number().describe('The daily calorie target after this change.'),
      confirmToken: z.string().optional(),
      expiresAt: z.string().optional(),
    }),
    // §4: the audit row names the tool only, never a value
    audit: () => ({ entryId: null }),
    handler: async (args: Record<string, unknown>, ctx: Ctx) => {
      const write = ctx.write?.setGoal;
      if (!write) throw new ToolError('Weight goal changes are off. Turn them on in Nokaru › Settings › Claude access.', 'not_allowed');
      return write(args);
    },
  },
];
