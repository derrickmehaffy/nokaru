# Health Connect reference

A reference for Android **Health Connect**: the API, every record type, who writes what, live device data that never passes through Health Connect, and how Nokaru should use all of it.

It's general knowledge, not about any person, and every claim links to a primary source with the date it was checked.

## Files

| File | What it answers | Status |
|---|---|---|
| [api.md](api.md) | How to set up the client, check availability, request permissions, read, aggregate, sync changes, write, use metadata, handle limits and errors, run background work, and meet Play policy | Batch 1 |
| [record-types.md](record-types.md) + [record-types.json](record-types.json) | Every record type: fields and units, kind (instant, interval or series), aggregate metrics, permissions, minimum version or feature flag, status and pitfalls | Batch 1 |
| [sources.md](sources.md) + [sources.json](sources.json) | Which apps and devices write which types, at what detail and delay, and their quirks | Batch 2 |
| [devices-live.md](devices-live.md) | Live BLE data (heart rate, cycling speed, cadence and power, FTMS bikes and treadmills, SpO₂, blood pressure) and ANT+, and how it gets written to Health Connect | Batch 2 |
| [best-practices.md](best-practices.md) | Deduplicating across sources, timezones, reconciling steps with distance and calories, merging sleep, sync cadence, battery, consent UX, privacy, testing, and Nokaru's current steps code | Batch 3 |
| [nokaru-opportunities.md](nokaru-opportunities.md) | A ranked list of the data that would help a weight-loss and gym app most, with the effort for each | Batch 3 |
| [strength-hr.md](strength-hr.md) | Heart rate during strength sessions: the sample density needed per set and rest, what Zepp and the Helio Strap provide, the other useful types, and recovery-heart-rate display ideas (no medical claims) | Added 2026-12-01 |
| [zepp-observed.md](zepp-observed.md) | What Zepp actually writes once linked (observed on one phone): record types, sample density, sleep stages, and the gaps (SpO₂, active calories). Also sync timing, the absence of workout records, and what Nokaru needs to read it | Added 2026-12-04, second pass 2026-12-05 |

## How to use it

- **Building a feature that reads health data?**
  1. Find the type in `record-types.md` (or query `record-types.json`) for its permission strings and aggregate metrics.
  2. Then read the matching sections of `api.md`: §3 permissions, §4 reading, §5 aggregation, §6 changes.
- **Need a value in code** (permission string, metric name, feature flag)? Take it from `record-types.json`, not from memory. The JSON says when each item was checked and whether it was confirmed (`verified`).
- **Keeping it current:**
  - Health Connect changes every few months (see the [Jetpack release notes](https://developer.android.com/jetpack/androidx/releases/health-connect)).
  - When you update a fact, update its "checked" date and source in the same edit.
  - Mark anything you couldn't confirm on a primary page as **unverified**.

## Conventions

- **Sources:** primary sources first. That means developer.android.com (guides and the `androidx.health.connect` reference), Google Play policy pages, Bluetooth SIG specs, and vendor documentation.
- **Wording:** our own words, with short quotes at most.
- **Citations:** each file has its own `[Sn]` sources table, with the date checked.
- **Privacy:** public-safe. No user data, no account details, and no personal anecdotes.
