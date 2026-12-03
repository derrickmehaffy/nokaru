import { render, screen } from '@testing-library/react-native';
import { StyleSheet } from 'react-native';

import { SegmentBar } from '@/features/today/SegmentBar';
import { ThemeProvider } from '@/theme/ThemeProvider';

const widths = () =>
  [...screen.getAllByTestId('segment'), ...screen.queryAllByTestId('segment-overflow')].map((el) =>
    parseFloat(String(StyleSheet.flatten(el.props.style).width)),
  );

describe('SegmentBar', () => {
  it('segment widths (dividers inside them, no gaps) add up to exactly 100% when over target', async () => {
    await render(
      <ThemeProvider>
        <SegmentBar segments={[700, 600, 760]} target={1860} />
      </ThemeProvider>,
    );
    expect(StyleSheet.flatten(screen.getByTestId('segment-track').props.style).gap ?? 0).toBe(0);
    expect(widths().reduce((a, b) => a + b, 0)).toBeCloseTo(100, 6);
  });

  it('under target the segments fill eaten / target of the track', async () => {
    await render(
      <ThemeProvider>
        <SegmentBar segments={[300, 400, 300]} target={1550} />
      </ThemeProvider>,
    );
    expect(widths().reduce((a, b) => a + b, 0)).toBeCloseTo((1000 / 1550) * 100, 6);
  });
});
