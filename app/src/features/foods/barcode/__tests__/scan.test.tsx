/**
 * Scanning (#384 P9), against a fake decoder: only a product GTIN's digits come out, the photo is
 * always deleted, and the Scan button shows only where the server looks barcodes up.
 */
import { Stack } from 'expo-router';
import { fireEvent, renderRouter, screen, waitFor } from 'expo-router/testing-library';
import { Platform, Text } from 'react-native';

import { resetAppConfig, useAppConfig } from '@/features/appConfig/appConfig';
import { BARCODE_COPY } from '@/features/foods/barcode/copy';
import { ScanBarcodeButton } from '@/features/foods/barcode/ScanBarcodeButton';
import { productCode, scanBarcode } from '@/features/foods/barcode/scan';
import * as labelPhoto from '@/features/meal/labelPhoto';
import { useNetwork } from '@/state/network';
import { ThemeProvider } from '@/theme/ThemeProvider';

const mockDecode = jest.fn();
jest.mock('../../../../../modules/nokaru-barcode', () => ({
  __esModule: true,
  get default() {
    return { decode: mockDecode };
  },
}));
jest.mock('expo-network', () => ({
  getNetworkStateAsync: jest.fn(() => new Promise(() => undefined)),
  addNetworkStateListener: jest.fn(() => ({ remove: jest.fn() })),
}));

const URI = 'file:///data/user/0/app.nokaru/cache/ImagePicker/scan.jpg';
let discard: jest.SpyInstance;

beforeEach(() => {
  jest.replaceProperty(Platform, 'OS', 'android');
  resetAppConfig();
  useNetwork.setState({ online: true });
  mockDecode.mockReset();
  jest.spyOn(labelPhoto, 'pickLabelPhoto').mockResolvedValue({ ok: true, uri: URI, width: 3000, height: 4000 });
  discard = jest.spyOn(labelPhoto, 'discardCachedPhoto').mockImplementation(() => undefined);
  jest.spyOn(console, 'warn').mockImplementation(() => undefined);
});
afterEach(() => jest.restoreAllMocks());

describe('productCode', () => {
  it('takes only 8–14 digits with a valid check digit, as decoded', () => {
    expect(productCode('4006381333931')).toBe('4006381333931');
    for (const bad of ['4006381333932', 'https://example.com/4006381333931', ' 4006381333931', '4006 381333931', 'WIFI:S:x;;', '1234567']) expect(productCode(bad)).toBeNull();
  });
});

describe('scanBarcode', () => {
  it('reads a product barcode and deletes the photo', async () => {
    mockDecode.mockResolvedValueOnce({ text: '4006381333931' });
    expect(await scanBarcode('camera')).toEqual({ ok: true, code: '4006381333931' });
    expect(mockDecode).toHaveBeenCalledWith(URI);
    expect(discard).toHaveBeenCalledWith(URI);
  });

  it('drops anything that isn’t a product code, and still deletes the photo', async () => {
    mockDecode.mockResolvedValueOnce({ text: 'https://example.com' });
    expect(await scanBarcode('camera')).toEqual({ ok: false, reason: 'none' });
    mockDecode.mockResolvedValueOnce({ error: 'not_found' });
    expect(await scanBarcode('camera')).toEqual({ ok: false, reason: 'none' });
    mockDecode.mockResolvedValueOnce({ error: 'too_big' });
    expect(await scanBarcode('camera')).toEqual({ ok: false, reason: 'failed' });
    mockDecode.mockRejectedValueOnce(new Error('boom'));
    expect(await scanBarcode('camera')).toEqual({ ok: false, reason: 'failed' });
    expect(discard).toHaveBeenCalledTimes(4);
  });

  it('a cancelled or refused camera reads nothing', async () => {
    (labelPhoto.pickLabelPhoto as jest.Mock).mockResolvedValueOnce({ ok: false, reason: 'denied' });
    expect(await scanBarcode('camera')).toEqual({ ok: false, reason: 'denied' });
    expect(mockDecode).not.toHaveBeenCalled();
  });

  it('never logs what was read', async () => {
    mockDecode.mockResolvedValueOnce({ text: 'https://secret.example' });
    await scanBarcode('camera');
    expect(JSON.stringify((console.warn as jest.Mock).mock.calls)).not.toContain('secret');
  });
});

function Root() {
  return (
    <ThemeProvider>
      <Stack screenOptions={{ headerShown: false }} />
    </ThemeProvider>
  );
}
const routes = {
  _layout: Root,
  index: () => <ScanBarcodeButton />,
  'foods/barcode/[code]': () => <Text testID="result">result</Text>,
};

describe('ScanBarcodeButton', () => {
  it('shows nothing until the server looks barcodes up', async () => {
    await renderRouter(routes, { initialUrl: '/' });
    expect(screen.queryByRole('button', { name: BARCODE_COPY.scan })).toBeNull();
  });

  it('opens the scanned food', async () => {
    useAppConfig.setState({ barcodeLookup: true });
    mockDecode.mockResolvedValueOnce({ text: '4006381333931' });
    await renderRouter(routes, { initialUrl: '/' });
    await fireEvent.press(screen.getByRole('button', { name: BARCODE_COPY.scan }));
    expect(await screen.findByTestId('result')).toBeOnTheScreen();
  });

  it('says when no barcode was found', async () => {
    useAppConfig.setState({ barcodeLookup: true });
    mockDecode.mockResolvedValueOnce({ error: 'not_found' });
    await renderRouter(routes, { initialUrl: '/' });
    await fireEvent.press(screen.getByRole('button', { name: BARCODE_COPY.scan }));
    expect(await screen.findByTestId('barcode-scan-message')).toHaveTextContent(BARCODE_COPY.noBarcode);
  });

  it('offline: disabled, and says it needs a connection', async () => {
    useAppConfig.setState({ barcodeLookup: true });
    useNetwork.setState({ online: false });
    await renderRouter(routes, { initialUrl: '/' });
    expect(screen.getByRole('button', { name: BARCODE_COPY.scan })).toBeDisabled();
    expect(screen.getByText(BARCODE_COPY.scanOffline)).toBeOnTheScreen();
    await waitFor(() => expect(mockDecode).not.toHaveBeenCalled());
  });
});
