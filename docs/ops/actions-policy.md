# Actions policy: `pull_request_target` for the two gates

GitHub blocks the `pull_request_target` event in public repositories by default. The block has been
enforced since **2026-12-02** ([GitHub docs](https://docs.github.com/en/actions/reference/security/securely-using-pull_request_target#default-policy-for-pull_request_target)).
A blocked run ends in **startup_failure** with no jobs. The run page shows this annotation:
"GitHub restricts `pull_request_target` on public repositories by default."

Two workflows here need the event. Both judge a PR with the base branch's YAML and never run PR code:

| Workflow | Events it uses | What breaks while the event is blocked |
| --- | --- | --- |
| `.github/workflows/qa-gate.yml` | `pull_request_target`, `issue_comment` | The gate doesn't re-judge when a PR is opened, gets a push, or has auto-merge turned on or off. It still judges on every verdict comment. The `.github/` auto-merge tripwire ([qa-gate.md](qa-gate.md#prs-that-change-github)) doesn't fire. |
| `.github/workflows/promotion.yml` | `pull_request_target`, `push`, `workflow_dispatch` | A new or updated promotion PR gets no `promotion` status until production is pushed or someone dispatches the workflow by hand (the fallback below). |

## Status: live since 2026-12-05

The owner set up the tighter option, two per-file policies with no actor rule:
- **23935:** `qa-gate.yml` may use `pull_request_target` and `issue_comment`.
- **23936:** `promotion.yml` may use `pull_request_target`, `push` and `workflow_dispatch`.

A qa-gate `pull_request_target` run on #168 succeeded at 08:43 UTC that day. A new or updated
promotion PR now gets its `promotion` status on its own.

**Fallback:** if a promotion PR shows no `promotion` status, look for a startup_failure run under
Actions and check Policy insights. To re-judge it meanwhile, run
`gh workflow run promotion.yml --ref production -f pr=<n>`. This is not the normal path, so tell CI
when you need it. (`scripts/promote-merge.sh` runs that same dispatch by itself when the status came
from a `pull_request_target` run, which can't show it ran production's YAML; that's expected.)

A workflow that starts using a new event needs that event added to its file's policy, or the event
is blocked.

## The owner's step

Done (see above). Kept as the record of how it was set up. Repository settings belong to the owner.
Steps, in the browser:

1. **Settings › Actions › Policies › New policy.**
2. Name it `Gates may use pull_request_target`. Set enforcement to **Active**.
3. Under workflows, target exactly `.github/workflows/qa-gate.yml` and
   `.github/workflows/promotion.yml`.
4. Add an **event rule**. It's an allowlist, so list every event the two files use:
   `pull_request_target`, `issue_comment`, `push`, `workflow_dispatch`. An event left out is blocked
   for those two files.
5. Add **no actor rule**. Dependabot's PRs and the owner's verdict comments must keep starting the
   gates.
   **Tighter, if the policy page allows it (Security's preference):** two policies, each with only
   its own file's events. `qa-gate.yml` gets `pull_request_target` and `issue_comment`;
   `promotion.yml` gets `pull_request_target`, `push` and `workflow_dispatch`. Either way is
   acceptable, since each file's reviewed YAML still decides what starts it.
6. Check it worked: push to any open PR, or close and reopen one. A `qa-gate-evaluate` run with event
   `pull_request_target` should start and finish. **Policy insights**, under Policies, lists any run
   that is still blocked.

## Why the repo checks it too

Whether a policy that targets two workflows also lifts the default block for every other workflow
isn't stated in GitHub's docs (**unverified**). So repo-hygiene's `action-pins` check fails when any
workflow other than these two could use `pull_request_target`
(`PR_TARGET_ALLOWED` in `.github/scripts/action-pins.mjs`). It fails closed on:
- any line naming the event, except a line that is only a `#` comment;
- a double-quoted YAML string whose escapes spell it, like `"pull_request_\u0074arget"`, also
  after an anchor or a tag (`!!str`);
- an alias (`*name`), which can stand in for an anchored spelling elsewhere in the file;
- a character the check doesn't split lines on but a YAML parser may: a lone CR, NEL, LS, PS, a BOM,
  or a control character other than tab;
- a quoted string that runs on to the next line outside a block scalar such as `run: |`,
  since an escaped line break can join the name's halves.

A third workflow on this event needs Security's review, a change to that list, and a change to the
owner's policy.

## The gap, 2026-12-02 to 2026-12-05

- Every `pull_request_target` run ended in startup_failure. The last one that ran was at
  2026-12-02 21:51 UTC.
- The two promotions in the window, #679 and #693, got their `promotion` status from a manual
  dispatch.
- No PR that changed `.github/` and merged in that window had auto-merge turned on. All of them were
  merged by hand, so the missing tripwire changed nothing.
