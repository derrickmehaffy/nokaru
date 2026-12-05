'use strict';

/**
 * A Strapi email provider for development and tests. Each email becomes one JSON file in `dir`
 * (default `<cwd>/.tmp/emails`), named so that a directory listing sorts oldest first. Nothing is
 * sent anywhere. Never configure it in production: links in these files sign people in.
 *
 * Each file is written atomically: to a temporary name that doesn't end in `.json`, then renamed,
 * so a reader listing `*.json` never sees a half-written email.
 */
const fs = require('node:fs');
const path = require('node:path');
const { randomBytes } = require('node:crypto');

let sequence = 0;

module.exports = {
  init(providerOptions = {}, settings = {}) {
    if (process.env.NODE_ENV === 'production') {
      throw new Error(
        '@nokaru/provider-email-file writes sign-in links to disk and refuses to run in production. ' +
          'Set EMAIL_PROVIDER to a real provider.'
      );
    }
    const dir = path.resolve(providerOptions.dir || path.join(process.cwd(), '.tmp', 'emails'));

    return {
      async send(options) {
        fs.mkdirSync(dir, { recursive: true });
        sequence += 1;
        const stamp = `${Date.now()}-${process.pid}-${String(sequence).padStart(6, '0')}`;
        const file = path.join(dir, `${stamp}-${randomBytes(3).toString('hex')}.json`);
        const email = {
          to: options.to,
          from: options.from || settings.defaultFrom || null,
          replyTo: options.replyTo || settings.defaultReplyTo || null,
          subject: options.subject || '',
          text: options.text || '',
          html: options.html || '',
          sentAt: new Date().toISOString(),
        };
        const partial = `${file}.${randomBytes(3).toString('hex')}.partial`;
        fs.writeFileSync(partial, JSON.stringify(email, null, 2));
        fs.renameSync(partial, file);
      },
    };
  },
};
