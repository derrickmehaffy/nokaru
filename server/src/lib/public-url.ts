/**
 * The server's public https address, from **`NOKARU_PUBLIC_URL` first**, then `PUBLIC_URL`. Strapi
 * Cloud manages its own `PUBLIC_URL`, which can't be set to our domain (api.nokaru.app), so ours
 * wins when it's set. Read the same way for `server.url`, the CORS origins and the connector's
 * `publicUrl`. A blank value counts as unset.
 */
export const PUBLIC_URL_VARIABLES = ['NOKARU_PUBLIC_URL', 'PUBLIC_URL'] as const;
export type PublicUrlSource = (typeof PUBLIC_URL_VARIABLES)[number];

type Env = Partial<Record<string, string | undefined>>;

export const publicUrlFrom = (env: Env): { url: string; source: PublicUrlSource | null } => {
  for (const source of PUBLIC_URL_VARIABLES) {
    const url = (env[source] ?? '').trim();
    if (url) return { url, source };
  }
  return { url: '', source: null };
};

/** The one boot log line: which variable the address came from, by name only, never its value. */
export const publicUrlSourceMessage = (env: Env): string => {
  const { source } = publicUrlFrom(env);
  return source ? `[public-url] from ${source}` : '[public-url] neither NOKARU_PUBLIC_URL nor PUBLIC_URL is set';
};
