/**
 * Progress photos on the device (P10 PR B, design §4): a photo is re-encoded (JPEG, no metadata)
 * and moved by the module into its private folder; the cache originals are deleted in `finally`
 * on every path, failure included (S1); only name, day and pose are stored; Delete one, Delete all;
 * the table and the folder are kept in step.
 */
import * as ImageManipulator from 'expo-image-manipulator';

import { createDb, type Db } from '@/data/db';
import { ENTITY_FIELDS } from '@/data/sync';
import BodyCamera from '../../../../../../modules/nokaru-body-camera';
import { deleteAllPhotos, deletePhoto, latestOfPose, listPhotos, photoUri, reconcilePhotos, savePhoto } from '../data';
import { bodyPhotos } from '../schema';

const mockDeleted: string[] = [];
const mockFiles = new Set<string>();
jest.mock('expo-file-system', () => ({
  Paths: { cache: { uri: 'file:///cache/' } },
  File: jest.fn().mockImplementation((uri: string) => ({ exists: true, delete: () => mockDeleted.push(uri) })),
}));
jest.mock('expo-image-manipulator', () => ({
  manipulateAsync: jest.fn(async () => ({ uri: 'file:///cache/ImageManipulator/out.jpg', width: 1200, height: 1600 })),
  SaveFormat: { JPEG: 'jpeg', PNG: 'png' },
}));
jest.mock('../../../../../../modules/nokaru-body-camera', () => {
  let n = 0;
  return {
    __esModule: true,
    default: {
      photosUri: () => 'file:///data/no_backup/body',
      keep: jest.fn(async () => {
        const name = `${String(++n).padStart(32, 'a')}.jpg`;
        mockFiles.add(name);
        return { name };
      }),
      remove: jest.fn((name: string) => mockFiles.delete(name)),
      names: jest.fn(() => [...mockFiles]),
      clear: jest.fn(() => {
        const k = mockFiles.size;
        mockFiles.clear();
        return k;
      }),
    },
    BodyCameraView: null,
  };
});

const cam = BodyCamera as unknown as { keep: jest.Mock; remove: jest.Mock; clear: jest.Mock };
const manipulate = ImageManipulator.manipulateAsync as jest.Mock;
const SHOT = { uri: 'file:///cache/body-capture/shot.jpg', width: 3000, height: 4000 };

let db: Db;
beforeEach(() => {
  db = createDb('memory');
  mockDeleted.length = 0;
  mockFiles.clear();
  jest.clearAllMocks();
});

it('keeps a photo: re-encoded to JPEG at most 1600 px, moved by the module, one row; both cache files deleted', async () => {
  await expect(savePhoto(db, SHOT, '2026-12-02', 'front')).resolves.toBe(true);
  expect(manipulate).toHaveBeenCalledWith(SHOT.uri, [{ resize: { height: 1600 } }], { compress: 0.85, format: 'jpeg' });
  expect(cam.keep).toHaveBeenCalledWith('file:///cache/ImageManipulator/out.jpg');
  const rows = listPhotos(db);
  expect(rows).toEqual([{ id: 1, localDate: '2026-12-02', pose: 'front', file: expect.stringMatching(/^[0-9a-f]{32}\.jpg$/) }]);
  expect(photoUri(rows[0].file)).toBe(`file:///data/no_backup/body/${rows[0].file}`);
  expect(mockDeleted.sort()).toEqual([SHOT.uri, 'file:///cache/ImageManipulator/out.jpg'].sort());
});

it('a capture with no size given is measured first, then resized to 1600 px; every cache file deleted (QA 1 on #475)', async () => {
  manipulate
    .mockResolvedValueOnce({ uri: 'file:///cache/ImageManipulator/measured.jpg', width: 3000, height: 4000 })
    .mockResolvedValueOnce({ uri: 'file:///cache/ImageManipulator/out.jpg', width: 1200, height: 1600 });
  await expect(savePhoto(db, { uri: SHOT.uri }, '2026-12-02', 'front')).resolves.toBe(true);
  expect(manipulate).toHaveBeenNthCalledWith(1, SHOT.uri, [], { compress: 0.85, format: 'jpeg' });
  expect(manipulate).toHaveBeenNthCalledWith(2, 'file:///cache/ImageManipulator/measured.jpg', [{ resize: { height: 1600 } }], { compress: 0.85, format: 'jpeg' });
  expect(cam.keep).toHaveBeenCalledWith('file:///cache/ImageManipulator/out.jpg');
  expect(mockDeleted.sort()).toEqual([SHOT.uri, 'file:///cache/ImageManipulator/measured.jpg', 'file:///cache/ImageManipulator/out.jpg'].sort());
});

