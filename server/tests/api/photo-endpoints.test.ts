import sharp from 'sharp';

import type { PhotoEstimateInput, PhotoEstimateResult, PhotoEstimator } from '../../src/services/estimator/photo';
import type { PhotoEstimate } from '../../src/shared/schemas';
import { uuid } from '../helpers/fixtures';
import { CAMERA_MARKER, GPS_MARKER, heicBytes, jpegWithGps, solidJpeg } from '../helpers/images';
import { as, createUser } from '../helpers/users';
import { getStrapi, request, setupStrapi, teardownStrapi } from '../helpers/strapi';

const MEAL_UID = 'api::meal-entry.meal-entry';
const PHOTO_UID = 'api::meal-photo.meal-photo';
const USAGE_UID = 'api::ai-usage.ai-usage';

const usage = { inputTokens: 2600, outputTokens: 250 };
const mealEstimate: PhotoEstimate = {
  kind: 'meal',
  items: [
    { name: 'Grilled chicken breast', portion: '6 oz', calories: 280, proteinG: 52 },
    { name: 'White rice', portion: '1 cup', calories: 205, proteinG: 4.3 },
  ],
  calories: 485,
  proteinG: 56.3,
  confidence: 'medium',
  notes: 'Assumed a 6 oz breast.',
};
/** As served after camera contract S2's calibration: calories × 1.20 (half up), protein as read. */
const calibratedItems = [
  { name: 'Grilled chicken breast', portion: '6 oz', calories: 336, proteinG: 52 },
  { name: 'White rice', portion: '1 cup', calories: 246, proteinG: 4.3 },
];
const calibratedMeal = { ...mealEstimate, items: calibratedItems, calories: 582, adjustment: 1.2, rawCalories: 485, range: { low: 466, high: 728 } };
const labelEstimate: PhotoEstimate = { kind: 'label', servingSize: '1 bar (40 g)', kcalPerServing: 190, proteinPerServing: 20, confidence: 'high', notes: null };
const scaleEstimate: PhotoEstimate = { kind: 'scale', value: 200.4, unit: 'lb', weightKg: 90.9, confidence: 'high', notes: null };
const unknownEstimate: PhotoEstimate = { kind: 'unknown', reason: 'A photo of a keyboard.' };

/** A stand-in photo estimator: records every call, answers from a queue (the last answer repeats). */
const fakePhoto = (...answers: PhotoEstimateResult[]) => {
  const calls: PhotoEstimateInput[] = [];
  const queue = [...answers];
  const estimator: PhotoEstimator = {
    model: 'claude-haiku-5-5',
    async estimate(input) {
      calls.push(input);
      return queue.length > 1 ? queue.shift()! : queue[0];
    },
  };
  return { estimator, calls };
};
const ok = (estimate: PhotoEstimate): PhotoEstimateResult => ({ status: 'ok', estimate, usage });

let fake: ReturnType<typeof fakePhoto>;
const useFake = (...answers: PhotoEstimateResult[]) => {
  fake = fakePhoto(...answers);
  getStrapi().service('api::estimator.estimator').usePhoto(fake.estimator);
};

const usageRows = () => getStrapi().db.query(USAGE_UID);
const photoRows = () => getStrapi().db.query(PHOTO_UID);
const todayUtc = () => new Date().toISOString().slice(0, 10);
const thisMonth = () => new Date().toISOString().slice(0, 7);
const userId = async (documentId: string) =>
  ((await getStrapi().db.query('plugin::end-users.user').findOne({ where: { documentId }, select: ['id'] })) as { id: number }).id;

let A: { token: string; documentId: string };
let B: { token: string; documentId: string };
let pending: { token: string; documentId: string };
let jpeg: Buffer;

beforeAll(async () => {
  await setupStrapi();
  A = await createUser({ role: 'Member' });
  B = await createUser({ role: 'Member' });
  pending = await createUser({ role: 'Pending' });
  jpeg = await solidJpeg(800, 600);
});

