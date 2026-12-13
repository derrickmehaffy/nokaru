/**
 * Back sits top left on every pushed screen, before the title (UX deep dive #7: Settings, the workout
 * picker and History › See all had it top right, where other screens have Settings).
 */
import { render, screen } from '@testing-library/react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import { ThemeProvider } from '@/theme/ThemeProvider';
import { ScreenHeader } from '../ScreenHeader';

const mockBack = jest.fn();
jest.mock('expo-router', () => ({
  useRouter: () => ({ back: mockBack, canGoBack: () => true, replace: jest.fn(), push: jest.fn() }),
}));

const metrics = { frame: { x: 0, y: 0, width: 360, height: 800 }, insets: { top: 0, left: 0, right: 0, bottom: 0 } };
const renderHeader = (props: Parameters<typeof ScreenHeader>[0]) =>
  render(
    <SafeAreaProvider initialMetrics={metrics}>
      <ThemeProvider>
        <ScreenHeader {...props} />
      </ThemeProvider>
    </SafeAreaProvider>,
  );

type El = ReturnType<typeof screen.getByText>;
/** The header row's direct children, as what each one is: back, title, actions. */
function rowOrder(): string[] {
  const title = screen.getByRole('header');
  let row: El = title;
  while (row.parent && !(row.parent.children as El[]).some((c) => typeof c === 'object' && c.props.testID === 'screen-back') && row.parent.parent) row = row.parent;
  const kids = ((row.parent ?? row).children as El[]).filter((c) => typeof c === 'object');
  return kids.map((k) => (k.props.testID === 'screen-back' ? 'back' : k === row ? 'titles' : 'actions'));
}

it('a pushed screen: Back first, top left, then the title; no Settings avatar', async () => {
  await renderHeader({ title: 'Settings', back: true });
  const back = screen.getByRole('button', { name: 'Back' });
  expect(back.props.testID).toBe('screen-back');
  expect(rowOrder()).toEqual(['back', 'titles', 'actions']);
  expect(screen.queryByRole('button', { name: 'Settings' })).toBeNull();
});

it("Back does the screen's own onBack when it has one", async () => {
  const onBack = jest.fn();
  await renderHeader({ title: 'Walk', back: true, onBack });
  const { fireEvent } = jest.requireActual<typeof import('@testing-library/react-native')>('@testing-library/react-native');
  await fireEvent.press(screen.getByRole('button', { name: 'Back' }));
  expect(onBack).toHaveBeenCalledTimes(1);
  expect(mockBack).not.toHaveBeenCalled();
});

it('a tab screen: no Back', async () => {
  await renderHeader({ title: 'Move' });
  expect(screen.queryByRole('button', { name: 'Back' })).toBeNull();
});
