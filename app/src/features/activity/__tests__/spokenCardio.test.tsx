/**
 * Cardio screens are heard in words (QA 2 on #929, PM): never "bpm" or "min" read aloud. spokenText
 * says them in full, and the cardio labels use it. Synthetic figures.
 */
import { render, screen } from '@testing-library/react-native';

import { ThemeProvider } from '@/theme/ThemeProvider';
import { spokenText } from '@/units/display';

import { EnrichmentLine } from '../EnrichmentLine';

it('spokenText says bpm and min in words, one as singular', () => {
  expect(spokenText('Avg 117 bpm · max 139')).toBe('Avg 117 beats per minute · max 139');
  expect(spokenText('Done · 23 min')).toBe('Done · 23 minutes');
  expect(spokenText('Finisher · 1 min easy bike')).toBe('Finisher · 1 minute easy bike');
  // A word that starts with "min" is left alone
  expect(spokenText('3 minutes left, 2 mins')).toBe('3 minutes left, 2 mins');
  // The gym's estimates (QA 2 on #930): "~" said as "about"
  expect(spokenText('~70 min · 8 lifts')).toBe('about 70 minutes · 8 lifts');
  expect(spokenText('Top ~5%')).toBe('Top about 5%');
});

it('a workout’s heart-rate line is labelled in words', async () => {
  await render(
    <ThemeProvider>
      <EnrichmentLine e={{ avgHr: 117, maxHr: 139, activeKcal: 141, totalKcal: null, distanceM: null, from: [], readAt: '2026-12-10T18:00:00.000Z' }} units="imperial" />
    </ThemeProvider>,
  );
  expect(screen.getByText('Avg 117 bpm · max 139 · 141 kcal')).toBeOnTheScreen();
  expect(screen.getByLabelText('Avg 117 beats per minute, max 139, 141 kcal')).toBeOnTheScreen();
});