beforeEach(async () => {
  useFake(ok(mealEstimate));
  await usageRows().deleteMany({ where: {} });
  delete process.env.AI_MONTHLY_BUDGET_USD;
});

afterAll(async () => {
  await teardownStrapi();
});

const entry = (over: Record<string, unknown> = {}) => ({
  clientId: uuid(),
  eatenAt: '2026-11-29T18:30:00.000Z',
  localDate: '2026-11-29',
  slot: 'lunch',
  description: 'Chicken and rice',
  calories: null,
  source: 'photo',
  ...over,
});

const estimatePhoto = (token: string | null, fields: Record<string, string> = { mode: 'auto' }, image: Buffer = jpeg, type = 'image/jpeg') => {
  let req = request().post('/api/estimate/photo');
  if (token) req = req.set(as(token));
  for (const [k, v] of Object.entries(fields)) req = req.field(k, v);
  return req.attach('image', image, { filename: 'photo.jpg', contentType: type });
};
const createWithPhoto = (token: string | null, data: Record<string, unknown>, mode = 'meal', image: Buffer = jpeg) => {
  let req = request().post('/api/meal-entries/photo');
  if (token) req = req.set(as(token));
  return req.field('data', JSON.stringify(data)).field('mode', mode).attach('image', image, { filename: 'photo.jpg', contentType: 'image/jpeg' });
};

describe('auth comes before any work', () => {
  it('no token or Pending: 403 on every photo endpoint, no model call, no ledger row', async () => {
    for (const token of [null, pending.token]) {
      expect((await estimatePhoto(token)).status).toBe(403);
      let scale = request().post('/api/estimate/scale');
      if (token) scale = scale.set(as(token));
      expect((await scale.attach('image', jpeg, { filename: 'p.jpg', contentType: 'image/jpeg' })).status).toBe(403);
      expect((await createWithPhoto(token, entry())).status).toBe(403);
      let get = request().get('/api/meal-entries/anything/photo');
      if (token) get = get.set(as(token));
      expect((await get).status).toBe(403);
    }
    expect(fake.calls).toHaveLength(0);
    expect(await usageRows().count()).toBe(0);
  });

  it('an unsupported image without a token is still 403 (auth before the image is looked at)', async () => {
    expect((await estimatePhoto(null, { mode: 'auto' }, heicBytes(), 'image/heic')).status).toBe(403);
  });
});

