# Moving the repository to the `nokaru-app` organization

This runbook moves the repository from **`derrickmehaffy/nokaru`** to **`nokaru-app/nokaru`**, so `main` can use a merge queue ([merge-queue.md](merge-queue.md)). It's planned for **after v1.3.0 publishes**.

Each step is marked **[owner]** or **[PM]**:
- **[owner]** steps need the owner's own login, an outside service, or the org's settings.
- **[PM]** steps run with `gh`.

State recorded below was read from the API on 2026-12-01.

GitHub's rules for a transfer ([docs](https://docs.github.com/en/repositories/creating-and-managing-repositories/transferring-a-repository), checked 2026-12-01):
- Issues, PRs, stars and the wiki move with the repository, and **webhooks, secrets and deploy keys stay attached**.
- Web, API and git URLs for the old path **redirect**, until someone creates a new repository or fork at `derrickmehaffy/nokaru`. **Never do that.**
- **GitHub Pages isn't redirected:** the default `*.github.io` URL changes, but the custom domain is a repo setting.

## Before

1. **[owner] Admin on the org.** The owner is an **owner** of `nokaru-app` and can create repositories there. Check with:
   ```bash
   gh api orgs/nokaru-app/memberships/derrickmehaffy --jq '{role, state}'   # role "admin", state "active"
   ```
2. **[owner] Let `gh` reach the org.**
   - **The risk:** new organizations can restrict third-party (OAuth) app access. If they do, every session's `gh` and git-over-HTTPS calls to `nokaru-app/nokaru` fail after the move.
   - **The fix:** in **Org settings › Third-party access**, allow **GitHub CLI**, or turn the restriction off.
   - **To check:** after the move, `gh api repos/nokaru-app/nokaru --jq .full_name` from a session.
3. **[owner] Verify `nokaru.app` for the org, before the transfer.**
   - **Why:** a verified domain can only be used by the verifying account's repositories. If the Pages setting is dropped during the move, nobody else can claim the domain.
   - **How:** Org settings › Pages › **Add a domain** `nokaru.app`, then add the TXT record GitHub shows (`_github-pages-challenge-nokaru-app.nokaru.app`) at the DNS host. Wait until GitHub reports it verified.
   - Do this before step 7.
