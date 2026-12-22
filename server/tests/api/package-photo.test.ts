/**
 * POST /api/estimate/photo with mode=package (docs/contracts/package-photos.md §1, §4, §7; #952):
 * the panel and an optional front in one counted call, nothing stored, the ledger row marked
 * `kind: "package"`, one counts-only log line, and every extra file part refused before any work.
 */
import type { PackagePhotoEstimator, PackagePhotoInput, PackagePhotoResult } from '../../src/services/estimator/package-photo';
import type { PackagePhotoEstimate } from '../../src/shared/schemas';
import { solidJpeg } from '../helpers/images';
import { as, createUser } from '../helpers/users';
import { getStrapi, request, setupStrapi, teardownStrapi } from '../helpers/strapi';

const USAGE_UID = 'api::ai-usage.ai-usage';
const MEAL_UID = 'api::meal-entry.meal-entry';
const usage = { inputTokens: 3100, outputTokens: 420 };
const answer: PackagePhotoEstimate = {
  kind: 'package',
  name: 'Oat bar, cocoa',
  brand: 'Example Foods',
  packageSize: '6 × 40 g',
  servingSize: '1 bar (40 g)',
  servingGrams: 40,
  perServing: { kcal: 190, proteinG: 20, nutrients: { fatG: 7 } },
  per100g: { kcal: 475, proteinG: 50 },
  confidence: 'high',
  unclear: [],
  notes: null,
};

/** A stand-in package reader: records every call's inputs. */
let calls: PackagePhotoInput[] = [];
const usePackage = (result: PackagePhotoResult = { status: 'ok', estimate: answer, usage }) => {
  calls = [];
  const reader: PackagePhotoEstimator = {
    model: 'claude-sonnet-5-5',
    async estimate(input) {
      calls.push(input);
      return result;
    },
  };
  getStrapi().service('api::estimator.estimator').usePackage(reader);
};

let A: { token: string; documentId: string };
let pending: { token: string; documentId: string };
let jpeg: Buffer;
const ownerId = async (documentId: string) => ((await getStrapi().db.query('plugin::end-users.user').findOne({ where: { documentId }, select: ['id'] })) as { id: number }).id;
const rows = async (documentId: string) => getStrapi().db.query(USAGE_UID).findMany({ where: { owner: { id: await ownerId(documentId) } }, orderBy: { id: 'asc' } }) as Promise<Array<{ kind: string | null; inputTokens: number; outputTokens: number }>>;

beforeAll(async () => {
  await setupStrapi();
  A = await createUser({ role: 'Member' });
  pending = await createUser({ role: 'Pending' });
  jpeg = await solidJpeg(320, 240);
});
afterAll(async () => {
  await teardownStrapi();
});
beforeEach(async () => {
  usePackage();
  await getStrapi().db.query(USAGE_UID).deleteMany({});
});

const post = (token = A.token) => request().post('/api/estimate/photo').set(as(token)).field('mode', 'package');
const panel = (req: ReturnType<typeof post>) => req.attach('image', jpeg, { filename: 'panel.jpg', contentType: 'image/jpeg' });