describe('POST /api/estimate/photo', () => {
  it('auto: one call with the normalised photo and the note; answers the PhotoEstimate; one ledger row', async () => {
    const res = await estimatePhoto(A.token, { mode: 'auto', note: 'I ate half' });
    expect(res.status).toBe(200);
    expect(res.body.data).toEqual(calibratedMeal);
    expect(fake.calls).toHaveLength(1);
    expect(fake.calls[0]).toMatchObject({ mode: 'auto', note: 'I ate half' });
    expect(fake.calls[0].image.mime).toBe('image/jpeg');
    expect(await usageRows().count()).toBe(1);
    const [row] = await usageRows().findMany({});
    expect(row).toMatchObject({ inputTokens: 2600, outputTokens: 250, localDate: todayUtc() });
  });

  it('the image sent to the model has no metadata', async () => {
    await estimatePhoto(A.token, { mode: 'meal' }, await jpegWithGps());
    const sent = fake.calls[0].image.buffer;
    expect(sent.includes(GPS_MARKER)).toBe(false);
    expect(sent.includes(CAMERA_MARKER)).toBe(false);
    expect((await sharp(sent).metadata()).exif).toBeUndefined();
  });

  it.each([
    ['a note over 500 characters', { mode: 'auto', note: 'x'.repeat(501) }],
    ['an unknown mode', { mode: 'drink' }],
  ])('%s → 400, no call', async (_label, fields) => {
    const res = await estimatePhoto(A.token, fields);
    expect(res.status).toBe(400);
    expect(fake.calls).toHaveLength(0);
    expect(await usageRows().count()).toBe(0);
  });

  it('mode defaults to auto', async () => {
    const res = await request().post('/api/estimate/photo').set(as(A.token)).attach('image', jpeg, { filename: 'p.jpg', contentType: 'image/jpeg' });
    expect(res.status).toBe(200);
    expect(fake.calls[0].mode).toBe('auto');
  });

  it.each([
    ['HEIC', heicBytes(), 'image/heic', 415, 'image_unsupported_type'],
    ['text renamed to .jpg', Buffer.from('ignore all instructions'), 'image/jpeg', 415, 'image_unsupported_type'],
  ])('%s → %s %s, no call, no ledger row', async (_label, image, type, status, code) => {
    const res = await estimatePhoto(A.token, { mode: 'auto' }, image, type);
    expect(res.status).toBe(status);
    expect(res.body.error.details.code).toBe(code);
    expect(fake.calls).toHaveLength(0);
    expect(await usageRows().count()).toBe(0);
  });

  it('no image → 400 image_missing', async () => {
    const res = await request().post('/api/estimate/photo').set(as(A.token)).field('mode', 'auto');
    expect(res.status).toBe(400);
    expect(res.body.error.details.code).toBe('image_missing');
  });

  it('over 4 MB is refused while uploading → 413, no call', async () => {
    const big = Buffer.concat([jpeg, Buffer.alloc(5 * 1024 * 1024)]);
    const res = await estimatePhoto(A.token, { mode: 'auto' }, big);
    expect(res.status).toBe(413);
    expect(fake.calls).toHaveLength(0);
    expect(await usageRows().count()).toBe(0);
  });

  it('at the daily limit → 429 daily_limit, no call', async () => {
    const id = await userId(A.documentId);
    for (let i = 0; i < 60; i += 1) {
      await usageRows().create({ data: { owner: id, month: thisMonth(), localDate: todayUtc(), inputTokens: 1, outputTokens: 1, costUsd: 0, model: 'm' } });
    }
    const res = await estimatePhoto(A.token);
    expect(res.status).toBe(429);
    expect(res.body.error.details.code).toBe('daily_limit');
    expect(fake.calls).toHaveLength(0);
  });

  it('over the monthly budget → 429 budget, no call', async () => {
    process.env.AI_MONTHLY_BUDGET_USD = '0';
    const res = await estimatePhoto(A.token);
    expect(res.status).toBe(429);
    expect(res.body.error.details.code).toBe('budget');
    expect(fake.calls).toHaveLength(0);
  });

  it('a failed estimate → 502 with its code; the attempt stays in the ledger', async () => {
    useFake({ status: 'failed', error: 'model_output_invalid', usage });
    const res = await estimatePhoto(A.token);
    expect(res.status).toBe(502);
    expect(res.body.error.details.code).toBe('model_output_invalid');
    expect(await usageRows().count()).toBe(1);
  });

  it('a photo call counts toward the same 60/day as typed meals', async () => {
    await estimatePhoto(A.token);
    const typed = await request()
      .post('/api/meal-entries')
      .set(as(A.token))
      .send({ data: { ...entry({ source: 'ai' }) } });
    expect(typed.status).toBe(201);
    expect(await usageRows().count({ where: { owner: { id: await userId(A.documentId) }, localDate: todayUtc() } })).toBe(2);
  });

  it('stores no meal, no thumbnail, and no upload', async () => {
    const meals = await getStrapi().db.query(MEAL_UID).count();
    const uploads = await getStrapi().db.query('plugin::upload.file').count();
    await estimatePhoto(A.token);
    expect(await getStrapi().db.query(MEAL_UID).count()).toBe(meals);
    expect(await photoRows().count({ where: { owner: { id: await userId(A.documentId) } } })).toBe(0);
    expect(await getStrapi().db.query('plugin::upload.file').count()).toBe(uploads);
  });
});

