/**
 * The month review's share card (review-share-sleep-media.md §2; Security's notes on #573 and the
 * share-card audit): only from a tap; a PNG temp file (never base64 or a data URI) moved into the
 * cache's share/ folder, handed to the share sheet, deleted when it closes (cancel and failure
 * included); a start-up sweep; nothing logged but the error's kind. The card: month, workouts and
 * bests; the trend's change only when switched on (off each time), never a body weight.
 */
import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import { ThemeProvider } from '@/theme/ThemeProvider';
import { SheetRoot } from '@/ui/AdaptiveSheet';
import { shareLines, ShareMonthButton, ShareMonthSheet, shareCopy } from '@/features/progress/ShareMonth';
import type { MonthReview } from '@/features/progress/monthReview';
import { SHARE_DIR, shareCard, sweepShareDir } from '../shareCard';

const mockFs = { files: new Set<string>(), moved: [] as string[], deleted: [] as string[] };
jest.mock('expo-file-system', () => {
  class MockFile {
    uri: string;
    constructor(uri: string) {
      this.uri = uri;
    }
    get exists() {
      return mockFs.files.has(this.uri);
    }
    get name() {
      return this.uri.split('/').pop() ?? '';
    }
    moveSync(dir: { uri: string }) {
      mockFs.files.delete(this.uri);
      this.uri = `${dir.uri}${this.name}`;
      mockFs.files.add(this.uri);
      mockFs.moved.push(this.uri);
    }
    delete() {
      mockFs.files.delete(this.uri);
      mockFs.deleted.push(this.uri);
    }
  }
  class MockDirectory {
    uri: string;
    constructor(base: { uri: string }, name: string) {
      this.uri = `${base.uri}${name}/`;
    }
    get exists() {
      return [...mockFs.files].some((f) => f.startsWith(this.uri));
    }
    create() {}
    list() {
      return [...mockFs.files].filter((f) => f.startsWith(this.uri)).map((f) => new MockFile(f));
    }
  }
  return { Paths: { cache: { uri: 'file:///cache/' } }, File: MockFile, Directory: MockDirectory };
});
jest.mock('react-native-view-shot', () => ({ captureRef: jest.fn() }));
jest.mock('expo-sharing', () => ({ shareAsync: jest.fn() }));
const viewShot = jest.requireMock<{ captureRef: jest.Mock }>('react-native-view-shot');
const sharing = jest.requireMock<{ shareAsync: jest.Mock }>('expo-sharing');

const TMP = 'file:///external-cache/ReactNative-snapshot-image123.png';
beforeEach(() => {
  mockFs.files.clear();
  mockFs.moved.length = 0;
  mockFs.deleted.length = 0;
  viewShot.captureRef.mockReset().mockImplementation(async () => {
    mockFs.files.add(TMP);
    return TMP;
  });
  sharing.shareAsync.mockReset().mockResolvedValue(undefined);
});

const ref = { current: {} };

describe('shareCard', () => {
  it('captures a PNG temp file, moves it into share/, shares it, and deletes it when the sheet closes', async () => {
    expect(await shareCard(ref, 'Share November in review')).toBe('shared');
    expect(viewShot.captureRef).toHaveBeenCalledWith(ref, { format: 'png', result: 'tmpfile' });
    const shared = `file:///cache/${SHARE_DIR}/ReactNative-snapshot-image123.png`;
    expect(mockFs.moved).toEqual([shared]);
    expect(sharing.shareAsync).toHaveBeenCalledWith(shared, { mimeType: 'image/png', dialogTitle: 'Share November in review' });
    expect(mockFs.deleted).toEqual([shared]);
    expect(mockFs.files.size).toBe(0);
  });

  it('a failed or cancelled share still deletes the file, and logs only the error kind', async () => {
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => undefined);
    sharing.shareAsync.mockRejectedValue(new TypeError(`no activity for file:///cache/${SHARE_DIR}/x.png`));
    expect(await shareCard(ref, 't')).toBe('failed');
    expect(mockFs.files.size).toBe(0);
    expect(warn).toHaveBeenCalledWith('share: the card could not be shared', 'TypeError');
    expect(JSON.stringify(warn.mock.calls)).not.toMatch(/file:|cache|\.png/);
    warn.mockRestore();
  });

  it('no card mounted: nothing captured or shared', async () => {
    expect(await shareCard({ current: null }, 't')).toBe('failed');
    expect(viewShot.captureRef).not.toHaveBeenCalled();
    expect(sharing.shareAsync).not.toHaveBeenCalled();
  });

  it('the start-up sweep empties share/ and nothing else', () => {
    mockFs.files.add(`file:///cache/${SHARE_DIR}/left.png`);
    mockFs.files.add('file:///cache/other.png');
    sweepShareDir();
    expect([...mockFs.files]).toEqual(['file:///cache/other.png']);
  });
});

