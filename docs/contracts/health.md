# Health contract: `GET /api/health`

Status: **confirmed** by `server/tests/api/health.test.ts` and `tests/lib/build-info.test.ts`.
Owner: Server session.

`GET /api/health` needs no token, ignores a bad one, and answers **200** with exactly these keys
(`commit` is optional in the shared `HealthResponse`, so the app still accepts a server built before
it existed):

```json
{ "ok": true, "strapiVersion": "0.0.0-experimental.…", "serverTime": "2026-11-29T08:00:00.000Z", "commit": "1aba4b0" }
```

| Key | Meaning |
|---|---|
| `ok` | always `true` when the server answers |
| `strapiVersion` | the Strapi core version |
| `serverTime` | the server's clock (ISO, UTC); the app can compare it with its own |
| `commit` | **the short git SHA (7 characters) of the running build**, or `"unknown"` when the build couldn't tell. The repository is public, so this reveals nothing private. Compare it with `main` to know whether a deploy has landed |

**Where `commit` comes from:** `scripts/write-build-info.mjs` runs in `prebuild` and writes
`server/build-info.json` (git-ignored). It takes, first found:
1. a commit variable of the build environment (`COMMIT_SHA`, `GIT_COMMIT_SHA`, `SOURCE_VERSION`,
   `GITHUB_SHA`, Koyeb's, and others). Strapi Cloud documents none, so the build log lists the
   names of any commit-like variables it saw;
2. `git rev-parse --short HEAD`;
3. `unknown`.

It never fails the build. A server started without building (local `develop`) also answers
`unknown`.
