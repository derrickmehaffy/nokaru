# Implementation briefs

These are build-ready briefs for the top four items in [nokaru-opportunities.md](../nokaru-opportunities.md). Each covers:
- the user value;
- the exact record types and permissions;
- the read and write strategy, dedupe and edge cases;
- the app and server changes;
- the contract fields;
- the size;
- the risks and open questions for the owner.

They're proposals. Nothing is built until the owner says go, and each new permission also needs the **Play Console health-apps declaration**, a **privacy-page update** and an **in-app rationale** ([api.md §11](../api.md#11-play-policy-and-declarations)).

| # | Brief | New permission(s) | Server change | Size |
|---|---|---|---|---|
| 1 | [Scale weigh-ins](01-scale-weigh-ins.md) | `READ_WEIGHT` | None: `weight-entries` already has `source: health_connect` and `externalId` | **M** |
| 2 | [Sleep in the check-in and on Today](02-sleep-in-checkin.md) | `READ_SLEEP` | New `sleep-nights` type (recommended), or a key in check-in `stats` | **M** |
| 3 | [Resting heart rate and HRV: a recovery hint](03-recovery-hint.md) | `READ_RESTING_HEART_RATE`, `READ_HEART_RATE_VARIABILITY` | None in v1 (on the device only) | **S–M** |
| 4 | [Strength sets as exercise segments](04-strength-segments.md) | None beyond #168's `WRITE_EXERCISE` | One optional `WorkoutSet` field (`doneAt`) | **L** |

**Shared groundwork:**
- Briefs 1–3 each add a small reader next to `app/src/features/health/readSteps.ts`. They share its rules:
  - foreground and "Sync now" only;
  - single-flight;
  - the account guard (`canReadSteps`-style);
  - state cleared on sign-out.
- A generic `hc.ts` permission helper (one function per record type) should land with the first of them.
- Brief 4 depends on the #168 workout write and on fixing a library gap (its §6).

**Package-name check for #168 (2026-11-30):**
- **Google Health (formerly Fitbit):** still **`com.fitbit.FitbitMobile`**. Its Play listing is now titled "Google Health (Fitbit)", so only the display name in #168's fixed map needs to change, from "Fitbit" to "Google Health". [P1]
- **Google Fit:** `com.google.android.apps.fitness`, listed as "Google Fit: Activity Tracking". [P2]

| Key | Source (checked 2026-11-30) |
|---|---|
| P1 | https://play.google.com/store/apps/details?id=com.fitbit.FitbitMobile |
| P2 | https://play.google.com/store/apps/details?id=com.google.android.apps.fitness |
