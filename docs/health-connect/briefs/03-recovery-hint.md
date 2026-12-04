# Brief 3: Resting heart rate and HRV, a recovery hint

**Status:** proposal, 2026-11-30; **revised 2026-12-01** for the owner's Helio Strap (P11 in the feature-gap study, #384). **Size:** S–M (app only in v1).

**What changed in this revision:**
- **Who writes these types (§1):** Samsung Health writes **neither**, which corrects the first version. Garmin and WHOOP write **resting HR only**, and Zepp writes both (observed 2026-12-04, [zepp-observed.md](../zepp-observed.md)); Oura writes **HRV only**. The hint must work on one signal.
- **Rules (§3):** now based on published baseline methods (§3.3), replacing the first version's guesses.
- **New sections:** what not to claim (§6) and a proposal summary (§9).

**Name it "recovery hint", not "readiness".**
- Nokaru already has a **Quick readiness check**: the five-question pre-exercise screen in the gym setup. Reusing the word would confuse a safety screen with a wellness hint.
- The hint can sit **next to** the gym day's lighter-option path, but never inside the safety screen.

Labels used below:
- **vendor-doc:** the platform or vendor's own page.
- **peer-reviewed:** a journal abstract or full text read.
- **review:** press.
- **unverified:** a forum post, or something not re-checked.
- **inference:** our own reasoning.

All checked 2026-12-01. No medical claims: this is a training hint about the user's own numbers.

## 1. User value, and who gets it

- **What it shows:** when overnight resting heart rate is clearly above the person's own recent usual (or HRV clearly below it), a quiet line on the gym-day card: "Your overnight heart rate is above your usual. Fine to train; the lighter option is there if you want it."
- **What it never does:** block, change the plan on its own, or make a medical claim. **It is a hint.**

**Who writes these types to Health Connect.** The table uses Google's per-partner list of what each app shares through Health Connect, the best available evidence of what each app writes (vendor-doc, Google Health help, rechecked by direct fetch).

