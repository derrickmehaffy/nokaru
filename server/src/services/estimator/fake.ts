import { lbToKg } from '../../shared/units';
import type { PhotoEstimate } from '../../shared/schemas';
import type { Estimator } from './index';
import type { PhotoEstimateInput, PhotoEstimator } from './photo';

/**
 * The fake estimators (camera contract S3, `AI_FAKE=1`): canned, deterministic answers for local
 * runs and e2e, with no network client and no model call. lib/ai-fake.ts installs them and refuses
 * to start in production or on Strapi Cloud. Their usage is zero, so the ledger rows they settle
 * cost nothing while the limits still count.
 */

const ZERO = { inputTokens: 0, outputTokens: 0 };
const NOTE = 'AI_FAKE: a canned estimate, not a model answer.';

export const FAKE_MEAL_ITEMS = [
  { name: 'Grilled chicken', portion: '150 g', calories: 250, proteinG: 46 },
  { name: 'Rice', portion: '1 cup', calories: 210, proteinG: 4.3 },
];

/** In a description, makes the fake text estimate fail (QA seeds: a "Couldn't estimate" meal on demand). */
export const FAKE_FAIL_MARKER = '[fake:fail]';

/** The text estimator: one fixed answer for any description, or a failure for {@link FAKE_FAIL_MARKER}. */
export const fakeEstimator = (): Estimator => ({
  async estimate(input) {
    if (input.description.includes(FAKE_FAIL_MARKER)) return { status: 'failed', items: [], error: 'model', usage: { ...ZERO } };
    return { status: 'done', items: FAKE_MEAL_ITEMS.map((i) => ({ ...i })), notes: NOTE, usage: { ...ZERO } };
  },
});

const SCALE_LB = 180.4;

/** The canned photo answer of each kind. */
export const FAKE_PHOTO: Record<PhotoEstimate['kind'], PhotoEstimate> = {
  meal: { kind: 'meal', items: FAKE_MEAL_ITEMS.map((i) => ({ ...i })), calories: 460, proteinG: 50.3, confidence: 'high', notes: NOTE },
  label: { kind: 'label', servingSize: '1 bar (40 g)', kcalPerServing: 190, proteinPerServing: 20, confidence: 'high', notes: NOTE },
  scale: { kind: 'scale', value: SCALE_LB, unit: 'lb', weightKg: Math.round(lbToKg(SCALE_LB) * 1000) / 1000, confidence: 'high', notes: NOTE },
  receipt: { kind: 'receipt', place: 'AI_FAKE sandwich shop', items: FAKE_MEAL_ITEMS.map((i) => ({ ...i })), calories: 460, proteinG: 50.3, confidence: 'high', notes: NOTE },
  unknown: { kind: 'unknown', reason: 'AI_FAKE: send X-Fake-Kind (meal, label, scale or unknown) to choose what an auto photo shows.' },
};

/**
 * The photo estimator, keyed by `mode`, never by the image (the app re-encodes every photo, so its
 * bytes can't be predicted): `meal`, `label` and `scale` answer that kind; `auto` answers `unknown`
 * unless the request's `X-Fake-Kind` (passed only while the fake is on) picks one.
 */
export const fakePhotoEstimator = (): PhotoEstimator => ({
  async estimate(input: PhotoEstimateInput) {
    // recipe-import.md §2: mode=recipe has its own reader (recipe-photo.ts), so never here
    // package-photos.md §1: mode=package has its own reader too (package-photo.ts)
    if (input.mode === 'package') return { status: 'ok', estimate: structuredClone(FAKE_PHOTO.unknown), usage: { ...ZERO } };
    if (input.mode === 'recipe') return { status: 'ok', estimate: structuredClone(FAKE_PHOTO.unknown), usage: { ...ZERO } };
    const asked = input.mode;
    // X-Fake-Kind picks what the photo shows; with a mode other than auto, another kind reads as
    // "not what was asked for", as the real estimator answers (so QA can see "not a receipt")
    let kind = asked === 'auto' ? (input.fakeKind ?? 'unknown') : input.fakeKind && input.fakeKind !== asked ? 'unknown' : asked;
    if (asked === 'auto' && kind === 'receipt' && !input.allowReceipt) kind = 'unknown';
    const estimate = structuredClone(FAKE_PHOTO[kind]);
    if (estimate.kind === 'unknown' && asked === 'receipt') estimate.wanted = 'receipt';
    return { status: 'ok', estimate, usage: { ...ZERO } };
  },
});
