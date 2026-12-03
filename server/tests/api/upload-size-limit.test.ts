/**
 * The upload plugin's sizeLimit says what the body parser already enforces (production log
 * warning, 2026-12-03): one file is at most 4 MB, the same as lib/image MAX_IMAGE_BYTES.
 */
import { MAX_IMAGE_BYTES } from '../../src/lib/image';
import middlewares from '../../config/middlewares';
import { getStrapi, setupStrapi, teardownStrapi } from '../helpers/strapi';

beforeAll(async () => {
  await setupStrapi();
});
afterAll(async () => {
  await teardownStrapi();
});

it('upload.sizeLimit equals the body parser’s maxFileSize and MAX_IMAGE_BYTES', () => {
  expect(getStrapi().config.get('plugin::upload.sizeLimit')).toBe(MAX_IMAGE_BYTES);
  const list = (typeof middlewares === 'function' ? (middlewares as unknown as (p: unknown) => unknown[])({ env: () => undefined }) : middlewares) as Array<string | { name: string; config?: { formidable?: { maxFileSize?: number } } }>;
  const body = list.find((m) => typeof m === 'object' && m.name === 'strapi::body') as { config: { formidable: { maxFileSize: number } } };
  expect(body.config.formidable.maxFileSize).toBe(MAX_IMAGE_BYTES);
});
