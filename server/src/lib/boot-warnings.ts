/** Warnings worth a line in the boot log, as text (null when there's nothing to say). */
export const appLinksWarning = (env: NodeJS.ProcessEnv): string | null =>
  env.NODE_ENV === 'production' && !(env.ANDROID_CERT_SHA256 ?? '').trim()
    ? '[app-links] ANDROID_CERT_SHA256 is empty: /.well-known/assetlinks.json lists no certificate, so verify and reset links will open in the browser, not the app.'
    : null;
