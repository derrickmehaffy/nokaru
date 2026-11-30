/**
 * The device a session was made from, for Settings › Security (phase 4, P4-2), from its stored
 * User-Agent. Plain text only: built from a few known shapes, never echoing the header as it came;
 * control characters dropped, at most 80 characters.
 * - the app (`Nokaru/1.2.0 (Android 16; SM-F966)`) → "Nokaru 1.2.0 · Android 16 · SM-F966"
 * - a browser → "Chrome on Linux", "Safari on iPhone"…
 * - the app before it sent its own User-Agent (`okhttp/…`) → "Nokaru app"
 * - anything else, or nothing → "Unknown device"
 */
export const MAX_DEVICE_LABEL = 80;

// Only letters, digits and a few separators survive: no markup, no control or bidi characters
const clean = (s: string) =>
  s
    .replace(/[^\p{L}\p{N} ._\-/+()]/gu, '')
    .replace(/\s+/g, ' ')
    .trim();

const cap = (s: string) => (s.length > MAX_DEVICE_LABEL ? `${s.slice(0, MAX_DEVICE_LABEL - 1)}…` : s);

const BROWSERS: Array<[RegExp, string]> = [
  [/\bEdg(?:e|A|iOS)?\//, 'Edge'],
  [/\bFirefox\/|\bFxiOS\//, 'Firefox'],
  [/\bOPR\/|\bOpera\b/, 'Opera'],
  [/\bChrome\/|\bCriOS\//, 'Chrome'],
  [/\bSafari\//, 'Safari'],
];

const SYSTEMS: Array<[RegExp, string]> = [
  [/\biPhone\b/, 'iPhone'],
  [/\biPad\b/, 'iPad'],
  [/\bAndroid\b/, 'Android'],
  [/\bWindows\b/, 'Windows'],
  [/\bMac OS X\b|\bMacintosh\b/, 'macOS'],
  [/\bCrOS\b/, 'ChromeOS'],
  [/\bLinux\b/, 'Linux'],
];

export function deviceLabel(userAgent: string | null | undefined): string {
  const ua = typeof userAgent === 'string' ? userAgent.slice(0, 512) : '';
  if (!ua.trim()) return 'Unknown device';

  const app = /^Nokaru\/([0-9A-Za-z.+-]{1,20}) \(Android ([0-9.]{1,10}); ([^)]{1,40})\)/.exec(ua);
  if (app) {
    const model = clean(app[3]);
    return cap(['Nokaru', clean(app[1])].join(' ') + ` · Android ${clean(app[2])}` + (model ? ` · ${model}` : ''));
  }
  if (/^okhttp\//i.test(ua)) return 'Nokaru app';

  const browser = BROWSERS.find(([re]) => re.test(ua))?.[1];
  const system = SYSTEMS.find(([re]) => re.test(ua))?.[1];
  if (browser && system) return `${browser} on ${system}`;
  if (browser) return browser;
  if (system) return system;
  return 'Unknown device';
}