it('S1: the re-encode throws → the original is still deleted, nothing kept, no row', async () => {
  manipulate.mockRejectedValueOnce(new Error('decode failed'));
  await expect(savePhoto(db, SHOT, '2026-12-02', 'side')).resolves.toBe(false);
  expect(mockDeleted).toEqual([SHOT.uri]);
  expect(cam.keep).not.toHaveBeenCalled();
  expect(listPhotos(db)).toEqual([]);
});

it('the module refuses the file → both cache files deleted, no row', async () => {
  cam.keep.mockResolvedValueOnce({ error: 'not_allowed' });
  await expect(savePhoto(db, SHOT, '2026-12-02', 'back')).resolves.toBe(false);
  expect(mockDeleted.sort()).toEqual([SHOT.uri, 'file:///cache/ImageManipulator/out.jpg'].sort());
  expect(listPhotos(db)).toEqual([]);
});

it('a small photo is not resized; a picked photo outside the cache is never deleted', async () => {
  await savePhoto(db, { uri: 'content://media/picker/1', width: 800, height: 600 }, '2026-12-02', 'front');
  expect(manipulate).toHaveBeenCalledWith('content://media/picker/1', [], expect.anything());
  expect(mockDeleted).toEqual(['file:///cache/ImageManipulator/out.jpg']);
});

it('newest day first; the latest of a pose is the outline; Delete one and Delete all remove files and rows', async () => {
  await savePhoto(db, SHOT, '2026-11-01', 'front');
  await savePhoto(db, SHOT, '2026-12-01', 'front');
  await savePhoto(db, SHOT, '2026-12-01', 'side');
  expect(listPhotos(db).map((r) => [r.localDate, r.pose])).toEqual([
    ['2026-12-01', 'front'],
    ['2026-12-01', 'side'],
    ['2026-11-01', 'front'],
  ]);
  expect(latestOfPose(db, 'front')?.localDate).toBe('2026-12-01');
  expect(latestOfPose(db, 'back')).toBeUndefined();

  const first = listPhotos(db)[0];
  deletePhoto(db, first.id);
  expect(cam.remove).toHaveBeenCalledWith(first.file);
  expect(listPhotos(db)).toHaveLength(2);

  deleteAllPhotos(db);
  expect(cam.clear).toHaveBeenCalled();
  expect(listPhotos(db)).toEqual([]);
  expect(mockFiles.size).toBe(0);
});

it('reconcile: a row whose file is gone is dropped; a file with no row is deleted', async () => {
  await savePhoto(db, SHOT, '2026-12-01', 'front');
  await savePhoto(db, SHOT, '2026-12-02', 'front');
  const [kept, gone] = listPhotos(db);
  mockFiles.delete(gone.file);
  mockFiles.add(`${'f'.repeat(32)}.jpg`); // a save cut short before its row
  reconcilePhotos(db);
  expect(listPhotos(db).map((r) => r.file)).toEqual([kept.file]);
  expect(cam.remove).toHaveBeenCalledWith(`${'f'.repeat(32)}.jpg`);
});

it('S2: a photo is drawn only from its name in our folder; paths, other schemes and look-alikes are refused', () => {
  for (const bad of [
    '../x.jpg',
    `../${'a'.repeat(32)}.jpg`,
    `${'a'.repeat(32)}.jpg/../../x`,
    `/data/no_backup/body/${'a'.repeat(32)}.jpg`,
    `file:///data/no_backup/body/${'a'.repeat(32)}.jpg`,
    'https://example.test/a.jpg',
    'content://media/external/images/1',
    'data:image/jpeg;base64,AAAA',
    `${'A'.repeat(32)}.jpg`,
    `${'a'.repeat(31)}.jpg`,
    `${'a'.repeat(32)}.png`,
    '',
  ])
    expect([bad, photoUri(bad)]).toEqual([bad, null]);
  expect(photoUri(`${'0f'.repeat(16)}.jpg`)).toBe(`file:///data/no_backup/body/${'0f'.repeat(16)}.jpg`);
});

it('local only: body_photos is never a synced table', () => {
  expect(Object.keys(ENTITY_FIELDS)).not.toContain('body_photos');
  expect(db.select().from(bodyPhotos).all()).toEqual([]);
});
