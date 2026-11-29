import { z } from 'zod';

// TODO(@nokaru/shared): switch to the shared `MeResponse` schema once
// server/src/shared is merged. This local copy mirrors roadmap §3.2.
export const RoleSchema = z.enum(['Pending', 'Member']);
export type Role = z.infer<typeof RoleSchema>;

export const MeResponseSchema = z.object({
  user: z.object({
    documentId: z.string(),
    name: z.string().nullable(),
    email: z.string(),
  }),
  role: RoleSchema,
  // The profile's shape belongs to setup (C3); the gate only needs to know if it exists.
  profile: z.looseObject({}).nullable(),
});
export type MeResponse = z.infer<typeof MeResponseSchema>;

/** What the gate caches for offline launches (kv storage, no secrets, no body stats). */
export const CachedMeSchema = z.object({
  role: RoleSchema,
  hasProfile: z.boolean(),
});
export type CachedMe = z.infer<typeof CachedMeSchema>;
