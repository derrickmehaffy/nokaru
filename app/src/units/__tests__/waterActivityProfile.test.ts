/**
 * Units PR 2: water, activity distance and the profile's rows on the shared module, with Show both
 * off and on. Synthetic figures only.
 */
import { distanceText } from '@/features/activity/gps/distance';
import { heightSpoken, heightText, weightText } from '@/features/profile/logic';
import { formatAmount, spokenAmount, systemFigure, systemUnit } from '@/features/water/units';

describe('water', () => {
  it('whole fl oz or ml, L from 1,000 ml; Show both adds the other', () => {
    expect(formatAmount(1892.7, 'oz')).toBe('64 fl oz');
    expect(formatAmount(1892.7, 'oz', true)).toBe('64 fl oz (1.9 L)');
    expect(formatAmount(500, 'ml', true)).toBe('500 ml (17 fl oz)');
    expect(spokenAmount(1892.7, 'oz', true)).toBe('64 fluid ounces, 1.9 liters');
  });

  it('the card’s done / goal line writes its unit once, in the system', () => {
    expect(`${systemFigure(500, 'oz')} / ${systemFigure(1892.7, 'oz')} ${systemUnit('oz')}`).toBe('17 / 64 fl oz');
    expect(`${systemFigure(800, 'ml')} / ${systemFigure(2000, 'ml')} ${systemUnit('ml')}`).toBe('800 / 2,000 ml');
  });
});

describe('distance', () => {
  it('two decimals; Show both adds the other', () => {
    expect(distanceText(4989, 'imperial', false)).toBe('3.10 mi');
    expect(distanceText(4989, 'imperial', true)).toBe('3.10 mi (4.99 km)');
  });
});

describe('profile', () => {
  it('height and weight rows; Show both adds the other', () => {
    expect(heightText(191, 'imperial')).toBe('6 ft 3 in');
    expect(heightText(191, 'imperial', true)).toBe('6 ft 3 in (191 cm)');
    expect(weightText(54, 'metric', true)).toBe('54.0 kg (119.0 lb)');
    // QA 2 on #906: the rows' labels in words
    expect(heightSpoken(191, 'imperial', true)).toBe('6 feet 3 inches, 191 centimeters');
  });
});
