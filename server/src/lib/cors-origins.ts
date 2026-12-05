import { publicUrlFrom } from './public-url';

/**
 * The browser origins CORS allows. The app uses Bearer tokens and is not a browser, so this only
 * matters for web pages: the admin panel (served from the public URL, so same-origin) and, outside
 * production, local development pages. Any other Origin gets no Access-Control-Allow-Origin.
 */
export const DEV_ORIGINS = [
  'http://localhost:1337',
  'http://127.0.0.1:1337',
  // Expo web / Metro
  'http://localhost:8081',
  'http://127.0.0.1:8081',
];

export function corsOrigins(env: { NOKARU_PUBLIC_URL?: string; CLOUD_APP_URL?: string; PUBLIC_URL?: string; NODE_ENV?: string }): string[] {
  const origins: string[] = [];
  const { url: publicUrl, source } = publicUrlFrom(env);
  if (publicUrl) {
    try {
      origins.push(new URL(publicUrl).origin);
    } catch {
      throw new Error(`${source} is not a URL: "${publicUrl}"`);
    }
  }
  if (env.NODE_ENV !== 'production') origins.push(...DEV_ORIGINS);
  return [...new Set(origins)];
}
