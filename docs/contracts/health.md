# Health contract: `GET /api/health`

Status: **confirmed** by `server/tests/api/health.test.ts`, `tests/lib/build-info.test.ts` and
`tests/lib/source-fingerprint.test.ts`.
Owner: Server session.

`GET /api/health` needs no token, ignores a bad one, and answers **200** with exactly these keys
(`commit` and `source` are optional in the shared `HealthResponse`, so the app still accepts a server
built before they existed):

```json
{ "ok": true, "strapiVersion": "0.0.0-experimental.…", "serverTime": "2026-11-29T08:00:00.000Z", "commit": "1aba4b0", "source": "sha256:3f…(64 hex)" }
```

| Key | Meaning |
|---|---|
| `ok` | always `true` when the server answers |
| `strapiVersion` | the Strapi core version |
| `serverTime` | the server's clock (ISO, UTC); the app can compare it with its own |
| `commit` | **the short git SHA (7 characters) of the running build**, or `"unknown"` when the build couldn't tell. The repository is public, so this reveals nothing private. Compare it with `main` to know whether a deploy has landed |
| `source` | **the server's source fingerprint**: `sha256:` and 64 lower-case hex characters, or `"unknown"` when the build couldn't compute it. production-verify compares it with the value it computes from the promoted commit (docs/ops/production-branch.md §3a); `"unknown"` or a missing key fails that check |

**Where `commit` comes from:** `scripts/write-build-info.mjs` runs in `prebuild` and writes
`server/build-info.json` (git-ignored). It takes, first found:
1. a commit variable of the build environment (`COMMIT_SHA`, `GIT_COMMIT_SHA`, `SOURCE_VERSION`,
   `GITHUB_SHA`, Koyeb's, and others). Strapi Cloud documents none, so the build log lists the
   names of any commit-like variables it saw;
2. `server/commit-archive.txt`, which `git archive` fills in (`export-subst` in
   `server/.gitattributes`). GitHub's tarball and zip downloads are made by `git archive`, so a
   build from one, with no `.git` at all, still has its SHA. In a checkout the file holds the
   literal placeholder `$Format:%H$`, which isn't a SHA and is ignored. It comes before git
   because the git sources walk up parent directories, so an archive extracted inside another
   checkout would otherwise report that checkout's HEAD;
3. `git rev-parse --short HEAD`;
4. the checkout's `.git` files, read without the git binary (#516);
5. `unknown`.

It never fails the build. At runtime `/api/health` reads `build-info.json`, else
`commit-archive.txt`, else a commit variable of the running environment, else `unknown`. A server
started without building (local `develop`) answers `unknown`.

## The source fingerprint (`source`)

One script computes it on both sides: `server/scripts/source-fingerprint.mjs`.

- **On the host:** `prebuild` runs `write-build-info.mjs`, which calls the script once and stores
  the value as `source` in `build-info.json`. `/api/health` only reads that file (once, then
  cached); it never walks the source tree per request.
- **In CI:** from a checkout of the promoted commit, `node server/scripts/source-fingerprint.mjs`
  (or `node scripts/source-fingerprint.mjs [server folder]` from `server/`) prints the value and a
  newline, nothing else, and exits 0; any error exits non-zero. It uses Node built-ins only, so
  it needs no `npm install`. The same tree gives the same value, from a git checkout or an
  extracted GitHub tarball (`commit-archive.txt`, the one file `git archive` rewrites, is outside
  the include list).

**`GET /api/health?parts=1`** (exactly `parts=1`), **only while `NOKARU_HEALTH_PARTS` is set**
(`1`, `true`, `yes` or `on`; off by default, read per request, so no restart), adds one key,
`sourceParts`: the fingerprint split by folder, from `build-info.json`, or `null` when the build
wrote none. Unset, or without the parameter, the answer keeps exactly the keys above; the app never
sends it. Turn it on only while finding why a host's `source` differs, then unset it (Security on
#686).

```json
"sourceParts": { "config": { "files": 8, "sha256": "a1…(64 hex)" }, "config/server.ts": { "files": 1, "sha256": "…" }, "src": { … }, "src/api": { … }, "src/api/meal-entry": { … } }
```

There's one part per include root and one per entry down to three levels (`src`, `src/api`,
`src/api/meal-entry`, `config/server.ts`). Each part has `files`, how many fingerprinted files it
holds, and `sha256`, the SHA-256 of its own entries' `<path>\0<sha256>\n` lines (the same lines the
value hashes). Paths of the server's own source folders and hashes only. `node
server/scripts/source-fingerprint.mjs --parts server` prints `{ source, sourceParts }` for a
checkout, so comparing the two names the folder a host changed, with no build log: a part whose
hash differs and whose `files` match was rewritten, and a different `files` means a file was added
or removed.

**When the host's value differs**, the build log also says which file. `write-build-info.mjs` prints
every file it hashed, once per build: a `[build-info] files <count>` line, then one
`[build-info] file <sha256> <path>` line per file, in hashing order. Paths and hashes only: never a
file's content or an environment variable. `node server/scripts/source-fingerprint.mjs --list server`
prints the same lines for a checkout, then the value. The value is the SHA-256 of exactly those
entries, so the two lists diff to the file that differs (see `docs/deploy-strapi-cloud.md`).

**The input is an include list**, relative to `server/`: `src/`, `config/`, `database/`,
`providers/`, `data/`, `tsconfig.json`. Nothing outside it counts, so files a host or the build
adds (`.npmrc`, `.env*`, `build-info.json`) never change it. Inside those folders, `node_modules`,
`dist`, `build`, `.cache`, `.strapi` and `coverage` are skipped, symlinks are skipped (never
followed), and so is `config/env/production/`, which Strapi Cloud writes during its build (seen
with `?parts=1` on #686; the repository never commits there).

**`package.json` and `package-lock.json` are not in it** (the PM's decision, #686): Strapi Cloud
rewrites both when it installs its own packages, so they could never match. So production-verify
doesn't cover a dependency-only change. That promotion keeps the same value, and verify passes as
soon as health answers. For those, the owner checks in Strapi Cloud → Deployments that the deploy of production's head finished, and tells the PM, before release-publish (a person's step: no workflow reads Cloud's deploy status, and only the owner can see it). A test fails if either file, or anything under `config/env/production/`, comes back into
the set, and another checks that the files it hashes are exactly the files git tracks under the
list.

**The value:** `sha256:` and the SHA-256 (hex) of the lines `<path>\0<SHA-256 hex of the file's bytes>\n`, one per
file, paths with `/`, sorted by code unit. File modes and times don't
change it; any byte of an included file, a new file or a rename does. A server started without
building (local `develop`) answers `unknown`.
