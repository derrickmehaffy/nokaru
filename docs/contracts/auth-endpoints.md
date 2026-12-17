# Auth endpoints (phase 1)

Status: **confirmed** by `server/tests/auth/flows.test.ts` and `server/tests/auth/plugin.test.ts`
against the vendored end-users plugin (strapi/strapi `1677fae`, Better Auth 1.7.14; unchanged from `898ca17`). Every shape
below was observed on a running server, not copied from Better Auth's docs.

Owner: Server session. Changes go through the PM (roadmap §3).

## General

- **Base path:** `/api/auth`. These are Better Auth's own routes, not reshaped by Strapi.
- **Bodies:** JSON in and out (`Content-Type: application/json`).
- **Errors:** Better Auth's shape, not Strapi's: `{ "code": "<CODE>", "message": "<text>" }`.
  Branch on `code`, never on `message`.
- **The token.** A successful sign-in answers with a **`set-auth-token` response header**. Its value
  is the signed session token (`<32 chars>.<signature>`; it can contain `+`, `/` and `=`). Store it
  as is (SecureStore) and send it on every later request:

  ```
  Authorization: Bearer <value of set-auth-token>
  ```

  The `token` field in the JSON body is the *stored* form and is **refused** as a Bearer token
  (`get-session` answers as if signed out). Always use the header.
- **No Origin header needed.** A request with a Bearer token and no `Origin` is accepted (React
  Native sends none). The app needs no cookies; ignore `set-cookie`.
- **Session lifetime:** 7 days, refreshed when used after 1 day.
- **Rate limits** are on in every environment (Better Auth defaults: 100 requests per 10 s per
  address, and stricter limits on sign-in, sign-up, codes and reset). Over a limit: **429**.
