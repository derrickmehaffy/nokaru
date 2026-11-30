/**
 * Server notices in the app (docs/contracts/notices.md): fetched on start and resume at most every
 * 15 minutes, checked one by one, filtered by this build's versionCode, shown as one calm banner
 * on Today and listed in About; dismissed ids stay on the phone and nothing goes back.
 */
import { Linking, StyleSheet } from 'react-native';
import * as SecureStore from 'expo-secure-store';
import Storage from 'expo-sqlite/kv-store';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native';

import { setClock } from '@/data/clock';
import { setServerUrl } from '@/state/serverUrl';
import { ThemeProvider } from '@/theme/ThemeProvider';
import { bannerNotice, isActive, matchesVersion, pruneDismissed, relevantNotices, shouldFetch, versionCodeOf, REFETCH_MS } from '../logic';
import { NoticeBanner, NoticesList, openNoticeLink } from '../NoticeBanner';
import { NoticeSchema, parseNotices } from '../schema';
import { dismissNotice, NOTICES_CACHE_KEY, NOTICES_DISMISSED_KEY, refreshNotices, resetNotices, useNotices } from '../store';
import { createFakeNoticesServer, notice, type FakeNoticesServer } from './fakeServer';

jest.mock('expo-application', () => ({ nativeBuildVersion: '10200', nativeApplicationVersion: '1.2.0' }));
jest.mock('expo-secure-store', () => {
  const store = new Map<string, string>();
  return {
    __store: store,
    getItemAsync: jest.fn(async (k: string) => store.get(k) ?? null),
    setItemAsync: jest.fn(async (k: string, v: string) => void store.set(k, v)),
    deleteItemAsync: jest.fn(async (k: string) => void store.delete(k)),
  };
});
const secure = SecureStore as unknown as { __store: Map<string, string> };

const NOW = Date.parse('2026-11-29T12:00:00.000Z');
let nowMs: number;
let server: FakeNoticesServer;

beforeEach(() => {
  nowMs = NOW;
  setClock(() => nowMs);
  server = createFakeNoticesServer(() => nowMs);
  (globalThis as { fetch: unknown }).fetch = jest.fn(server.fetch);
  setServerUrl('http://localhost:1337');
  secure.__store.clear();
  secure.__store.set('auth.token', 'test-token');
  resetNotices();
});
afterEach(() => setClock(null));

describe('schema', () => {
  it('accepts the contract example', () => {
    expect(
      NoticeSchema.safeParse(
        notice({ id: 'k3x0', important: true, startsAt: '2026-12-06T06:30:00.000Z', endsAt: '2026-12-06T07:30:00.000Z', maxVersionCode: 10299 }),
      ).success,
    ).toBe(true);
  });

  it('drops a notice that breaks the contract and keeps the rest', () => {
    const ok = notice({ id: 'ok' });
    const bad = [
      notice({ id: 'http', link: 'http://example.com' }),
      notice({ id: 'js', link: 'javascript:alert(1)' }),
      notice({ id: 'long', title: 'x'.repeat(81) }),
      notice({ id: 'body', body: 'x'.repeat(1001) }),
      { ...notice({ id: 'kind' }), kind: 'alert' },
      { ...notice({ id: 'date' }), startsAt: 'soon' },
      { ...notice({ id: 'ver' }), minVersionCode: 1.5 },
      'not an object',
    ];
    expect(parseNotices([bad[0], ok, ...bad.slice(1)]).map((n) => n.id)).toEqual(['ok']);
  });

  it('takes at most 20', () => {
    expect(parseNotices(Array.from({ length: 25 }, (_, i) => notice({ id: `n${i}` })))).toHaveLength(20);
  });
});

