import { deviceLabel, MAX_DEVICE_LABEL } from '../../src/lib/device-label';

describe('deviceLabel', () => {
  it.each<[string | null | undefined, string]>([
    ['Nokaru/1.2.0 (Android 16; SM-F966)', 'Nokaru 1.2.0 · Android 16 · SM-F966'],
    ['Nokaru/1.1.0 (Android 15; Pixel 9 Pro)', 'Nokaru 1.1.0 · Android 15 · Pixel 9 Pro'],
    ['okhttp/4.12.0', 'Nokaru app'],
    ['Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36', 'Chrome on Linux'],
    ['Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:133.0) Gecko/20100101 Firefox/133.0', 'Firefox on Windows'],
    ['Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 Version/18.1 Mobile/15E148 Safari/604.1', 'Safari on iPhone'],
    ['Mozilla/5.0 (Macintosh; Intel Mac OS X 14_7) AppleWebKit/537.36 Chrome/131.0 Safari/537.36 Edg/131.0', 'Edge on macOS'],
    ['', 'Unknown device'],
    [null, 'Unknown device'],
    [undefined, 'Unknown device'],
    ['curl/8.5.0', 'Unknown device'],
  ])('%s → %s', (ua, label) => {
    expect(deviceLabel(ua)).toBe(label);
  });

  it('never echoes markup, control characters or bidi overrides from the header', () => {
    const hostile = `Nokaru/1.2.0 (Android 16; <img src=x onerror=alert(1)>${String.fromCharCode(0x202e, 0x07)}evil)`;
    const label = deviceLabel(hostile);
    // Only letters, digits, spaces, the label's own separators and ._-/+()
    expect(/^[\p{L}\p{N} ._\-/+()·…]*$/u.test(label)).toBe(true);
    expect(label.startsWith('Nokaru 1.2.0 · Android 16')).toBe(true);
  });

  it(`is at most ${MAX_DEVICE_LABEL} characters`, () => {
    const long = `Nokaru/1.2.0 (Android 16; ${'M'.repeat(39)})`;
    expect(deviceLabel(long).length).toBeLessThanOrEqual(MAX_DEVICE_LABEL);
    expect(deviceLabel(`Mozilla/5.0 ${'x'.repeat(5000)} Firefox/1 Linux`).length).toBeLessThanOrEqual(MAX_DEVICE_LABEL);
  });

  it('a header that only looks like the app falls back to a generic label', () => {
    expect(deviceLabel('Nokaru/1.2.0 Android')).toBe('Android');
  });
});
