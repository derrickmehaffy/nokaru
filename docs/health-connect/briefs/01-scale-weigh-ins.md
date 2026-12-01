# Brief 1: Scale weigh-ins from Health Connect

**Status:** proposal, 2026-11-30. **Size:** M (2 app PRs; no server change).

## 1. User value

- **Weight is the outcome Nokaru tracks.** The trend, the milestones and the weekly check-in all hang off weigh-ins, and today every weigh-in is typed in.
- **A connected smart scale** (through Samsung Health, eufy, Withings and others; see [sources.md](../sources.md)) removes the most-skipped daily step and makes the trend denser and steadier.
- **Value tops out at one weigh-in a day.** The trend keeps one value per day, so readings beyond that add little.

## 2. Records and permissions

| Item | Value |
|---|---|
| Record | `WeightRecord`: instantaneous; `time`, `zoneOffset`, `weight: Mass`; metadata `dataOrigin`, `recordingMethod`, `device` ([record-types.md](../record-types.md#body-measurement)) |
| Permission | `android.permission.health.READ_WEIGHT` (manifest via `withHealthPrivacyRationale.js`, plus a runtime request) |
| Library | `react-native-health-connect` 4.1.3: `readRecords('Weight', …)`, `getChanges` (types exist) |
| Not in v1 | `BodyFatRecord`, `LeanBodyMassRecord` (opportunity #8), and any **write** of weight |

## 3. Read strategy

1. **First read after connecting:** use `readRecords('Weight')` over the last **30 days**, which is Health Connect's default window before the first grant ([api.md §3](../api.md#3-permissions)). Page until `pageToken` is empty, checking with `isNullOrEmpty`, not `null`.
2. **Then take a changes token for `Weight` only** (one token per type, [api.md §6](../api.md#6-changes-differential-sync)). Each later read loops `getChanges` until `hasMore` is false:
   - **`UpsertionChange`:** create or update our row by `externalId` = the record's Health Connect `id`.
   - **`DeletionChange`:** tombstone our row whose `externalId` matches. This is why we store the id.
   - **Expired token** (`changesTokenExpired`): re-read from the last read's timestamp minus 1 day, then dedupe by `externalId`.
3. **When it runs:** on foreground and "Sync now", in the same single-flight trigger as steps (`readStepsBeforeSync`). No background reads.
4. **Skip our own package.** Nokaru doesn't write weight in v1; skip it anyway, as a guard for later.

## 4. Which source counts (dedupe across apps)

Health Connect does **not** deduplicate weight across apps; aggregates add every source together ([best-practices.md §2](../best-practices.md#2-deduplicating-across-sources)). Two apps can write the same weigh-in: a scale's app and Samsung Health, or a nutrition app that echoes it.

- **One origin.** Import from **one `dataOrigin`**, the "weight source".
  - **Default:** the origin whose latest record is `RECORDING_METHOD_AUTOMATICALLY_RECORDED` (a scale).
  - **Otherwise:** the origin with the most records in the first 30-day read.
  - **Settings:** "Weight from: Samsung Health ▾" lists the origins seen. App names come from the fixed package map (#168), else "another app".
- **Manual vs Health Connect on the same day** (Nokaru's design rule): a manual weigh-in within **15 minutes and 0.3 lb (0.136 kg)** of a Health Connect one counts as one, and **the manual one wins**. The Health Connect row is kept but tombstoned, so a later re-read doesn't bring it back.
- **Several readings a day** are all stored.
  - `emaTrend` keeps **the last point per `localDate` in input order**, so the caller must pass rows **sorted by `measuredAt`**. The day's latest reading then wins, which is what the user sees on the scale.
  - **Recommendation:** keep that rule. Or use the day's **first** reading, since morning weigh-ins are the most comparable; that's an owner question (§9).

## 5. Mapping to `weight-entries`

| `weight-entries` field | From |
|---|---|
| `clientId` | a new UUID on the device |
| `localDate` | the local date of `time` with the record's `zoneOffset`, or the device zone if the offset is null |
| `measuredAt` | `time` (ISO, with offset) |
| `weightKg` | `weight.inKilograms`, rounded to 3 dp. Server range 20–400: skip and log anything outside it |
| `source` | `health_connect` (already in the enum) |
| `externalId` | the Health Connect record `id` (a UUID, ≤ 200). The server already enforces **one live row per owner and `externalId`** with a 409 to adopt ([sync.md](../../contracts/sync.md)), so two phones reading the same record converge |

**No new contract fields.**

## 6. Edge cases

- **Someone else on the scale:** a household scale writing into this phone's Samsung Health. If a reading differs from the trend by more than **5%** (or 3 kg), hold it as **pending** and ask "Is this you?" (Yes keeps it, No tombstones it). **Recommendation**; the threshold is an owner question.
- **Edited in the source app:** an upsert change with the same `id` updates our row, unless the user has edited or deleted that row in Nokaru (then ours wins; see §9).
- **Deleted in the source app:** a deletion change tombstones our row.
- **Permission revoked:** stop reading and keep the imported rows. Settings shows "Weight: not allowed" with "Manage access".
- **Health Connect unavailable** (Android 8, a work profile): the feature is hidden, and manual logging is unchanged.
- **Units:** Health Connect stores `Mass`, so display uses the user's `units` as now. Never store pounds.
- **Time zones:** a weigh-in while travelling keeps its own offset (correct civil date). A null offset (Android ≤13 writers) falls back to the device zone.
- **Second account on the phone:** clear the changes token and the "weight source" on sign-out (`clearAccountDeviceState`), as for steps.
- **MCP:** rows with `source: health_connect` are already hidden from Claude unless the grant includes the `health_connect` area (SEC-031, `server/src/lib/owned.ts`). So Claude may see **fewer** weigh-ins than the app does. Say this in the MCP area copy.

## 7. App changes

1. **`hc.ts`:**
   - generic `hasPermission(recordType)` / `requestPermissions([...])`;
   - `readWeights(range)`, `weightChangesToken()`, `weightChanges(token)`.
   - **Effort:** S, with tests via `setHcForTests`.
2. **`readWeights.ts`** (new, next to `readSteps.ts`):
   - the first read, the changes loop, the origin filter, the manual-vs-HC rule and the "is this you?" pending state;
   - writes through the existing weight data layer (row plus outbox op);
   - state (`weightToken`, `weightSource`, `lastWeightReadAt`) lives in `healthState`.
3. **UI:**
   - **Connect screen:** "Weight from your scale" with its own toggle and rationale line.
   - **Settings › Health Connect:** "Weight from" picker.
   - **Progress:** a small "from Samsung Health" label on Health Connect weigh-ins, plus the pending-reading prompt.
4. **Manifest and docs:**
   - add `READ_WEIGHT` in the config plugin (and its test);
   - update the privacy page (owner);
   - Play declaration: "Nutrition and weight management", body measurements (owner).

**Suggested PR split:**
1. Permission, reader and import.
2. The origin picker, the pending prompt and the labels.

## 8. Server changes

- **None required.** `weight-entries.source` already allows `health_connect`, `externalId` exists with a live-unique rule, and the MCP area filter already covers it.
- **Optional:** a server test that a `health_connect` weigh-in round-trips with `externalId`, plus the 409-adopt case for two devices.

## 9. Risks and open questions for the owner

1. **Which reading wins a day:** the latest, as now (`emaTrend` input order), or the first (more comparable mornings)?
2. **Editing an imported weigh-in in Nokaru:**
   - Option 1: allow edits, and our edit then wins over later source updates.
   - Option 2: delete only.
   - **Recommendation:** allow edit and delete. Mark the row "edited", and ignore later upserts for that `externalId`.
3. **"Is this you?" threshold:** 5% / 3 kg, or none at all? For one person it is rarely needed, but a shared scale is common.
4. **Default weight source** when several apps write weight: automatic (as above), or always ask?
5. **MCP visibility:** is Claude not seeing HC weigh-ins without the `health_connect` area acceptable, or should weight be exempt?
6. **Withings:** new accounts need a paid plan for third-party sync, so expect "my scale isn't showing" support questions ([sources.md](../sources.md#withings)).

Sources: [api.md](../api.md), [record-types.md](../record-types.md), [sources.md](../sources.md), [best-practices.md](../best-practices.md). All checked 2026-11-30.
