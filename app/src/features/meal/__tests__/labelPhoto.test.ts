/**
 * Label photos: picked, resized and read by POST /api/estimate/photo (mode=label). The API is
 * mocked throughout: no test makes a model call.
 */
import * as ImageManipulator from 'expo-image-manipulator';
import * as ImagePicker from 'expo-image-picker';

import * as client from '@/api/client';
import { ApiError } from '@/api/client';
import {
  LABEL_PHOTO_MAX_SIDE,
  LABEL_READ_TIMEOUT_MS,
  NOT_A_LABEL,
  labelReadMessage,
  pickLabelPhoto,
  prepareLabelPhoto,
  readLabelPhoto,
  resizeFor,
} from '@/features/meal/labelPhoto';

jest.mock('expo-image-picker', () => ({
  requestCameraPermissionsAsync: jest.fn(),
  launchCameraAsync: jest.fn(),
  launchImageLibraryAsync: jest.fn(),
}));
const mockDeleted: string[] = [];
jest.mock('expo-file-system', () => ({
  Paths: { cache: { uri: 'file:///cache/' } },
  File: jest.fn().mockImplementation((uri: string) => ({ exists: true, delete: () => mockDeleted.push(uri) })),
}));
jest.mock('expo-image-manipulator', () => ({
  manipulateAsync: jest.fn(async () => ({ uri: 'file:///cache/out.jpg', width: 1, height: 1, base64: '/9j/AA==' })),
  SaveFormat: { JPEG: 'jpeg', PNG: 'png' },
}));

const picker = ImagePicker as jest.Mocked<typeof ImagePicker>;
const manipulate = ImageManipulator.manipulateAsync as jest.Mock;
const asset = { uri: 'file:///photo.jpg', width: 4000, height: 3000 } as ImagePicker.ImagePickerAsset;

const JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xd9]);

const LABEL = {
  kind: 'label',
  servingSize: '1 bar (40 g)',
  kcalPerServing: 190,
  proteinPerServing: 10,
  confidence: 'high',
  notes: null,
};

let fetchSpy: jest.SpyInstance;
beforeEach(() => {
  jest.clearAllMocks();
  mockDeleted.length = 0;
  fetchSpy = jest.spyOn(client, 'apiFetch');
  jest.spyOn(console, 'warn').mockImplementation(() => undefined);
});
afterEach(() => jest.restoreAllMocks());

describe('pickLabelPhoto', () => {
  it('asks for the camera on use, and takes nothing when refused', async () => {
    picker.requestCameraPermissionsAsync.mockResolvedValue({ granted: false } as never);
    await expect(pickLabelPhoto('camera')).resolves.toEqual({ ok: false, reason: 'denied' });
    expect(picker.launchCameraAsync).not.toHaveBeenCalled();
  });

  it('takes one still, without EXIF', async () => {
    picker.requestCameraPermissionsAsync.mockResolvedValue({ granted: true } as never);
    picker.launchCameraAsync.mockResolvedValue({ canceled: false, assets: [asset] });
    await expect(pickLabelPhoto('camera')).resolves.toEqual({ ok: true, uri: asset.uri, width: 4000, height: 3000 });
    expect(picker.launchCameraAsync).toHaveBeenCalledWith(expect.objectContaining({ mediaTypes: ['images'], exif: false }));
  });

  it('the photo picker needs no permission; backing out is a cancel', async () => {
    picker.launchImageLibraryAsync.mockResolvedValue({ canceled: true, assets: null });
    await expect(pickLabelPhoto('library')).resolves.toEqual({ ok: false, reason: 'cancelled' });
    expect(picker.requestCameraPermissionsAsync).not.toHaveBeenCalled();
  });

  it('a picker error is a failure, not a throw', async () => {
    picker.launchImageLibraryAsync.mockRejectedValue(new Error('no activity'));
    await expect(pickLabelPhoto('library')).resolves.toEqual({ ok: false, reason: 'failed' });
  });
});

describe('prepareLabelPhoto', () => {
  it('keeps the longest side at most 1568 px', () => {
    expect(resizeFor(4000, 3000)).toEqual([{ resize: { width: LABEL_PHOTO_MAX_SIDE } }]);
    expect(resizeFor(3000, 4000)).toEqual([{ resize: { height: LABEL_PHOTO_MAX_SIDE } }]);
    expect(resizeFor(1200, 900)).toEqual([]);
    expect(resizeFor(0, 0)).toEqual([]);
  });

  it('always re-encodes as JPEG 0.8', async () => {
    // The JPEG's own bytes (FF D8 FF 00), from the base64 the manipulator returns
    await expect(prepareLabelPhoto({ uri: asset.uri, width: 1000, height: 800 })).resolves.toEqual(new Uint8Array([0xff, 0xd8, 0xff, 0x00]));
    expect(manipulate).toHaveBeenCalledWith(asset.uri, [], { compress: 0.8, format: 'jpeg', base64: true });
  });

  it('no image data is an error, not an empty upload', async () => {
    manipulate.mockResolvedValueOnce({ uri: 'file:///cache/out.jpg', width: 1, height: 1 });
    await expect(prepareLabelPhoto({ uri: asset.uri, width: 10, height: 10 })).rejects.toThrow('no image data');
  });
});

