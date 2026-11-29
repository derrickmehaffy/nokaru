import { randomBytes } from 'node:crypto';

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
label{display:block;margin:0 0 12px}input[type=email],input[type=password]{width:100%;margin-top:4px;padding:10px 12px;border-radius:10px;
border:1px solid #333845;background:#0f1115;color:#e7e9ee;font:inherit}.check{display:flex;gap:10px;align-items:flex-start}
.warn{background:#3a2a12;border:1px solid #6b4a17;color:#f3d29b;border-radius:10px;padding:10px 12px}
.error{background:#3a1717;border:1px solid #6b2626;color:#f3b0b0;border-radius:10px;padding:10px 12px}
.row{display:flex;gap:10px;margin-top:16px}button{flex:1;padding:11px;border-radius:10px;border:0;font:inherit;font-weight:600;cursor:pointer}
.primary{background:#7cc4a4;color:#0f1115}.secondary{background:#262a33;color:#e7e9ee}strong{color:#e7e9ee}`;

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
    html: `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="referrer" content="no-referrer"><title>${escape(title)}</title><style nonce="${nonce}">${STYLE}</style></head><body><main>${body}</main></body></html>`,
    headers: {
      'Content-Security-Policy': `default-src 'none'; style-src 'nonce-${nonce}'; form-action ${formAction}; frame-ancestors 'none'; base-uri 'none'`,
      'X-Frame-Options': 'DENY',
      'Cache-Control': 'no-store',
      'Referrer-Policy': 'no-referrer',
      'X-Content-Type-Options': 'nosniff',
    },
  };
}

export const errorPage = (status: number, message: string) =>
  page(status, 'Can’t connect', `<h1>This app can’t connect</h1><p class="error">${escape(message)}</p><p>You can close this window.</p>`);

export const signInPage = (action: string, fields: Hidden, resourceName: string, error?: string) =>
  page(
    error ? 400 : 200,
    `Sign in to ${resourceName}`,
    `<h1>Sign in to ${escape(resourceName)}</h1>
<p>Sign in to choose what to share.</p>
${error ? `<p class="error">${escape(error)}</p>` : ''}
<form method="post" action="${escape(action)}">${hiddenFields(fields)}
<label>Email<input type="email" name="email" autocomplete="username" required maxlength="254"></label>
<label>Password<input type="password" name="password" autocomplete="current-password" required maxlength="128"></label>
<div class="row"><button class="primary" type="submit">Sign in</button></div></form>`
  );

export const twoFactorPage = (resourceName: string) =>
  page(
    403,
    'Two-step sign-in is on',
    `<h1>Two-step sign-in is on for this account</h1>
<p class="warn">Apps can’t connect to an account with two-step sign-in yet. Nothing was shared, and your account is unchanged.</p>
<p>You can keep using ${escape(resourceName)} as usual. Connecting apps with two-step sign-in is planned.</p>
<p>You can close this window.</p>`
  );

export const pendingPage = (resourceName: string) =>
  page(403, 'Waiting for approval', `<h1>Your account is waiting for approval</h1><p>Once ${escape(resourceName)} approves your account, you can connect apps to it.</p>`);

export interface ConsentView {
  action: string;
  fields: Hidden;
  resourceName: string;
  clientHost: string;
  clientName: string | null;
  verified: boolean;
  redirectHost: string;
  loopbackOnly: boolean;
  readableData: string[];
  optionalShareLabel: string;
  redirectOrigin: string;
}

export const consentPage = (v: ConsentView) =>
  page(
    200,
    `Connect to ${v.resourceName}`,
    `<h1>Let <strong>${escape(v.clientHost)}</strong> read your ${escape(v.resourceName)} data?</h1>
${v.clientName ? `<p>It calls itself “${escape(v.clientName)}”${v.verified ? '' : ' (not verified)'}.</p>` : ''}
<p>Access is sent back to <strong>${escape(v.redirectHost)}</strong>.</p>
${v.loopbackOnly ? '<p class="warn">Any app on this computer could receive this access.</p>' : ''}
<p>It will be able to read, never change:</p>
<ul>${v.readableData.map((d) => `<li>${escape(d)}</li>`).join('')}</ul>
<!-- TODO-OWNER: consent wording -->
<p>Your logs go to your own Claude account. Anthropic’s terms and your Claude settings apply there. ${escape(v.resourceName)} can’t delete them from Claude.</p>
<form method="post" action="${escape(v.action)}">${hiddenFields(v.fields)}
<label class="check"><input type="checkbox" name="include_health_connect" value="1"><span>${escape(v.optionalShareLabel)}</span></label>
<div class="row"><button class="secondary" type="submit" name="decision" value="deny">Don’t allow</button>
<button class="primary" type="submit" name="decision" value="allow">Allow</button></div></form>`,
    [v.redirectOrigin]
  );
