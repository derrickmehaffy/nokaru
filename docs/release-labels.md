# PR titles, labels and milestones

How a PR's title and labels feed a release. The title rules are in
[CONTRIBUTING.md](../CONTRIBUTING.md#pull-request-titles); this page is for whoever maintains the
workflows and the release pipeline.

## Titles

`pr-title` (`.github/workflows/pr-title.yml`) checks every PR title against
`type(scope)!: subject`. The rules live in `.github/scripts/pr-title.mjs` and are tested by
`.github/scripts/pr-title.test.mjs`. We squash-merge with the PR title as the commit title, so every
commit on `main` from now on has a valid type.

## Labels set from the title

`pr-labels` (`.github/workflows/pr-labels.yml`) runs on the same PR events and sets:

| Title | Labels |
|---|---|
| `feat` | `semver:minor` |
| `fix`, `perf` | `semver:patch` |
| `!` before the colon, or a `BREAKING CHANGE:` footer in the PR body | `semver:major` (wins over the two above, whatever the type) |
| `docs`, `test`, `ci`, `chore`, `build`, `refactor` | `changelog:skip` |
| `release` | `release` |
| `revert` | no semver label: set one by hand if the revert should bump |
| a scope, e.g. `(server)` | `area:server` |

- **It only changes labels it added itself.** It works that out from the PR's events: a label whose
  last `labeled` event was by `github-actions[bot]` is its own. Anything a person added stays.
- **A `semver:*` label set by hand wins.** pr-labels then adds no other `semver:*` label and removes
  its own. To override the title, add the label you want; to go back to the title's, remove yours.
- **A title edit updates the labels:** `fix(app)` → `feat(server)` swaps `semver:patch` and
  `area:app` for `semver:minor` and `area:server`.
- **A label with no `labeled` event** (rare: events can be missing) counts as the bot's, except a
  `semver:*` label that differs from the title's: that one counts as set by hand, and wins.
- **An invalid title changes nothing.** The `pr-title` check says what to fix.
- **Fork PRs are skipped.** Their token is read-only; the PM adds the labels by hand.
- The script runs from the PR's **base** commit, so a PR can't change the code that holds the
  write token. A change to the label rules takes effect on PRs opened after it merges.

## Label definitions

All labels are defined in `.github/labels.yml` (name, colour, description). **The PM syncs them**
after a change to that file:

```bash
node .github/scripts/labels-sync.mjs                                   # dry run: prints the gh commands
node .github/scripts/labels-sync.mjs --apply --repo derrickmehaffy/nokaru
```

It runs `gh label create <name> --color … --description … --force` for each one, which creates
or updates it. It never deletes a label, so remove an old one by hand (`gh label delete`).

Besides the release labels there are `security`, `blocked`, `accessibility` and `needs-owner`, set by hand.

## Milestones

**Every release has a milestone named `vX.Y.Z`,** matching its tag.

- **release-prepare** creates the milestone `vX.Y.Z` (if it doesn't exist) when it opens the
  release PR, and assigns it every PR merged since the previous tag, plus the release PR itself.
- **release-publish** closes the milestone once the tag and the GitHub Release exist.
- People can assign a milestone early to mark a PR as "wanted in this release". The pipeline
  doesn't need that: it assigns from the merged range.
- A PR merged after release-prepare ran isn't in the release: the release is cut on its own
  branch, `release/vX.Y.Z`. Leave it without a milestone (or on the next one); it goes in the next
  range. **The exception is a fix cherry-picked into the release branch.** Put its main PR on the
  release's milestone too; the next release-prepare then skips it as already shipped.

`gh` has no milestone subcommand; use the REST API, with the workflow's token
(`issues: write` is needed to set a milestone on a PR):

```bash
# create (422 if it exists: look it up instead)
gh api repos/$GITHUB_REPOSITORY/milestones -f title="v$VERSION" -f description="Release v$VERSION"
# look up its number
gh api "repos/$GITHUB_REPOSITORY/milestones?state=all&per_page=100" --jq ".[] | select(.title==\"v$VERSION\") | .number"
# assign a PR
gh api -X PATCH repos/$GITHUB_REPOSITORY/issues/$PR -F milestone=$NUMBER
# close it
gh api -X PATCH repos/$GITHUB_REPOSITORY/milestones/$NUMBER -f state=closed
```

## For the release pipeline (release-prepare / release-publish)

These are notes for wiring the labels into the release scripts (`scripts/release/lib.mjs`, from the
release workflows PR). As of this PR those scripts read only the commit subjects. Each item below
is where they differ from the label rules.

1. **Labels first, then the title.** For each merged PR, take the bump from its `semver:*` label.
   Fall back to the commit subject only for PRs with no `semver:*` label (older PRs, forks).
2. **`changelog:skip`** leaves a PR out of the notes. The release lib currently excludes `docs`,
   `chore`, `ci` and `release`; the labels also skip `test`, `build` and `refactor`.
3. **Breaking changes:** the release lib treats the word `BREAKING` anywhere in the subject as
   major. The labels use `!` before the colon, or a `BREAKING CHANGE:` footer in the PR body. The
   body isn't in the squash subject, so the `semver:major` label is the only way to see that one.
4. **Old types:** `app:`, `server:` and other scope-as-type subjects are already on `main`. New
   titles can't use them (`pr-title` rejects them), but the fallback should keep reading them for
   history.
5. **Release PR title:** release-prepare's `release: vX.Y.Z` passes `pr-title` as it is.
6. **Milestones:** see above. release-prepare needs `issues: write` to create and assign them.
