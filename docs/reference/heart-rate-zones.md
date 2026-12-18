# Heart-rate zones for cardio: what they rest on, and options

**The question:** Nokaru already shows a workout's average and maximum heart rate from Health Connect. Should the incline walk and the bike also show **heart-rate zones** (time spent easy, moderate or hard)? If so, how should they be worked out, and how should they be labelled honestly?

**What this isn't:** advice for any person. It describes an optional display. Nothing here says how hard anyone should exercise.

**The short answer:**
- **Zones are estimates.** Age formulas for maximum heart rate miss by about **±11 bpm** (one standard error), so a single person's zones can be off by a whole zone.
- **Health Connect has no zone record and no max-HR record,** so Nokaru would compute zones itself from heart-rate samples.
- **"Zone 2" claims rest on thin evidence.** A 2025 review found it isn't the best intensity for the outcomes it's sold on, and experts don't agree on what it is. Avoid "zone 2" and "fat burn" names.
- **Medicines can change heart rate.** Some blood-pressure medicines lower it a lot at the same effort, so zones may not reflect effort at all.
- **Accuracy:** an arm-band optical sensor agrees closely with a chest strap during steady walking and cycling. Wrist devices vary more, especially on a bike.
- **If built:** **three plain bands** (light, moderate, vigorous) shown **after** a cardio workout, from an estimated maximum the user can edit. The bands are hidden in medication mode, and the app's own effort question (P13) stays the main measure.

Checked 2026-12-02. Labels:
- **meta-analysis**, **cohort**, **RCT**, **validation study**, **review:** peer-reviewed, mostly abstracts.
- **guideline:** a society or agency page.
- **vendor-doc:** an app's or Android's documentation.
- **unverified:** a secondary or blocked source.
- **inference:** our own reasoning.

## 1. What the app does today

- **Workout summaries:** after an activity, the app reads `HeartRateRecord` samples in the workout's window and stores **average and max HR** (20–250 bpm, max dropped when below the average) with the source app (`activity/enrichment.ts`). Gym sessions also get a recovery drop (`gym/heartRate.ts`).
- **Effort (P13):** after a session, the user picks Easy, OK, Hard or Very hard. The weekly line compares only with the user's own recent weeks, and never shows strain, risk or targets (`activity/effort.ts`).
- **Other inputs:**
  - **Age:** the profile has a birth date.
  - **Medication mode:** a profile flag.
  - **Resting heart rate:** read only in #493 (P11, open), and kept on the device.
- **Sample density:** strength-hr.md found that samples up to 60 s apart are enough for time in zones over a whole session.

## 2. The evidence

### Maximum heart rate

| Equation | Basis | Error | Label |
|---|---|---|---|
| **220 − age** | Credited to Fox 1971, from about 11 references without regression; later reviewers say it has no scientific merit | — | review (Robergs & Landwehr 2002; read through secondary sources) |
| **208 − 0.7 × age** | 351 studies, 18,712 people, plus a 514-person lab check. No difference by sex or activity. 220 − age underestimates in older adults. | not in the abstract | meta-analysis (Tanaka 2001) |
| 207 − 0.7 × age | 908 tests in 132 people over 25 years | — | cohort (Gellish 2007) |
| **211 − 0.64 × age** | 3,320 adults; no effect of sex, activity or BMI | **SEE 10.8 bpm** | cohort (Nes 2013) |

**So** (inference):
- For a 40-year-old, the formulas give **179–185**.
- With about ±11 bpm of individual error, a "moderate" band computed for one person can sit a band too high or too low.
- **Letting the user enter a known maximum** fixes the biggest error.

### Ways to set zones

| Method | How | Label |
|---|---|---|
| **% of max** | Bands as a percentage of estimated max. The AHA's consumer page: **moderate about 50–70%, vigorous about 70–85%** of max | guideline (AHA, reviewed 2024-08-12; MedlinePlus 2026-04-10) |
| **Heart-rate reserve (Karvonen)** | Resting + % × (max − resting). Fitbit and Garmin use it. | vendor-doc; Karvonen 1957 |
| **Thresholds** | Lab-tested lactate or ventilatory thresholds. In 50 cyclists, zone-2 markers varied widely between people, and fixed %max boundaries were imprecise. | cohort (Meixner 2025) |
| **Talk test** | Comfortable speech is likely below the first threshold; consistent across walking, cycling and other machines | review (Reed & Pipe 2014); validation (Foster 2008) |

ACSM's position stand gives %max and %reserve ranges, but its table wasn't collected (paywalled). Garber 2011's percentages are therefore unverified here.

### "Zone 2"

