import fs from 'node:fs';
import path from 'node:path';

import { APP_DIR } from './env';

/** Where the dev email provider writes in tests (see config/plugins.ts, EMAIL_FILE_DIR). */
export const MAILBOX_DIR = path.join(APP_DIR, '.tmp', 'emails');

export interface Email {
  subject: string;
  text: string;
  html: string;
  links: string[];
}

const LINK = /https?:\/\/[^\s"'<>]+/g;

const read = (to: string): Array<Email & { file: string }> => {
  if (!fs.existsSync(MAILBOX_DIR)) return [];
  return fs
    .readdirSync(MAILBOX_DIR)
    .filter((name) => name.endsWith('.json'))
    .sort()
    .map((name) => {
      const raw = JSON.parse(fs.readFileSync(path.join(MAILBOX_DIR, name), 'utf8'));
      return { ...raw, file: name };
    })
    .filter((email) => String(email.to).toLowerCase() === to.toLowerCase())
    .map((email) => ({
      file: email.file,
      subject: email.subject,
      text: email.text,
      html: email.html,
      links: [...new Set<string>(String(email.text).match(LINK) ?? [])].map((link) =>
        link.replace(/&amp;/g, '&')
      ),
    }));
};

/** How many emails `to` has received so far. */
export const emailCount = (to: string): number => read(to).length;

/**
 * The newest email sent to `to`. Waits up to `timeoutMs` for one, and with `after` for one newer
 * than the first `after` emails (some are sent after the HTTP response).
 */
export async function latestEmail(
  to: string,
  { after = 0, timeoutMs = 5_000 }: { after?: number; timeoutMs?: number } = {}
): Promise<Email> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const emails = read(to);
    if (emails.length > after) {
      const { file: _file, ...email } = emails[emails.length - 1];
      return email;
    }
    if (Date.now() > deadline) throw new Error(`No email for ${to} within ${timeoutMs} ms`);
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
}
