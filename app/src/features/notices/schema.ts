/**
 * The notices answer (docs/contracts/notices.md). Each notice is checked on its own: one that
 * breaks the contract (an http link, a title over 80, an unknown kind) is dropped, never shown
 * raw, and the rest still show.
 */
import { z } from 'zod';

const Iso = z.string().refine((s) => !Number.isNaN(Date.parse(s)), 'not a date');
const VersionCode = z.number().int().nonnegative().nullable();

export const NoticeSchema = z.object({
  id: z.string().min(1).max(64),
  title: z.string().trim().min(1).max(80),
  body: z.string().trim().min(1).max(1000),
  kind: z.enum(['announcement', 'maintenance', 'compat']),
  important: z.boolean(),
  startsAt: Iso,
  endsAt: Iso.nullable(),
  minVersionCode: VersionCode,
  maxVersionCode: VersionCode,
  link: z
    .string()
    .max(512)
    .refine((s) => {
      try {
        const u = new URL(s);
        return u.protocol === 'https:' && !!u.hostname;
      } catch {
        return false;
      }
    }, 'https only')
    .nullable(),
});
export type Notice = z.infer<typeof NoticeSchema>;

/** The envelope, loosely: the items are checked one by one (`parseNotices`). */
export const NoticesEnvelope = z.object({ data: z.array(z.unknown()), serverTime: z.string().optional() });

/** The valid notices of an answer, at most 20 (the contract's cap), in the server's order. */
export function parseNotices(items: readonly unknown[]): Notice[] {
  const out: Notice[] = [];
  for (const item of items.slice(0, 20)) {
    const r = NoticeSchema.safeParse(item);
    if (r.success) out.push(r.data);
  }
  return out;
}