| Finding | Source | Label |
|---|---|---|
| Popular claims rest mostly on observational data from elite athletes. Zone 2 isn't the optimal intensity for mitochondrial or fat-burning capacity, and higher intensities matter more when total training time is low. | Storoschuk 2025 | review |
| No clear agreement on how to define zone 2. Its adaptations "might not be unique to zone 2". | Sitko 2025 (14 sport scientists) | consensus commentary |
| The ~80/20 easy/hard split describes competitive athletes training 10–13 times a week | Seiler 2010 | review |

### Medicines

| Finding | Source | Label |
|---|---|---|
| "Some drugs and medications affect heart rate"; the maximum and target zone may be lower | AHA consumer page; MedlinePlus ("some blood pressure medicines") | guideline |
| After one dose of a beta-blocker, heart rate was about **40–45 bpm lower at the same perceived effort**. The authors say HR zones may no longer match effort. | Mitchell 2025 (n = 13, crossover) | RCT |

### Sensor accuracy

| Finding | Source | Label |
|---|---|---|
| A chest strap matched the ECG (rc 0.996). Optical devices ranged from 0.67 to 0.92; on the bike, only a few passed 0.80. "Use chest straps when accuracy is imperative." | Gillinov 2017 (n = 50) | validation study |
| No accuracy difference by skin tone. Error was about 30% higher during activity than at rest, and devices differed. | Bent 2020 | validation study |
| **Upper-arm optical bands** vs a chest strap: mean error about 1.4 bpm (vs 6.4 bpm at the wrist); ICC 0.99 walking and cycling; about 0.5% error in adults with obesity on a bike | Schweizer 2025; Hettiarachchi 2019; Onstad 2026 | validation studies |
| Arm bands are worse in sprints and burpees | Muggeridge 2021; Moghaddam 2025 | validation studies |

### Other apps and Health Connect

- **Fitbit / Google Health:** zones from **heart-rate reserve**, with resting HR estimated daily. Moderate is 40–59%, vigorous 60–84%, peak ≥85%. "Active Zone Minutes" count moderate minutes once and vigorous twice, with a 150-a-week goal (vendor-doc).
- **Garmin:** %max by default (50–60 / 60–70 / 70–80 / 80–90 / 90–100), with %reserve or lactate threshold as options (vendor-doc).
- **Apple Watch:** five zones as % of max, from the date of birth, with zones 2–4 editable. Its use of reserve is reported only by the press (vendor-doc; unverified).
- **Samsung Health:** no official page on how zones are set (not found).
- **Health Connect:**
  - **no zone record and no max-HR record**, so zones are computed from `HeartRateRecord` samples (`BPM_MAX` is the highest value seen, not a physiological maximum);
  - `RestingHeartRateRecord` exists;
  - `ActivityIntensityRecord` (moderate and vigorous minutes) exists behind a feature flag (vendor-doc).

## 3. Options

