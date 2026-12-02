# Heart rate during strength sessions

**The question:** can Nokaru take heart rate from Health Connect **during** a gym session, and line it up with individual sets and rests?

**The short answer:** only if the writing app stores **dense** heart-rate samples, and for Zepp that's **unverified**. The device itself measures densely. Check it on a phone with the checklist ([sources.md](sources.md#checking-a-source-on-a-phone)) before designing features around it.

**A dependable fallback:** the strap broadcasts **live** heart rate over standard Bluetooth ([devices-live.md](devices-live.md)), which doesn't depend on what Zepp writes.

Checked 2026-12-01. Labels: **vendor**, **review**, **research**, **community**, **unverified**, **inference**. No medical claims: these are training and display notes.

## 1. What density is needed

| Use | Window | Samples needed | So the sample interval must be… |
|---|---|---|---|
| A set's peak heart rate | 30–60 s set | at least ~5–10 inside the set | **≤ 5 s** (1 s ideal) |
| The drop during a rest | 90–180 s rest | a clear start, end and shape | **≤ 10 s** (≤ 5 s better) |
| Session average and time in zones | whole session | — | ≤ 60 s is enough |

**Inference.** At **one sample a minute** you get one value per set (often during the rest) and two or three per rest. That's fine for a session curve and averages, and **not enough** for per-set peaks or rest drops.

## 2. Zepp and the Helio Strap

- **The device:**
  - Amazfit says the Helio Strap **tracks heart rate every second** during training (vendor product page).
  - Its manual says it **measures heart rate continuously through the day** once paired, and shows the heart-rate curve, resting heart rate, HRV and zones in the Zepp app (vendor support page).
  - Neither says what the **all-day** interval is when no workout is running (**unverified**).
- **Workout mode:**
  - The strap has no screen, so workouts are started **in the Zepp app**, on its exercise preparation page (vendor).
  - Reviews call automatic workout detection unreliable.
  - Dense sampling in a started workout versus sparser sampling at rest is the usual pattern on Amazfit devices. For example, a heavy-use battery profile for another Amazfit band measures every minute when idle (vendor; another model). **Expect** a gym session **without** a started Zepp workout to give periodic samples only (**inference**).
- **What reaches Health Connect:**
  - Zepp writes heart rate (press, community), but **nobody documents how many samples per minute it writes**. Zepp may thin the series out before writing.
  - This is the key unknown. Checklist steps 10–12 measure it.
- **Placement:**
  - Reviews report the strap on the **wrist** misses heart-rate peaks during lifting, while on the **upper arm** it tracks them much better. This comes from summaries of video reviews (**review, weaker**).
  - Amazfit itself says "wrist for daily wear, arm for training" (vendor).
  - The **Helio Strap Pro** adds a "Helio Core" arm sensor for continuous heart rate during demanding movement (vendor).
