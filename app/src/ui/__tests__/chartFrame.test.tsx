/**
 * The shared ChartFrame (docs/reference/accessible-charts.md §3–§4, Research #503): one image whose
 * label is the summary, the drawing's parts hidden, the same summary visible and uncapped, and
 * "Show as list" (48 dp) with every value as its own row, in order.
 */
import { fireEvent, render, screen } from '@testing-library/react-native';
import { StyleSheet, Text, View } from 'react-native';

import { ThemeProvider } from '@/theme/ThemeProvider';
import { ChartFrame, chartFrameCopy } from '../ChartFrame';

const ROWS = [
  { key: 'a', label: 'Nov 2', value: '96.5 cm' },
  { key: 'b', label: 'Nov 16', value: '95.0 cm' },
  { key: 'c', label: 'Nov 30', value: '94.0 cm' },
];

const renderFrame = (over: Partial<Parameters<typeof ChartFrame>[0]> = {}) =>
  render(
    <ThemeProvider>
      <ChartFrame testID="demo" title="Waist" summary="Waist down 2.5 cm over 4 weeks" rows={ROWS} height={40} {...over}>
        <View testID="demo-drawing">
          <Text>96.5</Text>
        </View>
      </ChartFrame>
    </ThemeProvider>,
  );

it('the chart is one image named by its summary; the drawing inside is hidden', async () => {
  await renderFrame();
  expect(screen.getByRole('image', { name: 'Waist down 2.5 cm over 4 weeks' })).toBeOnTheScreen();
  expect(screen.getByRole('header', { name: 'Waist' })).toBeOnTheScreen();
  expect(screen.queryByTestId('demo-drawing')).toBeNull();
  expect(screen.getByTestId('demo-drawing', { includeHiddenElements: true })).toBeTruthy();
});

it('the summary is also visible text, with no font cap (it scales to 200%)', async () => {
  await renderFrame();
  const summary = screen.getByTestId('demo-summary');
  expect(summary).toHaveTextContent('Waist down 2.5 cm over 4 weeks');
  expect(summary.props.maxFontSizeMultiplier).toBeUndefined();
});

it('"Show as list" is 48 dp and lists every value in order, each its own uncapped node', async () => {
  await renderFrame();
  const toggle = screen.getByRole('button', { name: chartFrameCopy.showList });
  expect(StyleSheet.flatten(toggle.props.style)).toMatchObject({ minHeight: 48, minWidth: 48 });
  expect(screen.queryByTestId('demo-list')).toBeNull();
  await fireEvent.press(toggle);
  const labels = screen.getAllByLabelText(/^Nov \d+, /).map((n) => n.props.accessibilityLabel);
  // Spoken in words: a unit is never read as its abbreviation (spokenText)
  expect(labels).toEqual(['Nov 2, 96.5 centimeters', 'Nov 16, 95 centimeters', 'Nov 30, 94 centimeters']);
  expect(screen.getByText('95.0 cm').props.maxFontSizeMultiplier).toBeUndefined();
  await fireEvent.press(screen.getByRole('button', { name: chartFrameCopy.hideList }));
  expect(screen.queryByTestId('demo-list')).toBeNull();
});

it('an empty chart says so in the list', async () => {
  await renderFrame({ rows: [] });
  await fireEvent.press(screen.getByRole('button', { name: chartFrameCopy.showList }));
  expect(screen.getByText(chartFrameCopy.empty)).toBeOnTheScreen();
});

it('ranges are a radiogroup of radios with their state', async () => {
  const onChange = jest.fn();
  await renderFrame({ ranges: { options: [{ key: '7d', label: '7d', title: 'Last 7 days' }, { key: '30d', label: '30d', title: 'Last 30 days' }], value: '7d', onChange, groupLabel: 'Waist range' } });
  expect(screen.getByRole('radio', { name: 'Last 7 days' })).toBeChecked();
  await fireEvent.press(screen.getByRole('radio', { name: 'Last 30 days' }));
  expect(onChange).toHaveBeenCalledWith('30d');
});
