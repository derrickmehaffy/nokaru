# Contributing

Thanks for looking. Nokaru is a small personal project, so replies may take a while, and some ideas
will stay out on purpose to keep it simple. Bugs and ideas go in
[issues](https://github.com/derrickmehaffy/nokaru/issues); security problems don't (see
[Security](#security)).

By taking part you agree to follow the [Code of Conduct](CODE_OF_CONDUCT.md).

## Set up

- **Toolchain:** Node 24 (`nvm use 24`) and npm. For the app on a device or emulator, the Android
  SDK and a dev client: [docs/dev-environment.md](docs/dev-environment.md).
- **Server:** [server/README.md](server/README.md) runs Strapi locally on SQLite. Copy
  `server/.env.example` to `server/.env`; never commit `.env`.
- Each package has its own `package-lock.json`: run `npm ci` inside the folder you work in.

## Layout

| Path | What |
|---|---|
| `app/` | The Android app (Expo, React Native, TypeScript) |
| `server/` | The Strapi 5 server; `server/src/shared/` is pure TypeScript shared with the app (`@nokaru/shared`) |
| `site/` | The nokaru.app website (Astro, static) |
| `design/` | Brand files |
| `docs/` | Contracts between the app and server, setup and release docs |
| `.github/` | Workflows, their scripts, labels and templates |

A change that touches the app/server contract updates `docs/contracts/` in the same PR.

## Tests

Run what CI runs, in the folder you changed:

```bash
cd app && npm ci && npm run typecheck && npm run lint && npm test
cd server && npm ci && npm run typecheck && npm run lint && npm test
cd site && npm ci && npm run build
node --test .github/scripts/*.test.mjs   # the PR title and label scripts
```

- `npm run test:tz` (app and server) runs the date tests in several time zones. Run it when you
  touch dates, days or week boundaries. The app's zones include America/Los_Angeles, behind UTC,
  and CI also runs the whole app suite there (`app-tests-owner-tz`).
- New behaviour comes with a test; a bug fix comes with a test that fails without it.
- **Checks:** every PR runs `app-checks`, `server-checks` and `pr-title`. All three must pass
  before merging.

## Issues and the roadmap

Every bug, idea and open question is an issue, filed with one of four forms:

- **Bug report:** something doesn't work as it should.
- **Feature request:** something new.
- **Enhancement:** a change to something that already exists.
- **Research:** a question to answer before building, such as how other apps handle something.

Each form sets a `type:` label and `triage`; the maintainer then sets the area, the priority and
where it sits on the roadmap. Issues are public: use made-up figures, and leave out personal and
health data.

**A feat or fix PR closes an issue:** write `Closes #N` under "Linked issue" (or `Refs #N` when it's
only part of the work). docs, test, ci and chore PRs may say "None". The `issue-link` check warns
when a feat or fix PR has no link; it doesn't block the merge.

Security problems never go in an issue: see [Security](#security).

## Pull requests

- One change per PR, small enough to review in one sitting.
- Fill in the PR template: what changed, how you tested it, screenshots for UI changes.
- **PRs are squash-merged.** Your branch's commits can be messy; the PR title is what lands on
  `main`. The one exception is a release PR (`release/vX.Y.Z` → main), which is merged with a merge
  commit after it's published ([docs/release-github.md](docs/release-github.md)).
- **No secrets and no personal data,** anywhere: code, tests, fixtures, screenshots, logs or the PR
  text. Use made-up names and values in tests, and redact real ones from screenshots and logs.
  That includes health data: weights, meals, steps.

## Pull request titles

The PR title becomes the commit on `main` and the line in the release notes. The `pr-title` check
enforces [Conventional Commits](https://www.conventionalcommits.org/):

```
type(scope)!: subject
```

- **type** (required): `feat`, `fix`, `perf`, `refactor`, `docs`, `test`, `build`, `ci`, `chore`,
  `revert` or `release`.
- **scope** (optional): `app`, `server`, `shared`, `site`, `mcp`, `ci`, `deps` or `release`.
  Leave it out when a change spans several areas.
- **`!`** (optional), right before the colon, marks a breaking change. A `BREAKING CHANGE:` line
  in the PR description does the same.
- **subject:** what the change does, starting with a lowercase letter or an acronym of 2 to 5
  capitals (`APK`, `MCP`), with no full stop at the end. One space after the colon.
- **72 characters at most**, the whole title.

| Good | Not accepted, and why |
|---|---|
| `feat(app): daily steps from health connect` | `app: daily steps` (`app` is a scope, not a type) |
| `fix(server): keep a failed estimate's numbers` | `fix(server): Keep the numbers.` (capital, full stop) |
| `feat(server)!: remove the v0 sync cursor` | `feat(ui): new chart` (`ui` isn't a scope) |
| `docs: explain the release checklist` | `Fix the release checklist` (no type) |
| `chore(deps): bump astro to 7.5.0` | `chore(deps):bump astro` (no space after the colon) |
| `fix(app): APK install note` | `fix(app): Apk install note` (capital that isn't an acronym) |

Fix a failing title by editing it on the PR: the check runs again on its own.

The title also sets labels: `feat` → `semver:minor`, `fix`/`perf` → `semver:patch`, a breaking
change → `semver:major`, docs, tests and other chores → `changelog:skip`, and the scope →
`area:<scope>`. Add a different `semver:*` label by hand to override the bump. Details:
[docs/release-labels.md](docs/release-labels.md).

## Licence: inbound = outbound

Nokaru is licensed under the [GNU AGPL-3.0](LICENSE). By opening a pull request, you agree that
your contribution is licensed under the same licence, AGPL-3.0, and that you have the right to
license it that way. There is no separate contributor agreement.

- Code copied from elsewhere must be under a compatible licence, keep its notices, and say where it
  came from in the PR.
- Vendored third-party code keeps its own licence in its folder (`LICENSE` or `VENDORED.md`).

## Security

Don't open a public issue for a security problem. Report it privately from the repository's
[Security tab](https://github.com/derrickmehaffy/nokaru/security/advisories/new)
(private vulnerability reporting).