describe('mode=package (§1)', () => {
  it('the panel and a front: one call with both, the answer as read, nothing stored', async () => {
    const meals = await getStrapi().db.query(MEAL_UID).count();
    const res = await panel(post()).attach('front', jpeg, { filename: 'front.jpg', contentType: 'image/jpeg' });
    expect(res.status).toBe(200);
    expect(res.body.data).toEqual(answer);
    expect(calls).toHaveLength(1);
    expect(calls[0].front).toBeDefined();
    // Re-encoded like every image: a JPEG with no metadata
    expect(calls[0].image.mime).toBe('image/jpeg');
    expect(await getStrapi().db.query(MEAL_UID).count()).toBe(meals);
  });

  it('the panel alone: one call, no front', async () => {
    expect((await panel(post())).status).toBe(200);
    expect(calls).toHaveLength(1);
    expect(calls[0].front).toBeUndefined();
  });

  it.each([
    ['a second front', (r: ReturnType<typeof post>) => r.attach('front', jpeg, { filename: 'a.jpg', contentType: 'image/jpeg' }).attach('front', jpeg, { filename: 'b.jpg', contentType: 'image/jpeg' })],
    ['a third file field', (r: ReturnType<typeof post>) => r.attach('back', jpeg, { filename: 'c.jpg', contentType: 'image/jpeg' })],
    ['a second panel', (r: ReturnType<typeof post>) => r.attach('image', jpeg, { filename: 'd.jpg', contentType: 'image/jpeg' })],
  ])('%s is a 400 image_too_many, with no model call and no ledger row (Security on #1062)', async (_n, extra) => {
    const res = await extra(panel(post()));
    expect(res.status).toBe(400);
    expect(res.body.error.details.code).toBe('image_too_many');
    expect(calls).toHaveLength(0);
    expect(await rows(A.documentId)).toHaveLength(0);
  });

  it('a front that isn’t an image gets the image error codes, with no call', async () => {
    const res = await panel(post()).attach('front', Buffer.from('not an image at all'), { filename: 'front.jpg', contentType: 'image/jpeg' });
    expect(res.status).toBe(415);
    expect(res.body.error.details.code).toBe('image_unsupported_type');
    expect(calls).toHaveLength(0);
  });

  it('no panel is a 400 image_missing, even with a front', async () => {
    const res = await post().attach('front', jpeg, { filename: 'front.jpg', contentType: 'image/jpeg' });
    expect(res.status).toBe(400);
    expect(res.body.error.details.code).toBe('image_missing');
    expect(calls).toHaveLength(0);
  });

  it('Pending and anonymous callers are refused before any work', async () => {
    expect((await panel(post(pending.token))).status).toBe(403);
    expect((await panel(request().post('/api/estimate/photo').field('mode', 'package'))).status).toBe(403);
    expect(calls).toHaveLength(0);
  });

  it('a read that fails is a 502 with its code', async () => {
    usePackage({ status: 'failed', error: 'model_output_invalid', usage });
    const res = await panel(post());
    expect(res.status).toBe(502);
    expect(res.body.error.details.code).toBe('model_output_invalid');
  });
});

describe('counting and cost (§4)', () => {
  it('one call is one estimate: its ledger row is kind "package", settled to the real tokens', async () => {
    await panel(post()).attach('front', jpeg, { filename: 'front.jpg', contentType: 'image/jpeg' });
    const own = await rows(A.documentId);
    expect(own).toHaveLength(1);
    expect(own[0]).toMatchObject({ kind: 'package', inputTokens: usage.inputTokens, outputTokens: usage.outputTokens });
  });

  it('every other estimate’s row has no kind', async () => {
    const res = await request().post('/api/estimate/photo').set(as(A.token)).field('mode', 'label').attach('image', jpeg, { filename: 'l.jpg', contentType: 'image/jpeg' });
    expect([200, 502]).toContain(res.status);
    const own = await rows(A.documentId);
    expect(own.every((r) => r.kind === null)).toBe(true);
  });

  it('one counts-only info line a call: the model and the token counts, nothing read from the photos', async () => {
    const info = jest.spyOn(getStrapi().log, 'info');
    try {
      await panel(post());
      const lines = info.mock.calls.map((c) => String(c[0])).filter((l) => l.startsWith('[estimator] package call'));
      expect(lines).toEqual([`[estimator] package call: model=claude-sonnet-5-5 input=${usage.inputTokens} output=${usage.outputTokens}`]);
      expect(lines.join(' ')).not.toMatch(/Oat|Example|190/);
    } finally {
      info.mockRestore();
    }
  });

  it('at the daily limit: 429 daily_limit, no call', async () => {
    const id = await ownerId(A.documentId);
    const month = new Date().toISOString().slice(0, 7);
    const day = new Date().toISOString().slice(0, 10);
    for (let i = 0; i < 60; i += 1) await getStrapi().db.query(USAGE_UID).create({ data: { owner: id, month, localDate: day, inputTokens: 1, outputTokens: 1, costUsd: 0, model: 'm' } });
    const res = await panel(post());
    expect(res.status).toBe(429);
    expect(res.body.error.details.code).toBe('daily_limit');
    expect(calls).toHaveLength(0);
  });
});

describe('mode=auto never answers package (§2)', () => {
  it('the general photo estimator is used for auto, never the package reader', async () => {
    await request().post('/api/estimate/photo').set(as(A.token)).field('mode', 'auto').attach('image', jpeg, { filename: 'a.jpg', contentType: 'image/jpeg' });
    expect(calls).toHaveLength(0);
  });
});