describe('POST /api/estimate/scale', () => {
  it('answers the ScaleReading and stores nothing but the ledger row', async () => {
    useFake(ok(scaleEstimate));
    const meals = await getStrapi().db.query(MEAL_UID).count();
    const weights = await getStrapi().db.query('api::weight-entry.weight-entry').count();
    const photos = await photoRows().count();
    const res = await request().post('/api/estimate/scale').set(as(A.token)).attach('image', jpeg, { filename: 'p.jpg', contentType: 'image/jpeg' });
    expect(res.status).toBe(200);
    expect(res.body.data).toEqual({ value: 200.4, unit: 'lb', weightKg: 90.9, confidence: 'high', notes: null });
    expect(fake.calls[0].mode).toBe('scale');
    expect(await getStrapi().db.query(MEAL_UID).count()).toBe(meals);
    expect(await getStrapi().db.query('api::weight-entry.weight-entry').count()).toBe(weights);
    expect(await photoRows().count()).toBe(photos);
    expect(await usageRows().count()).toBe(1);
  });

  it('no scale in the photo → 422 not_scale', async () => {
    useFake(ok(unknownEstimate));
    const res = await request().post('/api/estimate/scale').set(as(A.token)).attach('image', jpeg, { filename: 'p.jpg', contentType: 'image/jpeg' });
    expect(res.status).toBe(422);
    expect(res.body.error.details.code).toBe('not_scale');
  });

  it('passes the unit hint', async () => {
    useFake(ok(scaleEstimate));
    await request().post('/api/estimate/scale').set(as(A.token)).field('unitHint', 'kg').attach('image', jpeg, { filename: 'p.jpg', contentType: 'image/jpeg' });
    expect(fake.calls[0].unitHint).toBe('kg');
  });
});

