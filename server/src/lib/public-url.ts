/**
 * The server's public https address: **`NOKARU_PUBLIC_URL`**, else **`CLOUD_APP_URL`**, else
 * `PUBLIC_URL`. A blank value counts as unset.
 * - `NOKARU_PUBLIC_URL` is ours, for when the address must be set explicitly.
 * - `CLOUD_APP_URL` is set by Strapi Cloud to `https://<the project's default domain>`: a custom
 *   domain once it's marked default (api.nokaru.app), else the `*.strapiapp.com` one. On Cloud the
 *   build also replaces `server.url` with it.
 * - `PUBLIC_URL` is the fallback for local and self-hosted use.
 * Read the same way for `server.url`, the CORS origins and the connector's `publicUrl`.
 */
export const PUBLIC_URL_VARIABLES = ['NOKARU_PUBLIC_URL', 'CLOUD_APP_URL', 'PUBLIC_URL'] as const;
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
  return source ? `[public-url] from ${source}` : '[public-url] none of NOKARU_PUBLIC_URL, CLOUD_APP_URL or PUBLIC_URL is set';
};
