import { randomBytes } from 'node:crypto';

import { READ_OFFER, WRITE_OFFER, areaField, type ConsentArea } from './consent-areas';
import type { CopyKey } from './copy';

/** The page's translator: a copy key (and its placeholders) to text. */
export type T = (key: CopyKey, vars?: Record<string, string>) => string;

const escape = (value: string) =>
  value.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c] as string);

export type Hidden = Record<string, string | undefined>;

const hiddenFields = (fields: Hidden) =>
  Object.entries(fields)
    .filter(([, v]) => v !== undefined)
    .map(([k, v]) => `<input type="hidden" name="${escape(k)}" value="${escape(v as string)}">`)
    .join('');

const STYLE = `
:root{color-scheme:dark}*{box-sizing:border-box}body{margin:0;min-height:100vh;display:flex;align-items:center;justify-content:center;
background:#0f1115;color:#e7e9ee;font:16px/1.5 system-ui,-apple-system,Segoe UI,Roboto,sans-serif}
main{width:min(440px,92vw);background:#181b22;border:1px solid #262a33;border-radius:16px;padding:28px}
h1{font-size:20px;margin:0 0 12px}p{margin:0 0 12px;color:#b9bec9}ul{margin:0 0 16px;padding-left:20px;color:#b9bec9}
label{display:block;margin:0 0 12px}input[type=email],input[type=password],input[type=text]{width:100%;margin-top:4px;padding:10px 12px;border-radius:10px;
border:1px solid #333845;background:#0f1115;color:#e7e9ee;font:inherit}.check{display:flex;gap:10px;align-items:flex-start}
.warn{background:#3a2a12;border:1px solid #6b4a17;color:#f3d29b;border-radius:10px;padding:10px 12px}
.error{background:#3a1717;border:1px solid #6b2626;color:#f3b0b0;border-radius:10px;padding:10px 12px}
.row{display:flex;gap:10px;margin-top:16px}button{flex:1;padding:11px;border-radius:10px;border:0;font:inherit;font-weight:600;cursor:pointer}
.primary{background:#7cc4a4;color:#0f1115}.secondary{background:#262a33;color:#e7e9ee}strong{color:#e7e9ee}a{color:#7cc4a4}
fieldset{border:1px solid #262a33;border-radius:10px;margin:0 0 10px;padding:8px 12px}details{margin-top:14px}summary{cursor:pointer;color:#b9bec9}`;

export interface Page {
  status: number;
  html: string;
  headers: Record<string, string>;
}

/** A self-contained page: no scripts, a nonce for its one style block, never framed, never cached. */
function page(status: number, title: string, body: string, formTargets: string[] = []): Page {
  const nonce = randomBytes(16).toString('base64');
  // form-action also governs the redirect that follows a form post (to the client's redirect URI)
  const formAction = ["'self'", ...formTargets].join(' ');
  return {
    status,
    html: `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="referrer" content="same-origin"><title>${escape(title)}</title><style nonce="${nonce}">${STYLE}</style></head><body><main>${body}</main></body></html>`,
    headers: {
      'Content-Security-Policy': `default-src 'none'; style-src 'nonce-${nonce}'; form-action ${formAction}; frame-ancestors 'none'; base-uri 'none'`,
      'X-Frame-Options': 'DENY',
      'Cache-Control': 'no-store',
      // same-origin, not no-referrer: under no-referrer a browser sends `Origin: null` with the
      // page's own form POSTs (Fetch spec), which hostOriginGuard refuses (it never accepts null).
      // same-origin still sends no referrer to any other origin (claude.ai, the client's redirect)
      'Referrer-Policy': 'same-origin',
      'X-Content-Type-Options': 'nosniff',
    },
  };
}

export const errorPage = (t: T, status: number, message: CopyKey) =>
  page(status, t('error.title'), `<h1>${escape(t('error.title'))}</h1><p class="error">${escape(t(message))}</p><p>${escape(t('error.close'))}</p>`);

export const signInPage = (t: T, action: string, fields: Hidden, resourceName: string, error?: CopyKey) => {
  const r = { resource: resourceName };
  return page(
    error ? 400 : 200,
    t('signIn.title', r),
    `<h1>${escape(t('signIn.title', r))}</h1>
<p>${escape(t('signIn.lead', r))}</p>
${error ? `<p class="error">${escape(t(error, r))}</p>` : ''}
<form method="post" action="${escape(action)}">${hiddenFields(fields)}
<label>${escape(t('signIn.email'))}<input type="email" name="email" autocomplete="username" required maxlength="254"></label>
<label>${escape(t('signIn.password'))}<input type="password" name="password" autocomplete="current-password" required maxlength="128"></label>
<div class="row"><button class="primary" type="submit">${escape(t('signIn.submit'))}</button></div></form>`
  );
};

