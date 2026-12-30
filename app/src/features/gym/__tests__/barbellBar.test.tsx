/**
 * A barbell lift's total includes its bar (owner feedback 2026-12-30: a total typed as plates only
 * came out one bar low). The card's line names the bar ("incl. 45 lb bar"), and the cover's number
 * pad says it under the number and offers "Add the bar" once for a plates-only total. EZ and Smith
 * bars vary by gym, so they keep "with the bar". Synthetic data.
 */
import { useState, type ReactElement } from 'react';
import { fireEvent, render, screen } from '@testing-library/react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import { ThemeProvider } from '@/theme/ThemeProvider';
import type { SlotDraft } from '../draft';
import { CoverPad } from '../GymDayScreen';
import { NumberPadSheet } from '../NumberPadSheet';
import { liftBasisText } from '../weightBasis';

const METRICS = { frame: { x: 0, y: 0, width: 360, height: 840 }, insets: { top: 0, left: 0, right: 0, bottom: 0 } };
const wrap = (el: ReactElement) => (
  <SafeAreaProvider initialMetrics={METRICS}>
    <ThemeProvider>{el}</ThemeProvider>
  </SafeAreaProvider>
);

describe('the card line', () => {
  it('names the empty bar on a barbell lift, in its unit', () => {
    expect(liftBasisText('barbell-bench-press', null, 'lb')).toBe('incl. 45 lb bar');
    expect(liftBasisText('barbell-back-squat', null, 'kg')).toBe('incl. 20 kg bar');
    expect(liftBasisText('barbell-bench-press', null, 'lb', true)).toBe('incl. 45 lb bar');
  });

  it('a Smith bar keeps the general words; other lifts are unchanged', () => {
    expect(liftBasisText('smith-bench-press', null, 'lb')).not.toMatch(/45/);
    expect(liftBasisText('db-bench', null, 'lb')).not.toMatch(/bar/);
  });
});

describe('the number pad', () => {
  it('a note is shown under the value and read with it', async () => {
    await render(wrap(<NumberPadSheet kind="weight" title="Bench · weight" value="95" unitWords="pounds" note="Total, including the 45 lb bar" onChange={() => {}} onClose={() => {}} />));
    expect(screen.getByTestId('number-pad-note')).toHaveTextContent('Total, including the 45 lb bar');
    expect(screen.getByTestId('number-pad-value').props.accessibilityLabel).toBe('95 pounds, Total, including the 45 lb bar');
  });
});

describe('the cover pad on a barbell lift', () => {
  function Harness({ exercise, start }: { exercise: string; start: string }) {
    const [x, setX] = useState<SlotDraft>({ exercise, status: 'main', weightText: start, unit: 'lb', sets: [] });
    return wrap(
      <CoverPad at={{ kind: 'weight' }} x={x} machine="Example bench" onWeight={(t) => setX((v) => ({ ...v, weightText: t }))} onReps={() => {}} onRow={() => {}} onClose={() => {}} />,
    );
  }

  it('says the total includes the bar, and "Add the bar" adds 45 once to a plates-only total', async () => {
    await render(<Harness exercise="barbell-bench-press" start="90" />);
    expect(screen.getByTestId('number-pad-note')).toHaveTextContent('Total, including the 45 lb bar');
    expect(screen.getByTestId('pad-add-bar')).toHaveTextContent('Plates only? Add the bar (+45 lb)');
    await fireEvent.press(screen.getByTestId('pad-add-bar'));
    expect(screen.getByTestId('number-pad-value')).toHaveTextContent('135');
    expect(screen.queryByTestId('pad-add-bar')).toBeNull();
    // The next key appends to the total it left, not replacing it
    await fireEvent.press(screen.getByTestId('pad-key-del'));
    expect(screen.getByTestId('number-pad-value')).toHaveTextContent('13');
  });

  it('no add with nothing typed, nor on a lift with no bar', async () => {
    const r = await render(<Harness exercise="barbell-bench-press" start="" />);
    expect(screen.queryByTestId('pad-add-bar')).toBeNull();
    r.unmount();
    await render(<Harness exercise="db-bench" start="40" />);
    expect(screen.queryByTestId('number-pad-note')).toBeNull();
    expect(screen.queryByTestId('pad-add-bar')).toBeNull();
  });
});
