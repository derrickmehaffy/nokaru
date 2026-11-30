/**
 * The one layout every Nokaru email uses, as an HTML document and a plain-text twin.
 *
 * A template is described as content (`EmailContent`): a preheader, a heading, paragraphs, and at most
 * one action (a button with its link written out underneath) or one code. `emailHtml` and `emailText`
 * turn it into the `html` and `text` defaults the email plugin registers. The `{{ placeholders }}` in
 * the content stay as they are: the email plugin fills them when it sends, escaping them in the HTML
 * and keeping a link only when it is `https:` or `mailto:`.
 *
 * The rules this layout keeps, and the tests check:
 *  - tables and inline CSS, at most 600 px wide, for Gmail, Outlook and Apple Mail;
 *  - light by default, dark through `color-scheme` and a `prefers-color-scheme` block;
 *  - real text only: no images, no remote resources, no tracking. The wordmark is text;
 *  - `lang`, a heading, and a button that is also written out as a plain link;
 *  - the heading is fixed text: it never holds a placeholder, so no value a user sets can sit there.
 *
 * Authored text is HTML-escaped here (`&`, `<`, `>`), so copy can use any character. It is not a place
 * for markup.
 *
 * When an administrator edits a template in the admin and saves it, the email plugin cleans the HTML:
 * the `<head>` and its `<style>` go (so an edited copy is light only), and so do `role`, `aria-*` and a
 * few properties (`line-height`, `overflow`, `mso-*`). The colours, the widths, the button and the text
 * all survive, so an edited copy still reads well.
 */

/** Brand colours, from the site's tokens (site/src/styles/global.css). */
export const COLOURS = {
  light: {
    bg: '#f3f5f1',
    card: '#ffffff',
    inset: '#ebefea',
    border: '#cfd6d0',
    text: '#131816',
    muted: '#4f5954',
    accent: '#0a7563',
    onAccent: '#ffffff',
  },
  dark: {
    bg: '#0a0e0d',
    card: '#131917',
    inset: '#22302a',
    border: '#2c3833',
    text: '#edf2ef',
    muted: '#9daba4',
    accent: '#4ce0be',
    onAccent: '#03201a',
  },
} as const;

const SITE = 'https://nokaru.app';
const FONT = "Inter,-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif";
const HEAD_FONT = "'Space Grotesk',Inter,-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif";
const MONO = "ui-monospace,SFMono-Regular,Menlo,Consolas,'Liberation Mono',monospace";

export interface EmailContent {
  /** The line inbox lists show after the subject. Plain text, may hold placeholders. */
  preheader: string;
  /** Fixed text: never a placeholder. */
  heading: string;
  /** Paragraphs before the action or the code, the greeting first. */
  intro: string[];
  /**
   * A button and, under it, the same link written out. `url` is a placeholder such as `{{ url }}`.
   * `fallback` is the line before the written-out link.
   */
  action?: { label: string; url: string; fallback?: string };
  /** A one-time code, shown large. A placeholder such as `{{ otp }}`. */
  code?: string;
  /** Paragraphs after the action or the code: how long it lasts, what to do if it wasn't you. */
  outro?: string[];
  /** The small print: why the reader got this email. */
  footer: string[];
  /** `account`: sign-up and access; `code`: a one-time code; `notice`: a security notice, never a link. */
  kind: 'account' | 'code' | 'notice';
}

/** The line above a written-out link, unless an email has its own. */
export const FALLBACK = 'Button not working? Paste this link into your browser:';

const escapeText = (value: string) =>
  value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

