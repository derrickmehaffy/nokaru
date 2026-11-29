# Prototype acceptance: the owner's first install

The device checklist for the phase-1 prototype on the owner's Galaxy Z Fold 8, against the Strapi
Cloud server. Work down the list in order; each step says what to expect and what counts as a
**fail**. A fail stops the run: note the step, take a screenshot, and report it before going on.

**Before you start:**
- the server passes `server/scripts/smoke-cloud.sh <PUBLIC_URL>` with no FAIL lines;
- the release build is installed (applicationId `app.nokaru`), and any older `dev.rioku.nokaru`
  build is uninstalled;
- you have a fresh email address you can receive mail at, and access to the Strapi admin (or
  `npm run user:approve` against the Cloud database) to approve the account.

Steps marked **(both)** should be checked on the cover screen *and* the inner screen.

## 1. Account

| # | Do | Expect | Fail if |
|---|---|---|---|
| 1.1 | Open the app for the first time | The sign-in screen, in the dark theme; no crash, no error banner | A crash, a blank screen, a light theme, or an error before you've done anything |
| 1.2 | Tap "Create account"; enter a name, the email and a password that breaks a rule (e.g. 6 characters) | The password checklist shows the unmet rule; the button stays disabled or the error is shown inline | The account is created, or the error is a raw code (`PASSWORD_TOO_SHORT`) |
| 1.3 | Fix the password and submit | "Check your email" | Any message that reveals whether the address already had an account; a crash |
| 1.4 | Sign up again with the **same** address | Exactly the same "Check your email" screen | A different message ("already registered"), or the original password stops working |
| 1.5 | Try to sign in before verifying | A calm "verify your email" message with a Resend option | You get in, or a raw error code |
| 1.6 | Open the verification email on the phone and tap the link | The **app** opens (App Link) and confirms the address, then shows sign-in | The link opens a browser page instead of the app (assetlinks fingerprints or PUBLIC_URL are wrong), or the token is rejected |
| 1.7 | Sign in | The **Waiting for approval** (Pending) screen, calm wording, no tabs | Today or any tab is reachable while Pending; any data request fails loudly |
| 1.8 | Approve the account (admin: Content Manager → End users → User → Roles: Member instead of Pending; or `npm run user:approve -- <email>`); then reopen or refresh the app | The app moves on to setup without needing a reinstall | Still Pending after a refresh/relaunch; or you have to sign in again |

## 2. Setup steps 1–2

| # | Do | Expect | Fail if |
|---|---|---|---|
| 2.1 | Step 1 "About you": height, birth date, sex, activity | Each field validates inline (an age under 18 or over 120, or a height outside 100–250 cm, is refused with a message) | An impossible value is accepted, or the app crashes on a refusal |
| 2.2 | Step 2: start weight, goal weight, units (lb default) | Weights shown in lb, stored in kg; the computed targets appear (calories rounded to 10, protein to 5) | Targets missing, NaN, or not multiples of 10 / 5 |
| 2.3 | Try a manual calorie target below the floor (1,500 male / 1,200 female) | Refused with a message | It's accepted |
| 2.4 | Finish setup | Today opens | You're sent back to step 1, or the profile isn't saved (check: relaunch → no setup again) |

## 3. Today (both)

| # | Do | Expect | Fail if |
|---|---|---|---|
| 3.1 | Look at Today | Today's date (the phone's timezone), calorie and protein targets matching setup, zero eaten | Wrong date (e.g. tomorrow after 4 pm PT), targets that don't match setup, or red "over" styling |
| 3.2 | Fold and unfold | Bottom tabs on the cover, the rail on the inner screen; the same tab stays selected; no clipped text | A crash, a lost tab, or clipped numbers |

## 4. Food

| # | Do | Expect | Fail if |
|---|---|---|---|
| 4.1 | Type a meal (e.g. "two scrambled eggs and buttered toast") and log it | It appears at once (estimating state), then within a few seconds shows items and totals; totals = the sum of the items | The UI waits on the network before showing the row; totals ≠ sum of items; a raw error |
| 4.2 | Open the meal and edit an item's calories | The new total shows immediately and survives a relaunch | The edit is lost, or the row reverts after sync |
| 4.3 | Long-press the meal and delete it. **Wait until the 5-second Undo window closes**, then kill the app and relaunch | It disappears from Today, and stays gone after the relaunch and a pull | It reappears after the Undo window had closed (the tombstone didn't sync). A kill *inside* the 5 s window brings the meal back: that's expected, not a failure |
| 4.4 | Check the copy around food | No exclamation marks, no good/bad food words, over target never red | Any of those |

## 5. Weight

| # | Do | Expect | Fail if |
|---|---|---|---|
| 5.1 | Log a weight in lb (one decimal, e.g. 200.4) | It shows as typed (200.4 lb); the trend appears | It shows as 200.39 or 200.5 (the lb→kg→lb round trip is lossy), or the trend is missing |
| 5.2 | Relaunch | The weight is still there, unchanged | It's lost or changed |

## 6. Offline and sync (the phase-1 gate check)

| # | Do | Expect | Fail if |
|---|---|---|---|
| 6.1 | Turn on airplane mode; log a typed meal and a weight | Both appear at once, marked as not yet synced (the meal shows its typed calories, or "estimate pending") | An error that blocks logging, or the rows don't appear |
| 6.2 | Swipe the app away (kill it) while still offline; reopen it | Both entries are still there and still queued | Either entry is lost |
| 6.3 | Turn airplane mode off and wait (or pull to refresh) | Both sync: the meal gets its estimate; nothing is duplicated | A duplicate row; an entry stuck as unsynced; the meal never estimates |
| 6.4 | Check on the server (admin, or another device) | Exactly one row per entry, owned by you | Two rows for one entry, or a row owned by someone else |

## 7. Developer options: server switch

| # | Do | Expect | Fail if |
|---|---|---|---|
| 7.1 | Open About, unlock developer options, open Server | The current server URL; "Test connection" answers OK (from `/api/health`) | The test fails against a working server |
| 7.2 | Try an `http://` URL that isn't localhost, 10.0.2.2 or a private address (e.g. `http://example.com`) | Refused | It's accepted |
| 7.3 | With an unsynced entry queued (airplane mode on, log something), try to switch servers | Blocked until you sync or choose "Discard and switch" | It switches and silently drops the entry |
| 7.4 | Choose "Discard and switch" to another server, then back to Cloud | You're signed out; local data is cleared; signing in again on Cloud pulls your entries back | You stay signed in on the new server with the old token, or old local rows show against the new server |

## 8. Sign out

| # | Do | Expect | Fail if |
|---|---|---|---|
| 8.1 | Settings → Sign out | Back to sign-in; relaunching stays signed out | Relaunching signs you back in (the token wasn't cleared) |

## Reporting

For each fail, report: the step number, what you saw, a screenshot (cover or inner), and the time
(so the server logs can be matched). Cosmetic differences from the mockups that don't change
behaviour are not fails here: note them separately as follow-ups.
