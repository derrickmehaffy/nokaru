/**
 * AI_FAKE (camera contract S3): canned estimates for local runs and e2e, refused at startup in
 * production and on Strapi Cloud. No paid calls.
 */
import { PhotoEstimate } from '../../src/shared/schemas';
import { aiFakeOn, aiFakeRequested, assertAiFakeAllowed, installAiFake } from '../../src/lib/ai-fake';
import { FAKE_PHOTO, fakeEstimator, fakePhotoEstimator } from '../../src/services/estimator/fake';
import type { PhotoEstimateInput, PhotoEstimator } from '../../src/services/estimator/photo';
import { uuid } from '../helpers/fixtures';
import { solidJpeg } from '../helpers/images';
import { getStrapi, request, setupStrapi, teardownStrapi } from '../helpers/strapi';
import { as, createUser } from '../helpers/users';

const USAGE = 'api::ai-usage.ai-usage';

describe('the startup guard', () => {
  it.each([
    [{ AI_FAKE: '1', NODE_ENV: 'production' }],
    [{ AI_FAKE: 'true', NODE_ENV: 'development', CLOUD_APP_URL: 'https://x.strapiapp.com' }],
    [{ AI_FAKE: '1', NODE_ENV: 'test', CLOUD_APP_URL: 'https://x.strapiapp.com' }],
    [{ AI_FAKE: '1', NODE_ENV: 'development', NOKARU_PUBLIC_URL: 'https://staging.example.com' }],
    [{ AI_FAKE: '1', NODE_ENV: 'development', PUBLIC_URL: 'https://api.example.com' }],
  ])('refuses to start with AI_FAKE in production or on Cloud: %j', (env) => {
    expect(() => assertAiFakeAllowed(env)).toThrow(/AI_FAKE/);
    expect(aiFakeOn(env)).toBe(false);
  });

  it('allows it elsewhere, and does nothing when unset', () => {
    expect(() => assertAiFakeAllowed({ AI_FAKE: '1', NODE_ENV: 'development' })).not.toThrow();
    expect(aiFakeOn({ AI_FAKE: '1', NODE_ENV: 'development' })).toBe(true);
    // This machine and the emulator's alias for it, or plain http, are local
    for (const url of ['http://localhost:1337', 'https://localhost:1337', 'http://10.0.2.2:1337', 'https://10.0.2.2:1337', 'http://192.168.1.20:1337']) {
      expect(aiFakeOn({ AI_FAKE: '1', NODE_ENV: 'development', NOKARU_PUBLIC_URL: url })).toBe(true);
    }
    for (const AI_FAKE of [undefined, '', '0', 'no']) {
      expect(aiFakeRequested({ AI_FAKE })).toBe(false);
      expect(() => assertAiFakeAllowed({ AI_FAKE, NODE_ENV: 'production' })).not.toThrow();
    }
  });
});

describe('the fake estimators', () => {
  const image = { data: Buffer.from('x'), mime: 'image/jpeg' } as unknown as PhotoEstimateInput['image'];

  it('answer each mode with its canned kind; auto is unknown unless X-Fake-Kind picks one; zero usage', async () => {
    const photo = fakePhotoEstimator();
    for (const mode of ['meal', 'label', 'scale'] as const) {
      const result = await photo.estimate({ image, mode });
      expect(result).toMatchObject({ status: 'ok', estimate: { kind: mode }, usage: { inputTokens: 0, outputTokens: 0 } });
    }
    expect(await photo.estimate({ image, mode: 'auto' })).toMatchObject({ estimate: { kind: 'unknown' } });
    expect(await photo.estimate({ image, mode: 'auto', fakeKind: 'label' })).toMatchObject({ estimate: { kind: 'label' } });
    // Every canned answer is a valid PhotoEstimate
    for (const answer of Object.values(FAKE_PHOTO)) expect(PhotoEstimate.safeParse(answer).success).toBe(true);
    expect(await fakeEstimator().estimate({ description: 'anything', servings: 1, restaurantPortion: false })).toMatchObject({ status: 'done', usage: { inputTokens: 0, outputTokens: 0 } });
    // QA seeds: the marker makes a text estimate fail, as a model error would
    expect(await fakeEstimator().estimate({ description: 'eggs [fake:fail]', servings: 1, restaurantPortion: false })).toMatchObject({ status: 'failed', items: [], error: 'model' });
  });

  it('receipts: mode receipt answers the canned receipt; auto needs allowReceipt; another kind in receipt mode is unknown with wanted', async () => {
    const photo = fakePhotoEstimator();
    expect(await photo.estimate({ image, mode: 'receipt' })).toMatchObject({ estimate: { kind: 'receipt' } });
    expect(await photo.estimate({ image, mode: 'auto', fakeKind: 'receipt' })).toMatchObject({ estimate: { kind: 'unknown' } });
    expect(await photo.estimate({ image, mode: 'auto', fakeKind: 'receipt', allowReceipt: true })).toMatchObject({ estimate: { kind: 'receipt' } });
    expect(await photo.estimate({ image, mode: 'receipt', fakeKind: 'meal' })).toMatchObject({ estimate: { kind: 'unknown', wanted: 'receipt' } });
    expect(await photo.estimate({ image, mode: 'receipt', fakeKind: 'unknown' })).toMatchObject({ estimate: { kind: 'unknown', wanted: 'receipt' } });
    expect(await photo.estimate({ image, mode: 'meal', fakeKind: 'unknown' })).toMatchObject({ estimate: { kind: 'unknown' } });
    expect(JSON.stringify(await photo.estimate({ image, mode: 'meal', fakeKind: 'unknown' }))).not.toContain('wanted');
  });

  it('construct no network client', () => {
    expect(Object.keys(fakePhotoEstimator())).toEqual(['estimate']);
    expect(Object.keys(fakeEstimator())).toEqual(['estimate']);
  });
});