const escapeAttr = (value: string) => escapeText(value).replace(/"/g, '&quot;');


const paragraph = (text: string, last = false) => {
  const { light } = COLOURS;
  return `<p class="nk-text" style="margin:${last ? '0' : '0 0 16px'};font-family:${FONT};font-size:16px;line-height:24px;color:${light.text};">${escapeText(text)}</p>`;
};

const button = ({ label, url, fallback = FALLBACK }: { label: string; url: string; fallback?: string }) => {
  const { light } = COLOURS;
  return [
    '<table role="presentation" cellpadding="0" cellspacing="0" border="0" style="margin:8px 0 24px;">',
    '<tr>',
    `<td class="nk-btn" align="center" bgcolor="${light.accent}" style="border-radius:8px;background-color:${light.accent};">`,
    `<a class="nk-btn-link" href="${url}" target="_blank" style="display:inline-block;padding:14px 28px;border:1px solid ${light.accent};border-radius:8px;font-family:${FONT};font-size:16px;font-weight:600;line-height:20px;color:${light.onAccent};text-decoration:none;">${escapeText(label)}</a>`,
    '</td>',
    '</tr>',
    '</table>',
    `<p class="nk-muted" style="margin:0 0 8px;font-family:${FONT};font-size:14px;line-height:20px;color:${light.muted};">${escapeText(fallback)}</p>`,
    `<p style="margin:0 0 24px;font-family:${FONT};font-size:14px;line-height:20px;word-break:break-all;"><a class="nk-link" href="${url}" target="_blank" style="color:${light.accent};text-decoration:underline;">${url}</a></p>`,
  ].join('\n');
};

const codeBlock = (code: string) => {
  const { light } = COLOURS;
  return [
    '<table role="presentation" cellpadding="0" cellspacing="0" border="0" style="margin:8px 0 24px;">',
    '<tr>',
    `<td class="nk-code" bgcolor="${light.inset}" style="padding:16px 24px;border-radius:8px;background-color:${light.inset};">`,
    `<span class="nk-text" style="font-family:${MONO};font-size:32px;font-weight:700;line-height:40px;letter-spacing:6px;color:${light.text};">${code}</span>`,
    '</td>',
    '</tr>',
    '</table>',
  ].join('\n');
};

const DARK_CSS = (() => {
  const { dark } = COLOURS;
  const rules = [
    `.nk-bg{background-color:${dark.bg} !important;}`,
    `.nk-card{background-color:${dark.card} !important;border-color:${dark.border} !important;}`,
    `.nk-text{color:${dark.text} !important;}`,
    `.nk-muted{color:${dark.muted} !important;}`,
    `.nk-accent{color:${dark.accent} !important;}`,
    `.nk-link{color:${dark.accent} !important;}`,
    `.nk-btn{background-color:${dark.accent} !important;}`,
    `.nk-btn-link{color:${dark.onAccent} !important;border-color:${dark.accent} !important;}`,
    `.nk-code{background-color:${dark.inset} !important;}`,
    `.nk-rule{border-color:${dark.border} !important;}`,
  ];
  return [
    `@media (prefers-color-scheme: dark){${rules.join('')}}`,
    // Outlook.com and the Outlook apps mark their dark mode with these attributes instead.
    rules.map((rule) => `[data-ogsc] ${rule}`).join(''),
  ].join('\n');
})();

const STYLE = [
  ':root{color-scheme:light dark;supported-color-schemes:light dark;}',
  'body{margin:0;padding:0;width:100%;-webkit-text-size-adjust:100%;-ms-text-size-adjust:100%;}',
  'table{border-collapse:collapse;}',
  'a{text-decoration:underline;}',
  '@media (max-width:620px){.nk-pad{padding:28px 20px !important;}.nk-outer{padding:12px 8px !important;}}',
  DARK_CSS,
].join('\n');

/** The HTML document for `content`. */
export const emailHtml = (content: EmailContent): string => {
  const { light } = COLOURS;
  const middle = [
    ...content.intro.map((text) => paragraph(text)),
    content.action ? button(content.action) : '',
    content.code ? codeBlock(content.code) : '',
    ...(content.outro ?? []).map((text, i, all) => paragraph(text, i === all.length - 1)),
  ].filter(Boolean);
  const footer = content.footer;

  return [
    '<!DOCTYPE html>',
    '<html lang="en" dir="ltr">',
    '<head>',
    '<meta charset="utf-8">',
    '<meta name="viewport" content="width=device-width, initial-scale=1">',
    '<meta name="color-scheme" content="light dark">',
    '<meta name="supported-color-schemes" content="light dark">',
    '<meta name="x-apple-disable-message-reformatting">',
    `<title>${escapeText(content.heading)}</title>`,
    `<style>\n${STYLE}\n</style>`,
    '</head>',
    `<body class="nk-bg" style="margin:0;padding:0;background-color:${light.bg};">`,
    // The preheader: the line inbox lists show. Hidden in the email itself.
    `<div style="display:none;max-height:0;overflow:hidden;mso-hide:all;font-size:1px;line-height:1px;color:${light.bg};">${escapeText(content.preheader)}</div>`,
    // One article per email, named by its heading: how screen readers in webmail tell it from the page around it.
    `<div role="article" aria-roledescription="email" aria-label="${escapeAttr(content.heading)}" lang="en" dir="ltr">`,
    `<table role="presentation" class="nk-bg" width="100%" cellpadding="0" cellspacing="0" border="0" bgcolor="${light.bg}" lang="en" dir="ltr" style="width:100%;background-color:${light.bg};">`,
    '<tr>',
    '<td class="nk-outer" align="center" style="padding:32px 16px;">',
    '<table role="presentation" width="600" cellpadding="0" cellspacing="0" border="0" style="width:100%;max-width:600px;">',
    // The wordmark: text, so it needs no image and reads in every client.
    '<tr>',
    `<td style="padding:0 4px 20px;font-family:${HEAD_FONT};font-size:22px;font-weight:700;line-height:28px;letter-spacing:-0.5px;">`,
    `<a href="${SITE}" target="_blank" class="nk-text" style="color:${light.text};text-decoration:none;">Nokaru</a><span class="nk-accent" style="color:${light.accent};">.</span>`,
    '</td>',
    '</tr>',
    '<tr>',
    `<td class="nk-card nk-pad" bgcolor="${light.card}" style="padding:36px 40px;background-color:${light.card};border:1px solid ${light.border};border-radius:14px;">`,
    `<h1 class="nk-text" style="margin:0 0 20px;font-family:${HEAD_FONT};font-size:26px;font-weight:700;line-height:32px;letter-spacing:-0.3px;color:${light.text};">${escapeText(content.heading)}</h1>`,
    ...middle,
    '</td>',
    '</tr>',
    '<tr>',
    '<td style="padding:24px 4px 0;">',
    ...footer.map(
      (text) =>
        `<p class="nk-muted" style="margin:0 0 8px;font-family:${FONT};font-size:13px;line-height:20px;color:${light.muted};">${escapeText(text)}</p>`
    ),
    `<p class="nk-muted" style="margin:0;font-family:${FONT};font-size:13px;line-height:20px;color:${light.muted};">Nokaru · <a class="nk-link" href="${SITE}" target="_blank" style="color:${light.accent};">nokaru.app</a> · <a class="nk-link" href="${SITE}/privacy" target="_blank" style="color:${light.accent};">Privacy</a></p>`,
    '</td>',
    '</tr>',
    '</table>',
    '</td>',
    '</tr>',
    '</table>',
    '</div>',
    '</body>',
    '</html>',
  ].join('\n');
};

/** The plain-text twin of `emailHtml(content)`: the same words, in the same order. */
export const emailText = (content: EmailContent): string => {
  const blocks = [
    content.heading,
    ...content.intro,
    content.action ? `${content.action.label}:\n${content.action.url}` : '',
    content.code ?? '',
    ...(content.outro ?? []),
  ].filter(Boolean);
  const footer = [...content.footer, `Nokaru · ${SITE} · ${SITE}/privacy`];
  return `${blocks.join('\n\n')}\n\n-- \n${footer.join('\n\n')}\n`;
};