describe('logic', () => {
  it('active: started and not ended', () => {
    expect(isActive(notice({ id: 'a', startsAt: '2026-11-29T12:00:00.000Z' }), NOW)).toBe(true);
    expect(isActive(notice({ id: 'b', startsAt: '2026-11-29T12:00:01.000Z' }), NOW)).toBe(false);
    expect(isActive(notice({ id: 'c', endsAt: '2026-11-29T12:00:00.000Z' }), NOW)).toBe(false);
  });

  it('version targeting is done by the app: inclusive bounds; an unknown build sees only unbounded notices', () => {
    expect(matchesVersion(notice({ id: 'a', minVersionCode: 10200 }), 10200)).toBe(true);
    expect(matchesVersion(notice({ id: 'b', minVersionCode: 10201 }), 10200)).toBe(false);
    expect(matchesVersion(notice({ id: 'c', maxVersionCode: 10199 }), 10200)).toBe(false);
    expect(matchesVersion(notice({ id: 'd', maxVersionCode: 10200 }), 10200)).toBe(true);
    expect(matchesVersion(notice({ id: 'e' }), null)).toBe(true);
    expect(matchesVersion(notice({ id: 'f', maxVersionCode: 99999 }), null)).toBe(false);
    expect(versionCodeOf('10200')).toBe(10200);
    expect(versionCodeOf(null)).toBeNull();
    expect(versionCodeOf('1.2')).toBeNull();
  });

  it('important first, then the newest start; the banner skips dismissed ones', () => {
    const list = [
      notice({ id: 'old', startsAt: '2026-11-20T00:00:00.000Z' }),
      notice({ id: 'new', startsAt: '2026-11-28T00:00:00.000Z' }),
      notice({ id: 'imp', important: true, startsAt: '2026-11-10T00:00:00.000Z' }),
    ];
    expect(relevantNotices(list, NOW, 10200).map((n) => n.id)).toEqual(['imp', 'new', 'old']);
    expect(bannerNotice(list, NOW, 10200, new Set(['imp']))?.id).toBe('new');
    expect(bannerNotice(list, NOW, 10200, new Set(['imp', 'new', 'old']))).toBeNull();
  });

  it('fetches at most every 15 minutes (and again if the clock went back)', () => {
    expect(shouldFetch(null, NOW)).toBe(true);
    expect(shouldFetch(NOW, NOW + REFETCH_MS - 1)).toBe(false);
    expect(shouldFetch(NOW, NOW + REFETCH_MS)).toBe(true);
    expect(shouldFetch(NOW, NOW - 1000)).toBe(true);
  });

  it('forgets dismissed ids of notices the server no longer returns', () => {
    expect([...pruneDismissed(new Set(['a', 'gone']), [notice({ id: 'a' })])]).toEqual(['a']);
  });
});

describe('refreshNotices against the contract-shaped fake server', () => {
  it('GET /api/notices with the Bearer token; keeps the valid, active notices; caches them', async () => {
    server.notices = [notice({ id: 'a' }), notice({ id: 'later', startsAt: '2026-12-01T00:00:00.000Z' }), { ...notice({ id: 'bad' }), link: 'http://x' }];
    await refreshNotices();
    expect(server.requests).toEqual([{ path: '/api/notices', auth: 'Bearer test-token' }]);
    expect(useNotices.getState().notices.map((n) => n.id)).toEqual(['a']);
    expect(JSON.parse(Storage.getItemSync(NOTICES_CACHE_KEY) as string)).toMatchObject({ fetchedAt: NOW, notices: [{ id: 'a' }] });
  });

  it('asks again only after 15 minutes', async () => {
    await refreshNotices();
    await refreshNotices();
    nowMs += REFETCH_MS - 1;
    await refreshNotices();
    expect(server.requests).toHaveLength(1);
    nowMs += 1;
    await refreshNotices();
    expect(server.requests).toHaveLength(2);
  });

  it('a failure (offline, 500, signed out) keeps the last good list and shows nothing raw', async () => {
    server.notices = [notice({ id: 'a' })];
    await refreshNotices();
    for (const fail of ['offline', 500] as const) {
      server.fail = fail;
      await refreshNotices({ force: true });
      expect(useNotices.getState().notices.map((n) => n.id)).toEqual(['a']);
    }
    server.fail = null;
    server.signedOut = true;
    await refreshNotices({ force: true });
    expect(useNotices.getState().notices.map((n) => n.id)).toEqual(['a']);
    // A 403 here never signs anyone out: the token is untouched
    expect(secure.__store.get('auth.token')).toBe('test-token');
  });

  it('a notice that ended drops out, and its dismissed id is forgotten', async () => {
    server.notices = [notice({ id: 'a', endsAt: '2026-11-29T13:00:00.000Z' }), notice({ id: 'b' })];
    await refreshNotices();
    dismissNotice('a');
    expect(JSON.parse(Storage.getItemSync(NOTICES_DISMISSED_KEY) as string)).toEqual(['a']);
    nowMs = Date.parse('2026-11-29T13:00:00.000Z');
    await refreshNotices({ force: true });
    expect(useNotices.getState().notices.map((n) => n.id)).toEqual(['b']);
    expect([...useNotices.getState().dismissed]).toEqual([]);
  });

  it('nothing goes back to the server: dismissing makes no request', async () => {
    server.notices = [notice({ id: 'a' })];
    await refreshNotices();
    dismissNotice('a');
    expect(server.requests).toHaveLength(1);
  });
});