describe('cached photos are deleted (security on #277)', () => {
  const picked = { uri: 'file:///cache/ImagePicker/shot.jpg', width: 4000, height: 3000 };

  it('both files go once the bytes are read, before any upload', async () => {
    await prepareLabelPhoto(picked);
    expect(mockDeleted).toEqual(['file:///cache/ImagePicker/shot.jpg', 'file:///cache/out.jpg']);
  });

  it('a failed resize still deletes the picked photo', async () => {
    manipulate.mockRejectedValueOnce(new Error('decode failed'));
    await expect(prepareLabelPhoto(picked)).rejects.toThrow('decode failed');
    expect(mockDeleted).toEqual(['file:///cache/ImagePicker/shot.jpg']);
  });

  it('no image data: both still go', async () => {
    manipulate.mockResolvedValueOnce({ uri: 'file:///cache/out.jpg', width: 1, height: 1 });
    await expect(prepareLabelPhoto(picked)).rejects.toThrow('no image data');
    expect(mockDeleted).toEqual(['file:///cache/ImagePicker/shot.jpg', 'file:///cache/out.jpg']);
  });

  it('never deletes outside the cache directory', async () => {
    await prepareLabelPhoto({ uri: 'content://media/external/images/1', width: 10, height: 10 });
    expect(mockDeleted).toEqual(['file:///cache/out.jpg']);
  });
});

describe('readLabelPhoto', () => {
  it('posts the JPEG as multipart with mode=label, and returns the numbers per serving', async () => {
    fetchSpy.mockResolvedValue({ data: LABEL });
    // The test runtime's FormData isn't React Native's: what is appended is checked instead
    const append = jest.spyOn(FormData.prototype, 'append');
    const res = await readLabelPhoto(JPEG);
    expect(res).toEqual({ ok: true, read: { servingSize: '1 bar (40 g)', kcalPerServing: 190, proteinPerServing: 10, low: false } });
    const [path, init] = fetchSpy.mock.calls[0];
    expect(path).toBe('/api/estimate/photo');
    expect(init.method).toBe('POST');
    expect(init.timeoutMs).toBe(LABEL_READ_TIMEOUT_MS);
    expect(init.body).toBeInstanceOf(FormData);
    expect(append.mock.calls).toEqual([
      ['mode', 'label'],
      ['image', { name: 'label.jpg', type: 'image/jpeg', bytes: expect.any(Function) }],
    ]);
    const part = append.mock.calls[1][1] as unknown as { bytes: () => Promise<Uint8Array> };
    await expect(part.bytes()).resolves.toBe(JPEG);
  });

  it("the image part is one expo/fetch's FormData encoder accepts (the device's fetch)", async () => {
    // eslint-disable-next-line @typescript-eslint/no-require-imports -- the real encoder, not a mock
    const { convertFormDataAsync } = require('expo/build/winter/fetch/convertFormData') as {
      convertFormDataAsync: (f: unknown, b?: string) => Promise<{ body: Uint8Array }>;
    };
    fetchSpy.mockResolvedValue({ data: LABEL });
    // The test runtime's FormData stringifies objects: the parts as appended go to the encoder
    const append = jest.spyOn(FormData.prototype, 'append');
    await readLabelPhoto(JPEG);
    const parts = append.mock.calls.map(([k, v]) => [k, v] as const);
    const { body } = await convertFormDataAsync({ entries: () => parts }, 'B');
    const text = Buffer.from(body).toString('latin1');
    expect(text).toContain('content-disposition: form-data; name="image"; filename="label.jpg"\r\ncontent-type: image/jpeg\r\n\r\n\xff\xd8');
    expect(text).toContain('name="mode"\r\n\r\nlabel\r\n');
  });

  it('nutrients a label read carries are kept; malformed ones are dropped, never a failed read', async () => {
    fetchSpy.mockResolvedValue({ data: { ...LABEL, nutrients: { fatG: 7, sodiumMg: 150 } } });
    const ok = await readLabelPhoto(JPEG);
    expect(ok.ok && ok.read.nutrients).toEqual({ fatG: 7, sodiumMg: 150 });
    fetchSpy.mockResolvedValue({ data: { ...LABEL, nutrients: { fatG: -1, vitaminC: 3 } } });
    const odd = await readLabelPhoto(JPEG);
    expect(odd.ok).toBe(true);
    expect(odd.ok && odd.read.nutrients).toBeUndefined();
  });

  it('a low-confidence read asks for a check', async () => {
    fetchSpy.mockResolvedValue({ data: { ...LABEL, confidence: 'low' } });
    const res = await readLabelPhoto(JPEG);
    expect(res.ok && res.read.low).toBe(true);
  });

  it('a photo that is not a label fills nothing', async () => {
    fetchSpy.mockResolvedValue({ data: { kind: 'unknown', reason: 'a plate of food' } });
    await expect(readLabelPhoto(JPEG)).resolves.toEqual({ ok: false, message: NOT_A_LABEL });
  });

  it.each([
    [new ApiError('server', { status: 429, body: { error: { details: { code: 'daily_limit' } } } }), /used up/],
    [new ApiError('server', { status: 429, body: { error: { details: { code: 'budget' } } } }), /paused this month/],
    [new ApiError('server', { status: 429, body: { error: { details: { code: 'user_budget' } } } }), /this month's AI estimates · type the label's numbers/],
    [new ApiError('offline'), /reach the server/],
    [new ApiError('server', { status: 415, body: { error: { details: { code: 'image_unsupported' } } } }), /use that photo/],
    [new ApiError('server', { status: 502, body: { error: { details: { code: 'model_error' } } } }), /read the label/],
    [new Error('boom'), /read the label/],
  ])('%s → a line the sheet shows', async (err, message) => {
    fetchSpy.mockRejectedValue(err);
    const res = await readLabelPhoto(JPEG);
    expect(res.ok).toBe(false);
    expect(!res.ok && res.message).toMatch(message);
    expect(labelReadMessage(err)).toMatch(message);
  });
});
