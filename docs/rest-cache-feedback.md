# rest-cache plugin: downstream issues and workarounds (Nokaru)

**For the maintainer of `@strapi-community/plugin-rest-cache`.**

- **Who wrote this:** the Nokaru server build, a downstream consumer.
- **Upstream ref:** `@strapi-community/plugin-rest-cache@5.1.0` and `provider-rest-cache-memory@5.1.0` from npm. Strapi core is `0.0.0-experimental.898ca17fdc380f670f306be159b15cd4ef13f123`, on Node 24.
- **Downstream repo:** github.com/derrickmehaffy/nokaru, folder `server/`. Only `api::recipe.recipe` is cached, with the memory provider.
- **How to use this file:** work the entries in priority order, and check each against current `main` first.

## Summary

| ID | Title | Kind | Priority | Nokaru workaround | Status |
|---|---|---|---|---|---|
| RC-001 | The fixes on `main` (#248, #251, #258, up to `fdfb747`) aren't on npm, and a git dependency isn't possible | missing release | P1 | no (on 5.1.0) | open |
| RC-002 | The peer `@strapi/strapi ^5.0.0` rejects experimental core builds | DX | P2 | yes | open |
| RC-003 | The memory provider's dynamic `import('quick-lru')` breaks Jest | DX | P3 | yes | open |
| RC-004 | A test run doesn't exit after `strapi.destroy()` once the plugin is loaded | DX | P3 | yes | open |
| RC-005 | `@strapi/sdk-plugin` is a peer dependency, so npm installs a build tool into every app | DX | P3 | no | open |

---

## RC-001: The fixes on `main` aren't on npm, and a git dependency isn't possible

- **Upstream location:** the repo is a pnpm workspace (`packages/plugin-rest-cache`,
  `packages/provider-rest-cache-memory`). The latest npm release is 5.1.0. `main` at `fdfb747`
  carries #248 (undefined options), #251 (cache-key collision with query-string keys) and #258
  (stale read after purge).
- **Observed:**
  - npm can't install a package from a subfolder of a git repo.
  - The plugin also depends on `provider-rest-cache-memory` with a workspace version.
  - So "pin a git commit" isn't an option for an npm app.
- **Expected:** a 5.1.1 (or 5.2.0) release with those fixes.
- **Nokaru workaround:** none. It runs on 5.1.0 with `keys.useQueryParams: true`, which #251
  concerns. **Delete once fixed:** bump `server/package.json` to the release, and keep the exact pin.
- **Suggested fix:** cut a release from `main` with release-please (the repo already has its config).
- **Acceptance test:** `npm view @strapi-community/plugin-rest-cache version` shows the release,
  and its `dist` contains the #251 fix.

## RC-002: The peer `@strapi/strapi ^5.0.0` rejects experimental core builds

- **Upstream location:** `packages/plugin-rest-cache/package.json` → `peerDependencies`.
- **Observed:** `npm i @strapi-community/plugin-rest-cache@5.1.0` against
  `@strapi/strapi@0.0.0-experimental.<sha>` fails with ERESOLVE. A `0.0.0-*` prerelease never
  satisfies `^5.0.0`.
- **Expected:** experimental and nightly core builds install without forcing.
- **Nokaru workaround:** `server/package.json` →
  `"overrides": { "@strapi-community/plugin-rest-cache": { "@strapi/strapi": "$@strapi/strapi" } }`.
  No `--legacy-peer-deps`. **Delete once fixed:** the `overrides` entry.
- **Suggested fix:** widen the peer to `^5.0.0 || >=0.0.0-experimental <1`, or mark it in
  `peerDependenciesMeta` as optional (Strapi loads the plugin, not the other way round).
- **Acceptance test:** a clean `npm install` of the plugin into an app on an experimental core
  build succeeds with no flags and no overrides.

## RC-003: The memory provider's dynamic `import('quick-lru')` breaks Jest

- **Upstream location:** `provider-rest-cache-memory/dist/MemoryCacheProvider.js:31` →
  `await import('quick-lru')` (`quick-lru` v7 is ESM only).
- **Observed:** booting Strapi inside Jest (the documented Strapi test setup) fails on every
  request with "A dynamic import callback was invoked without --experimental-vm-modules".
- **Expected:** the provider loads under Jest without extra configuration.
- **Nokaru workaround:** `server/jest.config.ts` compiles `@strapi-community`, `quick-lru`,
  `keyv`, `@keyv` and `cache-manager` with `@swc/jest` (`transformIgnorePatterns`).
  **Delete once fixed:** those five names in the pattern.
- **Suggested fix:** pin `quick-lru@6` (CommonJS), or use `lru-cache` (dual CJS/ESM), so the
  provider can `require()` it.
- **Acceptance test:** a Jest test that boots Strapi with the memory provider and sends one GET to
  a cached route passes with Jest's defaults.

## RC-004: A test run doesn't exit after `strapi.destroy()` once the plugin is loaded

- **Upstream location:** the memory provider, or the plugin's `destroy()`. Not yet narrowed down.
- **Observed:** after the last test file calls `strapi.destroy()`, the Jest process stays alive
  (more than 10 minutes). It did not do this before the plugin was added. The cause is likely a
  timer or open handle in the memory store.
- **Expected:** `destroy()` releases every timer and handle.
- **Nokaru workaround:** `forceExit: true` in `server/jest.config.ts`.
  **Delete once fixed:** that line.
- **Suggested fix:** in the plugin's `destroy`, call the provider's shutdown. In the memory
  provider, clear intervals (or `unref()` them) and disconnect the `keyv`/`cache-manager` store.
- **Acceptance test:** boot and destroy Strapi with the memory provider in a Node script. The
  process exits by itself (`--detect-open-handles` reports nothing).

## RC-005: `@strapi/sdk-plugin` is a peer dependency, so npm installs a build tool into every app

- **Upstream location:** `packages/plugin-rest-cache/package.json` → `peerDependencies["@strapi/sdk-plugin"]`.
- **Observed:** npm 7+ installs missing peers, so every app that installs the plugin also gets
  `@strapi/sdk-plugin` and its tree.
- **Expected:** build tooling stays in the plugin's `devDependencies`.
- **Nokaru workaround:** none (it's harmless, just extra install weight).
- **Suggested fix:** move `@strapi/sdk-plugin` to `devDependencies`.
- **Acceptance test:** `npm ls @strapi/sdk-plugin` in a fresh app with the plugin shows nothing.

---

## Not checked yet

- The plugin's admin settings page and purge buttons at runtime. `strapi build` bundles them
  (exit 0), but opening them needs an admin account, which hasn't been done here.

## Appendix: how Nokaru uses it

- Config (`server/config/plugins.ts`): memory provider with `maxSize: 500` (entries, not bytes),
  `maxAge: 3600000`, `enableEtag`, `enableXCacheHeaders` and `keys.useQueryParams`;
  `contentTypes: ['api::recipe.recipe']` only.
- Recipe `find`/`findOne` are granted to the Public role, and the app calls them without a token,
  so the default `hitpass` caches them. A request with a token or a cookie is `HITPASS`.
- Invalidation is by Document Service writes (tested). The recipe seed also calls
  `cacheStore.clearByUid('api::recipe.recipe', {}, true)`.
- The cache is per instance and is lost on restart. With more than one instance, each could serve
  stale data for up to `maxAge`.
