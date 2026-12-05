/**
 * Today at large font and with TalkBack (accessibility sweep, PR 2): the stat chips stack at large
 * text instead of shrinking it, a saved meal's chip gets two lines, Undo stays long enough to reach
 * with a screen reader, and the tappable sync banners are announced when they appear.
 */
import { AccessibilityInfo, StyleSheet } from 'react-native';
import { render, screen } from '@testing-library/react-native';

import { ThemeProvider } from '@/theme/ThemeProvider';
import { BannerSlot } from '../BannerSlot';
import { QuickChips } from '../QuickChips';
import { StatChips } from '../StatChips';
import { SCREEN_READER_UNDO_MS, UNDO_MS, undoTimeoutMs } from '../UndoToast';

const mockDims = { value: { width: 360, height: 840, scale: 2, fontScale: 1 } };
jest.mock('react-native/Libraries/Utilities/useWindowDimensions', () => ({
  __esModule: true,
  default: () => mockDims.value,
}));

const CHIPS = [
  { icon: 'footprint', tint: '#fff', name: 'Steps', value: '10,234', sub: 'of 10,000' },
  { icon: 'monitor_weight', tint: '#fff', name: 'Trend weight', value: '139.7', sub: 'lb trend', spoken: '139.7 lb' },
  { icon: 'flag', tint: '#fff', name: 'Next milestone', value: '215.0', sub: '4.7 to go' },
];
const wrap = (ui: React.ReactElement) => <ThemeProvider>{ui}</ThemeProvider>;

afterEach(() => {
  mockDims.value = { ...mockDims.value, fontScale: 1 };
  jest.restoreAllMocks();
});

describe('StatChips', () => {
  it('at 100% they are one row, fitted to the chip width', async () => {
    await render(wrap(<StatChips chips={CHIPS} />));
    expect(StyleSheet.flatten(screen.getByTestId('stat-chips').props.style)).toMatchObject({ flexDirection: 'row' });
    expect(screen.getByTestId('chip-value-Steps')).toHaveProp('adjustsFontSizeToFit', true);
  });

  it('at 200% they stack, and their text keeps the user size: no shrinking, no cut-off', async () => {
    mockDims.value = { ...mockDims.value, fontScale: 2 };
    await render(wrap(<StatChips chips={CHIPS} />));
    expect(StyleSheet.flatten(screen.getByTestId('stat-chips').props.style)).toMatchObject({ flexDirection: 'column' });
    for (const id of ['chip-value-Steps', 'chip-sub-Steps', 'chip-value-Next milestone']) {
      expect(screen.getByTestId(id)).not.toHaveProp('adjustsFontSizeToFit', true);
      expect(screen.getByTestId(id).props.numberOfLines).toBeUndefined();
    }
    // Still one stop each for TalkBack
    expect(screen.getByLabelText('Trend weight: 139.7 lb')).toBeOnTheScreen();
  });
});

describe('QuickChips', () => {
  it("a saved meal's name gets two lines, and the full name is spoken", async () => {
    const title = "↻ Yesterday's grilled chicken and rice bowl";
    await render(wrap(<QuickChips chips={[{ key: 'y', title, onPress: () => undefined }]} />));
    expect(screen.getByText(title)).toHaveProp('numberOfLines', 2);
    expect(screen.getByRole('button', { name: title })).toBeOnTheScreen();
  });
});

describe('Undo', () => {
  it('follows the recommended timeout, and stays at least 15 s while a screen reader is on', async () => {
    jest.spyOn(AccessibilityInfo, 'getRecommendedTimeoutMillis').mockResolvedValue(UNDO_MS);
    jest.spyOn(AccessibilityInfo, 'isScreenReaderEnabled').mockResolvedValue(false);
    expect(await undoTimeoutMs()).toBe(UNDO_MS);

    jest.spyOn(AccessibilityInfo, 'isScreenReaderEnabled').mockResolvedValue(true);
    expect(await undoTimeoutMs()).toBe(SCREEN_READER_UNDO_MS);

    // A longer "Time to take action" setting wins
    jest.spyOn(AccessibilityInfo, 'getRecommendedTimeoutMillis').mockResolvedValue(60_000);
    expect(await undoTimeoutMs()).toBe(60_000);
  });

  it('falls back to 5 s if the platform can’t say', async () => {
    jest.spyOn(AccessibilityInfo, 'getRecommendedTimeoutMillis').mockRejectedValue(new Error('no'));
    expect(await undoTimeoutMs()).toBe(UNDO_MS);
  });
});

describe('sync banners', () => {
  const counts = { pending: 2, failed: 2, retrying: 1 } as never;
  it.each(['failed', 'retrying', 'offline'] as const)('the %s banner is a live region', async (kind) => {
    await render(
      wrap(<BannerSlot kind={kind} counts={counts} onReview={() => undefined} onRetry={() => undefined} onSignIn={() => undefined} />),
    );
    // The banner around its title text carries the live region
    let node: ReturnType<typeof screen.getByText> | null = screen.getByText(/couldn't sync|retrying|^Offline ·/, { includeHiddenElements: true });
    while (node && node.props.accessibilityLiveRegion == null) node = node.parent;
    expect(node?.props.accessibilityLiveRegion).toBe('polite');
  });
});
