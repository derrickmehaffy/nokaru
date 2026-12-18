/**
 * Body weight and body measurements on the units layer: with Show both off, the figures read as
 * before; with it on, the other system follows in brackets wherever a weight is written, and a bare
 * figure beside its own unit label becomes the full text. Synthetic figures only.
 */
import { signedWeight } from '@/features/checkin/cards/ui';
import { trendSummary } from '@/features/progress/logic';
import { reviewLines } from '@/features/progress/monthReview';
import { lengthText, weightFigure, weightFigureOrBoth, weightOther, weightSpoken, weightText } from '../weight';

const KG = 54.885; // 121.0 lb (synthetic, #497)
const OFF = { units: 'imperial' as const, showBoth: false };
const ON = { units: 'imperial' as const, showBoth: true };

describe('body weight', () => {
  it('reads as before with Show both off; the other system in brackets with it on', () => {
    expect(weightText(KG, OFF)).toBe('121.0 lb');
    expect(weightText(KG, ON)).toBe('121.0 lb (54.9 kg)');
    expect(weightText(KG, { units: 'metric', showBoth: true })).toBe('54.9 kg (121.0 lb)');
    expect(weightSpoken(KG, ON)).toBe('121 pounds, 54.9 kilograms');
  });

  it('a bare figure beside its own unit: as before off, the full text on; the hero’s other line only on', () => {
    expect(weightFigure(KG, 'imperial')).toBe('121.0');
    expect(weightFigureOrBoth(KG, OFF)).toBe('121.0');
    expect(weightFigureOrBoth(KG, ON)).toBe('121.0 lb (54.9 kg)');
    expect(weightOther(KG, OFF)).toBeNull();
    expect(weightOther(KG, ON)).toBe('54.9 kg');
  });

  it('the trend summary, the month review and the check-in carry Show both', () => {
    const weights = [{ localDate: '2026-11-01', weightKg: KG }];
    expect(trendSummary(weights, KG + 1, 'imperial').change).toBe('Down 2.2 lb');
    expect(trendSummary(weights, KG + 1, 'imperial', true).change).toBe('Down 2.2 lb (1.0 kg)');
    const review = { month: '2026-11', workoutDays: null, bests: null, trendChangeKg: -1 };
    expect(reviewLines(review, 'imperial', String)[0]!.text).toBe('Trend: down 2.2 lb');
    expect(reviewLines(review, 'imperial', String, true)[0]!.text).toBe('Trend: down 2.2 lb (1.0 kg)');
    expect(signedWeight(-1, 'imperial')).toBe('−2.2 lb');
    expect(signedWeight(-1, 'imperial', true)).toBe('−2.2 lb (1.0 kg)');
  });
});

describe('body measurements', () => {
  it('one decimal in the system; Show both adds the other', () => {
    expect(lengthText(82.55, OFF)).toBe('32.5 in');
    expect(lengthText(82.55, ON)).toBe('32.5 in (82.6 cm)');
  });
});