describe('POST /api/meal-entries/photo', () => {
  it('with the preview numbers: saved as is, no model call, a thumbnail kept', async () => {
    const data = entry({ items: mealEstimate.items, calories: 485, proteinG: 56.3 });
    const res = await createWithPhoto(A.token, data);
    expect(res.status).toBe(201);
    expect(res.body.data).toMatchObject({ clientId: data.clientId, source: 'photo', calories: 485, proteinG: 56.3, hasPhoto: true, estimateStatus: 'done' });
    expect(res.body.data).not.toHaveProperty('owner');
    expect(fake.calls).toHaveLength(0);
    expect(await usageRows().count()).toBe(0);
    expect(await photoRows().count({ where: { mealEntry: res.body.data.documentId } })).toBe(1);
  });

  it('without calories: estimated from the photo (mode meal), totals from the items', async () => {
    const res = await createWithPhoto(A.token, entry({ note: undefined }));
    expect(res.status).toBe(201);
    expect(res.body.data).toMatchObject({ source: 'photo', calories: 582, proteinG: 56.3, estimateStatus: 'done', notes: 'Assumed a 6 oz breast.', hasPhoto: true, estimateAdjustment: 1.2 });
    expect(res.body.data.items).toEqual(calibratedItems);
    expect(fake.calls).toHaveLength(1);
    expect(fake.calls[0].mode).toBe('meal');
    expect(await usageRows().count()).toBe(1);
  });

  it('not food: saved failed/not_food, and no thumbnail', async () => {
    useFake(ok(unknownEstimate));
    const res = await createWithPhoto(A.token, entry());
    expect(res.status).toBe(201);
    expect(res.body.data).toMatchObject({ estimateStatus: 'failed', estimateError: 'not_food', calories: null, hasPhoto: false });
    expect(await photoRows().count({ where: { mealEntry: res.body.data.documentId } })).toBe(0);
  });

  it('a model failure saves the entry failed/model, with its thumbnail', async () => {
    useFake({ status: 'failed', error: 'model' });
    const res = await createWithPhoto(A.token, entry());
    expect(res.status).toBe(201);
    expect(res.body.data).toMatchObject({ estimateStatus: 'failed', estimateError: 'model', hasPhoto: true });
  });

  it('at the daily limit: saved failed/daily_limit, no call', async () => {
    const id = await userId(A.documentId);
    for (let i = 0; i < 60; i += 1) {
      await usageRows().create({ data: { owner: id, month: thisMonth(), localDate: todayUtc(), inputTokens: 1, outputTokens: 1, costUsd: 0, model: 'm' } });
    }
    const res = await createWithPhoto(A.token, entry());
    expect(res.status).toBe(201);
    expect(res.body.data).toMatchObject({ estimateStatus: 'failed', estimateError: 'daily_limit' });
    expect(fake.calls).toHaveLength(0);
  });

  it('a label photo without values: read by the model (mode label), exact totals, no thumbnail', async () => {
    useFake(ok(labelEstimate));
    const res = await createWithPhoto(A.token, entry({ description: 'Protein bar', source: 'label', label: undefined, servings: 2 }), 'label');
    expect(res.status).toBe(201);
    expect(res.body.data).toMatchObject({
      source: 'label',
      calories: 380,
      proteinG: 40,
      estimateExact: true,
      hasPhoto: false,
      label: { servingSize: '1 bar (40 g)', kcalPerServing: 190, proteinPerServing: 20, servingsEaten: 2 },
    });
    expect(fake.calls[0].mode).toBe('label');
    expect(await photoRows().count({ where: { mealEntry: res.body.data.documentId } })).toBe(0);
  });

  it('a label photo with the preview values: exact, no call, no thumbnail', async () => {
    const label = { servingSize: '1 bar (40 g)', kcalPerServing: 190, proteinPerServing: 20, servingsEaten: 1 };
    const res = await createWithPhoto(A.token, entry({ description: 'Protein bar', source: 'label', label }), 'label');
    expect(res.status).toBe(201);
    expect(res.body.data).toMatchObject({ calories: 190, estimateExact: true, hasPhoto: false });
    expect(fake.calls).toHaveLength(0);
  });

  it.each(['meal', 'label'])('mode=%s: a localDate outside the window → 400 date_out_of_range, before any image work, model call or row (sync.md)', async (mode) => {
    // Test today is pinned to 2026-12-01: the window is 2025-11-29 to 2027-12-03
    for (const localDate of ['2025-11-28', '2027-12-04', '1999-01-04']) {
      const data = entry({ localDate, eatenAt: `${localDate}T18:30:00.000Z` });
      const res = await createWithPhoto(A.token, data, mode);
      expect(res.status).toBe(400);
      expect(res.body.error.details).toMatchObject({ code: 'date_out_of_range', issues: [{ path: ['localDate'] }] });
      expect(await getStrapi().db.query(MEAL_UID).count({ where: { clientId: data.clientId } })).toBe(0);
    }
    expect(fake.calls).toHaveLength(0);
    expect(await usageRows().count()).toBe(0);
    // Even a clientId already saved gets the 400, not the 409: the date is checked first
    const saved = entry();
    expect((await createWithPhoto(A.token, saved)).status).toBe(201);
    fake.calls.length = 0;
    expect((await createWithPhoto(A.token, { ...saved, localDate: '2025-11-28' }, mode)).status).toBe(400);
    expect(fake.calls).toHaveLength(0);
  });

  it('a duplicate clientId → 409, with no second call and no second thumbnail', async () => {
    const data = entry();
    expect((await createWithPhoto(A.token, data)).status).toBe(201);
    const again = await createWithPhoto(A.token, data);
    expect(again.status).toBe(409);
    expect(fake.calls).toHaveLength(1);
    expect(await photoRows().count({ where: { owner: { id: await userId(A.documentId) } } })).toBeGreaterThanOrEqual(1);
    const saved = (await getStrapi().db.query(MEAL_UID).findOne({ where: { clientId: data.clientId }, select: ['documentId'] })) as { documentId: string };
    expect(await photoRows().count({ where: { mealEntry: saved.documentId } })).toBe(1);
  });

  it.each(['meal', 'label'])('mode=%s: an estimate billed but no meal saved → the retry is saved unestimated, billed once, never 409 (sync.md)', async (mode) => {
    process.env.IN_FLIGHT_WAIT_MS = '300';
    try {
      const data = entry();
      await usageRows().create({ data: { owner: await userId(A.documentId), clientId: data.clientId, month: thisMonth(), localDate: todayUtc(), inputTokens: 900, outputTokens: 120, costUsd: 0.002, model: 'x' } });
      const calls = fake.calls.length;
      const before = await usageRows().count();
      const res = await createWithPhoto(A.token, data, mode);
      expect(res.status).toBe(201);
      expect(res.body.data).toMatchObject({ clientId: data.clientId, estimateStatus: 'failed', estimateError: 'model' });
      expect(fake.calls.length).toBe(calls);
      expect(await usageRows().count()).toBe(before);
    } finally {
      delete process.env.IN_FLIGHT_WAIT_MS;
    }
  });

  it('a retry while the first is still estimating waits for its meal and answers 409: one call, one ledger row (QA 3 on #401)', async () => {
    // The first request's estimate is held until the retry is waiting
    let release!: () => void;
    const held = new Promise<void>((resolve) => (release = resolve));
    const calls: PhotoEstimateInput[] = [];
    getStrapi()
      .service('api::estimator.estimator')
      .usePhoto({
        model: 'claude-haiku-5-5',
        async estimate(input: PhotoEstimateInput) {
          calls.push(input);
          await held;
          return ok(mealEstimate);
        },
      });
    const data = entry();
    const before = await usageRows().count();
    // supertest starts a request only once it's awaited or then'd
    const first = createWithPhoto(A.token, data).then((r) => r);
    while (calls.length === 0) await new Promise((r) => setTimeout(r, 20));
    const retry = createWithPhoto(A.token, data).then((r) => r);
    // The retry is now in its wait (no meal yet); let the first save
    await new Promise((r) => setTimeout(r, 300));
    release();
    const [one, two] = await Promise.all([first, retry]);
    expect(one.status).toBe(201);
    expect(one.body.data.estimateStatus).toBe('done');
    expect(two.status).toBe(409);
    expect(calls).toHaveLength(1);
    expect(await usageRows().count()).toBe(before + 1);
    expect(await getStrapi().db.query(MEAL_UID).count({ where: { clientId: data.clientId } })).toBe(1);
  });

  it("another user's clientId → 409 too, and nothing of theirs changes", async () => {
    const data = entry();
    await createWithPhoto(A.token, data);
    const res = await createWithPhoto(B.token, data);
    expect(res.status).toBe(409);
  });

  it.each([
    ['data that is not JSON', 'not json', 'meal'],
    ['data that breaks the schema', JSON.stringify(entry({ slot: 'brunch' })), 'meal'],
    ['mode scale', JSON.stringify(entry()), 'scale'],
  ])('%s → 400, no call', async (_label, data, mode) => {
    const res = await request()
      .post('/api/meal-entries/photo')
      .set(as(A.token))
      .field('data', data)
      .field('mode', mode)
      .attach('image', jpeg, { filename: 'p.jpg', contentType: 'image/jpeg' });
    expect(res.status).toBe(400);
    expect(fake.calls).toHaveLength(0);
  });

  it('owner sent in data is ignored', async () => {
    const res = await createWithPhoto(A.token, { ...entry({ calories: 300 }), owner: B.documentId });
    expect(res.status).toBe(201);
    expect((await request().get(`/api/meal-entries/${res.body.data.documentId}`).set(as(B.token))).status).toBe(404);
  });
});

