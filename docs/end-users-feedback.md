# `@strapi/plugin-end-users`: downstream feedback (handoff)

**For the agent that builds and maintains `@strapi/plugin-end-users`.** This file is standalone: it
assumes no knowledge of the app that wrote it.

## Context

- **Who wrote this:** a production Strapi 5 app that uses the plugin for all of its end users: a
  mobile app with **Bearer tokens only** (no cookies), and email and password sign-in.
- **Exact versions in use:**
  - Strapi core and every `@strapi/*` package at `0.0.0-experimental.1677faee8a888398519c2e721228bb596101efc9`
    (strapi/strapi commit `1677faee8a888398519c2e721228bb596101efc9`, draft PR strapi/strapi#28503;
    `898ca17` before 2026-12-01, the plugin unchanged between the two but for `publishConfig`);
  - the plugin **vendored byte-for-byte** from that commit (`packages/plugins/end-users`), with
    **no local patches**;
  - `better-auth` and `@better-auth/core` **1.7.14**, `@better-auth/utils` 0.5.1; Node 24.
- **Every workaround is outside the plugin.** The workarounds are host-side shims: project Better
  Auth plugins passed through `defineAuth`, Strapi middlewares, bootstrap code and config. Their
  paths are given relative to the app's `server/` folder. They're context for you: the fix belongs in
  the plugin, after which the shim is deleted.
- **Status of each workaround:** "in production" means it's merged and deployed. "lands with
  PR #N" means it's written and in review in the app's repository, not yet merged.

## How to use this file

1. Work the entries in the order of the summary table, by severity.
2. Before changing anything, check each entry against current upstream: it may already be fixed.
3. Each entry has the same fields: **Impact**, **Repro** (minimal), **Upstream location**,
   **Observed**, **Expected**, **Downstream workaround** (what to delete once fixed), **Suggested
   fix** and **Acceptance test**.
4. Paths under "Upstream location" are relative to `packages/plugins/end-users/` unless they start
   with `better-auth/` or `@strapi/`.

## Summary (by severity)

> Security-relevant findings are reported privately to the plugin maintainer.

