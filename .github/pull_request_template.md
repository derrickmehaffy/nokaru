<!--
Title: a Conventional Commit, `type(scope): subject`, 72 characters at most, for example
`fix(app): keep the draft when sync fails`. Lowercase subject (acronyms like APK are fine), no
full stop. The `pr-title` check enforces it; types and scopes are in CONTRIBUTING.md.
We squash-merge, so the title is the commit on main and the line in the release notes.
Security problems: don't open a PR, report privately (see SECURITY.md).
-->

## Summary

<!-- What this changes and why, in a few sentences. -->

## Linked issue

<!-- feat and fix PRs: "Closes #123" (or "Refs #123" for partial work). docs, test, ci and chore
     PRs may say "None". -->

## Testing done

<!-- What you ran (see CONTRIBUTING.md › Tests: typecheck, lint, npm test, test:tz when you touch
     dates, the site build) and what you checked by hand, on which device. -->

## Screenshots

<!-- For UI changes: before and after, light and dark, and a large font size if layout changed.
     Use made-up data only. Delete this section if there's no UI change. -->

## Checklist

- [ ] Tests added or updated, and they pass locally
- [ ] No secrets and no personal or health data (code, fixtures, screenshots, logs, this text)
- [ ] The title follows the Conventional Commits rule in CONTRIBUTING.md
- [ ] Docs updated (`docs/contracts/`, READMEs, the privacy policy on the site) where behaviour changed

<!--
Review: every PR needs a QA approval and a security go on its latest commit before it can merge
(the `qa-gate` check). A new commit after review needs a fresh review. PRs that change `.github/`
are merged by hand, never by auto-merge.
-->
