/**
 * The Nokaru email templates (src/emails/templates.ts): every one renders with all its variables through the email
 * plugin's own renderer, escapes them, keeps to the layout's rules, and has a plain-text twin.
 * No Strapi boot and no email is sent: the renderer and the cleaner are called directly.
 */
import path from 'node:path';

import { NOKARU_EMAILS as EMAILS, nokaruEmailTemplates } from '../../src/emails/templates';
import { COLOURS, emailHtml, emailText } from '../../src/emails/layout';

// The email plugin's renderer and cleaner, the same functions `sendTemplate` and a save in the admin use.
const pluginServices = path.join(path.dirname(require.resolve('@strapi/email/strapi-server')), 'services');
// eslint-disable-next-line @typescript-eslint/no-require-imports -- the plugin's exports map doesn't list its services
const { render } = require(path.join(pluginServices, 'render.js')) as {
  render: (source: string, variables: string[], data: unknown, mode: 'html' | 'text') => string;
};
// eslint-disable-next-line @typescript-eslint/no-require-imports -- as above
const { cleanTemplateHtml, findMisplacedSecrets } = require(path.join(pluginServices, 'sanitize.js')) as {
  cleanTemplateHtml: (html: string, urls?: string[]) => string;
  findMisplacedSecrets: (html: string, secrets: string[]) => string[];
};

const HOSTILE = `<img src=x onerror=alert(1)>"'&`;
const LINK = 'https://api.nokaru.app/api/auth/verify?token=abc&callbackURL=nokaru%3A%2F%2F';

const declared = (e: (typeof EMAILS)[number]) =>
  e.variables.map((v) => (typeof v === 'string' ? { name: v } : v));
const names = (e: (typeof EMAILS)[number]) => declared(e).map((v) => v.name);
const secrets = (e: (typeof EMAILS)[number]) => declared(e).filter((v) => v.secret).map((v) => v.name);
const urls = (e: (typeof EMAILS)[number]) => declared(e).filter((v) => v.secret || v.url).map((v) => v.name);

/** Sample data: a link for each URL variable, a hostile string with a marker for every other one. */
const sample = (e: (typeof EMAILS)[number]) => {
  type Tree = { [key: string]: string | Tree };
  const data: Tree = {};
  for (const { name, url, secret } of declared(e)) {
    const value = url ? `${LINK}&v=${name}` : secret ? `SECRET-${name}` : `${HOSTILE}[${name}]`;
    const parts = name.split('.');
    let target = data;
    parts.slice(0, -1).forEach((p) => (target = (target[p] ??= {}) as Tree));
    target[parts[parts.length - 1]] = value;
  }
  return data;
};

const visibleText = (html: string) =>
  html
    .replace(/<head>[\s\S]*<\/head>/, '')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/\s+/g, ' ');

it('has one definition per name, under nokaru.<name>', () => {
  expect(new Set(EMAILS.map((e) => e.name)).size).toBe(EMAILS.length);
  const registered = nokaruEmailTemplates();
  expect(registered.map((t) => t.key)).toEqual(EMAILS.map((e) => `nokaru.${e.name}`));
  for (const t of registered) {
    expect(t.defaults.html).toMatch(/^<!DOCTYPE html>/);
    expect(t.defaults.text.length).toBeGreaterThan(50);
  }
});

it('says how long a link or a code lasts, in minutes', () => {
  for (const e of EMAILS) {
    const lasts = e.content.action?.url === '{{ url }}' || e.content.code;
    expect(names(e).includes('expiresIn')).toBe(Boolean(lasts));
    if (lasts) expect(emailText(e.content)).toMatch(/\{\{ expiresIn \}\} minutes/);
  }
});