4. **[owner] Org security settings** (security review), set before moving anything in:
   - require two-factor authentication for members;
   - base member permission: **Read**;
   - Actions: allow only selected actions, with **SHA pinning required** (closes SEC-040);
   - workflows from fork PRs need approval;
   - "Allow GitHub Actions to create and approve pull requests": **off**.

   **Separately, worth pairing with the move** ([merge-queue.md](merge-queue.md#release-prs)):
   - The sessions act as the owner's account, which will be an org admin. So the `release` environment's required reviewer and the ruleset's admin bypass don't separate a human decision from a session.
   - Give the sessions a separate **member account or fine-grained token with Write, not Admin**.
   - Keep the reviewer and the bypass on the owner's own account.
5. **[PM] Nothing in flight.**
   - **v1.3.0** is published, and its release PR is merged into `main` with a merge commit ([release-github.md](../release-github.md) step 9).
   - **No workflow running:** `gh run list --repo derrickmehaffy/nokaru --status in_progress` is empty. Above all no `release-prepare` or `release-publish`, and no `release/v*` branch open.
   - **No PR mid-merge.** Open PRs can stay open: they move with the repository.
6. **[PM] Record the current settings**, to compare afterwards:
   ```bash
   R=repos/derrickmehaffy/nokaru
   gh api $R --jq '{allow_squash_merge, allow_merge_commit, allow_rebase_merge, allow_auto_merge, delete_branch_on_merge}'
   gh api $R/branches/main/protection/required_status_checks --jq .contexts
   gh api $R/environments --jq '.environments[].name'
   gh api $R/environments/release/secrets --jq '[.secrets[].name]'
   gh api $R/environments/release/variables --jq '[.variables[].name]'
   gh api $R/pages --jq '{cname, build_type, https_enforced}'
   ```
   As of 2026-12-01:

   | Setting | Value |
   |---|---|
   | Required checks on `main` | `app-checks`, `server-checks`, `app-tests-owner-tz`, `repo-hygiene` |
   | Environments | `github-pages` (branch `main`) and `release` (required reviewer `derrickmehaffy`; branch `main`, tag `v*`) |
   | `release` secrets | `NOKARU_UPLOAD_KEYSTORE_BASE64`, `NOKARU_UPLOAD_KEY_PASSWORD`, `NOKARU_UPLOAD_STORE_PASSWORD` |
   | `release` variables | `EXPO_PUBLIC_SERVER_URL`, `NOKARU_SIGNER_SHA256`, `NOKARU_UPLOAD_KEY_ALIAS` |
   | Repository secrets and variables | none |
   | Webhooks and deploy keys | none |
   | Pages | workflow build, custom domain `nokaru.app`, HTTPS enforced |
   | Default workflow token | `read` |

## The transfer

7. **[owner] Transfer.** Either do it in the web UI (Settings › Danger Zone › Transfer), or:
   ```bash
   gh api -X POST repos/derrickmehaffy/nokaru/transfer -f new_owner=nokaru-app -f new_name=nokaru
   ```
   - It may take a minute.
   - GitHub may email a confirmation link.
   - It's done when `gh api repos/nokaru-app/nokaru --jq .full_name` prints `nokaru-app/nokaru`.

## After

8. **[PM] Point every checkout at the new URL.**
   - Worktrees share their repository's remotes, so one command per clone is enough. That covers every clone, including its worktrees:
     ```bash
     git -C <your clone> remote set-url origin https://github.com/nokaru-app/nokaru.git
     git -C <your clone> fetch origin
     ```
   - Any separate clone (not a worktree) needs its own `set-url`. Find them with `git -C <dir> remote get-url origin`.
   - Redirects cover anything missed, but don't rely on them.
9. **[owner] Strapi Cloud.** Its GitHub app was installed on the personal account, so it loses access when the repository leaves.
   1. Install the **Strapi Cloud** GitHub app on **`nokaru-app`** (Org settings › GitHub Apps, or from Strapi Cloud's connect flow), with access to `nokaru`.
   2. In Strapi Cloud, open the project's **Settings › Git repository** (or equivalent), and reconnect it to `nokaru-app/nokaru`, branch `main`. Keep the base directory as [deploy-strapi-cloud.md](../deploy-strapi-cloud.md) sets it.
   3. Trigger a deploy, or push a trivial commit, and confirm `GET /api/health` reports the new `commit` ([contracts/health.md](../contracts/health.md)).

   The exact menu names in Strapi Cloud are **unverified**: follow its "change repository" flow.
10. **[owner] GitHub Pages and the domain.**
   - **Check Pages:** in **Settings › Pages**, the source is "GitHub Actions", the custom domain is `nokaru.app`, and **Enforce HTTPS** is on. The domain was verified for the org in step 3, so this is only a check; if anything is off, re-enter it and wait for the DNS check.
   - **DNS needs no change:** `nokaru.app` uses the GitHub Pages **apex A records** (`185.199.108–111.153`), and there's no `www` CNAME to repoint.
   - **Domain verification:** the org's Pages settings list `nokaru.app` as verified (step 3).
   - **Redeploy:** `gh workflow run site.yml --repo nokaru-app/nokaru --ref <branch>`, then check
     https://nokaru.app/. `<branch>` is the value of the `PAGES_BRANCH` variable: `production` once
     the owner has set it, `main` if it isn't set. Only that branch deploys; any other one builds and
     stops.
11. **[PM] The `release` environment.** These should have moved with the repository. Compare with step 6:
   ```bash
   R=repos/nokaru-app/nokaru
   gh api $R/environments/release --jq '[.protection_rules[] | {type, reviewers: [.reviewers[]?.reviewer.login]}]'
   gh api $R/environments/release/deployment-branch-policies --jq '[.branch_policies[] | {name, type}]'
   gh api $R/environments/release/secrets --jq '[.secrets[].name]'
   gh api $R/environments/release/variables --jq '[.variables[].name]'
   ```
   - **[owner]** If a secret is missing, re-add it from the owner's own copy (`gh secret set … --env release`). Secrets can't be read back, only re-set.
   - The required reviewer `derrickmehaffy` stays valid as an org member.
12. **[PM] Branch protection, then rulesets.**
    - **First, check what moved:** `gh api repos/nokaru-app/nokaru/branches/main/protection/required_status_checks --jq .contexts` should still list the four checks.
    - **Then apply the rulesets** with `nokaru-app/nokaru`:
      - [merge-queue.md](merge-queue.md) "Settings to apply": merge settings, the `main` ruleset with the merge queue, removing classic protection, and the test PR;
      - [repo-rulesets.md](../repo-rulesets.md): the `release branches` and `release tags` rulesets, if they aren't active yet.
13. **[PM] Webhooks, keys and apps.**
    - **Webhooks and deploy keys:** none today. Check `gh api repos/nokaru-app/nokaru/hooks` is still `[]`.
    - **Other apps:** **[owner]** reinstall on the org any GitHub App that Nokaru work relied on through the personal account (Strapi Cloud is step 9). Check Org settings › GitHub Apps against the personal account's list.
14. **[PM] Turn on auto-merge:**
    ```bash
    gh api -X PATCH repos/nokaru-app/nokaru -F allow_auto_merge=true
    ```
    - **Merge PRs by hand:** #304 (qa-gate) and any other `.github/` PR are merged by hand ([qa-gate.md](qa-gate.md)).
    - **`qa-gate` is in the ruleset's required checks**, because its workflow now runs on `merge_group` ([merge-queue.md](merge-queue.md#qa-gate-in-the-queue)). Work through [the first-entry checks](merge-queue.md#check-on-the-first-queue-entry-githubs-docs-dont-say) on the test PR.
15. **[PM] Update every `derrickmehaffy/nokaru` reference**, in one PR after the move. Redirects keep old links working, but the new name should be canonical. As of 2026-12-01:

    | File | What |
    |---|---|
    | `app/src/features/appConfig/appConfig.ts` (+ its test) | `LATEST_RELEASE_URL`, which installed apps open for updates. **Old APKs keep the old URL** and rely on the redirect, so never create a repository at `derrickmehaffy/nokaru`. |
    | `app/src/features/claudeAccess/copy.ts` (+ its test) | `CONNECT_GUIDE_URL` |
    | `app/src/features/notices/devSample.ts` | a dev sample link |
    | `server/tests/api/notices.test.ts` | test fixtures |
    | `site/src/site.ts`, `site/src/pages/open-source.astro`, `site/README.md` | the site's repository link |
    | `CONTRIBUTING.md`, `SECURITY.md`, `CHANGELOG.md` | issue, advisory and release links |
    | `docs/repo-rulesets.md`, `docs/release-github.md`, `docs/release-labels.md`, `docs/deploy-strapi-cloud.md` | `gh api repos/derrickmehaffy/nokaru/…` commands and setup text |
    | `docs/ops/merge-queue.md`, `docs/ops/qa-gate.md`, this file | Already written for the new path where it matters. |

    - **How to find them:** `git grep -n "derrickmehaffy/nokaru"`.
    - **What stays:** the **owner login** `derrickmehaffy` stays wherever it means the person (the `qa-gate` trusted id `8593673`, environment reviewers, CODEOWNERS if any).
    - **Workflows** use `$GITHUB_REPOSITORY` and need no change. Check with `git grep -n "derrickmehaffy" .github`.
    - **Old APKs:** build attestations for APKs published before the move name the old repository. To verify one, use `gh attestation verify <apk> --repo derrickmehaffy/nokaru` (or `--signer-repo`); new ones use `nokaru-app/nokaru`. **Unverified:** check it on the v1.3.0 APK.
16. **[PM] Smoke test:**
    - open a trivial docs PR, and check that CI, `qa-gate` (once live) and the queue work end to end;
    - run `release-prepare` only when the next release is due.
17. **[PM] Tell every session** the new remote URL and the new `gh` repo name, plus anything they hard-coded (`--repo derrickmehaffy/nokaru`).

## Rollback

- **How:** if something can't be fixed quickly, **[owner]** transfers it back:
  ```bash
  gh api -X POST repos/nokaru-app/nokaru/transfer -f new_owner=derrickmehaffy -f new_name=nokaru
  ```
- **After a rollback,** repeat steps 8–11 the other way: remotes, Strapi Cloud's app on the personal account, Pages, the environment check. The merge queue isn't available back on the personal account, so disable the `main` ruleset and restore classic protection with the four checks ([merge-queue.md](merge-queue.md) "Rollback").
- **The name may be retired:** for a repository with more than 100 clones or Actions uses in the week before a transfer, GitHub permanently retires the old owner/name pair for *new* repositories. Transferring **the same** repository back is expected to work, but that is **unverified**.
- **Don't delete the org's copy or create a placeholder** at either path while deciding; that breaks redirects.