/**
 * The second step of a two-step sign-in. The authenticator code by default; `backup` asks for a
 * backup code instead (a link to the same page). The challenge cookie the password step set goes
 * back with the form.
 */
export const twoFactorPage = (t: T, action: string, fields: Hidden, kind: 'totp' | 'backup', switchHref: string, error?: boolean) => {
  const input =
    kind === 'totp'
      ? `<label>${escape(t('twoFactor.code'))}<input type="text" name="code" inputmode="numeric" autocomplete="one-time-code" pattern="[0-9]{6}" maxlength="6" required></label>`
      : `<label>${escape(t('twoFactor.backupCode'))}<input type="text" name="code" autocomplete="off" maxlength="64" required></label>`;
  return page(
    error ? 400 : 200,
    t('twoFactor.title'),
    `<h1>${escape(t('twoFactor.title'))}</h1>
<p>${escape(t(kind === 'totp' ? 'twoFactor.lead' : 'twoFactor.backupLead'))}</p>
${error ? `<p class="error">${escape(t('twoFactor.bad'))}</p>` : ''}
<form method="post" action="${escape(action)}">${hiddenFields({ ...fields, method: kind })}
${input}
<div class="row"><button class="primary" type="submit">${escape(t('twoFactor.submit'))}</button></div></form>
${kind === 'totp' ? `<p><a href="${escape(switchHref)}">${escape(t('twoFactor.useBackup'))}</a></p>` : ''}`
  );
};

export const pendingPage = (t: T, resourceName: string) => {
  const r = { resource: resourceName };
  return page(403, t('pending.title', r), `<h1>${escape(t('pending.title', r))}</h1><p>${escape(t('pending.body', r))}</p>`);
};

export interface ConsentView {
  action: string;
  fields: Hidden;
  resourceName: string;
  clientHost: string;
  clientName: string | null;
  verified: boolean;
  redirectHost: string;
  loopbackOnly: boolean;
  redirectOrigin: string;
  /** A link to the consumer health privacy policy, when the app has one. */
  privacyPolicyUrl?: string;
  /** The app's areas (M7a): with any, the screen offers a level per area; none keeps the old screen. */
  areas?: ConsentArea[];
  /** The client asked for the write scope (M7b): `write` levels and the "Read & write all" preset are offered. */
  writeOffered?: boolean;
  /** The gym connector's screen (mcp-live-gym.md §7): its own wording, and its one area, none by default. */
  connector?: 'main' | 'gym';
  /** A plain consent (mcp-one-connector.md §2): no choices; what Claude starts with, and where it's changed. */
  plain?: boolean;
}

/**
 * The plain consent (mcp-one-connector.md §2): no choices. It says what Claude starts able to see
 * (read on the everyday areas, no changes), that Health Connect numbers stay off, and that the app's
 * Settings › Claude access changes it. Allow and Don't allow have the same size.
 */
const plainConsentPage = (t: T, v: ConsentView, vars: Record<string, string>, policy: string) =>
  page(
    200,
    t('consent.plain.title', vars),
    `<h1>${escape(t('consent.plain.title', vars))}</h1>
${v.clientName ? `<p>${escape(t(v.verified ? 'consent.calledItself' : 'consent.unverified', vars))}</p>` : ''}
<p>${escape(t('consent.plain.settings', vars))}</p>
<p>${escape(t('consent.plain.starts', vars))}</p>
<p>${escape(t('consent.plain.healthConnect', vars))}</p>
<p>${escape(t('consent.redirect', vars))}</p>
${v.loopbackOnly ? `<p class="warn">${escape(t('consent.loopbackWarning', vars))}</p>` : ''}
<p>${escape(t('consent.destination', vars))}</p>
<p>${escape(t('consent.noSale', vars))}</p>
<p>${escape(t('consent.withdraw', vars))}</p>
<form method="post" action="${escape(v.action)}">${hiddenFields(v.fields)}
<div class="row"><button class="secondary" type="submit" name="decision" value="deny">${escape(t('consent.deny', vars))}</button>
<button class="primary" type="submit" name="decision" value="allow">${escape(t('consent.allow', vars))}</button></div></form>
<p>${policy.replace(/^ · /, '')}</p>`,
    [v.redirectOrigin]
  );

