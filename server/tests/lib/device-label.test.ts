import { deviceLabel, MAX_DEVICE_LABEL, MODEL_TOKEN } from '../../src/lib/device-label';

/** The fixed vocabulary (PM decision on #163): never text from the header but one strict model token. */
describe('deviceLabel', () => {
  it.each<[string | null | undefined, string]>([
    ['Nokaru/1.2.0 (Android 16; SM-F966)', 'the Nokaru app on Android 16 (SM-F966)'],
    ['Nokaru/1.2.0 (Android 16.1; SM-F966)', 'the Nokaru app on Android 16 (SM-F966)'],
    // A model with spaces, or longer than 16, is dropped
    ['Nokaru/1.1.0 (Android 15; Pixel 9 Pro)', 'the Nokaru app on Android 15'],
    ['Nokaru/1.1.0 (Android 15; ABCDEFGHIJKLMNOPQ)', 'the Nokaru app on Android 15'],
    ['Nokaru/1.2.0 (Android 16; Call support at 555)', 'the Nokaru app on Android 16'],
    ['Nokaru/1.2.0 (Android 16; evil.example)', 'the Nokaru app on Android 16'],
    // Text in the version is never used; an unreadable app header is just "the Nokaru app"
    ['Nokaru/visit-evil.example (Android 16; SM-F966)', 'the Nokaru app on Android 16 (SM-F966)'],
    ['Nokaru/1.2.0 (Android x; SM-F966)', 'the Nokaru app'],
    ['okhttp/4.12.0', 'the Nokaru app'],
    ['Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36', 'Chrome on Linux'],
    ['Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:133.0) Gecko/20100101 Firefox/133.0', 'Firefox on Windows'],
    ['Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 Version/18.1 Mobile/15E148 Safari/604.1', 'Safari on iPhone'],
    ['Mozilla/5.0 (Macintosh; Intel Mac OS X 14_7) AppleWebKit/537.36 Chrome/131.0 Safari/537.36 Edg/131.0', 'Edge on macOS'],
    ['', 'an unknown device'],
    [null, 'an unknown device'],
    [undefined, 'an unknown device'],
    ['curl/8.5.0', 'an unknown device'],
    ['Call support at 555', 'an unknown device'],
  ])('%s → %s', (ua, label) => {
    expect(deviceLabel(ua)).toBe(label);
  });

  it('only ever answers a fixed phrase, plus at most one strict model token', () => {
    const phrase = /^(?:the Nokaru app(?: on Android \d{1,3}(?: \([A-Za-z0-9-]{1,16}\))?)?|an unknown device|(?:(?:Edge|Firefox|Opera|Chrome|Safari)(?: on (?:iPhone|iPad|Android|Windows|macOS|ChromeOS|Linux))?|iPhone|iPad|Android|Windows|macOS|ChromeOS|Linux))$/;
    const hostile = [
      `Nokaru/1.2.0 (Android 16; <img src=x onerror=alert(1)>${String.fromCharCode(0x202e, 0x07)}evil)`,
      'Nokaru/1.2.0 (Android 16; SM-F966) Call support at 555',
      `Mozilla/5.0 ${'x'.repeat(5000)} Firefox/1 Linux`,
      'Nokaru/1.2.0 Android',
    ];
    for (const ua of hostile) {
      const label = deviceLabel(ua);
      expect([ua.slice(0, 40), phrase.test(label)]).toEqual([ua.slice(0, 40), true]);
      expect(label.length).toBeLessThanOrEqual(MAX_DEVICE_LABEL);
    }
    expect(MODEL_TOKEN.test('SM-F966')).toBe(true);
    expect(MODEL_TOKEN.test('Pixel 9')).toBe(false);
  });
});