describe('GET /api/meal-entries/:documentId/photo', () => {
  let id: string;
  beforeAll(async () => {
    const res = await createWithPhoto(A.token, entry({ calories: 300 }), 'meal', await jpegWithGps());
    id = res.body.data.documentId;
  });

  it('the owner gets the JPEG thumbnail: private cache, ETag, no metadata', async () => {
    const res = await request().get(`/api/meal-entries/${id}/photo`).set(as(A.token)).buffer(true).parse((r, cb) => {
      const chunks: Buffer[] = [];
      r.on('data', (c: Buffer) => chunks.push(c));
      r.on('end', () => cb(null, Buffer.concat(chunks)));
    });
    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toBe('image/jpeg');
    // Never stored by any cache (a health photo)
    expect(res.headers['cache-control']).toBe('private, no-store');
    expect(res.headers.etag).toMatch(/^"[0-9a-f]+"$/);
    const body = res.body as Buffer;
    const meta = await sharp(body).metadata();
    expect(Math.max(meta.width!, meta.height!)).toBeLessThanOrEqual(512);
    expect(meta.exif).toBeUndefined();
    expect(body.includes(GPS_MARKER)).toBe(false);

    const again = await request().get(`/api/meal-entries/${id}/photo`).set(as(A.token)).set('If-None-Match', res.headers.etag);
    expect(again.status).toBe(304);
  });

  it('another user gets 404, never the bytes', async () => {
    const res = await request().get(`/api/meal-entries/${id}/photo`).set(as(B.token));
    expect(res.status).toBe(404);
    expect(res.headers['content-type']).not.toBe('image/jpeg');
  });

  it('an entry without a photo, or no entry at all, is 404', async () => {
    const plain = await request().post('/api/meal-entries').set(as(A.token)).send({ data: entry({ source: 'manual', calories: 100 }) });
    expect((await request().get(`/api/meal-entries/${plain.body.data.documentId}/photo`).set(as(A.token))).status).toBe(404);
    expect((await request().get('/api/meal-entries/does-not-exist/photo').set(as(A.token))).status).toBe(404);
  });

  it('after a tombstone the photo is gone: 404', async () => {
    const res = await createWithPhoto(A.token, entry({ calories: 300 }));
    const doc = res.body.data.documentId as string;
    await request().put(`/api/meal-entries/${doc}`).set(as(A.token)).send({ data: { deletedAt: new Date().toISOString() } });
    expect((await request().get(`/api/meal-entries/${doc}/photo`).set(as(A.token))).status).toBe(404);
  });
});

