/** Camera contract S2: meal-photo calibration and the range. No paid calls: fake estimators. */
import type { Estimator } from '../../src/services/estimator';
import type { PhotoEstimateResult, PhotoEstimator } from '../../src/services/estimator/photo';
import { MAX_ITEM_KCAL, calibrateMealPhoto, noteStatesAmount, photoMealFactor } from '../../src/shared/photo-calibration';
import { OUTPUT_CAPS } from '../../src/services/estimator';
import type { PhotoEstimate } from '../../src/shared/schemas';
import { uuid } from '../helpers/fixtures';
import { solidJpeg } from '../helpers/images';
import { getStrapi, request, setupStrapi, teardownStrapi } from '../helpers/strapi';
import { as, createUser } from '../helpers/users';

const MEAL: PhotoEstimate = {
  kind: 'meal',
  items: [
    { name: 'Pasta', portion: '1 bowl', calories: 455, proteinG: 15 },
    { name: 'Garlic bread', portion: '1 slice', calories: 150, proteinG: 4 },
  ],
  calories: 605,
  proteinG: 19,
  confidence: 'medium',
  notes: null,
};

describe('the shared calibration', () => {
  it('the factor: default 1.20; 1–2 kept; anything else is null (the caller warns and uses the default)', () => {
    expect(photoMealFactor(undefined)).toBe(1.2);
    expect(photoMealFactor('1.5')).toBe(1.5);
    for (const bad of ['0.9', '2.1', 'x', 'NaN']) expect(photoMealFactor(bad)).toBeNull();
  });

  it('a note that states an amount (a digit, or a quantity parsePortion finds) skips the factor', () => {
    expect(noteStatesAmount('200 g of chicken')).toBe(true);
    expect(noteStatesAmount('I had 2')).toBe(true);
    expect(noteStatesAmount('one cup of rice')).toBe(true);
    expect(noteStatesAmount('pasta and garlic bread')).toBe(false);
    expect(noteStatesAmount(undefined)).toBe(false);
  });

  it('a calibrated item never exceeds the estimator’s own per-item cap (security on #291)', () => {
    expect(MAX_ITEM_KCAL).toBe(OUTPUT_CAPS.itemKcal);
    const c = calibrateMealPhoto([{ calories: 5000, proteinG: 1 }, { calories: 4500, proteinG: 1 }], { factor: 2, confidence: 'high' });
    expect(c.items.map((i) => i.calories)).toEqual([5000, 5000]);
    expect(c.calories).toBe(10000);
  });

  it('calories only, half up; totals are the sums; the range widens with low confidence', () => {
    const c = calibrateMealPhoto([{ calories: 455, proteinG: 15 }, { calories: 150, proteinG: 4 }], { factor: 1.2, confidence: 'medium' });
    expect(c.items).toEqual([{ calories: 546, proteinG: 15 }, { calories: 180, proteinG: 4 }]);
    expect(c).toMatchObject({ calories: 726, adjustment: 1.2, rawCalories: 605, range: { low: 581, high: 908 } });
    expect(calibrateMealPhoto([{ calories: 100, proteinG: 1 }], { factor: 1.2, confidence: 'low' }).range).toEqual({ low: 84, high: 168 });
    const skipped = calibrateMealPhoto([{ calories: 455, proteinG: 15 }], { factor: 1.2, note: '300 g', confidence: 'high' });
    expect(skipped).toMatchObject({ calories: 455, adjustment: 1, rawCalories: 455 });
  });
});

