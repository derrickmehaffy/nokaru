/**
 * The device a session was made from, for Settings › Security (phase 4, P4-2), from its stored
 * User-Agent. **A fixed vocabulary**, never text from the header (security, PM decision on #163):
 * - the app (`Nokaru/1.2.0 (Android 16; SM-F966)`) → "the Nokaru app on Android 16 (SM-F966)". The
 *   Android major version is digits only. The device model is kept **only** when it's one token of
 *   `[A-Za-z0-9-]{1,16}` (no spaces, so it can't carry a sentence); anything else is dropped;
 * - the app before it sent its own User-Agent (`okhttp/…`), or an app header we can't read → "the
 *   Nokaru app";
 * - a browser → "Chrome on Linux", "Safari on iPhone"… (both names from the fixed lists below);
 * - anything else, or nothing → "an unknown device".
 * Emails use the same phrases without the model (src/emails/account-emails.ts, deviceForEmail).
 */
export const MAX_DEVICE_LABEL = 80;

/** A device model the label may show: one token, letters, digits and hyphens, at most 16. */
export const MODEL_TOKEN = /^[A-Za-z0-9-]{1,16}$/;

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
  if (!ua.trim()) return 'an unknown device';

  const app = /^Nokaru\/[^ ]{1,20} \(Android (\d{1,3})(?:\.\d{1,4}){0,3}; ?([^)]{0,40})\)/.exec(ua);
  if (app) {
    const model = app[2].trim();
    return `the Nokaru app on Android ${app[1]}${MODEL_TOKEN.test(model) ? ` (${model})` : ''}`;
  }
  if (/^Nokaru\//.test(ua) || /^okhttp\//i.test(ua)) return 'the Nokaru app';

  const browser = BROWSERS.find(([re]) => re.test(ua))?.[1];
  const system = SYSTEMS.find(([re]) => re.test(ua))?.[1];
  if (browser && system) return `${browser} on ${system}`;
  if (browser) return browser;
  if (system) return system;
  return 'an unknown device';
}