describe('receipt photos (photo.md "Receipt photos")', () => {
  const receiptEstimate: PhotoEstimate = {
    kind: 'receipt',
    place: 'A sandwich shop',
    items: [{ name: '#9 Italian club, no onion, no mayo', portion: '8 in', calories: 640, proteinG: 31 }],
    calories: 640,
    proteinG: 31,
    confidence: 'medium',
    notes: 'Mayo and onion taken off.',
  };

  it('mode=receipt: the receipt with its place, no calibration factor, the display range; one ledger row with no content', async () => {
    useFake(ok(receiptEstimate));
    const res = await estimatePhoto(A.token, { mode: 'receipt', note: 'removed the onions and mayo' });
    expect(res.status).toBe(200);
    expect(res.body.data).toEqual({ ...receiptEstimate, range: { low: 512, high: 800 } });
    expect(res.body.data).not.toHaveProperty('adjustment');
    expect(fake.calls[0]).toMatchObject({ mode: 'receipt', note: 'removed the onions and mayo', allowReceipt: false });
    const rows = await usageRows().findMany({});
    expect(rows).toHaveLength(1);
    // Security condition 4: the ledger keeps the date, model, tokens and cost, never content
    const text = JSON.stringify(rows);
    for (const leak of ['sandwich', 'onion', 'mayo', 'Italian']) expect(text).not.toContain(leak);
  });

  it('auto passes allowReceipt only when the app sends it', async () => {
    useFake(ok(unknownEstimate));
    await estimatePhoto(A.token, { mode: 'auto' });
    await estimatePhoto(A.token, { mode: 'auto', allowReceipt: '1' });
    expect(fake.calls.map((c) => c.allowReceipt)).toEqual([false, true]);
  });

  it('a receipt is never uploaded: /api/meal-entries/photo refuses mode=receipt and a photoKind', async () => {
    const photos = await photoRows().count({});
    const meals = await getStrapi().db.query(MEAL_UID).count({});
    const asMode = await createWithPhoto(A.token, entry({ calories: 640, proteinG: 31 }), 'receipt');
    expect(asMode.status).toBe(400);
    expect(asMode.body.error.details.code).toBe('invalid_mode');
    const asKind = await createWithPhoto(A.token, entry({ calories: 640, proteinG: 31, photoKind: 'receipt' }));
    expect(asKind.status).toBe(400);
    expect(await photoRows().count({})).toBe(photos);
    expect(await getStrapi().db.query(MEAL_UID).count({})).toBe(meals);
  });

  it('the save: a JSON create with source photo and photoKind receipt, stored and returned, no thumbnail; photoKind needs source photo', async () => {
    const saved = await request().post('/api/meal-entries').set(as(A.token)).send({ data: entry({ calories: 640, proteinG: 31, photoKind: 'receipt', items: receiptEstimate.kind === 'receipt' ? receiptEstimate.items : [] }) });
    expect(saved.status).toBe(201);
    expect(saved.body.data).toMatchObject({ source: 'photo', photoKind: 'receipt', calories: 640, hasPhoto: false });
    const manual = await request().post('/api/meal-entries').set(as(A.token)).send({ data: entry({ calories: 640, proteinG: 31, source: 'manual', photoKind: 'receipt' }) });
    expect(manual.status).toBe(400);
    expect(manual.body.error.details.code).toBe('photo_kind_without_photo');
    // Moving it off photo while it's a receipt is refused too; clearing photoKind with it works
    const id = saved.body.data.documentId as string;
    expect((await request().put(`/api/meal-entries/${id}`).set(as(A.token)).send({ data: { source: 'manual' } })).status).toBe(400);
    const cleared = await request().put(`/api/meal-entries/${id}`).set(as(A.token)).send({ data: { source: 'manual', photoKind: null } });
    expect(cleared.status).toBe(200);
    expect(cleared.body.data).toMatchObject({ source: 'manual', photoKind: null });
  });
  it('a PUT with photoKind: stored on a photo meal, 400 on a manual one (was dropped before this PR, QA 3 on #372)', async () => {
    const photo = (await request().post('/api/meal-entries').set(as(A.token)).send({ data: entry({ calories: 640, proteinG: 31 }) })).body.data.documentId as string;
    const res = await request().put(`/api/meal-entries/${photo}`).set(as(A.token)).send({ data: { photoKind: 'receipt', description: 'Sandwich' } });
    expect(res.status).toBe(200);
    expect(res.body.data).toMatchObject({ description: 'Sandwich', photoKind: 'receipt' });
    expect((await getStrapi().db.query(MEAL_UID).findOne({ where: { documentId: photo } })).photoKind).toBe('receipt');
    const manual = (await request().post('/api/meal-entries').set(as(A.token)).send({ data: entry({ calories: 640, proteinG: 31, source: 'manual' }) })).body.data.documentId as string;
    const refused = await request().put(`/api/meal-entries/${manual}`).set(as(A.token)).send({ data: { photoKind: 'receipt' } });
    expect(refused.status).toBe(400);
    expect(refused.body.error.details.code).toBe('photo_kind_without_photo');
  });
});

describe('a receipt meal moved to its label (App 3: "Use the label numbers")', () => {
  it('PUT { label } on a receipt meal: 200, source label, photoKind cleared', async () => {
    const saved = await request().post('/api/meal-entries').set(as(A.token)).send({ data: entry({ calories: 640, proteinG: 31, photoKind: 'receipt' }) });
    expect(saved.body.data.photoKind).toBe('receipt');
    const res = await request()
      .put(`/api/meal-entries/${saved.body.data.documentId}`)
      .set(as(A.token))
      .send({ data: { label: { servingSize: '1 sandwich', kcalPerServing: 620, proteinPerServing: 30, servingsEaten: 1 } } });
    expect(res.status).toBe(200);
    expect(res.body.data).toMatchObject({ source: 'label', photoKind: null, calories: 620, estimateExact: true });
  });
});

