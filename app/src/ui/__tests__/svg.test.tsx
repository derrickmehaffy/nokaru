/**
 * react-native-svg (phase 3: the Progress weight chart and the milestone staircase). A smoke
 * test that the pinned native module resolves and renders under jest-expo, and that the
 * licences screen credits it. It needs a new dev client / APK: the module is native.
 */
import { render, screen } from '@testing-library/react-native';
import Svg, { Circle, Line, Path, Rect } from 'react-native-svg';

import NOTICES from '../../../THIRD_PARTY_NOTICES.md';
import pkg from '../../../package.json';

describe('react-native-svg', () => {
  it('is pinned to an exact version (no range)', () => {
    expect(pkg.dependencies['react-native-svg']).toMatch(/^\d+\.\d+\.\d+$/);
  });

  it('renders an Svg with the shapes the chart and staircase use', async () => {
    await render(
      <Svg testID="chart" width={200} height={100} viewBox="0 0 200 100" accessibilityLabel="Weight chart">
        <Path testID="trend" d="M0,50 L100,40 L200,30" stroke="#4CE0BE" strokeWidth={2} fill="none" />
        <Circle testID="dot" cx={100} cy={40} r={3} fill="#4CE0BE" opacity={0.5} />
        <Line testID="milestone" x1={0} y1={20} x2={200} y2={20} stroke="#F0C35A" strokeDasharray="4 4" />
        <Rect testID="step" x={0} y={60} width={20} height={40} rx={8} fill="#F0C35A" />
      </Svg>,
    );
    for (const id of ['chart', 'trend', 'dot', 'milestone', 'step']) {
      expect(screen.getByTestId(id)).toBeTruthy();
    }
    expect(screen.getByLabelText('Weight chart')).toBeTruthy();
  });

  it('is credited on the licences screen', () => {
    expect(NOTICES).toMatch(/react-native-svg.*MIT License/);
  });
});