/**
 * The gym connector's consent (mcp-live-gym.md §7): it names the connector, says what it can and
 * can't do, and offers its one area. Two explicit buttons (log sets: `write`, only with the write
 * scope; see only: `read`) and Don't allow; in Advanced the level starts at none.
 */
const gymForm = (t: T, v: ConsentView, vars: Record<string, string>) => {
  const write = v.writeOffered === true;
  const levels = (write ? WRITE_OFFER : READ_OFFER).map(
    (l) => `<label class="check"><input type="radio" name="area_gym" value="${l}"${l === 'none' ? ' checked' : ''}><span>${escape(t(`consent.level.${l}` as CopyKey))}</span></label>`
  );
  return `<div class="row"><button class="secondary" type="submit" name="decision" value="deny">${escape(t('consent.deny', vars))}</button>
<button class="primary" type="submit" name="decision" value="allow">${escape(t('consent.gym.allowRead', vars))}</button>${
    write ? `\n<button class="primary" type="submit" name="decision" value="allow_all">${escape(t('consent.gym.allowWrite', vars))}</button>` : ''
  }</div>
<details><summary>${escape(t('consent.advanced', vars))}</summary>
<fieldset><legend><strong>${escape((v.areas ?? [])[0]?.label ?? '')}</strong></legend>${levels.join('')}</fieldset>
<div class="row"><button class="primary" type="submit" name="decision" value="allow_custom">${escape(t('consent.allowChoices', vars))}</button></div>
</details>`;
};

/** The gym connector's consent screen (mcp-live-gym.md §7). */
const gymConsentPage = (t: T, v: ConsentView, vars: Record<string, string>, policy: string) =>
  page(
    200,
    t('consent.gym.title', vars),
    `<h1>${escape(t('consent.gym.title', vars))}</h1>
<p><strong>${escape(t('consent.gym.name', vars))}</strong></p>
${v.clientName ? `<p>${escape(t(v.verified ? 'consent.calledItself' : 'consent.unverified', vars))}</p>` : ''}
<p>${escape(t('consent.gym.can', vars))}</p>
<p>${escape(t('consent.gym.cannot', vars))}</p>
<p>${escape(t('consent.redirect', vars))}</p>
${v.loopbackOnly ? `<p class="warn">${escape(t('consent.loopbackWarning', vars))}</p>` : ''}
<p>${escape(t('consent.destination', vars))}</p>
<p>${escape(t('consent.noSale', vars))}</p>
<p>${escape(t('consent.withdraw', vars))}</p>
<form method="post" action="${escape(v.action)}">${hiddenFields(v.fields)}
${gymForm(t, v, vars)}</form>
<p>${policy.replace(/^ · /, '')}</p>`,
    [v.redirectOrigin]
  );

/** A health area's own checkbox, off unless ticked, with its disclosure (never in a preset). */
const healthBox = (t: T, a: ConsentArea, vars: Record<string, string>) => {
  const hc = areaField(a) === 'include_health_connect';
  const label = hc ? t('consent.healthConnect.label', vars) : a.label;
  const disclosure = hc ? t('consent.healthConnect.disclosure', vars) : (a.disclosure ?? '');
  return `<label class="check"><input type="checkbox" name="${escape(areaField(a))}" value="1"><span><strong>${escape(label)}</strong>${disclosure ? `<br>${escape(disclosure)}` : ''}</span></label>`;
};

/** One non-health area's choice in Advanced: a radio per offered level, `read` checked (the preset). */
const areaChoice = (t: T, a: ConsentArea, writeOffered: boolean) => {
  const levels = (writeOffered ? WRITE_OFFER : READ_OFFER).filter((l) => l === 'none' || l === 'read' || a.highest === 'write');
  const radios = levels
    .map((l) => `<label class="check"><input type="radio" name="${escape(areaField(a))}" value="${l}"${l === 'read' ? ' checked' : ''}><span>${escape(t(`consent.level.${l}` as CopyKey))}</span></label>`)
    .join('');
  const line = writeOffered && a.highest === 'write' && a.writeLine ? `<p>${escape(a.writeLine)}</p>` : '';
  return `<fieldset><legend><strong>${escape(a.label)}</strong></legend>${line}${radios}</fieldset>`;
};