describe.each(EMAILS.map((e) => [e.name, e] as const))('%s', (_name, e) => {
  const html = emailHtml(e.content);
  const text = emailText(e.content);
  const data = sample(e);
  const sentHtml = render(html, names(e), data, 'html');
  const sentText = render(text, names(e), data, 'text');
  const sentSubject = render(e.subject, names(e), data, 'text');

  it('uses every declared variable, in the HTML and in the text, and no undeclared one', () => {
    const used = (source: string) =>
      new Set([...source.matchAll(/\{\{\s*([\w.]+)\s*\}\}/g)].map((m) => m[1]));
    const all = new Set([...used(html), ...used(text), ...used(e.subject)]);
    // email-code's `type` (sign-in, change-email, ...) is passed by the plugin for an administrator's
    // own wording; the default text fits every type, so it doesn't print it.
    const optional = e.name === 'email-code' ? ['type'] : [];
    expect([...all].sort()).toEqual(names(e).filter((n) => !optional.includes(n)).sort());
    for (const name of names(e).filter((n) => !optional.includes(n))) {
      expect(used(html).has(name) || used(e.subject).has(name)).toBe(true);
      expect(used(text).has(name) || used(e.subject).has(name)).toBe(true);
    }
  });

  it('fills every placeholder when sent', () => {
    for (const out of [sentHtml, sentText, sentSubject]) expect(out).not.toMatch(/\{\{\s*[\w.]+\s*\}\}/);
  });

  it('escapes values in the HTML', () => {
    expect(sentHtml).not.toContain('<img');
    expect(sentHtml).not.toMatch(/<[^>]*onerror/i);
    for (const { name, url, secret } of declared(e)) {
      if (url || secret || !sentHtml.includes(`[${name}]`)) continue;
      expect(sentHtml).toContain(`&lt;img src=x onerror=alert(1)&gt;&quot;&#39;&amp;[${name}]`);
    }
  });

  it('keeps a secret only in text or at the start of a link', () => {
    expect(findMisplacedSecrets(html, secrets(e))).toEqual([]);
  });

  it('is a document with lang, color-scheme, a dark block and the 600 px width', () => {
    expect(html).toMatch(/^<!DOCTYPE html>\n<html lang="en" dir="ltr">/);
    expect(html).toContain('<meta name="color-scheme" content="light dark">');
    expect(html).toContain('@media (prefers-color-scheme: dark)');
    expect(html).toContain(COLOURS.dark.bg);
    expect(html).toContain('max-width:600px');
    expect(html).toMatch(/<table role="presentation"/);
  });

  it('has no images, no remote resources and no script', () => {
    expect(html).not.toMatch(/<img|<svg|<script|<link|<iframe|url\(|@import|<form/i);
    const hrefs = [...html.matchAll(/href="([^"]*)"/g)].map((m) => m[1]);
    for (const href of hrefs) expect(href).toMatch(/^(https:\/\/nokaru\.app(\/|$)|\{\{ (url|appUrl) \}\}$)/);
    expect([...html.matchAll(/\bsrc=/g)]).toHaveLength(0);
  });

  it('has one fixed heading, with no placeholder', () => {
    expect(html.match(/<h1[\s>]/g)).toHaveLength(1);
    expect(e.content.heading).not.toContain('{{');
    expect(html.match(/<title>([^<]*)<\/title>/)?.[1]).toBe(e.content.heading);
  });

  it('has a preheader', () => {
    expect(e.content.preheader.length).toBeGreaterThan(10);
    expect(html).toMatch(/<div style="display:none;[^"]*">[^<]+<\/div>/);
  });

  it('greets by name only once the address is verified (welcome, approved), never in a code or a notice', () => {
    const named = ['welcome', 'approved'];
    expect(names(e).includes('user.name')).toBe(named.includes(e.name));
    if (e.content.kind !== 'account') expect(e.content.intro[0]).toBe('Hi,');
    // Can reach an address nobody has verified: no name, which the sign-up's author typed
    if (['verify-email', 'reset-password', 'change-email-confirm'].includes(e.name)) expect(e.content.intro[0]).toBe('Hi there,');
  });

  it('puts no code in the subject (lock screens show it)', () => {
    for (const { name, secret } of declared(e)) if (secret) expect(e.subject).not.toContain(`{{ ${name} }}`);
    expect(e.subject).not.toMatch(/\{\{\s*otp\s*\}\}/);
  });

  it('escapes the authored copy too: every fixed line appears in the HTML with &, < and > escaped', () => {
    const c = e.content;
    const fixed = [c.heading, c.preheader, ...c.intro, ...(c.outro ?? []), ...c.footer, c.action?.label, c.action?.fallback]
      .filter((t): t is string => typeof t === 'string');
    const esc = (t: string) => t.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
    for (const line of fixed) expect(html).toContain(esc(line));
  });

  if (e.content.kind === 'notice') {
    it('a notice has no link but the site footer, and no secret', () => {
      expect(e.content.action).toBeUndefined();
      expect(urls(e)).toEqual([]);
      const hrefs = [...html.matchAll(/href="([^"]*)"/g)].map((m) => m[1]);
      for (const href of hrefs) expect(href).toMatch(/^https:\/\/nokaru\.app(\/privacy)?$/);
    });
  }

  it('never tells the reader to reply', () => {
    expect(text.toLowerCase()).not.toMatch(/reply to this/);
  });

  it('has a plain-text twin with the same words', () => {
    expect(text).not.toMatch(/<[a-z!/]/i);
    for (const block of [e.content.heading, ...e.content.intro, ...(e.content.outro ?? []), ...e.content.footer]) {
      expect(text).toContain(block);
      expect(visibleText(html)).toContain(block.replace(/\s+/g, ' '));
    }
    if (e.content.action) {
      expect(text).toContain(`${e.content.action.label}:\n${e.content.action.url}`);
      const urlVar = e.content.action.url.replace(/[{} ]/g, '');
      expect(sentText).toContain(`${LINK}&v=${urlVar}`);
    }
    if (e.content.code) expect(sentText).toContain('SECRET-otp');
    expect(sentText).toContain('https://nokaru.app');
  });

  if (e.content.action) {
    it('has a button and the same link written out', () => {
      const link = e.content.action!.url;
      const anchors = [...sentHtml.matchAll(/<a [^>]*href="([^"]*)"[^>]*>([^<]*)<\/a>/g)];
      const toAction = anchors.filter(([, href]) => href === render(link, names(e), data, 'html'));
      expect(toAction).toHaveLength(2);
      expect(toAction[0][2]).toBe(e.content.action!.label);
      expect(toAction[1][2]).toBe(toAction[1][1]);
    });
  }

  it('drops a link that is not https or mailto', () => {
    if (!urls(e).includes('url')) return;
    const bad = render(html, names(e), { ...data, url: 'javascript:alert(1)' }, 'html');
    expect(bad).not.toContain('href="javascript:');
  });

  it('still reads after an admin save cleans it: text, button and colours survive, only the head goes', () => {
    const cleaned = cleanTemplateHtml(html, urls(e));
    expect(cleaned).not.toContain('<style');
    expect(cleaned).toContain(e.content.heading);
    for (const block of e.content.intro) expect(visibleText(cleaned)).toContain(block);
    if (e.content.action) expect(cleaned).toContain(`href="${e.content.action.url}"`);
    expect(cleaned).toContain(`background-color:${COLOURS.light.card}`);
    expect(cleaned).toContain('lang="en"');
  });
});

describe('colours', () => {
  // WCAG relative luminance and contrast.
  const lum = (hex: string) => {
    const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255);
    const f = (c: number) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
    return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b);
  };
  const contrast = (a: string, b: string) => {
    const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p);
    return (x + 0.05) / (y + 0.05);
  };

  it.each(['light', 'dark'] as const)('%s: text, muted text, links and the button meet WCAG AA (4.5:1)', (scheme) => {
    const c = COLOURS[scheme];
    for (const [fg, bg] of [
      [c.text, c.card],
      [c.text, c.bg],
      [c.text, c.inset],
      [c.muted, c.card],
      [c.muted, c.bg],
      [c.accent, c.card],
      [c.accent, c.bg],
      [c.onAccent, c.accent],
    ]) {
      expect(contrast(fg, bg)).toBeGreaterThanOrEqual(4.5);
    }
  });
});

it('escapes authored copy that looks like markup: it is shown as text, never parsed', () => {
  const hostile = '<b onclick=x>Bold</b> & <script>alert(1)</script>';
  const html = emailHtml({ preheader: hostile, heading: hostile, intro: [hostile], footer: [hostile], kind: 'notice' });
  expect(html).not.toMatch(/<b onclick|<script/i);
  expect(html).toContain('&lt;b onclick=x&gt;Bold&lt;/b&gt; &amp; &lt;script&gt;alert(1)&lt;/script&gt;');
});
