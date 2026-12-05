/**
 * Developer options › Notices (__DEV__ only): a sample notice for screenshots and QA while the
 * server's /api/notices isn't built. No network: it goes straight into the local list (and its
 * cache). Refuses outside __DEV__, and DeveloperScreen requires it lazily under __DEV__, so a
 * release bundle never contains it.
 */
import Storage from 'expo-sqlite/kv-store';

import type { Notice } from './schema';
import { NOTICES_CACHE_KEY, NOTICES_DISMISSED_KEY, NOTICES_NOTIFIED_KEY, useNotices } from './store';

export const SAMPLE_NOTICE_ID = 'dev-sample-notice';

export function sampleNotice(now: number): Notice {
  return {
    id: SAMPLE_NOTICE_ID,
    title: 'Planned maintenance',
    body: 'Sync pauses for about 10 minutes on Sunday at 07:00 UTC. Your entries stay on this phone and sync after.',
    kind: 'maintenance',
    important: true,
    startsAt: new Date(now - 60_000).toISOString(),
    endsAt: null,
    minVersionCode: null,
    maxVersionCode: null,
    link: 'https://github.com/derrickmehaffy/nokaru',
  };
}

function refuseOutsideDev(): void {
  if (!__DEV__) throw new Error('The sample notice exists only in development builds');
}

function persist(notices: Notice[]): void {
  try {
    const raw = Storage.getItemSync(NOTICES_CACHE_KEY);
    const cache = raw ? (JSON.parse(raw) as { fetchedAt?: number }) : {};
    Storage.setItemSync(NOTICES_CACHE_KEY, JSON.stringify({ ...cache, notices }));
  } catch {
    // the sample is only for this run then
  }
}

export function showSampleNotice(now: number): void {
  refuseOutsideDev();
  const s = useNotices.getState();
  const notices = [sampleNotice(now), ...s.notices.filter((n) => n.id !== SAMPLE_NOTICE_ID)];
  // Fresh each time: not dismissed and not yet notified, so the background check can post it again
  const dismissed = new Set(s.dismissed);
  dismissed.delete(SAMPLE_NOTICE_ID);
  const notified = new Set(s.notified);
  notified.delete(SAMPLE_NOTICE_ID);
  useNotices.setState({ notices, dismissed, notified });
  persist(notices);
  try {
    Storage.setItemSync(NOTICES_DISMISSED_KEY, JSON.stringify([...dismissed]));
    Storage.setItemSync(NOTICES_NOTIFIED_KEY, JSON.stringify([...notified]));
  } catch {
    // only for this run then
  }
}

export function removeSampleNotice(): void {
  refuseOutsideDev();
  const notices = useNotices.getState().notices.filter((n) => n.id !== SAMPLE_NOTICE_ID);
  useNotices.setState({ notices });
  persist(notices);
}

export function hasSampleNotice(): boolean {
  return useNotices.getState().notices.some((n) => n.id === SAMPLE_NOTICE_ID);
}