| Option | What the user sees | For | Against |
|---|---|---|---|
| **Z0. No zones** (today) | Average and max HR, plus the effort question | Nothing to get wrong | No sense of how the time was spent |
| **Z1. Three bands by % of estimated max, after the workout** (recommended if built) | Time **under 50%** of max counts as **light**, 50–70% **moderate**, and **70% and above vigorous** (time over 85% stays in vigorous). On a cardio summary: "**Light 8 min · Moderate 22 min · Vigorous 4 min**", estimated with Tanaka from the birth date, or from a max the user sets. One info line: "Estimated from your age. Zones can be off by about 10 beats; set your own maximum in Settings if you know it." | Plain; uses guideline bands (AHA 50–70 / 70–85%); nothing new to read | An estimate; no resting HR, so less personal |
| **Z2. Heart-rate reserve** | Same three bands, from resting HR (P11) plus estimated max | More personal (Fitbit's method) | Needs the resting-HR read and its permission, which stays opt-in; it adds a second estimate |
| **Z3. Five named zones** (Garmin-style) | Zones 1–5 with time in each | Familiar to runners | False precision for an estimate; invites "zone 2" claims |
| **Z4. Live zones during the workout** | The current band, live | Real-time pacing | Needs live HR over Bluetooth (devices-live.md); more build; more to look at on the cover screen |

**Rules for any option** (inference):
- **Medication mode hides zones** and shows: "Some medicines change heart rate, so zones may not match effort. Your effort rating is the better guide." The effort question stays.
- **Never** "fat burn", "zone 2", targets or "you should". Show time in each band, and nothing else.
- Show bands only when the samples are dense enough: samples at least once a minute covering most of the workout (strength-hr.md).
- **Cardio only:** walks and bikes, not strength sessions, where heart rate in sets and rests means something else.
- **The estimated maximum isn't stored or sent anywhere:** it's computed on the device from the birth date, and is never given to the connector or a model (as Security noted for age on #522). A max the user sets **stays on the device** and is cleared on every sign-out (chosen or forced) and every account wipe; if it ever moves to the profile, it's **never returned** by the API, like `formulaBasis` (Security, on #523). **No heart-rate samples are stored.**

## 4. If an option is chosen

| Piece | Owner | Size |
|---|---|---|
| `zoneMinutes(samples, maxHr)` in shared code: Tanaka max, the 50/70/85% bands, a sample-density check, and tests | Build: Server (shared) | **S** |
| The cardio summary line, the info sheet, the optional max-HR setting (bounded, for example 120–220), and hiding in medication mode | App 2 (activity) | **S** |
| Z2: resting HR from P11's read, if the user enabled it | App 2 | **S**, after #493 |

**No new permissions** for Z1: it reads `HeartRateRecord`, which the app already does. **Privacy:** band minutes are derived health data. **They stay on the device in v1** (Security, on #523). Syncing them later would sit inside the workout's Health Connect enrichment, under its `health_connect` gating, and needs a contract review.

## 5. Open questions for the PM, then the owner

1. **Build zones at all,** or keep effort ratings as the measure (Z0)?
2. **If built:** Z1, three bands after the workout (recommended)?
3. **A user-set maximum heart rate:** yes?
4. ~~Sync the band minutes?~~ **Decided:** on the device in v1 (Security).

**Decided (PM, 2026-12-02):** Z1 is in the backlog for after 1.7.

## Sources (read 2026-12-02; mostly abstracts)

| Kind | Source |
|---|---|
| meta-analysis | Tanaka H, Monahan KD, Seals DR. Age-predicted maximal heart rate revisited. *J Am Coll Cardiol* 2001;37:153–6. PMID 11153730 |
| cohort | Gellish RL et al. *Med Sci Sports Exerc* 2007;39:822–9. PMID 17468581 · Nes BM et al. *Scand J Med Sci Sports* 2013;23:697–704. PMID 22376273 · Meixner B et al. *Transl Sports Med* 2025. PMID 40225831 |
| review | Robergs RA, Landwehr R. *J Exerc Physiol Online* 2002;5(2):1–10 (secondary read only) · Reed JL, Pipe AL. *Curr Opin Cardiol* 2014;29:475–80. PMID 25010379 · Storoschuk KL et al. *Sports Med* 2025;55:1611–24. PMID 40560504 · Seiler S. *Int J Sports Physiol Perform* 2010;5:276–91. PMID 20861519 |
| consensus | Sitko S et al. *Int J Sports Physiol Perform* 2025;20:1614–17. PMID 40010355 |
| validation study | Foster C et al. *J Cardiopulm Rehabil Prev* 2008;28:24–30. PMID 18277826 · Gillinov S et al. *Med Sci Sports Exerc* 2017;49:1697–1703. PMID 28709155 · Bent B et al. *npj Digit Med* 2020;3:18. PMID 32047863 · Schweizer T, Gilgen-Ammann R. *JMIR Cardio* 2025;9:e67110. PMID 40116771 · Hettiarachchi IT et al. *PLoS One* 2019;14:e0217288. PMID 31120968 · Muggeridge DJ et al. *JMIR Mhealth Uhealth* 2021;9:e25313. PMID 33764310 · Moghaddam M et al. *Sensors* 2025;26:176. PMID 41516615 · Onstad GR et al. *J Rehabil Med* 2026;58:jrm44975. PMID 42702963 |
| RCT | Mitchell BL et al. *Eur J Appl Physiol* 2025;125:3247–57. doi:10.1007/s00421-025-05818-x |
| guideline | AHA, "Target heart rates" (reviewed 2024-08-12), https://www.heart.org/en/healthy-living/fitness/fitness-basics/target-heart-rates · MedlinePlus 000763 (reviewed 2026-04-10), https://medlineplus.gov/ency/patientinstructions/000763.htm · Karvonen MJ et al. 1957. PMID 13470504 |
| vendor-doc | Google Health / Fitbit heart-rate zones, https://support.google.com/googlehealth/answer/14237938 · Active Zone Minutes, https://support.google.com/googlehealth/answer/14236509 · Apple Watch heart-rate zones, https://support.apple.com/guide/watch/apd897dccddf · Garmin Forerunner 745 manual (heart-rate zones) · Android Health Connect data types, https://developer.android.com/health-and-fitness/guides/health-connect/plan/data-types |
| not collected | Garber 2011's intensity table (paywalled); AHA 2013 exercise standards (403); the CDC target heart rate page (404); ACSM's Guidelines (paywalled); an official Samsung page on zones (not found) |
| internal | `app/src/features/activity/enrichment.ts`, `activity/effort.ts`, `gym/heartRate.ts`, docs/health-connect/strength-hr.md, docs/health-connect/devices-live.md, session-effort.md, #493 (P11) |
