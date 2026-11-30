# Security policy

Nokaru is a solo project, maintained by the owner in their spare time. Security
reports are welcome and taken seriously, and this page explains how to send
one and what to expect back.

## Supported versions

Only the latest release is supported. That means:

- the newest APK, published on the [Releases](https://github.com/derrickmehaffy/nokaru/releases) page;
- the server code on `main`;
- the hosted services at api.nokaru.app and nokaru.app.

Please check that an issue still exists in the latest release before
reporting it. Older releases don't get fixes: update the app instead.

## Reporting a vulnerability

**Please don't report vulnerabilities in public issues, pull requests or
discussions.**

Use GitHub's private vulnerability reporting: open the repository's
**Security** tab, then choose **Report a vulnerability**. That opens a private
advisory that only you and the owner can see.

<!-- An email address for reports will be added here once email for nokaru.app is set up. -->

### What to include

- What the issue is, and which part it affects: the app, the server API or
  the website.
- Steps to reproduce it, with requests, screenshots or a short proof of
  concept.
- The version or commit you tested: the app version from Settings › About, or
  the commit hash.
- What an attacker could do with it, and what they would need first: an
  account, physical access, a malicious app on the same phone, and so on.
- Whether you'd like to be credited, and under what name.

Use only your own accounts and test data. If you came across someone else's
data, stop, don't keep a copy, and say so in the report.

## What to expect

These are targets, not guarantees, because this is a one-person project:

| Step | Target |
|---|---|
| Acknowledge your report | within 7 days |
| Assess it, then send a fix or a plan with a timeline | within 30 days |
| Release the fix and publish an advisory | as soon as the fix ships |

Complex issues, or issues that depend on an upstream fix, can take longer. If
they do, the owner will keep you updated rather than go quiet. You're welcome
to be credited in the advisory. Please give the owner a reasonable chance to
ship a fix before you disclose publicly; 90 days from your report is the
default, and it can be shorter or longer by agreement.

## Scope

**In scope:**

- the Android app (`app/`, package `app.nokaru`), including its deep links
  and its Health Connect integration;
- the server code (`server/`) and the hosted API at **api.nokaru.app**,
  including authentication and the per-user data it stores;
- the MCP connector for Claude and other clients (`/api/end-users-mcp/`) and
  its OAuth endpoints. It's deployed but off until it's configured, and it's
  in scope either way;
- the website at **nokaru.app** (`site/`);
- the repository's CI and release workflows (`.github/workflows/`), including
  the signed APK build and the published releases.

If you self-host the server, vulnerabilities in Nokaru's code are in scope,
but your own deployment and hosting configuration are yours to secure.

**Out of scope:**

- **Strapi Cloud's own infrastructure,** which hosts the API. Report those
  issues to Strapi through [Strapi's security
  policy](https://github.com/strapi/strapi/security/policy).
- **Vulnerabilities in third-party libraries.** Report them to their
  maintainers upstream. A report about how Nokaru *uses* a library, such as an
  exploitable call path or an outdated version that's actually reachable, is
  in scope.
- **Denial of service,** load or volume testing, and anything that degrades
  the service for other people.
- **Social engineering, phishing and physical attacks** against the owner,
  users or anyone else.
- **Findings with no demonstrated impact,** such as missing headers on pages
  with no sensitive content, automated scanner output that wasn't verified,
  version banners, or attacks that need a rooted or already compromised
  device.

## Safe harbor

If you research in good faith and follow this policy, the owner will treat it
as authorised. The owner won't pursue or support legal action against you for
it, and will say so if anyone else asks. This can't bind third parties, such
as the hosting provider or Google. Good faith means that you:

- test only against your own accounts and data, and stop as soon as you reach
  anyone else's;
- avoid privacy violations, data destruction and service disruption, and keep
  automated testing gentle;
- don't use or keep data beyond what's needed to show the issue;
- report the issue privately as described above, and give the owner time to
  fix it before you disclose it.

If you're unsure whether something is allowed, ask first through a private
report.

Thank you for helping keep Nokaru and its users safe.