describe('the endpoints', () => {
  let member: { token: string; documentId: string };
  const before = { AI_FAKE: process.env.AI_FAKE };

  beforeAll(async () => {
    await setupStrapi();
    member = await createUser({ role: 'Member' });
  });
  afterAll(async () => {
    process.env.AI_FAKE = before.AI_FAKE;
    if (before.AI_FAKE === undefined) delete process.env.AI_FAKE;
    await teardownStrapi();
  });

  const photo = async (mode: string, header?: string) => {
    const req = request().post('/api/estimate/photo').set(as(member.token)).field('mode', mode).attach('image', await solidJpeg(64, 64), 'p.jpg');
    if (header) req.set('X-Fake-Kind', header);
    return req;
  };

  it('with AI_FAKE on: each mode gets its canned answer, X-Fake-Kind steers auto, ledger rows cost nothing', async () => {
    process.env.AI_FAKE = '1';
    installAiFake(getStrapi());
    const rowsBefore = await getStrapi().db.query(USAGE).count();
    for (const mode of ['meal', 'label', 'scale']) expect((await photo(mode)).body.data.kind).toBe(mode);
    expect((await photo('auto')).body.data.kind).toBe('unknown');
    expect((await photo('auto', 'scale')).body.data.kind).toBe('scale');
    // A text meal estimates too
    const meal = await request()
      .post('/api/meal-entries')
      .set(as(member.token))
      .send({ data: { clientId: uuid(), eatenAt: '2026-11-28T12:00:00.000Z', localDate: '2026-11-28', slot: 'lunch', description: 'chicken and rice', source: 'ai' } });
    expect(meal.status).toBe(201);
    expect(meal.body.data).toMatchObject({ estimateStatus: 'done', calories: 460 });
    // The limits still count: one zero-cost row per call
    const rows = (await getStrapi().db.query(USAGE).findMany({ orderBy: { id: 'desc' }, limit: 6 })) as Array<{ costUsd: number | string }>;
    expect((await getStrapi().db.query(USAGE).count()) - rowsBefore).toBe(6);
    for (const r of rows) expect(Number(r.costUsd)).toBe(0);
  });

  it('with AI_FAKE off, X-Fake-Kind changes nothing: never passed to the estimator', async () => {
    delete process.env.AI_FAKE;
    const calls: PhotoEstimateInput[] = [];
    const recording: PhotoEstimator = {
      async estimate(input) {
        calls.push(input);
        return { status: 'ok', estimate: FAKE_PHOTO.unknown, usage: { inputTokens: 1, outputTokens: 1 } };
      },
    };
    getStrapi().service('api::estimator.estimator').usePhoto(recording);
    expect((await photo('auto', 'meal')).body.data.kind).toBe('unknown');
    expect(calls).toHaveLength(1);
    expect(calls[0]).not.toHaveProperty('fakeKind');
  });
});
