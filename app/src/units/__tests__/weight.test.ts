/**
 * Body weight and body measurements on the units layer: with Show both off, the figures read as
 * before; with it on, the other system follows in brackets wherever a weight is written, and a bare
 * figure beside its own unit label becomes the full text. Synthetic figures only.
 */
import { signedWeight, signedWeightOther } from '@/features/checkin/cards/ui';
import { trendSummary } from '@/features/progress/logic';
import { reviewLines } from '@/features/progress/monthReview';
import { spokenText } from '../display';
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

describe('spoken (QA 2 on #904)', () => {
  it('a bracket is never read: the other unit follows a comma', () => {
    expect(spokenText('121.0 lb (54.9 kg)')).toBe('121 pounds, 54.9 kilograms');
    expect(spokenText('Down 2.2 lb (1.0 kg) since Nov 1')).toBe('Down 2.2 pounds, 1 kilogram since Nov 1');
    // QA 2 on #904: the check-in lines in words, signs kept
    expect(spokenText('−1.8 lb (0.8 kg) a week')).toBe('−1.8 pounds, 0.8 kilograms a week');
    expect(spokenText('64 fl oz (1.9 L)')).toBe('64 fluid ounces, 1.9 liters');
    // Words that only look like units are left alone
    expect(spokenText('Weigh in 4 or more days')).toBe('Weigh in 4 or more days');
    expect(spokenText('8,200 steps')).toBe('8,200 steps');
  });

  it('the check-in hero keeps its big figure in the system; the other goes on its own line', () => {
    expect(signedWeight(-1, 'imperial')).toBe('−2.2 lb');
    expect(signedWeightOther(-1, 'imperial')).toBe('−1.0 kg');
  });
});
