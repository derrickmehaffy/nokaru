/**
 * A build without the photo module (iOS, web, an older dev client): no photos are offered, a photo
 * handed in is still deleted from the cache, and the wipe and sign-out paths never throw.
 */
import { createDb } from '@/data/db';
import { bodyPhotoCount, clearBodyPhotos, photosSupported, photoUri, savePhoto } from '../data';

const mockDeleted: string[] = [];
jest.mock('../../../../../../modules/nokaru-body-camera', () => ({ __esModule: true, default: null, BodyCameraView: null }));
jest.mock('expo-file-system', () => ({
  Paths: { cache: { uri: 'file:///cache/' } },
  File: jest.fn().mockImplementation((uri: string) => ({ exists: true, delete: () => mockDeleted.push(uri) })),
}));
jest.mock('expo-image-manipulator', () => ({ manipulateAsync: jest.fn(), SaveFormat: { JPEG: 'jpeg' } }));

it('offers nothing, keeps nothing, deletes the cache copy, and never throws', async () => {
  expect(photosSupported()).toBe(false);
  expect(photoUri(`${'a'.repeat(32)}.jpg`)).toBeNull();
  await expect(savePhoto(createDb('memory'), { uri: 'file:///cache/x.jpg' }, '2026-12-02', 'front')).resolves.toBe(false);
  expect(mockDeleted).toEqual(['file:///cache/x.jpg']);
  expect(bodyPhotoCount()).toBe(0);
  expect(() => clearBodyPhotos()).not.toThrow();
});