describe('Today banner and About list', () => {
  const renderIt = (el: React.ReactElement) => render(<ThemeProvider>{el}</ThemeProvider>);

  it('shows the first relevant notice for this build, calm, and Dismiss hides it for good', async () => {
    server.notices = [
      notice({ id: 'old-build', title: 'Update soon', kind: 'compat', maxVersionCode: 10100, important: true }),
      notice({ id: 'm', title: 'Planned maintenance', important: true }),
      notice({ id: 'news', title: 'New recipes', kind: 'announcement', startsAt: '2026-11-29T00:00:00.000Z' }),
    ];
    await renderIt(<NoticeBanner />);
    expect(await screen.findByText('Planned maintenance')).toBeOnTheScreen();
    expect(screen.queryByText('Update soon')).toBeNull(); // targets builds <= 10100; this is 10200
    await fireEvent.press(screen.getByRole('button', { name: 'Dismiss this notice' }));
    expect(await screen.findByText('New recipes')).toBeOnTheScreen();
    expect(screen.queryByText('Planned maintenance')).toBeNull();
    // Still dismissed after a reload from storage
    useNotices.setState({ dismissed: new Set(JSON.parse(Storage.getItemSync(NOTICES_DISMISSED_KEY) as string)) });
    expect(useNotices.getState().dismissed.has('m')).toBe(true);
  });

  it('Open opens an https link in the browser; nothing else ever opens', async () => {
    const open = jest.spyOn(Linking, 'openURL').mockResolvedValue(undefined);
    server.notices = [notice({ id: 'l', title: 'Read more', link: 'https://nokaru.app/news' })];
    await renderIt(<NoticeBanner />);
    await fireEvent.press(await screen.findByRole('link', { name: 'Open the link in your browser: Read more' }));
    expect(open).toHaveBeenCalledWith('https://nokaru.app/news');
    openNoticeLink('http://nokaru.app');
    openNoticeLink('javascript:alert(1)');
    openNoticeLink(null);
    expect(open).toHaveBeenCalledTimes(1);
    open.mockRestore();
  });

  it('no notices: no banner', async () => {
    await renderIt(<NoticeBanner />);
    await waitFor(() => expect(server.requests).toHaveLength(1));
    expect(screen.toJSON()).toBeNull();
  });

  it('About lists every relevant notice, dismissed ones marked', async () => {
    server.notices = [notice({ id: 'a', title: 'One' }), notice({ id: 'b', title: 'Two', startsAt: '2026-11-29T00:00:00.000Z' })];
    await refreshNotices();
    dismissNotice('a');
    await renderIt(<NoticesList />);
    expect(screen.getByText('One')).toBeOnTheScreen();
    expect(screen.getByText('Two')).toBeOnTheScreen();
    expect(screen.getByText('Dismissed')).toBeOnTheScreen();
    // Marked in words, not faded: 0.7 opacity took its text under 4.5:1 (accessibility sweep)
    expect(StyleSheet.flatten(screen.getByTestId('notice-a').props.style).opacity).toBeUndefined();
  });

  it('About says so when there are none', async () => {
    await renderIt(<NoticesList />);
    expect(screen.getByText('No notices right now.')).toBeOnTheScreen();
    await act(async () => undefined);
  });
});
