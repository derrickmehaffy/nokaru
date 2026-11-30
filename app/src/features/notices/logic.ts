/**
 * Which notices this phone shows, and when to ask again. Pure: the store and screens call it.
 * Version targeting is the app's job (the contract): a notice shows only to builds whose
 * versionCode is within its bounds.
 */
import type { Notice } from './schema';

/** At most one fetch per this long (contract: on start and resume, at most every 15 minutes). */
export const REFETCH_MS = 15 * 60_000;

export function isActive(n: Notice, now: number): boolean {
  return Date.parse(n.startsAt) <= now && (n.endsAt == null || now < Date.parse(n.endsAt));
}

/** Whether a notice targets this build. An unknown versionCode only matches unbounded notices. */
export function matchesVersion(n: Notice, versionCode: number | null): boolean {
  if (n.minVersionCode == null && n.maxVersionCode == null) return true;
  if (versionCode == null) return false;
  if (n.minVersionCode != null && versionCode < n.minVersionCode) return false;
  if (n.maxVersionCode != null && versionCode > n.maxVersionCode) return false;
  return true;
}

/** Active notices for this build, important first, then the newest start. */
export function relevantNotices(list: readonly Notice[], now: number, versionCode: number | null): Notice[] {
  return list
    .filter((n) => isActive(n, now) && matchesVersion(n, versionCode))
    .sort((a, b) => Number(b.important) - Number(a.important) || Date.parse(b.startsAt) - Date.parse(a.startsAt));
}

/** The one notice Today's banner shows: the first relevant one not dismissed. */
export function bannerNotice(
  list: readonly Notice[],
  now: number,
  versionCode: number | null,
  dismissed: ReadonlySet<string>,
): Notice | null {
  return relevantNotices(list, now, versionCode).find((n) => !dismissed.has(n.id)) ?? null;
}

export function shouldFetch(lastFetchedAt: number | null, now: number): boolean {
  return lastFetchedAt == null || now - lastFetchedAt >= REFETCH_MS || now < lastFetchedAt;
}

/** Dismissed ids still worth keeping: those of notices the server still returns. */
export function pruneDismissed(dismissed: ReadonlySet<string>, list: readonly Notice[]): Set<string> {
  const ids = new Set(list.map((n) => n.id));
  return new Set([...dismissed].filter((id) => ids.has(id)));
}

/** The installed build's versionCode (Android's integer build number), or null when unknown. */
export function versionCodeOf(nativeBuildVersion: string | null | undefined): number | null {
  const n = Number(nativeBuildVersion);
  return nativeBuildVersion && Number.isInteger(n) && n >= 0 ? n : null;
}

/**
 * The notice the background check may post as a notification, if any: the first relevant
 * *important* notice that is neither dismissed nor already notified (or seen on Today's banner).
 * One per run, so a burst of notices never becomes a burst of notifications.
 */
export function noticeToAlert(
  list: readonly Notice[],
  now: number,
  versionCode: number | null,
  dismissed: ReadonlySet<string>,
  notified: ReadonlySet<string>,
): Notice | null {
  return relevantNotices(list, now, versionCode).find((n) => n.important && !dismissed.has(n.id) && !notified.has(n.id)) ?? null;
}
