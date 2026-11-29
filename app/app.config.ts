import type { ExpoConfig } from 'expo/config';

// Kept in this file: Expo transpiles app.config.ts on its own and can't resolve sibling .ts imports.
/**
 * Android App Links for the email links (docs/contracts/auth-endpoints.md,
 * "App Links the app must claim"). Pure so it can be unit-tested; app.config.ts
 * feeds it EXPO_PUBLIC_SERVER_URL at build time.
 */
export interface IntentFilter {
  action: 'VIEW';
  autoVerify: true;
  data: { scheme: 'https'; host: string; port?: string; pathPrefix: string }[];
  category: ('BROWSABLE' | 'DEFAULT')[];
}

/** Paths the server's emails link to. The reset token is the last path segment. */
export const APP_LINK_PATH_PREFIXES = ['/api/auth/verify-email', '/api/auth/reset-password/'] as const;

/**
 * https only: an unset, malformed or http (dev) server URL yields no filters
 * (the `nokaru://` scheme alone still works). Path, query and trailing slashes
 * on the URL are ignored; only the host (and a non-default port) is used.
 */
export function appLinkFilters(serverUrl: string | undefined): IntentFilter[] {
  const raw = serverUrl?.trim();
  if (!raw) return [];
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return [];
  }
  if (url.protocol !== 'https:' || !url.hostname) return [];
  return [
    {
      action: 'VIEW',
      autoVerify: true,
      data: APP_LINK_PATH_PREFIXES.map((pathPrefix) => ({
        scheme: 'https' as const,
        host: url.hostname,
        ...(url.port ? { port: url.port } : {}),
        pathPrefix,
      })),
      category: ['BROWSABLE', 'DEFAULT'],
    },
  ];
}

// App Links need the server host at build time (intent filters are baked into
// the manifest). Dev builds (http or unset) get the nokaru:// scheme only.
const intentFilters = appLinkFilters(process.env.EXPO_PUBLIC_SERVER_URL);

const config: ExpoConfig = {
  name: 'Nokaru',
  slug: 'nokaru',
  scheme: 'nokaru',
  version: '1.0.0',
  orientation: 'default',
  icon: './assets/nokaru-icon-1024.png',
  userInterfaceStyle: 'automatic',
  android: {
    package: 'app.nokaru',
    adaptiveIcon: {
      foregroundImage: './assets/nokaru-icon-foreground-1024.png',
      monochromeImage: './assets/nokaru-icon-monochrome-1024.png',
      backgroundColor: '#131917',
    },
    predictiveBackGestureEnabled: false,
    ...(intentFilters.length ? { intentFilters } : {}),
  },
  plugins: [
    'expo-router',
    './plugins/withReleaseSigning',
    [
      'expo-splash-screen',
      {
        image: './assets/nokaru-splash-1024.png',
        imageWidth: 112,
        resizeMode: 'contain',
        backgroundColor: '#0A0E0D',
        dark: {
          image: './assets/nokaru-splash-1024.png',
          backgroundColor: '#0A0E0D',
        },
      },
    ],
    [
      'expo-build-properties',
      {
        android: {
          minSdkVersion: 26,
          targetSdkVersion: 37,
        },
      },
    ],
    ['expo-navigation-bar', { enforceContrast: false }],
    'expo-sqlite',
    'expo-font',
    'expo-secure-store',
  ],
  experiments: {
    typedRoutes: true,
    reactCompiler: true,
  },
};

export default config;
