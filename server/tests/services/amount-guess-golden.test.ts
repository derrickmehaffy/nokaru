/**
 * The estimator's `amountGuess` (docs/contracts/portion-questions.md §1): the prompt rule, the
 * output schema, and the code limits on the model's untrusted answer, run over the golden fixtures
 * (tests/golden/amount-guess-v1.json) with fake clients. No model call.
 */
import fs from 'node:fs';
import path from 'node:path';

import { z } from 'zod';

import { normalize, type EncodedImage } from '../../src/lib/image';
import { createEstimator, ModelEstimate, type EstimateInput } from '../../src/services/estimator';
import { createPhotoEstimator, ModelPhotoEstimate, type PhotoClientLike } from '../../src/services/estimator/photo';
import { PHOTO_SYSTEM_PROMPT } from '../../src/services/estimator/photo-prompt';
import { SYSTEM_PROMPT } from '../../src/services/estimator/prompt';
import { MealItem, PhotoEstimate, type PhotoMode } from '../../src/shared/schemas';
import { fakeAnthropic } from '../helpers/fake-anthropic';
import { solidJpeg } from '../helpers/images';

type ModelItem = { name: string; portion: string; calories: number; proteinG: number; amountGuess?: unknown };
const golden = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'golden', 'amount-guess-v1.json'), 'utf8')) as {
  version: string;
  contract: string;
  text: Array<{ id: string; input: EstimateInput; model: ModelItem[]; flagged: string[] }>;
  photo: Array<{ id: string; mode: PhotoMode; model: { kind: string; items: ModelItem[]; place?: string; label?: unknown }; flagged: string[] }>;
};

const flaggedNames = (items: Array<{ name: string; amountGuess?: unknown }>) => items.filter((i) => i.amountGuess === true).map((i) => i.name);
/** Every row either carries the literal `true` or no key at all: never `false`, `null` or anything else. */
const expectTrueOrAbsent = (items: Array<Record<string, unknown>>) => {
  for (const item of items) if ('amountGuess' in item) expect(item.amountGuess).toBe(true);
};

describe('the fixtures', () => {
  it('cover every trigger and every must-not case of §1', () => {
    expect(golden.contract).toBe('docs/contracts/portion-questions.md');
    expect(golden.text.map((c) => c.id)).toEqual(['typed-no-amount', 'typed-with-amount', 'mixed-sauce', 'label-row', 'fixed-row', 'more-than-three', 'non-literal']);
    expect(golden.photo.map((c) => c.id)).toEqual(['photo-bowl', 'photo-more-than-three', 'photo-receipt', 'photo-label', 'photo-non-literal']);
    for (const c of [...golden.text, ...golden.photo]) expect(c.flagged.length).toBeLessThanOrEqual(3);
  });
});

describe('the prompt rule and the output schema', () => {
  it.each([
    ['meal', SYSTEM_PROMPT],
    ['photo', PHOTO_SYSTEM_PROMPT],
  ])('the %s prompt asks for amountGuess on guessed, mixed or hidden items, priced as medium', (_, prompt) => {
    expect(prompt).toMatch(/"amountGuess" to true/);
    expect(prompt).toMatch(/mixed in or hidden \(a sauce, an oil, a filling, food under other food\)/);
    expect(prompt).toMatch(/typical medium portion and say so in its portion/);
    expect(prompt).toMatch(/assumed medium/);
  });
  it('and never where the amount was given, or from a label or receipt; the meal prompt says never on fixed items', () => {
    expect(SYSTEM_PROMPT).toMatch(/Leave it out when the description gives the amount \("200 g rice", "two slices"\), when a label or a receipt gives it, and on items marked fixed\./);
    expect(PHOTO_SYSTEM_PROMPT).toMatch(/Leave it out when the note gives the amount, and never set it on a receipt item or from a label\./);
  });
  it('both output schemas carry an optional boolean amountGuess on items', () => {
    const textItem = (z.toJSONSchema(ModelEstimate) as unknown as { properties: { items: { items: { properties: Record<string, { type?: string }>; required: string[] } } } }).properties.items.items;
    expect(textItem.properties.amountGuess).toMatchObject({ type: 'boolean' });
    expect(textItem.required).not.toContain('amountGuess');
    const photoItem = (z.toJSONSchema(ModelPhotoEstimate) as unknown as { properties: { items: { items: { properties: Record<string, { type?: string }>; required: string[] } } } }).properties.items.items;
    expect(photoItem.properties.amountGuess).toMatchObject({ type: 'boolean' });
    expect(photoItem.required).not.toContain('amountGuess');
  });
});

describe('text estimates: the golden cases', () => {
  it.each(golden.text.map((c) => [c.id, c] as const))('%s', async (_, c) => {
    const fake = fakeAnthropic({ kind: 'ok', output: { items: c.model as ModelEstimate['items'], confidence: 'medium', notes: 'Assumed typical portions.' } });
    const result = await createEstimator({ client: fake.client, model: 'm' }).estimate(c.input);
    expect(result.status).toBe('done');
    expect(flaggedNames(result.items)).toEqual(c.flagged);
    expectTrueOrAbsent(result.items as Array<Record<string, unknown>>);
    for (const item of result.items) expect(MealItem.safeParse(item).success).toBe(true);
    // Fixed rows come back as they were, apart from a flag they must never carry
    for (const kept of (c.input.items ?? []).filter((i) => i.fixed)) {
      const { amountGuess: _flag, ...rest } = kept;
      expect(result.items).toContainEqual(rest);
    }
  });

  it('servings scale a guessed item and keep its flag', async () => {
    const c = golden.text.find((t) => t.id === 'typed-no-amount')!;
    const fake = fakeAnthropic({ kind: 'ok', output: { items: c.model as ModelEstimate['items'], confidence: 'medium', notes: '' } });
    const result = await createEstimator({ client: fake.client, model: 'm' }).estimate({ ...c.input, servings: 2 });
    expect(result.items.map((i) => [i.calories, i.amountGuess])).toEqual([
      [560, true],
      [410, true],
    ]);
  });
});

describe('photo estimates: the golden cases', () => {
  let image: EncodedImage;
  beforeAll(async () => {
    image = await normalize(await solidJpeg(64, 48), 'image/jpeg');
  });
  const photoClient = (output: unknown): PhotoClientLike => ({
    messages: { parse: async () => ({ stop_reason: 'end_turn', parsed_output: output as ModelPhotoEstimate, usage: { input_tokens: 1, output_tokens: 1 } }) },
  });

  it.each(golden.photo.map((c) => [c.id, c] as const))('%s', async (_, c) => {
    const output = { label: null, scale: null, place: null, confidence: 'medium', notes: '', ...c.model };
    const result = await createPhotoEstimator({ client: photoClient(output), model: 'm' }).estimate({ image, mode: c.mode });
    expect(result.status).toBe('ok');
    if (result.status !== 'ok') return;
    expect(result.estimate.kind).toBe(c.model.kind);
    expect(PhotoEstimate.safeParse(result.estimate).success).toBe(true);
    const items = 'items' in result.estimate ? result.estimate.items : [];
    expect(flaggedNames(items)).toEqual(c.flagged);
    expectTrueOrAbsent(items as Array<Record<string, unknown>>);
  });
});
