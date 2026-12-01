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
jest.mock('expo-image-manipulator', () => ({
  manipulateAsync: jest.fn(async () => ({ uri: 'file:///cache/out.jpg', width: 1, height: 1 })),
  SaveFormat: { JPEG: 'jpeg', PNG: 'png' },
}));

const picker = ImagePicker as jest.Mocked<typeof ImagePicker>;
const manipulate = ImageManipulator.manipulateAsync as jest.Mock;
const asset = { uri: 'file:///photo.jpg', width: 4000, height: 3000 } as ImagePicker.ImagePickerAsset;

const LABEL = {
  kind: 'label',
  servingSize: '1 bar (40 g)',
  kcalPerServing: 190,
  proteinPerServing: 10,
  confidence: 'high',
  notes: [],
};

let fetchSpy: jest.SpyInstance;
beforeEach(() => {
  jest.clearAllMocks();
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
    await expect(prepareLabelPhoto({ uri: asset.uri, width: 1000, height: 800 })).resolves.toBe('file:///cache/out.jpg');
    expect(manipulate).toHaveBeenCalledWith(asset.uri, [], { compress: 0.8, format: 'jpeg' });
  });
});

describe('readLabelPhoto', () => {
  it('posts the JPEG as multipart with mode=label, and returns the numbers per serving', async () => {
    fetchSpy.mockResolvedValue({ data: LABEL });
    // The test runtime's FormData isn't React Native's: what is appended is checked instead
    const append = jest.spyOn(FormData.prototype, 'append');
    const res = await readLabelPhoto('file:///cache/out.jpg');
    expect(res).toEqual({ ok: true, read: { servingSize: '1 bar (40 g)', kcalPerServing: 190, proteinPerServing: 10, low: false } });
    const [path, init] = fetchSpy.mock.calls[0];
    expect(path).toBe('/api/estimate/photo');
    expect(init.method).toBe('POST');
    expect(init.timeoutMs).toBe(LABEL_READ_TIMEOUT_MS);
    expect(init.body).toBeInstanceOf(FormData);
    expect(append.mock.calls).toEqual([
      ['mode', 'label'],
      ['image', { uri: 'file:///cache/out.jpg', name: 'label.jpg', type: 'image/jpeg' }],
    ]);
  });

  it('a low-confidence read asks for a check', async () => {
    fetchSpy.mockResolvedValue({ data: { ...LABEL, confidence: 'low' } });
    const res = await readLabelPhoto('file:///x.jpg');
    expect(res.ok && res.read.low).toBe(true);
  });

  it('a photo that is not a label fills nothing', async () => {
    fetchSpy.mockResolvedValue({ data: { kind: 'unknown', reason: 'a plate of food' } });
    await expect(readLabelPhoto('file:///x.jpg')).resolves.toEqual({ ok: false, message: NOT_A_LABEL });
  });

  it.each([
    [new ApiError('server', { status: 429, body: { error: { details: { code: 'daily_limit' } } } }), /used up/],
    [new ApiError('server', { status: 429, body: { error: { details: { code: 'budget' } } } }), /paused this month/],
    [new ApiError('offline'), /reach the server/],
    [new ApiError('server', { status: 415, body: { error: { details: { code: 'image_unsupported' } } } }), /use that photo/],
    [new ApiError('server', { status: 502, body: { error: { details: { code: 'model_error' } } } }), /read the label/],
    [new Error('boom'), /read the label/],
  ])('%s → a line the sheet shows', async (err, message) => {
    fetchSpy.mockRejectedValue(err);
    const res = await readLabelPhoto('file:///x.jpg');
    expect(res.ok).toBe(false);
    expect(!res.ok && res.message).toMatch(message);
    expect(labelReadMessage(err)).toMatch(message);
  });
});