- **The Strapi role is not in these answers.** `user.role` in Better Auth's answers is always
  `"user"` (Better Auth's admin plugin) and means nothing to the app. Use `GET /api/me`
  (roadmap §3.2, server task C1) for `role: 'Pending' | 'Member'`.
- **User ids:** `user.id` is the user's Strapi `documentId`.

`User` below is this object (fields the app may use are marked):

```jsonc
{
  "id": "d7kgc4eicykxzjsgo0vj8h17", // documentId ✓
  "name": "Sam Sample",              // ✓
  "email": "sam.sample@example.test", // ✓
  "emailVerified": true,             // ✓
  "image": null,
  "createdAt": "2026-11-29T01:19:19.893Z",
  "updatedAt": "2026-11-29T01:19:19.893Z",
  "username": null, "displayUsername": null,
  "twoFactorEnabled": false,
  "role": "user",                    // Better Auth's, not Strapi's: ignore
  "banned": false, "banReason": null, "banExpires": null,
  "preferredLocale": null, "lastSignInAt": null
}
```

## Routes

### Sign up: `POST /api/auth/sign-up/email`

```json
{ "name": "Sam Sample", "email": "sam.sample@example.test", "password": "…" }
```

- **200** with exactly this body, byte for byte, **whether or not the address already has an
  account** (no account enumeration):

  ```json
  {"status":true}
  ```

  No session is created, and no `set-auth-token` or `set-cookie` is sent: email verification is
  required. A new address gets a verification email; an existing one gets nothing, and its password
  is unchanged. **The app must never read `user` (or anything else) from a sign-up answer.** It
  shows "Check your email" on any 200. (The server sends this constant body itself, in place of
  the engine's.)
- **400** `PASSWORD_TOO_SHORT` / `PASSWORD_TOO_WEAK` (minimum 8 characters, maximum 128), or
  `VALIDATION_ERROR` (for example a malformed email). Errors pass through as Better Auth sends them.
- **429** when rate limited.
- The new account gets the **`Pending`** role (server task A4).

### Verify email: link → `GET /api/auth/verify-email?token=<jwt>`

The email links to:

```
<PUBLIC_URL>/api/auth/verify-email?token=<jwt>&callbackURL=%2F
```

- The app opens this as an **App Link** (`/api/auth/verify-email`), reads `token`, and calls
  `GET /api/auth/verify-email?token=<jwt>` **without** `callbackURL`:
  - **200** `{ "status": true, "user": null }`. Following the link again also answers 200.
  - **401** `INVALID_TOKEN` (bad or expired; the token lives 1 hour).
  - With `callbackURL` the server answers **302** to it instead, which is what a browser gets when
    the app is not installed.
- Verifying does not sign the user in. The app then shows sign-in (or signs in with the password it
  still holds).
- Resend: `POST /api/auth/send-verification-email` `{ "email": "…" }` → **200** `{ "status": true }`.

### Sign in: `POST /api/auth/sign-in/email`

```json
{ "email": "sam.sample@example.test", "password": "…" }
```

- **200** `{ "redirect": false, "token": "<stored form, do not use>", "user": User }`, header
  **`set-auth-token`**.
- **401** `INVALID_EMAIL_OR_PASSWORD`.
- **403** `EMAIL_NOT_VERIFIED`: the account exists and the password is right, but the email is not
  verified yet. No token, and no new email is sent: the app offers "Resend" (send-verification-email
  above).
- **403** `ACCOUNT_LOCKED`: more than 5 failed sign-ins; the account is locked for 15 minutes (it
  can still reset its password). Treat any other code as "could not sign in".

### Session: `GET /api/auth/get-session`

With `Authorization: Bearer <token>`:

- Signed in: **200** `{ "session": Session, "user": User }`, where `Session` has `id`, `userId`,
  `expiresAt`, `createdAt`, `updatedAt`, `ipAddress`, `userAgent`, `twoFactorVerified`,
  `impersonatedBy` and `token` (stored form, ignore).
- **Not signed in, expired or revoked: 200 with the body `null`.** Not 401. The app treats
  `null` as signed out.

### Sign out: `POST /api/auth/sign-out`

With the Bearer token and an empty JSON body (`{}`): **200** `{ "success": true }`. The token stops
working at once (`get-session` → `null`).

### Email code (emailOTP plugin)

1. `POST /api/auth/email-otp/send-verification-otp`

   ```json
   { "email": "sam.sample@example.test", "type": "sign-in" }
   ```

   **200** `{ "success": true }`, also for an address with no account (no enumeration). The email
   holds a **6-digit** code, valid **10 minutes**. **No code is sent to an address with no
   account,** and a code never creates one (SEC-057): sign-up is the form only.
2. `POST /api/auth/sign-in/email-otp`

   ```json
   { "email": "sam.sample@example.test", "otp": "361770" }
   ```

   - **200** `{ "token": "<stored form>", "user": User }`, header **`set-auth-token`**.
   - **400** `INVALID_OTP`, also for any code with an address that has no account; an expired code
     and too many attempts have their own codes
     (`OTP_EXPIRED`, `TOO_MANY_ATTEMPTS`).

### Forgot / reset password

1. `POST /api/auth/request-password-reset`

   ```json
   { "email": "sam.sample@example.test" }
   ```

   **200** `{ "status": true, "message": "…" }`, also for an unknown address. **Do not send
   `redirectTo`** with a custom scheme such as `nokaru://…`: it is refused with **403**
   `INVALID_REDIRECT_URL` (it is not a trusted origin). Leave it out.
2. The email links to:

   ```
   <PUBLIC_URL>/api/auth/reset-password/<token>?callbackURL=
   ```

   The app opens it as an **App Link** (`/api/auth/reset-password/*`) and takes `<token>` from the
   last path segment. (In a browser, `GET` on that link answers **302** to `/?token=<token>`.) The
   token lives 1 hour and works once.
3. `POST /api/auth/reset-password`

   ```json
   { "token": "<token>", "newPassword": "…" }
   ```

   - **200** `{ "status": true }`. **Every session of the user is signed out**, including the one on
     this device; the app signs in again with the new password.
   - **400** `INVALID_TOKEN`, or a password-policy code as for sign-up.

## App Links the app must claim

On the server's host (`PUBLIC_URL`), served by `/.well-known/assetlinks.json` (server task E1):

| Path | Purpose |
|---|---|
| `/api/auth/verify-email` | verify the address (query `token`) |
| `/api/auth/reset-password/*` | choose a new password (token in the path) |

## Deleting an account

`DELETE /api/me` (signed in, **Pending or Member**) deletes the caller's account.

- **Body:** `{ "password": "<current password>" }`, bare or in `{ data }`. **The current password is
  always required**, even right after sign-in.
- **The check:** the password is verified by the end-users engine (Better Auth's own verifier)
  against the account's sign-in credential. The server never compares hashes itself.
- **Answers:**

  | Status | When |
  |---|---|
  | **204** | deleted. The app signs out locally and forgets the token |
  | 400 | the password is missing, empty or over 256 characters |
  | **403** | `Your password could not be verified` (`password_not_verified`), the same message whatever the reason. Nothing is deleted |
  | **429** | after 5 wrong passwords for the account in 15 minutes (`too_many_attempts`) |
  | 401 / 403 | no valid token (signed out, or a retry after a successful delete: the token is gone) |

- **What it does, in order:**
  1. it revokes **every** session of the user, on every device;
  2. it deletes the user through the plugin's user service, which runs the full cleanup in one
     transaction (`sync.md`, "Tombstones and deleted accounts"): every meal, weight, saved meal,
     day off, workout and meal photo; the AI usage rows are kept but anonymised; the plugin deletes
     the profile, sign-in methods and sessions.
- **Better Auth's own `POST /api/auth/delete-user` stays disabled.** Deleting an account always
  goes through `DELETE /api/me`, which asks for the password.
- **An account without a password** (a social sign-in only, not offered yet) can't use this
  endpoint; that will need a re-authentication flow when social sign-in arrives.

### Privacy page notes (for the site)

Statements that are true of the server today:
- "You can delete your account at any time in the app (Settings → Delete account). We ask for your
  password to confirm."
- "Deleting your account permanently deletes your profile, your sign-in details, and everything
  you logged: meals, meal photos, weights, saved meals, days off and workouts. It happens at once,
  and it can't be undone."
- "We keep an anonymous record of the cost of AI estimates for our monthly budget. It no longer
  says who made them."
- "Entries you delete in the app are removed from our servers for good after 90 days."

Don't promise backups are purged at once. That depends on the hosting provider's backup policy,
which isn't documented here.

## Sessions keep no IP address

A sign-in session stores no IP address (`ipAddress` is always `null`, in the database and in
`list-sessions`). Expired sessions are deleted daily (SEC-046). The privacy policy can say: a
session keeps the device (from the app's User-Agent) and when it was created and last used, until
it expires (7 days, refreshed while the app is used), and is deleted within a day after.

## Phase 4: account security (server P4-1)

Passkeys and magic links are still not used. Everything below uses Bearer, as above, unless it
says otherwise.

### Sessions (P4-2, host routes; any signed-in user, Pending included)

| Call | Answer |
|---|---|
| `GET /api/me/sessions` | `200 { data: [{ id, current, device, createdAt, lastActiveAt, expiresAt }] }`: live sessions only, most recently active first. `device` is a **fixed phrase**, never text from the User-Agent: `"the Nokaru app on Android 16 (SM-F966)"` (the model only when it's one `[A-Za-z0-9-]{1,16}` token, otherwise left out), `"the Nokaru app"`, `"Chrome on Linux"`, `"an unknown device"`. Shown as is. No token and no IP. Works for a session of any age (Better Auth's own `list-sessions` answers 403 after a day). |
| `DELETE /api/me/sessions/:id` | `204`: that session is signed out at once. Another user's id, an unknown one or junk → **404** alike. Your own current id is signing out. |
| `POST /api/me/sessions/revoke-others` | `200 { revoked: n }`: every other session ends, this one stays. Connected apps (Claude) are **not** sessions and stay connected; the app says so ("Connected apps like Claude stay connected; manage them in Connected apps"). |

- At most 30 calls a minute per user → 429 `too_many_requests`.
- Signed out → 403, as for `/api/me` (EU-016).
- **The app sends `User-Agent: Nokaru/<version> (Android <release>; <model>)`** on every request,
  so its sessions get a useful label. React Native's default `okhttp/…` shows as "the Nokaru app".

### Two-factor (an authenticator app only)

| Flow | Calls and answers |
|---|---|
| Enrol | `POST two-factor/enable { password }` → `{ totpURI, backupCodes }` (10 codes; show them once). `method: "otp"` → 400 `TOTP_ONLY`. Then `POST two-factor/verify-totp { code }` confirms it: the answer carries a **new `set-auth-token`**, so switch to it. **The old token, and every other session, stop working** (SEC-042). |
| Sign-in | `POST sign-in/email` → `200 { twoFactorRedirect: true, twoFactorMethods: ["totp"] }` (TOTP only: an emailed code is never offered), **no token**, and a `Set-Cookie: strapi.two_factor=…` (10 minutes). Then `POST two-factor/verify-totp { code }` or `POST two-factor/verify-backup-code { code }` **with `Cookie: strapi.two_factor=<value>` and `Origin: <the server's own origin>`**: the token is in `set-auth-token`. Without the Origin: 403 `MISSING_OR_NULL_ORIGIN`. Keep the cookie in memory only, and ignore the `strapi.session_token` cookie this answer also sets. A wrong code → 401; after 10 wrong codes the second factor is locked for 15 minutes: 429 `{ code: "ACCOUNT_TEMPORARILY_LOCKED", message, retryAfter }`, where **`retryAfter` is the whole seconds left** (rounded up, at least 1). Show that wait, not a fixed 15 minutes. Better Auth also allows only 5 tries per challenge (then 400 `TOO_MANY_ATTEMPTS_REQUEST_NEW_CODE`: sign in again); the lockout counts across challenges. A backup code works once. |
| No trusted devices | `trustDevice` on any `verify-*` → 400 `TRUST_DEVICE_NOT_SUPPORTED`. |
| New backup codes | `POST two-factor/generate-backup-codes { password, code }` → `{ backupCodes }`; the old codes stop working. |
| Turn off | `POST two-factor/disable { password, code }` → 200, and a **new `set-auth-token`: switch to it**. Turning two-factor off rotates the session, so the old token answers 401 at once. `code` is a current authenticator code or an unused backup code. A missing, empty or non-string `code` → 400 `CODE_REQUIRED`; a wrong one → 403 `INVALID_CODE` (it counts towards the lockout); locked → 429 `ACCOUNT_TEMPORARILY_LOCKED` with `retryAfter` (seconds left), as at sign-in. |
| Email-code sign-in | Refused for a user with two-factor on, after a valid code: 403 `PASSWORD_SIGN_IN_REQUIRED` (SEC-041). The app then shows the password sign-in. |
| A session that skipped it | Any `/api` call from a session of a 2FA user that didn't pass the second factor → 403 `TWO_FACTOR_REQUIRED` (`{ code }` under `/api/auth`, `error.details.code` elsewhere). Sign-out and `get-session` still work. The app signs out and signs in again. |

### Change password

`POST /api/auth/change-password` (Bearer) with `{ currentPassword, newPassword }`.
(`tests/auth/change-password.test.ts`)

| Result | Answer |
|---|---|
| Changed | `200 { token, user }`, and a **new token in `set-auth-token`: switch to it**. The old token answers 401 at once, **every other session ends** (whatever `revokeOtherSessions` says: the plugin always sets it), and **connected apps are disconnected** (the MCP grant revokers, P4-1). Sign-in then takes the new password. |
| Wrong current password | 400 `INVALID_PASSWORD` |
| New password too weak | 400 `PASSWORD_TOO_WEAK` (the plugin's policy, at least 8 characters; the message says what's missing) |
| A field missing or not a string | 400 `VALIDATION_ERROR` |
| Signed out | 401 `UNAUTHORIZED` |
| A 2FA user whose session didn't pass the second factor | 403 `TWO_FACTOR_REQUIRED` (the 2FA-required gate, SEC-041b): sign in again with the code |
| Too many | 429: Better Auth limits `/change-password` to 3 per 10 seconds per address |

After a successful change (and after a password reset by email), the user's address gets
**"Your password was changed"** (`nokaru.password-changed`, below).

### Change email

| Step | Call | Answer |
|---|---|---|
| 1. Ask | `POST change-email { newEmail }` | `200 { status: true }`, the same whether or not the address is free (no enumeration). 403 `TWO_FACTOR_REQUIRED` for a 2FA user from a session that didn't pass it. Mails the **current** address. |
| 2. Approve | The App Link `…/api/auth/verify-email?token=…` → `GET verify-email?token=…` **with Bearer** | `200 { status: true }`. Mails the **new** address. **Needs the Bearer of the account the link is for:** with none, `401 SIGN_IN_REQUIRED`; another user's, `401 INVALID_USER`; neither spends the link (mail scanners fetch links). **Works once:** a second use gets the expired-link answer (`401 TOKEN_EXPIRED`) and mails nothing. With a trusted `callbackURL`, each refusal is the redirect with `error=<code>` instead. The emailed link always carries `callbackURL=/api/links/open-in-app`, a path on the API itself: the server sets it, replacing a trusted `callbackURL` sent at step 1, while an **untrusted** one is refused at step 1 by Better Auth's origin check (`403 INVALID_CALLBACK_URL`, nothing mailed). `GET /api/links/open-in-app` (no auth) redirects to `https://nokaru.app/open-in-app/`, passing on only an `error` that is a plain code. So the link opened in a browser lands on that page with `?error=SIGN_IN_REQUIRED`. A link emailed earlier, carrying `callbackURL=https://nokaru.app/open-in-app/` itself, is read as the API path and lands there the same way. The app takes only the `token` from the link and calls with it alone, so it gets the JSON. |
| 3. Confirm | The same, with the second link, **with Bearer** | `200 { status: true, user }`. The email is changed and verified, **every other session ends** (this one stays), and the old address gets a notice. **App-only, as step 2:** with no session `401 SIGN_IN_REQUIRED`, another user's `401 INVALID_USER`; nothing is changed, spent or set (no cookie: a browser never gets a session from an email link). **Works once:** a reuse is `401 TOKEN_EXPIRED`. The emailed link carries `callbackURL=/api/links/open-in-app` (set at the send), so in a browser each refusal is the redirect there, and on to the website's open-in-app page, with `?error=<code>`. |

The app tells the three kinds of `verify-email` link apart by the token's payload `requestType`
(`change-email-confirmation`, `change-email-verification`, or none for sign-up), for display only.
A link opened in a browser instead of the app still works, but the app's session then ends.

### Emails (P4-3)

All are email-plugin templates the owner can edit in the admin, per locale:
- **`nokaru.change-email-approve`**, to the **current** address at step 1 of a change of email:
  "Approve changing your Nokaru email address", with the new address **masked** (`s***@example.com`,
  the same mask as the "email changed" notice) and the approval link. The confirmation to the new address is still the plugin's `change-email`,
  and the notice to the old address after the change is still `email-changed`.
- **`nokaru.two-factor-enabled`**: two-factor is on. It says other devices were signed out and
  connected apps disconnected.
- **`nokaru.two-factor-disabled`**: two-factor was turned off.
- **`nokaru.backup-codes-regenerated`**: new backup codes; the old ones stop working.
- **`nokaru.password-changed`**: the password was changed or reset; other devices were signed out
  and connected apps disconnected. It contains **no link**: "If this wasn't you, reset your
  password" points to the app's own "Forgot password".

None of these carries the user's name; they greet "Hi," (SEC-049). The name is set by whoever holds
the account, so it can't be trusted next to a security message.

Each is sent only when the change succeeded. A sending failure is logged and never undoes the
change.

### Limits

- **Emails to one address:** **3 per address per 15 minutes and 30 per address per day, for each
  purpose**, whoever asks and from wherever → 429 `TOO_MANY_REQUESTS`. The purposes:
  - **reset**, one budget shared by `request-password-reset`, `email-otp/request-password-reset`,
    `forget-password/email-otp` and `email-otp/send-verification-otp` with
    `type: "forget-password"` (or any `type` it doesn't know);
  - **verify**: `sign-up/email`, `send-verification-email`, and the code send with
    `type: "email-verification"`;
  - **sign-in**: the code send with `type: "sign-in"`;
  - **change of email**, counted on the new address.

  An address over 254 characters is refused with 400 `INVALID_EMAIL`, so nothing is ever sent
  uncounted. One without exactly one `@` gets the endpoint's own 400. The address is trimmed
  and lower-cased; plus-addressing counts as a different address here.
- **Emails to one inbox:** **30 links per day** (reset, verify, change of email) and, separately,
  **30 sign-in codes per day**, so a flood of resets can't keep anyone from signing in. For this
  count only, a `+suffix` is dropped, and for Gmail (`gmail.com`, `googlemail.com`) the dots too, so
  `sam+a@x` and `sam@x` share it.
- **All of them together:** a daily ceiling on the emails **actually sent** to a typed address
  (verification, reset, change of email, sign-in code, magic link; `EMAIL_SEND_DAILY_CEILING`, 500
  by default). Two-step codes, the "email changed" notice and the welcome are never dropped. Past
  it, an email is dropped and the server logs a warning (no address in it); **the API answer
  doesn't change**. Calls for an address with no
  account send nothing, so they don't count toward it.
- The 429 is the same whether or not the address has an account. The app shows "Too many
  requests: try again later" and never suggests whether the address exists.
- **The trade-off:** someone who knows an address can use up its budget for the day, and its owner
  then waits (at most a day) for a reset or a code. That is the price of bounding what one inbox
  receives. The Users & Permissions send routes (`forgot-password`, `send-email-confirmation`,
  `local/register`) stay off.

- Change email, enable, disable and new backup codes: **5 per hour per user, for each endpoint
  separately** (the budget is keyed by endpoint and user: using up change-email doesn't block
  two-factor) → 429 `TOO_MANY_ATTEMPTS`.
- The sign-in `verify-totp` and `verify-backup-code`: 10 per 15 minutes per address, plus the lockout.