| Writer | Resting HR | HRV (RMSSD) | Notes |
|---|---|---|---|
| **Zepp** (Amazfit, **the owner's Helio Strap**) | **Yes** | **Yes** (observed 2026-12-04): about one reading a minute during sleep. Google's partner list says "not shared", but the export of a linked phone shows it ([zepp-observed.md](../zepp-observed.md)). | The Helio Strap measures overnight HRV (review, DC Rainmaker) and sends it to Apple Health (review, Notebookcheck). Zepp publishes no field list of its own. |
| Garmin | Yes | No: "HRV status" is not shared (vendor-doc; review) | |
| WHOOP | Yes | No | |
| Oura | No | **Yes** | Oura's own Health Connect page lists HRV (vendor-doc) |
| **Samsung Health** | **No** | **No** | Both are listed under "not shared". Samsung's own FAQ names neither (vendor-doc). **The first version of this brief was wrong.** |
| Google Health app (formerly Fitbit) | reads and writes | reads and writes | vendor-doc; Pixel users report sparse resting-HR syncing (unverified, sources.md) |

**So, for the owner:** ~~the hint runs on resting HR alone~~. **Corrected 2026-12-04:** Zepp writes both resting HR and overnight HRV, so the hint can use both signals ([zepp-observed.md](../zepp-observed.md)).

**How often:** no writer documents its cadence for these types (vendor-doc, by absence). Expect at most one resting HR a day. Code must still handle several records a night, and records written hours late; Samsung, for example, syncs in batches.

## 2. Records and permissions

| Item | Value |
|---|---|
| Records | `RestingHeartRateRecord`: instantaneous; `beatsPerMinute` (Long, 1–300); aggregates `BPM_AVG`, `BPM_MIN`, `BPM_MAX`. `HeartRateVariabilityRmssdRecord`: instantaneous; `heartRateVariabilityMillis` (RMSSD in ms, 1–200); **no aggregates** (vendor-doc, Android reference; [record-types.md](../record-types.md#vitals)) |
| Permissions | `android.permission.health.READ_RESTING_HEART_RATE`, `android.permission.health.READ_HEART_RATE_VARIABILITY`. Each is its own toggle, and either alone is useful |
| History | An app can read **30 days** before its first grant (vendor-doc). That's enough for a 30-night resting-HR baseline on day one, so **no `READ_HEALTH_DATA_HISTORY`**. A 60-night HRV baseline is built forward |
| Background | Not used. Reads happen on foreground and "Sync now" only, as for steps |
| Not used | `HeartRateRecord` (the raw all-day series) |

**Which time a value represents:** Health Connect gives **no guidance** on whether a record is overnight or a spot check (vendor-doc, by absence). So:
- tie each value to the main **`SleepSessionRecord`** of the night if Nokaru reads sleep (brief 2); otherwise to the wake date;
- take **one value per night per source**: the minimum for resting HR, the mean for HRV.

Google Health's own readiness uses one overnight value per day, after at least 3 hours of sleep (vendor-doc).

## 3. Read strategy and rules

### 3.1 One source per type

Health Connect doesn't deduplicate these types across apps. Use **one origin per type**:
- **Default:** the app with the most records in the last 30 days.
- **Settings:** a picker beside the weight source (brief 1).
- **Never mix** sources or devices in one baseline. Optical accuracy differs widely by device (peer-reviewed, Dial 2025; Stone 2021).

### 3.2 Baseline

| | Resting HR | HRV (when available) |
|---|---|---|
| Night value | that night's minimum, in bpm | ln(RMSSD), per Plews et al. |
| Signal | last night, plus the last 3 nights | **7-day rolling mean**, needing **≥ 3** valid nights of the 7 (peer-reviewed, Plews 2014) |
| Baseline | mean and SD of the **previous 30 nights**, excluding the signal nights | mean and SD of the **previous 30–60 nights**, before the 7-day window |
| Minimum before any hint | **14 nights** | **14 nights** |

**Why these windows:** vendors need 7 nights (Google), about 2 weeks (Oura) or about 3 weeks (Garmin) before scoring (vendor-doc). Oura's long-term baseline is two months (vendor-doc). In 92,457 adults, within-person day-to-day resting HR varied by about **3 bpm** (SD), and people differed by up to ~70 bpm, so the baseline must be personal (peer-reviewed, Quer 2020).

### 3.3 Hint rules

These are design choices informed by the sources, not validated cut-offs. The owner decides the thresholds.

| Signal | Condition | Basis |
|---|---|---|
| Resting HR "above usual" | ≥ baseline mean + **max(1 SD, 4 bpm)** on **2 of the last 3 nights** | Vendors and Quer 2020 stress **sustained** rises over single nights. Quer's own "unusual" rule was > 2 SD on 3 readings within 5 days (peer-reviewed); 1 SD is gentler, which fits a soft hint. Google treats a sustained multi-day rise as a reason to train lighter (vendor-doc). |
| Resting HR, one high night | ≥ mean + **max(2 SD, 7 bpm)** last night | A single large rise also appears after alcohol and during illness, at about +6% HR (peer-reviewed, Altini & Plews 2021) |
| HRV "below usual" | 7-day mean < baseline mean − **1 SD** | Kiviniemi 2007 used a "mean − 1 SD" reference to switch to easy days (peer-reviewed). −0.5 SD is the "smallest worthwhile change" idea (Buchheit 2014), better as a quiet trend than a hint. |
| Show the line | when either signal fires; the softer wording when only one of two available signals fires | |
| Suppressed | no value last night; fewer than 14 baseline nights; the origin changed (reset) | |

### 3.4 Cadence

- **When:** on foreground and "Sync now", single-flight.
- **How far back:** the last 35 days on the first run, the last 3 days after that.

## 4. Where it lives

**v1 stays on the device only.** There's no server type and no MCP exposure.

- **Storage:** a small local table (`hr_daily`: `localDate`, `restingBpm`, `hrvMs`, `origin`), rebuilt from Health Connect on a new phone.
- **Placement:**
  - The line sits on the **gym-day card on Today**, and above the first exercise in the gym day.
  - Tapping it opens the plan's existing lighter options.
  - It is never part of the Quick readiness check (the safety screen).
- **Why on the device only:**
  - it keeps sensitive vitals off the server;
  - it avoids a contract;
  - the hint only matters on the phone, on gym days.

**If trends on other devices or for Claude are wanted later:** add a `daily-vitals` type with these fields. Server effort: **S**.

| Field | Type |
|---|---|
| `localDate` | one live row per owner and date |
| `restingBpm` | 25–200, or null |
| `hrvRmssdMs` | 1–300, or null |
| `source` | `health_connect` |
| `timeZone` | string |

## 5. Edge cases

- **Context the numbers can't see:** alcohol lowers sleep HRV and raises HR, even at low doses (peer-reviewed, Pietilä 2018). Illness, heat and late nights move them too (peer-reviewed, Altini & Plews 2021; Buchheit 2014).
  - A "Why might this be?" sheet can list these as possibilities, never as a diagnosis.
  - If day tags ship (P15 in the feature-gap study), offer one tap to tag the day.
- **Medication:** beta-blockers flatten resting HR, and GLP-1 medicines can raise it. If the profile's weight-loss-medication flag is on, **soften or skip** the resting-HR rule (owner question).
- **New device or origin:** reset the baseline, and show nothing for 14 nights.
- **Seasons:** resting HR runs lowest in summer and highest in winter at population level (peer-reviewed, Quer 2020). A 30-night window follows this slowly enough.
- **Units:** only Health Connect's RMSSD in ms. Vendors' own "HRV" scores aren't comparable.
- **Time zones:** use each record's own offset; if it's null, use the device zone.
- **Permission revoked:** the hint disappears; local rows are kept but not shown.
- **Sign-out:** clear the local table.

## 6. What not to claim

- **FDA's general-wellness guidance (revised January 2026)** keeps wearable HR and HRV estimates in "wellness" only while the claims stay about wellness (vendor-doc, FDA; review, Covington and CRS summaries). These take a product out of wellness:
  - naming diseases, using diagnostic thresholds, or calling a value "abnormal";
  - claiming clinical accuracy;
  - alerts that prompt clinical action or give treatment advice;
  - clinical-looking values that haven't been validated.
- **FDA's July 2025 warning letter to WHOOP** cited medical-grade wording, implied links to health outcomes and a target-range colour gauge, and said disclaimers didn't outweigh the design (vendor-doc, FDA).
- **Nokaru's wording:**
  - **Use:** "above your usual", "below your usual", "the lighter option is there if you want it".
  - **Never use:**
    - illness, infection, overtraining, "abnormal" or "risk";
    - red/amber/green ranges;
    - a score, or a push notification.
  - **The info sheet says:** "Compares your overnight numbers from {app} with your last month. It's a hint about training, not medical advice."
- **Evidence limits to keep in mind:**
  - **Training benefit:** HRV-guided training shows only **small, mostly non-significant** benefits over planned training in meta-analyses, mostly in endurance athletes (peer-reviewed, Düking 2021; Manresa-Rocamora 2021). It is barely studied for gym strength training (inference from their inclusion criteria).
  - **Accuracy:** optical overnight HRV agreement with ECG varies by device (peer-reviewed, Dial 2025). No validation of the Helio Strap was found. Rely on **trends within one device**, never absolute values.

## 7. App changes

1. **`hc.ts`** (App 2, `health/**`): permission helpers for the two types, plus `restingHrDaily(range, origin)` and `hrvDaily(range, origin)`.
2. **`readRecovery.ts`** (App 2): the reads, the local table, the baseline and the rules. Pure functions, unit-tested with fixtures: steady, raised, single spike, sparse, resting HR only, HRV only, origin change.
3. **Gym-day line and info sheet** (App 1, Today and gym).
4. **Settings › Health Connect** (App 2): two toggles and the origin picker. Permissions are asked when the user turns the hint on, not at connect time.
5. **Manifest, privacy page and Play declaration** (owner; Site for the privacy page).

## 8. Size

**S–M, in 2 PRs:**
1. The reader, the table and the rules (App 2, S–M).
2. The line, the info sheet and settings (App 1 + App 2, S).

## 9. Proposal summary (for the backlog)

| Item | Value |
|---|---|
| **What the user sees** | On gym days, at most one quiet line when overnight resting HR is above their own usual (or HRV below it). It links to the lighter option. Nothing on other days, and no score. |
| **Data** | One value per night per type, from one chosen Health Connect origin. A 30-night resting-HR baseline (30–60 nights for HRV). Stored on the device only. |
| **Permissions** | `READ_RESTING_HEART_RATE`; `READ_HEART_RATE_VARIABILITY` (optional). Asked when the user turns the hint on. No history or background permission. |
| **Privacy line** (Site) | "If you turn on the recovery hint, Nokaru reads your resting heart rate and heart rate variability from Health Connect. These stay on your phone; they're never sent to your server or to Claude." |
| **Owner sessions** | App 2 (reader and settings) and App 1 (the gym-day line). No server work in v1. |
| **Size** | S–M |

## 10. Open questions for the owner

1. **Thresholds:** resting HR ≥ +max(1 SD, 4 bpm) on 2 of 3 nights, or one night ≥ +max(2 SD, 7 bpm); HRV 7-day mean below −1 SD; 14-night minimum.
2. **Medication flag:** skip the resting-HR rule when it's on?
3. **On the device only:** fine for v1 (recommended)?
4. **Worth two more permission prompts** for a hint that shows on a minority of days? Recommended: ask only when the hint is turned on.
5. ~~**Zepp has no HRV:** is resting HR alone worth it for the owner?~~ **Resolved 2026-12-04:** Zepp writes HRV (observed, [zepp-observed.md](../zepp-observed.md)), so the hint can use both signals.

## Sources (read 2026-12-01)

| Kind | Source |
|---|---|
| vendor-doc | Google Health: connect third-party devices and apps (per-partner shared and not-shared lists): https://support.google.com/googlehealth/answer/14236613 |
| vendor-doc | Google Health: understanding your readiness score: https://support.google.com/googlehealth/answer/14236710 |
| vendor-doc | Android: `RestingHeartRateRecord`, https://developer.android.com/reference/kotlin/androidx/health/connect/client/records/RestingHeartRateRecord · `HeartRateVariabilityRmssdRecord`, https://developer.android.com/reference/kotlin/androidx/health/connect/client/records/HeartRateVariabilityRmssdRecord · reading data (30-day window, history, background): https://developer.android.com/health-and-fitness/health-connect/read-data |
| vendor-doc | Samsung: Health Connect FAQ: https://developer.samsung.com/health/health-connect-faq.html |
| vendor-doc | Oura: Health Connect, https://support.ouraring.com/hc/en-us/articles/10786105824531 · readiness contributors, https://support.ouraring.com/hc/en-us/articles/360057791533 |
| vendor-doc | Garmin: HRV status manual page: https://www8.garmin.com/manuals/webhelp/GUID-9D99A9D4-467A-4F1A-A0EA-023184FEA3DD/EN-US/GUID-9282196F-D969-404D-B678-F48A13D8D0CB.html |
| vendor-doc | Zepp: what is HybridCharge: https://os.zepp.com/news/what-is-hybridcharge |
| review | DC Rainmaker, Helio Strap review: https://dcrainmaker.com/2025/06/amazfit-helio-band-in-depth-review-99-no-sub-fee-but-worth-it.html · Notebookcheck, Helio Strap HRV to Apple Health: https://www.notebookcheck.net/Amazfit-brings-new-HRV-data-sharing-feature-to-wearable.1149080.0.html |
| vendor-doc | FDA: General Wellness: Policy for Low Risk Devices (January 2026): https://www.fda.gov/regulatory-information/search-fda-guidance-documents/general-wellness-policy-low-risk-devices · FDA warning letter to WHOOP (2025-07-14): https://www.fda.gov/inspections-compliance-enforcement-and-criminal-investigations/warning-letters/whoop-inc-709755-07142025 |
| review | Covington summary of the revised wellness guidance: https://cov.com/en/news-and-insights/insights/2026/01/fda-issues-revised-guidance-on-general-wellness-products |
| peer-reviewed | Plews 2012 (PMID 22367011); Plews 2013 (PMID 23852425); Plews 2014 (PMID 24334285); Buchheit 2014 (PMID 24578692); Kiviniemi 2007 (PMID 17849143); Javaloyes 2019 (PMID 29809080) |
| peer-reviewed | Quer 2020, day-to-day resting HR in 92,457 adults (PMID 32023264); Pietilä 2018, alcohol (PMID 29549064); Altini & Plews 2021 (PMID 34883936) |
| peer-reviewed | Dial 2025, nocturnal wearables vs ECG (PMID 40834291); Stone 2021 (PMID 33733234); Düking 2021 (PMID 34489178); Manresa-Rocamora 2021 (PMID 34639599) |
| internal | [record-types.md](../record-types.md), [sources.md](../sources.md), [best-practices.md](../best-practices.md), [api.md](../api.md) |