| ID | Title | Severity | Kind | Impact | Downstream status |
|---|---|---|---|---|---|
| [EU-017](#eu-017) | No supported hook for "an end user was deleted" | Medium | DX (data lifecycle) | App cleanup of a deleted user's data relies on an undocumented write path; a direct database delete would skip it silently. | in production |
| [EU-002](#eu-002) | No published package, and the build depends on a file outside the plugin folder | Medium | DX / packaging | The plugin can't be installed from npm; every consumer must vendor and rebuild it. | in production |
| [EU-003](#eu-003) | `package.json` pins `@strapi/utils@5.64.0`, not the core build it needs | Medium | bug / packaging | A consumer that installs the folder gets a second, stable `@strapi/utils` next to the experimental core. | in production |
| [EU-004](#eu-004) | No type declarations for `/auth` and `/auth/plugins` outside the monorepo | Low | DX / types | TypeScript projects can't type-check `config/plugins.ts` without hand-written declarations. | in production |
| [EU-005](#eu-005) | ESM-only Better Auth breaks Jest, and core hides the real error | Low | DX / testing | Jest suites fail to load the plugin with "Unknown error" and no file or message. | in production |
| [EU-006](#eu-006) | No local or file email provider for development and tests | Low | missing feature | Verification, reset and email-code flows can't be tested locally without a mail server. | in production |
| [EU-007](#eu-007) | Sign-in settings can't be set as code | Low | missing feature | "Verification required", open sign-up and default roles live only in the admin, so a fresh environment boots with the wrong settings. | in production |
| [EU-009](#eu-009) | `user.role` in Better Auth answers is always `"user"`, which is easy to mistake for the Strapi role | Low | DX | `user.role: "user"` in auth answers is easily mistaken for the Strapi role. | in production |
| [EU-011](#eu-011) | Emailed links use `http://0.0.0.0:1337` when `server.url` is unset | Low | DX | Emailed links point at `0.0.0.0` and can't be opened from another device. | in production |
| [EU-010](#eu-010) | A custom-scheme `redirectTo` is refused with 403 `INVALID_REDIRECT_URL` | Low | docs (native clients) | Native apps hit 403 on their first password reset with a custom-scheme redirect. | in production |
| [EU-008](#eu-008) | Rate limiting is on in tests and breaks integration suites | Low | docs (testing) | Integration suites hit 429s and missing emails within a few tests. | in production |
| [EU-013](#eu-013) | A client-supplied owner is refused, not ignored, on writes | Low | DX | Sync clients that send back what they read are refused instead of having the owner ignored. | in production |
| [EU-014](#eu-014) | A profile extension must repeat the plugin's `user` attribute | Low | DX | Extending the profile silently breaks it unless the plugin's `user` attribute is copied verbatim. | in production |
| [EU-012](#eu-012) | `get-session` signed out answers 200 `null`, not 401 | Info | docs | Clients that expect 401 for "signed out" misread the 200 `null`. | in production |
| [EU-015](#eu-015) | A custom route needs its action granted even with `is-authenticated` | Info | docs | A custom route with `is-authenticated` still answers 403 until its action is granted to a role. | in production |
| [EU-016](#eu-016) | No token gives 403 from the route permission before `is-authenticated` runs | Info | docs | Clients see 403 (not `AUTHENTICATION_REQUIRED`) for "no token" on custom routes. | in production |

---

## EU-017: No supported hook for "an end user was deleted"

- **Severity:** Medium (DX (data lifecycle)). **Downstream status:** in production.
- **Impact:** App cleanup of a deleted user's data relies on an undocumented write path; a direct database delete would skip it silently.
- **Repro:** Delete an end user with `strapi.db.query("plugin::end-users.user").delete(...)`: no Document Service middleware or event runs.
- **Upstream location:** `server/src/engine/better-auth/adapter/adapter.ts` (user writes go through
  the Document Service), `services/user.ts` and `controllers/user.ts` (the core user service).
- **Observed:** an app that keeps per-user data in its own types (meals, weights, photos) must
  delete or anonymise it when an end user is deleted (a privacy requirement). The plugin
  deletes the profile and its own sign-in rows, but offers no event or hook for apps. Today every
  user delete happens to go through the Document Service (the adapter's header comment says so), so a
  Document Service middleware on `plugin::end-users.user` `delete` catches them all. That's an
  implementation detail, not a documented contract: a future direct `strapi.db.query` delete, or a
  compat path, would skip app cleanup silently.
- **Expected:** a documented hook, for example an `end-users.user.deleted` event emitted inside the
  delete's transaction with the user's id, or a guarantee in the README that every user delete
  goes through the Document Service.
- **Downstream workaround:** `server/src/middlewares/document/account-delete.ts`, a Document Service
  middleware that deletes the user's rows in the same transaction. It's tested through the
  Document Service and through the plugin's user service. **Delete once fixed:** switch to the
  hook.
- **Suggested fix:** emit an event, or document the write-path guarantee.
- **Acceptance test:** a plugin test that deletes a user by each supported path (admin, service,
  Better Auth `deleteUser` when enabled) and asserts that the hook fired once, inside the
  transaction.

---

## EU-002: No published package, and the build depends on a file outside the plugin folder

- **Severity:** Medium (DX / packaging). **Downstream status:** in production.
- **Impact:** The plugin can't be installed from npm; every consumer must vendor and rebuild it.
- **Repro:** `npm view @strapi/plugin-end-users` → 404; building the folder alone fails on `../../../rollup.utils.mjs`.
- **Upstream location:** `rollup.config.mjs` imports `../../../rollup.utils.mjs` (monorepo root).
  `package.json` `exports` point at `dist/`, and the npm name `@strapi/plugin-end-users` isn't
  published (not even as an experimental tag).
- **Observed:** a vendored copy of the folder can't be built or loaded as is.
  `npm view @strapi/plugin-end-users` → 404.
- **Expected:** an experimental tarball published alongside the core packages, or a plugin folder
  that builds on its own.
- **Downstream workaround:**
  - `server/scripts/build-end-users.mjs` reproduces `rollup.utils.mjs` (swc, json, node-resolve,
    commonjs, image, html, dynamic-import-vars; CJS and ESM; `preserveModules`). The rollup
    toolchain is pinned to the monorepo root's versions, in `server/package.json` `dependencies`,
    because Strapi Cloud's build skips devDependencies.
  - The script also symlinks `node_modules/@strapi/plugin-end-users` → `src/plugins/end-users` so
    `config/plugins.ts` can import the public entries. Any `npm install` removes the link; the
    pre-scripts restore it.
  - It's run by `prebuild`, `predevelop`, `prestart`, `pretest` and `pretypecheck`.
  - `npm audit` flags `html-minifier` (high) through `rollup-plugin-html`; it's used at build time
    only.

  **Delete once fixed:** the script, the rollup dependencies, the pre-scripts and the symlink. Then
  depend on the published package.
- **Suggested fix:** publish `@strapi/plugin-end-users@0.0.0-experimental.<sha>` from the same CI job
  that publishes the core experimental builds. Optionally, inline the rollup base config in the
  plugin's `rollup.config.mjs`. Consider replacing `rollup-plugin-html` (unmaintained; pulls in
  `html-minifier`).
- **Acceptance test:** `npm i @strapi/plugin-end-users@<experimental tag>` into a fresh
  create-strapi app on the matching core build. `strapi develop` boots, and `GET /api/auth/get-session`
  answers 200.

---

## EU-003: `package.json` pins `@strapi/utils@5.64.0`, not the core build it needs

- **Severity:** Medium (bug / packaging). **Downstream status:** in production.
- **Impact:** A consumer that installs the folder gets a second, stable `@strapi/utils` next to the experimental core.
- **Repro:** Add the folder as a `file:` dependency, then `npm ls @strapi/utils`: two copies.
- **Upstream location:** `package.json:114` → `"@strapi/utils": "5.64.0"` in `dependencies`.
- **Observed:** the plugin relies on core changes that exist only in the experimental build (the
  Content API permissions, `assertEntry`/`assertWritten`), yet it depends on stable
  `@strapi/utils`. Installing the folder as a `file:` dependency would nest a stable
  `@strapi/utils` under the plugin.
- **Expected:** `@strapi/*` dependencies at `workspace:*` (rewritten to the release version on
  publish), or declared as peers.
- **Downstream workaround:** the plugin is loaded with `resolve: './src/plugins/end-users'` (not as an
  npm dependency), and a symlink exposes its entry points (EU-002). `server/package.json` installs
  the plugin's runtime deps, with `@strapi/utils` at the experimental version.
  **Delete once fixed:** nothing extra beyond EU-002.
- **Suggested fix:** declare `@strapi/utils` (and any other `@strapi/*`) as a `peerDependency`
  `^5 || 0.0.0-experimental.*`, or use the monorepo's workspace protocol so publishing pins the
  matching build.
- **Acceptance test:** `npm ls @strapi/utils` in an app that installs the plugin shows a single copy.

---

## EU-004: No type declarations for `/auth` and `/auth/plugins` outside the monorepo

- **Severity:** Low (DX / types). **Downstream status:** in production.
- **Impact:** TypeScript projects can't type-check `config/plugins.ts` without hand-written declarations.
- **Repro:** `import { defineAuth } from "@strapi/plugin-end-users/auth"` in a TS project → `tsc` TS7016.
- **Upstream location:** `package.json` `typesVersions` → `dist/server/src/engine/better-auth/public/*.d.ts`.
  These are built by `build:types` with the monorepo's shared `tsconfig` package.
- **Observed:** a TypeScript project's `config/plugins.ts` importing `defineAuth` or `emailOTP`
  fails `tsc` with TS7016 unless the monorepo's tsconfig is available.
- **Expected:** declarations ship in the package.
- **Downstream workaround:** `server/types/end-users.d.ts` hand-declares `defineAuth` and `emailOTP`.
  **Delete once fixed:** that file.
- **Suggested fix:** publish `dist/**/*.d.ts` (EU-002), or make `server/tsconfig.build.json`
  self-contained.
- **Acceptance test:** `tsc --noEmit` passes in a TS app that imports
  `@strapi/plugin-end-users/auth` and `/auth/plugins` with no local declarations.

---

## EU-005: ESM-only Better Auth breaks Jest, and core hides the real error

- **Severity:** Low (DX / testing). **Downstream status:** in production.
- **Impact:** Jest suites fail to load the plugin with "Unknown error" and no file or message.
- **Repro:** Load the plugin under Jest without an ESM transform: Strapi throws `Unknown error` from `load-config-file`.
- **Upstream location:**
  - The plugin imports `better-auth` (ESM only, `.mjs`).
  - In core, `@strapi/core/dist/utils/load-config-file.js:26` throws `new Error('Unknown error')`
    whenever the caught value isn't `instanceof Error`.
- **Observed:** with Jest (the testing setup Strapi documents), loading the plugin fails because
  Jest's module registry can't `require()` ESM. The real `SyntaxError` comes from another realm,
  so core reports `Unknown error`, with no file and no message. Node 24 itself loads it fine.
- **Expected:** a clear error, and a documented Jest setup.
- **Downstream workaround:** `server/jest.config.ts` compiles `better-auth`, `@better-auth/*`,
  `better-call`, `@better-fetch/*`, `jose`, `nanostores`, `kysely`, `rou3`, `defu`, `uncrypto`,
  `@noble/*` and `zod` with `@swc/jest` (`transformIgnorePatterns` plus an `.mjs` transform).
  **Delete once fixed:** only if upstream ships CJS. Otherwise keep it, and document it upstream.
- **Suggested fix:**
  1. In `load-config-file`, keep the original message for non-`Error` values
     (`String(error)` / `error?.message`), and include the file path.
  2. Add a README section on testing with Jest (the transform above), or note that Vitest works
     without it.
- **Acceptance test:** a core unit test where a config file throws a cross-realm error object
  asserts that the rethrown message contains the original message and the file path.

---

## EU-006: No local or file email provider for development and tests

- **Severity:** Low (missing feature). **Downstream status:** in production.
- **Impact:** Verification, reset and email-code flows can't be tested locally without a mail server.
- **Repro:** Run the sign-up flow in a test with no email provider: no way to read the verification link.
- **Upstream location:** none. The plugin sends every email through `@strapi/email` templates
  (`server/src/engine/better-auth/plugins/strapi-email.ts`), and no provider in the monorepo captures emails
  locally.
- **Observed:** verification, reset and email-OTP flows can't be exercised in tests or local
  development without a real mail server.
- **Expected:** a provider that writes emails to disk (or keeps them in memory) for
  `NODE_ENV=development|test`.
- **Downstream workaround:** `server/providers/email-file/` (a local provider, installed
  as a `file:` dependency). It writes each email to `.tmp/emails/*.json` and refuses to run when
  `NODE_ENV=production`. `server/tests/helpers/mailbox.ts` reads that folder, and
  `tests/helpers/global-setup.ts` empties it each run.
  **Delete once fixed:** the provider folder and its dependency line. Point the mailbox helper at
  the upstream provider's output.
- **Suggested fix:** ship `@strapi/provider-email-local` (or a `local` mode in `@strapi/email`) that
  writes `{to, from, subject, text, html}` as JSON to a configurable folder, and that refuses
  production.
- **Acceptance test:** with the local provider configured, sign up. A file for the address appears,
  containing a `/api/auth/verify-email?token=` link.

---

## EU-007: Sign-in settings can't be set as code

- **Severity:** Low (missing feature). **Downstream status:** in production.
- **Impact:** "Verification required", open sign-up and default roles live only in the admin, so a fresh environment boots with the wrong settings.
- **Repro:** Boot on an empty database: the settings are the defaults, and `config/plugins.ts` can't set them (`defineAuth` refuses them).
- **Upstream location:**
  - `server/src/engine/better-auth/define-auth.ts` refuses `requireEmailVerification`, `disableSignUp` and
    the password lengths.
  - `server/src/services/settings.ts` keeps them, and `signUp.defaultRoles`, in the core store.
- **Observed:** a project that needs "verification required", "open sign-up" and a specific default
  role can only get them through the admin. Nothing in a fresh database or a new environment sets
  them.
- **Expected:** a supported way to declare them in `config/plugins.ts`, shown read-only (locked) in
  the admin, as other config already is.
- **Downstream workaround:**
  - `server/src/bootstrap/auth-settings.ts` calls `service('settings').set(...)` on every start.
  - `server/src/bootstrap/roles.ts` creates the app's roles, syncs their permissions,
    and sets `signUp.defaultRoles` to the app's default role. It also adds `find`/`findOne` on `api::recipe.recipe`
    to the built-in **Public** role, add-only, and to the default role, so recipes are public read with or
    without a token. (A signed-in user holds only their own roles' permissions, never Public's, so
    a public read must be granted to every role that may call it with a token.)

  **Delete once fixed:** `auth-settings.ts`, and the default-roles part of `roles.ts`. Move both to
  config.
- **Suggested fix:** a `settings` key in the plugin config (`{ signUp: {...}, methods: {...} }`)
  that is merged over the stored document and marks those fields locked in the Sign-in page.
  Similarly, a `roles` key, or a documented `role.sync(file)` that is idempotent.
- **Acceptance test:** boot with `settings.signUp.requireEmailVerification: true` in config on an
  empty database. An unverified sign-in gets 403 `EMAIL_NOT_VERIFIED`, and the admin shows the
  setting locked.

---

## EU-009: `user.role` in Better Auth answers is always `"user"`, which is easy to mistake for the Strapi role

- **Severity:** Low (DX). **Downstream status:** in production.
- **Impact:** `user.role: "user"` in auth answers is easily mistaken for the Strapi role.
- **Repro:** Sign in a user holding a custom role: `user.role` is `"user"`.
- **Upstream location:** the Better Auth admin plugin, which the plugin installs for every project
  (`server/src/engine/better-auth/create-engine.ts`). It adds a `role` field to the user.
- **Observed:** `sign-in` and `get-session` answers carry `user.role: "user"` whatever the user's
  Strapi roles are.
- **Expected:** the field doesn't appear in client-facing answers, or it reflects the Strapi
  roles, or it's documented.
- **Downstream workaround:** none in code. `docs/contracts/auth-endpoints.md` tells the app to ignore
  it and use the app's own `GET /api/me` for the role.
- **Suggested fix:** strip Better Auth's `role` (and `banned`, `banReason`, `banExpires`) from user
  objects returned on `/api/auth/*`, or map it to the Strapi roles. At minimum, add a README note.
- **Acceptance test:** a user holding a custom role signs in. Either `user.role` is absent, or it
  lists that role.

---

## EU-011: Emailed links use `http://0.0.0.0:1337` when `server.url` is unset

- **Severity:** Low (DX). **Downstream status:** in production.
- **Impact:** Emailed links point at `0.0.0.0` and can't be opened from another device.
- **Repro:** Boot with `HOST=0.0.0.0` and no `server.url`, sign up: the link is `http://0.0.0.0:1337/api/auth/verify-email?...`.
- **Upstream location:** `server/src/engine/better-auth/server-origin.ts` (`resolveServerOrigin`),
  which falls back to `host:port`.
- **Observed:** with Strapi's default `HOST=0.0.0.0`, the verify and reset links are
  `http://0.0.0.0:1337/api/auth/...`, which can't be followed from another device. Only a boot
  warning about Secure cookies hints at it.
- **Expected:** a boot warning naming `server.url` when emails will contain links built from a
  wildcard host. Or refuse outside development.
- **Downstream workaround:** `server/config/server.ts` → `url: env('PUBLIC_URL', '')`, documented in
  `server/.env.example`.
  **Delete once fixed:** nothing; the config stays.
- **Suggested fix:** in `server/src/boot-warnings.ts`, warn when the resolved origin's host is `0.0.0.0` or
  `::`. Outside development, refuse to start while email verification or reset is enabled.
- **Acceptance test:** boot with `HOST=0.0.0.0` and no `url`. The warning names `server.url`.

---

## EU-010: A custom-scheme `redirectTo` is refused with 403 `INVALID_REDIRECT_URL`

- **Severity:** Low (docs (native clients)). **Downstream status:** in production.
- **Impact:** Native apps hit 403 on their first password reset with a custom-scheme redirect.
- **Repro:** `POST /api/auth/request-password-reset {email, redirectTo:"myapp://reset"}` → 403 `INVALID_REDIRECT_URL`.
- **Upstream location:** `better-auth/dist/api/middlewares/origin-check.mjs:60`, with origins from
  the plugin's `trustedOrigins`.
- **Observed:** `POST /api/auth/request-password-reset` with `redirectTo: "myapp://reset"` →
  403 `INVALID_REDIRECT_URL`. Native apps hit this first.
- **Expected:** documented, with the way to allow a scheme (`trustedOrigins: ['myapp://']`) and
  the security trade-off.
- **Downstream workaround:** the app omits `redirectTo`. Emailed links open the app as Android App
  Links (`/.well-known/assetlinks.json` served by the app).
  **Delete once fixed:** nothing.
- **Suggested fix:** a README section, "Native apps", covering Bearer tokens, `redirectTo` and
  custom schemes, and App Links / Universal Links for emailed links.
- **Acceptance test:** docs only.

---

## EU-008: Rate limiting is on in tests and breaks integration suites

- **Severity:** Low (docs (testing)). **Downstream status:** in production.
- **Impact:** Integration suites hit 429s and missing emails within a few tests.
- **Repro:** In a Jest suite, sign up and sign in ~20 users from 127.0.0.1: calls answer 429.
- **Upstream location:** `server/src/config/index.ts` → `rateLimit: { enabled: true }`, in every
  environment.
- **Observed:** an integration suite that signs up and signs in several users from 127.0.0.1 hits
  Better Auth's per-path limits within a few tests. Emails stop arriving, and calls answer 429.
- **Expected:** either the README says how to turn it off for tests, or `NODE_ENV=test` relaxes it.
- **Downstream workaround:** `server/config/plugins.ts` →
  `rateLimit: { enabled: env.bool('AUTH_RATE_LIMIT_ENABLED', true) }`, and the test harness sets
  it to `false` (`server/tests/helpers/env.ts`).
  **Delete once fixed:** nothing, if upstream only documents it.
- **Suggested fix:** document `rateLimit.enabled: false` for test environments, or default to off
  under `NODE_ENV=test`.
- **Acceptance test:** none needed in code if documented. Otherwise, under `NODE_ENV=test`, 20 rapid
  sign-ins from one address all answer non-429.

---

## EU-013: A client-supplied owner is refused, not ignored, on writes

- **Severity:** Low (DX). **Downstream status:** in production.
- **Impact:** Sync clients that send back what they read are refused instead of having the owner ignored.
- **Repro:** `PUT` an owned entry including its `owner` field → refused.
- **Upstream location:** `server/src/conditions/is-owner.ts` (`lockedFields`), and the core's
  write checks that reject locked fields.
- **Observed:** a sync client that sends back the entity it read (including `owner`) gets a refusal
  instead of a write. This forces every client to strip the field itself.
- **Expected:** an option on `is-owner` to drop the owner field from input silently. Refusing is a
  fine default.
- **Downstream workaround:** the `server/src/middlewares/strip-owner.ts` route middleware
  removes `owner` (and the app's server-owned fields) from `data` on per-user create and update.
  `server/src/middlewares/document/owner.ts` sets the owner from the request user on create.
  **Delete once fixed:** `owner` from the strip list, and `document/owner.ts`, if `is-owner`'s
  `stamp` is relied on alone.
- **Suggested fix:** `is-owner` param `onLockedInput: 'refuse' | 'ignore'` (default `'refuse'`).
- **Acceptance test:** with `'ignore'`, a create with `owner: <someone else>` returns 201 owned by
  the caller, and an update with `owner` changes nothing else.

---

## EU-014: A profile extension must repeat the plugin's `user` attribute

- **Severity:** Low (DX). **Downstream status:** in production.
- **Impact:** Extending the profile silently breaks it unless the plugin's `user` attribute is copied verbatim.
- **Repro:** Add `src/extensions/end-users/content-types/profile/schema.json` without the `user` relation: profiles no longer link to users.
- **Upstream location:** `server/src/content-types/profile/index.ts`. Its doc comment says an
  extension schema file replaces the attribute list as a whole.
- **Observed:** `src/extensions/end-users/content-types/profile/schema.json` must copy the `user`
  relation exactly (`oneToOne`, `required`, `configurable: false`). Leaving it out breaks the
  profile.
- **Expected:** project attributes merged with the plugin's own, or a boot error that names the
  missing `user` attribute.
- **Downstream workaround:**
  - `server/src/extensions/end-users/content-types/profile/schema.json` repeats `user` verbatim.
  - `server/src/lib/profile.ts` treats a profile with the app's fields empty as "not set up",
    because every user has a profile row from sign-up.

  **Delete once fixed:** the repeated `user` block.
- **Suggested fix:** in `server/src/register.ts`, merge the stock `user` attribute back into an extended
  profile schema. Refuse to boot if a project redefines it differently.
- **Acceptance test:** an extension schema without `user` boots, and a sign-up still creates the
  profile linked to its user.

---

## EU-012: `get-session` signed out answers 200 `null`, not 401

- **Severity:** Info (docs). **Downstream status:** in production.
- **Impact:** Clients that expect 401 for "signed out" misread the 200 `null`.
- **Repro:** `GET /api/auth/get-session` with no or an expired session → 200 `null`.
- **Upstream location:** Better Auth `getSession` behaviour, passed through by
  `server/src/controllers/auth.ts`.
- **Observed:** `GET /api/auth/get-session` with no session, or an expired or revoked one, → 200
  with the body `null`.
- **Expected:** documented. (Changing it would break Better Auth clients, so this is a docs entry.)
- **Downstream workaround:** none. The contract documents it, and
  `server/tests/auth/plugin.test.ts` pins it.
- **Suggested fix:** a README line under "Things to know".
- **Acceptance test:** docs only.

---

## EU-015: A custom route needs its action granted even with `is-authenticated`

- **Severity:** Info (docs). **Downstream status:** in production.
- **Impact:** A custom route with `is-authenticated` still answers 403 until its action is granted to a role.
- **Repro:** Add a custom route with only `plugin::end-users.is-authenticated` and no role granting its action → 403 for a signed-in user.
- **Upstream location:** README, "Route policies" ("The route still needs its action granted to the
  roles that call it").
- **Observed:** a `GET /api/me` route with only `plugin::end-users.is-authenticated` answers 403 to
  a signed-in user whose roles lack `api::me.me.find`. Projects expect the policy alone to be
  enough.
- **Expected:** an example in the README of granting a custom route's action (by role file or
  service call), and a dev-time warning when a route has end-users policies but no role holds its
  action.
- **Downstream workaround:** `server/src/bootstrap/roles.ts` grants `api::me.me.find` and the app's other custom-route actions to
  the app's roles.
  **Delete once fixed:** nothing; the grants stay.
- **Suggested fix:** the warning in `server/src/boot-warnings.ts`, plus the README example.
- **Acceptance test:** boot with a route that has `is-authenticated` and no role holding its action.
  One warning names the route.

---

## EU-016: No token gives 403 from the route permission before `is-authenticated` runs

- **Severity:** Info (docs). **Downstream status:** in production.
- **Impact:** Clients see 403 (not `AUTHENTICATION_REQUIRED`) for "no token" on custom routes.
- **Repro:** Call a custom route with an end-users policy and no `Authorization` header → 403 `ForbiddenError`.
- **Upstream location:** core's Content API authorize step (the Public role), which runs before
  route policies.
- **Observed:** with no `Authorization` header, a custom route that Public lacks answers 403
  `ForbiddenError`. The policy's `AUTHENTICATION_REQUIRED` is never returned there, although the
  README's policy table suggests it. A bad token answers 401.
- **Expected:** documented. Or grant every custom route with an end-users policy to Public at the
  route level, so the policy produces `AUTHENTICATION_REQUIRED`.
- **Downstream workaround:** none in code. The app's contract treats 403 with no token as
  "signed out" .
- **Suggested fix:** a README note in "Route policies".
- **Acceptance test:** docs only.

---

## EU-028: The lockout counter keys rows on an unsalted SHA-256 of the identifier

- **Severity:** Low (privacy). **Downstream status:** in production (our SEC-066).
- **Impact:** a database or backup reader can recover which emails, usernames or phone numbers had
  recent failed sign-ins, by hashing candidates. The rows are short-lived (pruned after
  `durationMinutes`), so the exposure is a recent window, not a history.
- **Upstream location:** `engine/better-auth/lockout-counter.ts`, which keys rows
  `lockout:<sha256 of the normalized identifier>` in `eu_lockout_counters`.
- **Observed:** the key is a plain SHA-256. Emails and phone numbers are small, guessable spaces,
  so the hash can be reversed by enumeration.
- **Expected:** a keyed hash, so a stored row says nothing without a server secret.
- **Downstream workaround:** none. The vendored plugin stays unpatched (EU-027). Our own attempt
  counters already use a keyed hash (Nokaru's `lib/shared-attempts.ts`, an HMAC under a key derived
  from `server.app.keys` with its own label).
- **Suggested fix:** HMAC-SHA-256 the identifier under a secret from plugin config, or one derived
  from `server.app.keys` with a dedicated label (for example `end-users lockout v1`). Fail closed
  when no keys are configured. Existing rows can simply expire, since they're pruned after
  `durationMinutes`.
- **Acceptance test:** a stored key for a known identifier isn't its plain SHA-256. A lockout still
  trips at `maxAttempts` and ends after `durationMinutes`.

---

## Local patches

None. Nothing under the vendored plugin differs from upstream `1677fae`, and
`server/patches/end-users/` doesn't exist: every workaround above is a host-side shim, not a patch.
A future patch would be committed there as `NNN-<slug>.patch` (a diff against `1677fae`) and
referenced from its entry.

---

## Appendix A: Behaviour worth documenting

- `GET /api/auth/get-session` without a session answers **200 with `null`**, not 401 (EU-012).
- `user.role` in Better Auth's answers is always `"user"` (EU-009).
- A custom-scheme `redirectTo` is refused with 403 `INVALID_REDIRECT_URL` (EU-010).
- Emailed links are built from `server.url`. With none set they use `http://0.0.0.0:1337` (EU-011).
- A malformed email on sign-up answers 400 `VALIDATION_ERROR`, not `INVALID_EMAIL`.
- A password reset signs out every session of the user, including the Bearer token from before.
- "Is the owner" on a one-way `manyToOne` to `plugin::end-users.user` works as hoped: it scopes
  `find`/`findOne`/`update`, stamps the owner on create, and gives other users' entries a 404.
- Not the plugin, but every offline-sync project will need it: Strapi's `unique: true` is a check
  before the insert, so parallel creates race past it. `column: { unique: true }` adds the
  database index, and the app maps both failures to 409.

## Appendix B: Services we use

| Need | Service and method |
|---|---|
| Create a role | `strapi.plugin('end-users').service('role').create({ name, description, permissions })` (always a `custom` role) |
| Read a role with its permissions and revision | `service('role').get(documentId)` |
| Change a role's permissions | `service('role').update(documentId, { revision, permissions: { create, update, delete } })` (optimistic: a stale `revision` throws `ROLE_CHANGED`) |
| Roles of a user | `service('role').getForUser(userDocumentId)` |
| Default role of new users | `service('settings').set({ signUp: { defaultRoles: [roleDocumentId] } })` (Authenticated when empty) |
| Give a user a role | `service('user').update(userDocumentId, { data: { roles: { set: [{ documentId }] } } })` (core service of `plugin::end-users.user`) |
| A user's profile | `service('profile').findForUser(userDocumentId)` / `updateForUser(userDocumentId, { data })` |

The role service has no find-by-name, so the app queries `plugin::end-users.role` directly for that.
