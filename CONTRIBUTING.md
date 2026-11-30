# Contributing

Thanks for looking. Nokaru is a small personal project, so replies may take a while, and some ideas
will stay out on purpose to keep it simple. Bugs and ideas go in
[issues](https://github.com/derrickmehaffy/nokaru/issues).

- **Setup:** [docs/dev-environment.md](docs/dev-environment.md).
- **Licence:** contributions are under the [AGPL-3.0](LICENSE), like the rest of the repository.
- **Checks:** every PR runs `app-checks`, `server-checks` and `pr-title`. All three must pass
  before merging.

## Pull request titles

PRs are **squash-merged**, so the PR title becomes the commit on `main` and the line in the release
notes. The `pr-title` check enforces [Conventional Commits](https://www.conventionalcommits.org/):

```
type(scope)!: subject
```

- **type** (required): `feat`, `fix`, `perf`, `refactor`, `docs`, `test`, `build`, `ci`, `chore`,
  `revert` or `release`.
- **scope** (optional): `app`, `server`, `shared`, `site`, `mcp`, `ci`, `deps` or `release`.
  Leave it out when a change spans several areas.
- **`!`** (optional), right before the colon, marks a breaking change. A `BREAKING CHANGE:` line
  in the PR description does the same.
- **subject:** what the change does, starting with a lowercase letter, with no full stop at the
  end. One space after the colon.
- **72 characters at most**, the whole title.

| Good | Not accepted, and why |
|---|---|
| `feat(app): daily steps from health connect` | `app: daily steps` (`app` is a scope, not a type) |
| `fix(server): keep a failed estimate's numbers` | `fix(server): Keep the numbers.` (capital, full stop) |
| `feat(server)!: remove the v0 sync cursor` | `feat(ui): new chart` (`ui` isn't a scope) |
| `docs: explain the release checklist` | `Fix the release checklist` (no type) |
| `chore(deps): bump astro to 7.5.0` | `chore(deps):bump astro` (no space after the colon) |

Fix a failing title by editing it on the PR: the check runs again on its own.

The title also sets labels: `feat` → `semver:minor`, `fix`/`perf` → `semver:patch`, a breaking
change → `semver:major`, docs, tests and other chores → `changelog:skip`, and the scope →
`area:<scope>`. Add a different `semver:*` label by hand to override the bump. Details:
[docs/release-labels.md](docs/release-labels.md).
