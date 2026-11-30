/**
 * The app's User-Agent, sent on every request to the server (docs/contracts/auth-endpoints.md,
 * Phase 4 › Sessions): `Nokaru/<version> (Android <release>; <model>)`. Settings › Security
 * shows each session by it ("Nokaru 1.2.0 · Android 16 · SM-F966"); without it React Native
 * sends `okhttp/…`, which the server can only call "Nokaru app".
 *
 * Every part is reduced to the characters the server's parser accepts, so a header value is
 * always plain printable ASCII (a model name with brackets or accents can't break it).
 */
import * as Application from 'expo-application';
import Constants from 'expo-constants';
import { Platform } from 'react-native';

type AppInfo = { nativeApplicationVersion: string | null };
type PlatformInfo = { constants?: { Release?: unknown; Model?: unknown } };

const text = (v: unknown): string => (typeof v === 'string' ? v : typeof v === 'number' ? String(v) : '');

/** The pure builder: version from the installed APK, else app.config's; release and model from Android. */
export function buildUserAgent(
  app: AppInfo = Application,
  platform: PlatformInfo = Platform as unknown as PlatformInfo,
  configVersion: string | undefined = Constants.expoConfig?.version,
): string {
  const version = text(app.nativeApplicationVersion ?? configVersion).replace(/[^0-9A-Za-z.+-]/g, '').slice(0, 20) || '0';
  // "16", "15.0.1"; a preview's "16 QPR1" → "16"
  const release = (/^\s*(\d+(?:\.\d+)*)/.exec(text(platform.constants?.Release))?.[1] ?? '').slice(0, 10) || '0';
  const model = text(platform.constants?.Model)
    .replace(/[^\x20-\x7e]/g, '')
    .replace(/[();]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 40)
    .trim();
  return `Nokaru/${version} (Android ${release}; ${model || 'unknown'})`;
}

let cached: string | null = null;

/** The User-Agent for this install (built once: none of its parts change while the app runs). */
export function userAgent(): string {
  if (cached == null) cached = buildUserAgent();
  return cached;
}