describe('the endpoints', () => {
  let member: { token: string; documentId: string };
  let answer: PhotoEstimate = MEAL;
  const warn = jest.fn();

  beforeAll(async () => {
    await setupStrapi();
    member = await createUser({ role: 'Member' });
    const photo: PhotoEstimator = { async estimate(): Promise<PhotoEstimateResult> { return { status: 'ok', estimate: structuredClone(answer), usage: { inputTokens: 1, outputTokens: 1 } }; } };
    const text: Estimator = { async estimate() { return { status: 'done', items: [{ name: 'Pasta', portion: '1 bowl', calories: 500, proteinG: 16 }], usage: { inputTokens: 1, outputTokens: 1 } }; } };
    getStrapi().service('api::estimator.estimator').usePhoto(photo);
    getStrapi().service('api::estimator.estimator').use(text);
  });
  afterAll(async () => {
    delete process.env.AI_PHOTO_MEAL_FACTOR;
    await teardownStrapi();
  });
  beforeEach(async () => {
    // A fresh user per test: an earlier test's "Fix this" would otherwise be this user's food memory
    // (food-memory.md §2) and change a later save's numbers
    member = await createUser({ role: 'Member' });
    answer = MEAL;
    delete process.env.AI_PHOTO_MEAL_FACTOR;
  });

  const preview = async (mode: string, note?: string) => {
    const req = request().post('/api/estimate/photo').set(as(member.token)).field('mode', mode);
    if (note !== undefined) req.field('note', note);
    return req.attach('image', await solidJpeg(64, 64), 'p.jpg');
  };
  const save = async (description = 'Pasta and garlic bread') =>
    request()
      .post('/api/meal-entries/photo')
      .set(as(member.token))
      .field('data', JSON.stringify({ clientId: uuid(), eatenAt: '2026-11-29T18:30:00.000Z', localDate: '2026-11-29', slot: 'dinner', description, calories: null, source: 'photo' }))
      .field('mode', 'meal')
      .attach('image', await solidJpeg(64, 64), 'm.jpg');

  it('a meal preview (mode meal, or auto that is a meal) is calibrated, with adjustment, rawCalories and range', async () => {
    for (const mode of ['meal', 'auto']) {
      const res = await preview(mode);
      expect(res.status).toBe(200);
      expect(res.body.data).toMatchObject({ kind: 'meal', calories: 726, proteinG: 19, adjustment: 1.2, rawCalories: 605, range: { low: 581, high: 908 } });
      expect(res.body.data.items.map((i: { calories: number }) => i.calories)).toEqual([546, 180]);
    }
  });

  it('a note with an amount skips it (adjustment 1); a label or a scale is never calibrated', async () => {
    expect((await preview('meal', 'about 300 g of pasta')).body.data).toMatchObject({ calories: 605, adjustment: 1, rawCalories: 605 });
    answer = { kind: 'label', servingSize: '1 bar', kcalPerServing: 190, proteinPerServing: 20, confidence: 'high', notes: null };
    const label = (await preview('label')).body.data;
    expect(label).toEqual(answer);
  });

  it('AI_PHOTO_MEAL_FACTOR applies; a bad value uses the default with a warning', async () => {
    process.env.AI_PHOTO_MEAL_FACTOR = '1.5';
    expect((await preview('meal')).body.data).toMatchObject({ calories: 908, adjustment: 1.5 });
    process.env.AI_PHOTO_MEAL_FACTOR = '7';
    const spy = jest.spyOn(getStrapi().log, 'warn').mockImplementation(warn as never);
    try {
      expect((await preview('meal')).body.data).toMatchObject({ calories: 726, adjustment: 1.2 });
      expect(spy.mock.calls.flat().join(' ')).toContain('AI_PHOTO_MEAL_FACTOR');
    } finally {
      spy.mockRestore();
    }
  });

  it('a save stores the calibrated items and estimateAdjustment; a hand edit clears it; so does a re-estimate', async () => {
    const saved = await save();
    expect(saved.status).toBe(201);
    expect(saved.body.data).toMatchObject({ calories: 726, estimateAdjustment: 1.2 });
    const id = saved.body.data.documentId;
    const edited = await request().put(`/api/meal-entries/${id}`).set(as(member.token)).send({ data: { calories: 605 } });
    expect(edited.body.data.estimateAdjustment).toBeNull();

    const again = (await save()).body.data;
    const corrected = await request().put(`/api/meal-entries/${again.documentId}`).set(as(member.token)).send({ data: { correction: 'a smaller bowl' } });
    expect(corrected.status).toBe(200);
    expect(corrected.body.data).toMatchObject({ estimateAdjustment: null, calories: 500 });

    // A description that states an amount: no factor, nothing stored. A fresh user: the "Fix this"
    // above is this user's food memory now, and would set the pasta's numbers
    member = await createUser({ role: 'Member' });
    expect((await save('2 slices of pizza')).body.data).toMatchObject({ calories: 605, estimateAdjustment: null });
  });

  it('a save with the preview’s numbers keeps the preview’s adjustment hint, only within bounds and when the items add up', async () => {
    const withNumbers = async (over: Record<string, unknown>, adjustment?: string, description = 'Pasta and garlic bread') => {
      const data = { clientId: uuid(), eatenAt: '2026-11-29T18:30:00.000Z', localDate: '2026-11-29', slot: 'dinner', description, source: 'photo', items: [{ name: 'Pasta', portion: '1 bowl', calories: 546, proteinG: 15 }, { name: 'Garlic bread', portion: '1 slice', calories: 180, proteinG: 4 }], calories: 726, proteinG: 19, ...over };
      const req = request().post('/api/meal-entries/photo').set(as(member.token)).field('data', JSON.stringify(data)).field('mode', 'meal');
      if (adjustment !== undefined) req.field('adjustment', adjustment);
      const res = await req.attach('image', await solidJpeg(64, 64), 'm.jpg');
      expect(res.status).toBe(201);
      return res.body.data;
    };
    expect(await withNumbers({}, '1.2')).toMatchObject({ calories: 726, estimateAdjustment: 1.2 });
    // No hint, out of bounds, inconsistent totals, or an amount in the description: nothing stored
    expect((await withNumbers({})).estimateAdjustment ?? null).toBeNull();
    for (const bad of ['1', '2.5', '0.5', 'x']) expect((await withNumbers({}, bad)).estimateAdjustment ?? null).toBeNull();
    expect((await withNumbers({ calories: 900 }, '1.2')).estimateAdjustment ?? null).toBeNull();
    expect((await withNumbers({}, '1.2', '2 bowls of pasta')).estimateAdjustment ?? null).toBeNull();
    // Inside `data`, it's stripped as before
    expect((await withNumbers({ estimateAdjustment: 1.5 })).estimateAdjustment ?? null).toBeNull();
  });

  it('amount eaten (a pure rescale) keeps estimateAdjustment; a real edit with it clears it (QA on #291)', async () => {
    const put = (id: string, data: Record<string, unknown>) => request().put(`/api/meal-entries/${id}`).set(as(member.token)).send({ data });
    const half = { servings: 0.5, items: [{ name: 'Pasta', portion: '1 bowl', calories: 273, proteinG: 7.5 }, { name: 'Garlic bread', portion: '1 slice', calories: 90, proteinG: 2 }], calories: 363, proteinG: 9.5 };

    const a = (await save()).body.data;
    const kept = await put(a.documentId, half);
    expect(kept.status).toBe(200);
    expect(kept.body.data).toMatchObject({ servings: 0.5, calories: 363, estimateAdjustment: 1.2 });
    // Back to all of it, scaled from the half: still kept (within rounding)
    expect((await put(a.documentId, { ...half, servings: 1, items: [{ ...half.items[0], calories: 546, proteinG: 15 }, { ...half.items[1], calories: 180, proteinG: 4 }], calories: 726, proteinG: 19 })).body.data.estimateAdjustment).toBe(1.2);

    // Totals only (a meal shown without items): kept as well
    const b = (await save()).body.data;
    expect((await put(b.documentId, { servings: 2, calories: 1452, proteinG: 38 })).body.data.estimateAdjustment).toBe(1.2);

    // A real edit, with or without a servings change: cleared
    const c = (await save()).body.data;
    expect((await put(c.documentId, { ...half, items: [{ ...half.items[0], calories: 300 }, half.items[1]], calories: 390 })).body.data.estimateAdjustment).toBeNull();
    const d = (await save()).body.data;
    expect((await put(d.documentId, { items: [{ name: 'Pasta', portion: '1 bowl', calories: 546, proteinG: 15 }] })).body.data.estimateAdjustment).toBeNull();
    const e = (await save()).body.data;
    expect((await put(e.documentId, { servings: 0.5, calories: 500, proteinG: 9.5 })).body.data.estimateAdjustment).toBeNull();
  });

  it('a client can never set estimateAdjustment', async () => {
    const res = await request()
      .post('/api/meal-entries')
      .set(as(member.token))
      .send({ data: { clientId: uuid(), eatenAt: '2026-11-29T18:30:00.000Z', localDate: '2026-11-29', slot: 'dinner', description: 'Soup', calories: 300, proteinG: 10, source: 'manual', estimateAdjustment: 1.5 } });
    expect(res.status).toBe(201);
    expect(res.body.data.estimateAdjustment ?? null).toBeNull();
  });
});