const REVIEW: MonthReview = { month: '2026-11', workoutDays: 9, bests: { count: 2, exerciseIds: ['leg_press', 'lat_pulldown'] }, trendChangeKg: -1.4 } as never;

describe('the month card', () => {
  it('shows workouts and bests; the trend only when chosen, and as a change, never a weight', () => {
    expect(shareLines(REVIEW, 'metric', false).map((l) => l.id)).toEqual(['workouts', 'bests']);
    const withTrend = shareLines(REVIEW, 'metric', true);
    expect(withTrend.map((l) => l.id)).toEqual(['workouts', 'bests', 'trend']);
    expect(withTrend.find((l) => l.id === 'trend')!.text).toMatch(/^Trend: down 1\.4 kg$/);
  });

  it("the trend follows the user's units and Show both, and reads calmly up or flat (PM 2026-12-18)", () => {
    const trend = (r: MonthReview, units: 'metric' | 'imperial', showBoth: boolean) => shareLines(r, units, true, showBoth).find((l) => l.id === 'trend')!.text;
    expect(trend(REVIEW, 'imperial', true)).toBe('Trend: down 3.1 lb (1.4 kg)');
    expect(trend(REVIEW, 'metric', true)).toBe('Trend: down 1.4 kg (3.1 lb)');
    expect(trend({ ...REVIEW, trendChangeKg: 0.8 }, 'metric', false)).toBe('Trend: up 0.8 kg');
    expect(trend({ ...REVIEW, trendChangeKg: 0.02 }, 'imperial', true)).toBe('Trend: about the same');
  });

  const wrap = (node: React.ReactElement) => (
    <SafeAreaProvider initialMetrics={{ frame: { x: 0, y: 0, width: 360, height: 840 }, insets: { top: 0, left: 0, right: 0, bottom: 0 } }}>
      <ThemeProvider>
        <SheetRoot>{node}</SheetRoot>
      </ThemeProvider>
    </SafeAreaProvider>
  );

  it('the sheet starts with the trend off, shares on a tap only, and the switch adds the trend line', async () => {
    await render(wrap(<ShareMonthSheet month="2026-11" review={REVIEW} units="imperial" onClose={jest.fn()} />));
    expect(sharing.shareAsync).not.toHaveBeenCalled();
    const card = screen.getByTestId('share-card');
    expect(card).toHaveTextContent(/November in review/);
    expect(screen.queryByTestId('share-card-trend')).toBeNull();
    expect(screen.getByTestId('share-trend').props.accessibilityState).toMatchObject({ checked: false });
    await fireEvent.press(screen.getByTestId('share-trend'));
    expect(screen.getByTestId('share-card-trend')).toHaveTextContent(/^(trending_down)?Trend: down 3\.1 lb$/);
    await fireEvent.press(screen.getByTestId('share-month-go'));
    await waitFor(() => expect(sharing.shareAsync).toHaveBeenCalledTimes(1));
    expect(sharing.shareAsync.mock.calls[0][1]).toEqual({ mimeType: 'image/png', dialogTitle: 'Share November in review' });
  });

  it('no trend this month: no switch', async () => {
    await render(wrap(<ShareMonthSheet month="2026-11" review={{ ...REVIEW, trendChangeKg: null }} units="metric" onClose={jest.fn()} />));
    expect(screen.queryByTestId('share-trend')).toBeNull();
  });

  it('a failure says so, calmly', async () => {
    jest.spyOn(console, 'warn').mockImplementation(() => undefined);
    sharing.shareAsync.mockRejectedValue(new Error('x'));
    await render(wrap(<ShareMonthSheet month="2026-11" review={REVIEW} units="metric" onClose={jest.fn()} />));
    await fireEvent.press(screen.getByTestId('share-month-go'));
    expect(await screen.findByTestId('share-failed')).toHaveTextContent(shareCopy.failed);
  });

  it('the button names what it shares', async () => {
    await render(wrap(<ShareMonthButton month="2026-11" onPress={jest.fn()} />));
    expect(screen.getByRole('button', { name: 'Share November in review as an image' })).toBeOnTheScreen();
  });
});
