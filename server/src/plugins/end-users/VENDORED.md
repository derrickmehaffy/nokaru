# Vendored: `@strapi/plugin-end-users`

| | |
|---|---|
| Upstream | https://github.com/strapi/strapi, `packages/plugins/end-users` (draft PR strapi/strapi#28503) |
| Commit | `1677faee8a888398519c2e721228bb596101efc9` |
| Vendored on | 2026-12-01 (re-vendored from `898ca17`; the only change upstream was `publishConfig` in `package.json`) |
| License | MIT Expat (see `LICENSE`; the folder has no `ee/` directory) |
| Local patches | **none**. Every file here is byte-for-byte the upstream folder at that commit. |

## How it was fetched

```bash
gh api repos/strapi/strapi/tarball/1677faee8a888398519c2e721228bb596101efc9 > strapi.tgz
tar -xzf strapi.tgz strapi-strapi-1677fae/packages/plugins/end-users
```

The whole folder was copied, tests and dev scripts included, so a diff against upstream is empty.

## How it is built

The plugin is not published to npm, and its `package.json` exports point at `dist/`, so it has to be
built before Strapi can load it. `server/scripts/build-end-users.mjs` (`npm run build:plugins`)
runs rollup with the plugin's own `rollup.config.mjs` inputs and the plugin chain of the monorepo's
`rollup.utils.mjs` (swc, json, node-resolve, commonjs, image, html, dynamic-import-vars; CJS and ESM,
`preserveModules`). That file lives outside the plugin folder, so the script reproduces it. The
rollup toolchain is pinned to the versions in the monorepo's root `package.json` at the same commit.

`dist/` is git-ignored. `prebuild`, `predevelop`, `prestart`, `pretest` and `pretypecheck` run the
build, which is skipped when `dist/` is newer than every source file.

The script also links `node_modules/@strapi/plugin-end-users` to this folder, so
`config/plugins.ts` imports `@strapi/plugin-end-users/auth` and `/auth/plugins` by the names the
plugin's docs use. Strapi loads the plugin through `resolve: './src/plugins/end-users'`.

The plugin's runtime `dependencies` are installed by `server/package.json` at the exact versions the
plugin lists, except `@strapi/utils`, which is pinned to the experimental core build like every other
`@strapi/*` package.

Type declarations are not built (upstream builds them with the monorepo's shared `tsconfig`
package); `server/types/end-users.d.ts` declares the few entry points the project imports.

## Updating

Replace the folder with the one at the new commit, update the table above, and run
`npm run build:plugins -- --force && npm test`.