- **Live broadcast:** the strap's **heart rate push** setting (Zepp › Device › Helio Strap › Heart rate push) lets other Bluetooth devices read its real-time heart rate (vendor). That's the standard Heart Rate service (`0x180D`, [devices-live.md](devices-live.md#1-standard-ble-profiles-for-fitness-and-health)), about 1 Hz. Nokaru could record per-set and per-rest heart rate itself during a session, with no Health Connect delay or thinning.

## 3. Other Health Connect types for strength sessions

| Record | Use for strength | Zepp writes it? | Notes |
|---|---|---|---|
| `HeartRateRecord` | the session curve; per-set peak and rest drop if dense | **yes** (community); density **unverified** | The main signal. Read it over the session window from the chosen origin (best-practices §2). |
| `ExerciseSessionRecord` | the session window, type and title | **reported** (third-party readers) | Only for workouts Zepp recorded. The exercise-type mapping is unverified. |
| `ActiveCaloriesBurnedRecord` / `TotalCaloriesBurnedRecord` | session calories, shown labelled and never in the target (best-practices §4) | calories **yes** (community); which kind and how finely is **unverified** | Strength calories from wrist heart rate are rough estimates. Show them as an estimate. |
| `RestingHeartRateRecord` | a daily baseline for the recovery hint ([briefs/03](briefs/03-recovery-hint.md)) | **yes**, per Google's per-partner list (vendor-doc, checked 2026-12-01; [brief 03](briefs/03-recovery-hint.md#1-user-value-and-who-gets-it)) | Check it in Health Connect › Vitals. |
| `HeartRateVariabilityRmssdRecord` | an overnight recovery signal ([briefs/03](briefs/03-recovery-hint.md)), not per set | **no**: listed as not shared (vendor-doc, checked 2026-12-01; [brief 03](briefs/03-recovery-hint.md#1-user-value-and-who-gets-it)) | HRV during lifting is noisy and isn't a useful per-set metric (inference). |
| `ExerciseSegment` (sets) | per-set times, if a writer records them | **unlikely** from Zepp | Nokaru has its own set times ([briefs/04](briefs/04-strength-segments.md) proposes `doneAt`). |

## 4. Recovery heart rate in resistance training (training notes, not medical)

- **What studies look at:** the **drop in heart rate during the rest between sets**, as an absolute fall (bpm) or a percentage of the set's peak. Small studies find longer rests give fuller recovery, and recovery falls as sets go on.
  - Yoon & Kim 2023, bench press at 65% 1RM: recovery was higher with 1–5 min rests than 30 s, and declined over the sets.
  - Studies also compare heart-rate-guided rest with fixed 60 s rest (Buskard et al. 2017), and link faster between-set recovery to higher aerobic fitness.
  - These are small, mostly single-lab studies (**research**). Use them for display ideas, not for prescriptions.
- **Sensible, non-medical displays** (**inference** from the above):
  - each set's **peak heart rate**;
  - the **heart-rate drop after 60 s of rest** (peak minus the value 60 s after the set ended), and how it trends **across sets** of the same exercise;
  - the **time to come back down** under a personal threshold (for example 60% of the session peak) before the next set, as a rest cue;
  - comparing the same exercise **week over week**, not against population norms.

  Avoid diagnostic language. Clinical heart-rate-recovery cut-offs come from treadmill tests, not lifting.
- **How others show it** (**review/community**, thinly sourced):
  - **Hevy** records heart rate during workouts through a paired watch, with no confirmed per-set heart-rate breakdown.
  - **WHOOP's** strength trainer combines heart rate with motion into "strain", rather than showing per-set heart rate.
  - **Apple Health** and **Samsung Health** show a session heart-rate graph, with no confirmed set markers.

  A per-set heart-rate view would be uncommon. That's an opportunity, but also nothing to copy.

## 5. Recommendation

1. **Check Zepp's Health Connect density first** (checklist steps 10–12).
   - **≤ 5 s:** per-set and per-rest metrics from Health Connect, after the session, are feasible.
   - **~60 s:** use Health Connect only for the session curve and averages.
2. **For dependable per-set heart rate,** plan on **reading the strap live over Bluetooth** during a Nokaru gym session (heart rate push, Heart Rate service). Store the samples with the session, and optionally write them to Health Connect as `HeartRateRecord`s (one per minute, per [api.md §7](api.md#7-writing-updating-deleting)), deduplicated against Zepp's.
   - That's the "live heart-rate strap" opportunity in [nokaru-opportunities.md](nokaru-opportunities.md) (#9), now with a concrete device.
3. **Wear it on the upper arm** for lifting, whatever the source.

## Sources (checked 2026-12-01)

| Kind | Source |
|---|---|
| vendor | Helio Strap product page ("tracks heart rate every second"; wrist for daily wear, arm for training): https://us.amazfit.com/products/helio-strap |
| vendor | Helio Strap Pro product page (Helio Core arm sensor, continuous heart rate, live broadcast): https://us.amazfit.com/products/helio-strap-pro |
| vendor | Helio Strap support and user guide (continuous all-day heart rate; workouts from the Zepp app; heart rate push): https://support.amazfit.com/en/amazfit_helio_strap/docs/Hebod0LDCofNMQxf6fhcDIZ6nle |
| vendor (other model) | Amazfit Band 7 battery profiles (1-minute heart rate in heavy use): https://us.amazfit.com/products/amazfit-band-7 |
| review | Wareable: https://www.wareable.com/fitness-trackers/amazfit-helio-strap-review · Android Authority: https://www.androidauthority.com/amazfit-helio-strap-review-3570632 · DC Rainmaker: https://dcrainmaker.com/2025/06/amazfit-helio-band-in-depth-review-99-no-sub-fee-but-worth-it.html |
| review (video summary, weaker) | wrist vs arm during lifting: https://gist.ly/youtube-summarizer/amazfit-helio-strap-review-heart-rate-sleep-tracking |
| research | Yoon & Kim 2023, *Applied Sciences* 13(13):7850, heart-rate recovery by rest interval: https://www.mdpi.com/2076-3417/13/13/7850 |
| research | Buskard et al. 2017, *JEPonline*, heart-rate-guided vs fixed rest: https://www.asep.org/asep/asep/JEPonlineFEBRUARY2017_Andrew_Buskard.pdf |
| research | Between-set recovery and aerobic capacity, *BMC Sports Sci Med Rehabil* 2024: https://link.springer.com/10.1186/s13102-024-00830-8 |
| review | Hevy (heart rate with a watch): https://tech.yahoo.com/articles/app-completely-changed-way-track-140410445.html · WHOOP strength trainer (Wareable gym trackers): https://www.wareable.com/sport/the-best-gym-fitness-tracker-band-weights-wearables |
