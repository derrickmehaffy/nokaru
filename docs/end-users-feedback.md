# Feedback on the experimental end-users plugin

Notes from building Nokaru's server on `@strapi/plugin-end-users` at strapi/strapi `898ca17`
(draft PR strapi/strapi#28503), with every `@strapi/*` package at
`0.0.0-experimental.898ca17fdc380f670f306be159b15cd4ef13f123`. Written for the plugin's authors.
No local patches were needed so far.

## Getting it running

- **Not on npm, so it has to be built.** The package's `exports` point at `dist/`, and the build
  uses the monorepo's `rollup.utils.mjs`, which lives outside the plugin folder. Vendoring the folder
  is not enough: we reproduced that rollup config in `server/scripts/build-end-users.mjs`. A
  published experimental tarball (like the core packages have) would remove this step.
- **Its `package.json` depends on `@strapi/utils: 5.64.0`**, not the experimental build it needs.
  Installing it with `file:` would nest a stable `@strapi/utils` under the plugin, so we load it with
  `resolve` and symlink `node_modules/@strapi/plugin-end-users` ourselves so that `config/plugins.ts`
  can import `@strapi/plugin-end-users/auth`.
- **Type declarations** are built with the monorepo's shared `tsconfig` package, so a project that
  vendors the plugin gets no types for `/auth` and `/auth/plugins`. We declared the two functions we
  use by hand.
- **Jest.** Better Auth and its peers are ESM-only. Node 24 can `require()` them, but Jest's module
  registry cannot, and Strapi's config loader then reports `Unknown error` (the real `SyntaxError`
  comes from another realm, so `instanceof Error` fails in `load-config-file`). Fix on our side:
  compile those packages with swc in Jest (`transformIgnorePatterns`). A sentence in the README for
  projects that test with Jest would save time, and so would `load-config-file` keeping the original
  message when the thrown value is not an `Error` of its realm.
- **`NODE_ENV=test` needs a real `END_USERS_SECRET`.** Documented, and it works; our harness
  generates one per run.

## Configuration

- **There is no local or file email provider** to read the emails the plugin sends in development
  and tests. We wrote a tiny one (`server/providers/email-file`, writes JSON files). Something like
  it shipped with the plugin or `@strapi/email` would make the flows testable out of the box.
- **"Require email verification", sign-up and default roles are database settings**, refused by
  `defineAuth()`. That is the right default for admins, but a project that wants them as code has to
  call `strapi.plugin('end-users').service('settings').set(...)` at bootstrap. We do that on every
  start (`server/src/bootstrap/auth-settings.ts`, `roles.ts`). A documented "settings as code"
  option, or a way to lock a setting from config the way other config shows read-only in the admin,
  would make this explicit.
- **Rate limiting is on in every environment**, so an integration test suite that signs up many
  users from 127.0.0.1 hits Better Auth's sign-in limit within a few tests. `rateLimit.enabled:
  false` in the test environment fixes it; worth a line in the README.

## Behaviour worth documenting

- `GET /api/auth/get-session` without a session answers **200 with `null`**, not 401.
- `user.role` in Better Auth's answers is always `"user"` (from the admin plugin it installs). It is
  easy to mistake for the Strapi role; a client has to call its own endpoint for that.
- `request-password-reset` with a custom-scheme `redirectTo` (`myapp://…`) is refused with 403
  `INVALID_REDIRECT_URL` unless the scheme is in `trustedOrigins`. Native apps will hit this.
- The emailed links are built from `server.url`; with none set they use `http://0.0.0.0:1337`.

## Services we use (task A4)

| Need | Service and method |
|---|---|
| Create a role | `strapi.plugin('end-users').service('role').create({ name, description, permissions })` (always a `custom` role) |
| Read a role with its permissions and revision | `service('role').get(documentId)` |
| Change a role's permissions | `service('role').update(documentId, { revision, permissions: { create, update, delete } })` (optimistic: a stale `revision` throws `ROLE_CHANGED`) |
| Roles of a user | `service('role').getForUser(userDocumentId)` |
| Default role of new users | `service('settings').set({ signUp: { defaultRoles: [roleDocumentId] } })` (Authenticated when empty) |
| Give a user a role | `service('user').update(userDocumentId, { data: { roles: { set: [{ documentId }] } } })` (core service of `plugin::end-users.user`) |

The role service has no find-by-name; we query `plugin::end-users.role` directly for that.