/** The areas' own write lines (ConsentArea.writeLine), after the write wording: what else write allows. */
const writeLines = (t: T, plain: ConsentArea[], vars: Record<string, string>) => {
  const lines = plain.filter((a) => a.highest === 'write' && a.writeLine);
  if (lines.length === 0) return '';
  return `<p>${escape(t('consent.writeAlso', vars))}</p><ul>${lines.map((a) => `<li>${escape(a.label)}: ${escape(a.writeLine as string)}</li>`).join('')}</ul>`;
};

/**
 * The per-area part of the consent form (M7a slice 1b). No scripts, so the "Read only" preset is its
 * own submit button (`decision=allow`) and Advanced is a second one (`decision=allow_custom`) under
 * a details element; with the write scope, "Read & write all" is a third (`decision=allow_all`), with
 * the write wording next to it. Health areas are checkboxes of their own, in no preset.
 */
const areasForm = (t: T, v: ConsentView, vars: Record<string, string>) => {
  const areas = v.areas ?? [];
  const plain = areas.filter((a) => !a.health);
  const health = areas.filter((a) => a.health);
  // Write is offered only when the client asked for the write scope and some area can be written
  const write = v.writeOffered === true && plain.some((a) => a.highest === 'write');
  return `<p>${escape(t('consent.areasLead', { ...vars, areas: plain.map((a) => a.label).join(', ') }))}</p>
${health.map((a) => healthBox(t, a, vars)).join('\n')}
<div class="row"><button class="secondary" type="submit" name="decision" value="deny">${escape(t('consent.deny', vars))}</button>
<button class="primary" type="submit" name="decision" value="allow">${escape(t('consent.allowReadOnly', vars))}</button>${
    write ? `\n<button class="primary" type="submit" name="decision" value="allow_all">${escape(t('consent.allowReadWrite', vars))}</button>` : ''
  }</div>
${write ? `<p>${escape(t('consent.write', vars))}</p>` : ''}
${write ? writeLines(t, plain, vars) : ''}
<details><summary>${escape(t('consent.advanced', vars))}</summary>
${plain.map((a) => areaChoice(t, a, write)).join('\n')}
<div class="row"><button class="primary" type="submit" name="decision" value="allow_custom">${escape(t('consent.allowChoices', vars))}</button></div>
</details>`;
};

/**
 * The consent screen (memo 23, Draft A, the owner's choice). Write levels are shown only when the
 * client asked for the write scope (M7b). Allow and Don't allow have the same size. The Health Connect share is off
 * unless ticked, with its disclosure next to it.
 */
export const consentPage = (t: T, v: ConsentView) => {
  const vars = { client: v.clientHost, resource: v.resourceName, redirectHost: v.redirectHost, name: v.clientName ?? '' };
  const policy = v.privacyPolicyUrl && /^https:\/\//.test(v.privacyPolicyUrl) ? ` · <a href="${escape(v.privacyPolicyUrl)}" rel="noopener">${escape(t('consent.privacyPolicy'))}</a>` : '';
  if (v.connector === 'gym') return gymConsentPage(t, v, vars, policy);
  if (v.plain) return plainConsentPage(t, v, vars, policy);
  return page(
    200,
    t('consent.title', vars),
    `<h1>${escape(t('consent.title', vars))}</h1>
${v.clientName ? `<p>${escape(t(v.verified ? 'consent.calledItself' : 'consent.unverified', vars))}</p>` : ''}
${v.areas && v.areas.length > 0 ? '' : `<p>${escape(t('consent.read', vars))}</p>`}
<p>${escape(t('consent.redirect', vars))}</p>
${v.loopbackOnly ? `<p class="warn">${escape(t('consent.loopbackWarning', vars))}</p>` : ''}
<p>${escape(t('consent.destination', vars))}</p>
<p>${escape(t('consent.noSale', vars))}</p>
<p>${escape(t('consent.withdraw', vars))}</p>
<form method="post" action="${escape(v.action)}">${hiddenFields(v.fields)}
${
  v.areas && v.areas.length > 0
    ? areasForm(t, v, vars)
    : `<label class="check"><input type="checkbox" name="include_health_connect" value="1"><span><strong>${escape(t('consent.healthConnect.label', vars))}</strong><br>${escape(t('consent.healthConnect.disclosure', vars))}</span></label>
<div class="row"><button class="secondary" type="submit" name="decision" value="deny">${escape(t('consent.deny', vars))}</button>
<button class="primary" type="submit" name="decision" value="allow">${escape(t('consent.allow', vars))}</button></div>`
}</form>
<p>${policy.replace(/^ · /, '')}</p>`,
    [v.redirectOrigin]
  );
};
