import path from 'node:path';

type Env = {
  (key: string, fallback?: string): string | undefined;
  int(key: string, fallback?: number): number | undefined;
  bool(key: string, fallback?: boolean): boolean | undefined;
};

const FILE_PROVIDER = '@nokaru/provider-email-file';

/**
 * The email plugin's config, by EMAIL_PROVIDER:
 * - `file` (default outside production): every email is a JSON file in .tmp/emails (dev and tests);
 * - `nodemailer`: any SMTP server (EMAIL_SMTP_HOST, _PORT, _USER, _PASS, _SECURE);
 * - `resend`: Resend over its SMTP relay (RESEND_API_KEY), through the same nodemailer provider;
 * - `strapi-cloud`: no provider is configured here, so Strapi Cloud's built-in sender is used (the
 *   documented production setting for now; Cloud-only, and the sender domain is Cloud's).
 * Production refuses to start without a real provider: the file provider would write sign-in links
 * to disk and never deliver them.
 */
export function emailConfig(env: Env): ReturnType<typeof configured> | null {
  return configured(env);
}

/**
 * The same, for config/plugins.ts, which also runs during `strapi build`: a build needs no
 * runtime variables (Cloud may build without them), so an invalid email setup configures no email
 * provider here instead of failing the build. The server start still refuses it:
 * {@link assertEmailConfig} runs in `register()`.
 */
export function emailConfigForLoad(env: Env): ReturnType<typeof configured> | null {
  try {
    return configured(env);
  } catch {
    return null;
  }
}

/** Throws the email setup's error at server start (src/index.ts register). */
export function assertEmailConfig(vars: Record<string, string | undefined> = process.env): void {
  configured(envFrom(vars));
}

/** A Strapi-style `env()` over a plain object of variables. */
export function envFrom(vars: Record<string, string | undefined>): Env {
  const get = ((key: string, fallback?: string) => vars[key] ?? fallback) as Env;
  get.int = (key, fallback) => (vars[key] === undefined || vars[key] === '' ? fallback : Number.parseInt(vars[key] as string, 10));
  get.bool = (key, fallback) => (vars[key] === undefined || vars[key] === '' ? fallback : vars[key] === 'true');
  return get;
}

function configured(env: Env) {
  const production = env('NODE_ENV') === 'production';
  const provider = (env('EMAIL_PROVIDER') ?? (production ? '' : 'file')).toLowerCase();
  const settings = {
    defaultFrom: env('EMAIL_FROM', 'Nokaru <no-reply@example.test>'),
    defaultReplyTo: env('EMAIL_REPLY_TO', env('EMAIL_FROM', 'no-reply@example.test')),
  };

  if (provider === 'strapi-cloud') return null;

  if (provider === 'nodemailer') {
    const host = env('EMAIL_SMTP_HOST');
    if (!host) throw new Error('EMAIL_PROVIDER=nodemailer needs EMAIL_SMTP_HOST');
    if (!env('EMAIL_SMTP_USER') || !env('EMAIL_SMTP_PASS')) {
      throw new Error('EMAIL_PROVIDER=nodemailer needs EMAIL_SMTP_USER and EMAIL_SMTP_PASS');
    }
    const port = env.int('EMAIL_SMTP_PORT', 587) as number;
    const secure = env.bool('EMAIL_SMTP_SECURE', port === 465) as boolean;
    return {
      provider: 'nodemailer',
      providerOptions: {
        host,
        port,
        secure,
        // Without implicit TLS, insist on STARTTLS: credentials and links never go out in clear text
        requireTLS: !secure,
        tls: { rejectUnauthorized: true },
        auth: { user: env('EMAIL_SMTP_USER'), pass: env('EMAIL_SMTP_PASS') },
      },
      settings,
    };
  }

  if (provider === 'resend') {
    const key = env('RESEND_API_KEY');
    if (!key) throw new Error('EMAIL_PROVIDER=resend needs RESEND_API_KEY');
    return {
      provider: 'nodemailer',
      providerOptions: { host: 'smtp.resend.com', port: 465, secure: true, auth: { user: 'resend', pass: key } },
      settings,
    };
  }

  if (provider === 'file' && !production) {
    return {
      provider: FILE_PROVIDER,
      providerOptions: { dir: env('EMAIL_FILE_DIR', path.join(process.cwd(), '.tmp', 'emails')) },
      settings,
    };
  }

  throw new Error(
    `EMAIL_PROVIDER must be "strapi-cloud", "nodemailer" or "resend" in production (got "${provider || 'unset'}")`
  );
}
