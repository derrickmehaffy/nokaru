/**
 * Developer options › Notices: a __DEV__-only sample notice for screenshots and QA (no network).
 * It can't exist in a release build: no row, the functions refuse, and DeveloperScreen only
 * requires it under __DEV__.
 */
import Storage from 'expo-sqlite/kv-store';
import { fireEvent, render, screen } from '@testing-library/react-native';

import { setClock } from '@/data/clock';
import { ThemeProvider } from '@/theme/ThemeProvider';
import { DevNoticeRows } from '../DevNoticeRows';
import { hasSampleNotice, removeSampleNotice, SAMPLE_NOTICE_ID, sampleNotice, showSampleNotice } from '../devSample';
import { NoticeBanner } from '../NoticeBanner';
import { NoticeSchema } from '../schema';
import { NOTICES_CACHE_KEY, resetNotices, useNotices } from '../store';

jest.mock('expo-application', () => ({ nativeBuildVersion: '10200', nativeApplicationVersion: '1.2.0' }));

const dev = globalThis as unknown as { __DEV__: boolean };
const NOW = Date.parse('2026-11-29T12:00:00.000Z');

beforeEach(() => {
  dev.__DEV__ = true;
  setClock(() => NOW);
  resetNotices();
  // No network: any fetch would be a bug here
  (globalThis as { fetch: unknown }).fetch = jest.fn(async () => {
    throw new Error('no network in this test');
  });
});
afterEach(() => {
  dev.__DEV__ = true;
  setClock(null);
});

describe('in development', () => {
  it('the sample is a contract-valid, important maintenance notice with an https link', () => {
    expect(NoticeSchema.safeParse(sampleNotice(NOW)).success).toBe(true);
    expect(sampleNotice(NOW)).toMatchObject({ kind: 'maintenance', important: true });
  });

  it('Show adds it (Today shows it), Remove takes it away; it survives a reload from the cache', async () => {
    await render(
      <ThemeProvider>
        <DevNoticeRows />
        <NoticeBanner />
      </ThemeProvider>,
    );
    await fireEvent.press(screen.getByText('Show a sample notice'));
    expect(await screen.findByText('Planned maintenance')).toBeOnTheScreen();
    expect(hasSampleNotice()).toBe(true);
    expect(JSON.parse(Storage.getItemSync(NOTICES_CACHE_KEY) as string).notices[0].id).toBe(SAMPLE_NOTICE_ID);
    await fireEvent.press(screen.getByText('Remove the sample notice'));
    expect(screen.queryByText('Planned maintenance')).toBeNull();
    expect(useNotices.getState().notices).toEqual([]);
  });
});

describe('release builds (__DEV__ false)', () => {
  it('the row is not rendered', async () => {
    dev.__DEV__ = false;
    await render(
      <ThemeProvider>
        <DevNoticeRows />
      </ThemeProvider>,
    );
    expect(screen.queryByText('Show a sample notice')).toBeNull();
  });

  it('showing and removing refuse and change nothing', () => {
    dev.__DEV__ = false;
    expect(() => showSampleNotice(NOW)).toThrow('only in development builds');
    expect(() => removeSampleNotice()).toThrow('only in development builds');
    expect(useNotices.getState().notices).toEqual([]);
    expect(Storage.getItemSync(NOTICES_CACHE_KEY)).toBeNull();
  });

  it('Developer options require the rows only under __DEV__', () => {
    // A static import would put the sample in a release bundle: it must stay a guarded require
    const src = jest.requireActual<typeof import('fs')>('fs').readFileSync(
      require.resolve('@/features/settings/DeveloperScreen'),
      'utf8',
    );
    expect(src).not.toMatch(/import [^;]*features\/notices\/(DevNoticeRows|devSample)/);
    expect(src).toMatch(/__DEV__\s*\?[\s\S]{0,120}require\('@\/features\/notices\/DevNoticeRows'\)/);
  });
});
