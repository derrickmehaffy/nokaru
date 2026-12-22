/**
 * Day tag reads and writes (P15). Synced tags go through the outbox as `day_tags` rows (one live
 * row per day and tag); Period lives in periodStore.ts on this phone only. Everything here works
 * by date and tag, never by a remembered clientId: a sync clash can swap the local row for the
 * server's (sync.ts NATURAL_KEY), as for days off. Never logged.
 */
import { and, asc, between, eq, isNull } from 'drizzle-orm';

import type { Db } from '@/data/db';
import { newClientId } from '@/data/ids';
import { useLive } from '@/data/live';
import { enqueue } from '@/data/outbox';
import { periodOn, setPeriod, usePeriodDays } from './periodStore';
import { dayTags } from './schema';
import { DAY_TAGS, isDayTag, PHONE_ONLY_TAGS, type DayTag, type TaggedDay } from './tags';

const order = (a: DayTag, b: DayTag) => DAY_TAGS.indexOf(a) - DAY_TAGS.indexOf(b);

function liveRow(db: Db, localDate: string, tag: DayTag) {
  return db
    .select({ clientId: dayTags.clientId })
    .from(dayTags)
    .where(and(eq(dayTags.localDate, localDate), eq(dayTags.tag, tag), isNull(dayTags.deletedAt)))
    .get();
}

/** The tags on `localDate`, Period included, in the sheet's order. */
export function tagsOn(db: Db, localDate: string, periodDays: readonly string[] = usePeriodDays.getState().days): DayTag[] {
  const synced = db
    .select({ tag: dayTags.tag })
    .from(dayTags)
    .where(and(eq(dayTags.localDate, localDate), isNull(dayTags.deletedAt)))
    .all()
    .map((r) => r.tag)
    .filter(isDayTag);
  const all = periodDays.includes(localDate) ? [...synced, 'period' as const] : synced;
  return [...new Set(all)].sort(order);
}

/** Every tag from `from` to `to` (inclusive, `YYYY-MM-DD`), Period included, oldest first. */
export function tagsBetween(db: Db, from: string, to: string, periodDays: readonly string[] = usePeriodDays.getState().days): TaggedDay[] {
  const synced = db
    .select({ localDate: dayTags.localDate, tag: dayTags.tag })
    .from(dayTags)
    .where(and(between(dayTags.localDate, from, to), isNull(dayTags.deletedAt)))
    .orderBy(asc(dayTags.localDate))
    .all()
    .filter((r): r is TaggedDay => isDayTag(r.tag));
  const period = periodDays.filter((d) => d >= from && d <= to).map((localDate) => ({ localDate, tag: 'period' as const }));
  return [...synced, ...period].sort((a, b) => a.localDate.localeCompare(b.localDate) || order(a.tag, b.tag));
}

/**
 * Puts `tag` on `localDate` or takes it off. Synced tags: one `create`, or a `delete` of the live
 * row (a create never sent is cancelled locally by the outbox); already so, nothing is written.
 * Period: this phone only.
 */
export async function setDayTag(db: Db, localDate: string, tag: DayTag, on: boolean): Promise<void> {
  if (PHONE_ONLY_TAGS.includes(tag)) {
    if (periodOn(localDate) !== on) setPeriod(localDate, on);
    return;
  }
  const live = liveRow(db, localDate, tag);
  if (on && !live) await enqueue(db, { entity: 'day_tags', clientId: newClientId(), op: 'create', payload: { localDate, tag } });
  if (!on && live) await enqueue(db, { entity: 'day_tags', clientId: live.clientId, op: 'delete' });
}

/** The tags on `localDate`, live: re-read on any `day_tags` change (a sync included) or Period change. */
export function useDayTags(db: Db, localDate: string): DayTag[] {
  const periodDays = usePeriodDays((s) => s.days);
  return useLive(() => tagsOn(db, localDate, periodDays), [db, localDate, periodDays], ['day_tags']);
}
