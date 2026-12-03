# The weight trend: how Nokaru smooths it, and options

**The question:**
- How does Nokaru's trend line (`server/src/shared/trend.ts`) compare with how other apps smooth weight, and with the evidence on day-to-day noise?
- What should it do with **several weigh-ins in one day** (common once smart-scale imports arrive, P3) and with **gaps**?

**The short answer:**
- **The 10% exponential moving average is the standard choice** (the Hacker's Diet, TrendWeight).
- **Two rules differ from common practice and are worth changing:**
  1. **On a day with several weigh-ins, Nokaru keeps the *last*.** The usual choice is the **first** (the morning reading), because an evening weigh-in after food and drink reads higher.
  2. **A gap of several days counts as one step.** So after a two-week break, the trend moves only 10% toward the new weight, when the time-correct move is about 77%.
- **Both are small, shared-code changes.**

Checked 2026-12-02. Labels:
- **vendor-doc:** an app's documentation or source code.
- **peer-reviewed:** a paper or abstract.
- **review:** an encyclopedia or clinic article.
- **unverified:** a forum post or search snippet.
- **inference:** our own reasoning.

Numbers here describe populations and methods, not any user.

## 1. What Nokaru does today

| Piece | Rule (code) |
|---|---|
| Smoothing | an EMA with **α = 0.1** per weigh-in: `trend = prev + 0.1 × (weight − prev)` (`emaTrend`) |
| Start | the first 3 weigh-ins are a running mean, then the EMA takes over |
| Several weigh-ins in a day | **the later `measuredAt` wins** (rule A1): `emaTrend` keeps the later entry in its input order, and its callers pass weigh-ins sorted by `measuredAt` (`weighInsSince`; `trendNow` in `readWeights.ts`, which judges imported scale readings) |
| Gaps | **skipped**: a gap is one step, with no decay and no interpolation |
| Window | Today and the check-in use the last **90 days** of weigh-ins; Progress "All" uses everything since the start |
| Rate (check-in) | a least-squares slope of raw weigh-ins over days 8–28, needing ≥ 4 weigh-ins a week (spec §10) |
| Week change (Progress) | the trend now minus the trend 7 days ago |

## 2. How others do it

| App | Smoothing | Several in a day | Gaps | Source |
|---|---|---|---|---|
| **The Hacker's Diet** | 10% EMA | not stated | not stated | vendor-doc (Walker) |
| **TrendWeight** | 10% EMA by default (optional variants) | **a manual entry wins, otherwise the earliest reading** | **straight-line interpolation** for each missing day | vendor-doc (open-source code) |
| **MacroFactor** | not published | not stated | **straight-line interpolation**; asks for at least 3 weigh-ins a week | vendor-doc (help centre) |
| **Happy Scale** | four methods, constants not published | **the lowest reading of the day** | not stated | vendor-doc (support page) |
| Libra, Withings, Apple Health | not collected (forum posts only, or 403) | — | — | unverified |

## 3. What the evidence says about noise

| Finding | Source |
|---|---|
| Morning body weight varies about **0.5 kg from day to day** (CV about 0.66%) | peer-reviewed, Cheuvront 2004 |
| A **weekly rhythm** of about 0.35%: highest after the weekend (Monday), lowest on Friday | peer-reviewed, Orsama 2014; Turicchi 2020 |
| **Holiday gain:** about 1.35% over Christmas, part of it still there months later | peer-reviewed, Helander 2016 (letter; full text not collected) |
| The menstrual cycle adds about 0.45 kg, mostly water. Glycogen holds water, so carbohydrate-heavy days move the scale. High salt didn't raise body mass in a metabolic-ward trial, so the sodium evidence is mixed. | peer-reviewed, Kanellakis 2023; Kreitzman 1992; Heer 2000 |
| **Standard practice:** weigh in the morning, after the bathroom, before eating, in the same clothing. Daily weighing gave −6.55% vs −0.35% at 6 months. | review, Cleveland Clinic; peer-reviewed, Steinberg 2013 |
| **Morning vs evening:** no peer-reviewed size found; consumer sources say up to a few pounds | unverified |
| **Irregular spacing:** for an EMA with smoothing α per day, a gap of Δt days should use **α_eff = 1 − (1 − α)^Δt**, from α = 1 − e^(−Δt/τ) | review (exponential smoothing); vendor-doc (the utsOperators `ema` documentation) |

**What this means** (inference):
- At about 0.5 kg of daily noise, a single weigh-in says little; the trend says a lot.
- Using the **first** weigh-in of the day keeps the series closest to the standard morning measure.
- The time-correct gap rule makes the trend catch up after a break, instead of crawling 10% per reading.

### How much data a rate needs (inference)

- **The assumption:** about 0.5 kg of daily noise and a least-squares slope.
- **The result:** the 95% band on the weekly rate is roughly **±1.3 kg/week after 7 days**, **±0.46 after 14** and **±0.16 after 28**.
- **So:**
  - showing a rate only after **14 days**, and treating it as dependable at **3–4 weeks**, fits the noise;
  - the spec's **days 8–28** window with ≥ 4 weigh-ins a week is well chosen;
  - Progress's **7-day trend change** is fine because it compares trend values, not raw readings.

## 4. Options

### A. Several weigh-ins in one day

| Option | For | Against |
|---|---|---|
| **A1. Keep "the last wins"** (today) | No change | Evening readings replace morning ones and run higher, which adds noise and an upward bias on scale-import days |
| **A2. The first of the day wins** (recommended) | Matches the standard morning measure and TrendWeight; a smart scale's morning reading counts | A manual weigh-in later in the day that corrects a mistaken scale reading would be ignored. Fix: **a manual entry wins over imports** (TrendWeight's rule), then the earliest |
| **A3. The lowest of the day** (Happy Scale) | Simple; filters "after a big meal" readings | Biased low; less standard |

### B. Gaps

| Option | For | Against |
|---|---|---|
| **B1. Keep "a gap is one step"** (today) | No change | After a 2-week gap, the trend moves only 10% toward the new weight (the time-correct move is about 77%) |
| **B2. Time-aware α: α_eff = 1 − 0.9^Δdays** (recommended) | One line in `emaTrend`; principled; a 1-day step is unchanged (α = 0.1). Δ of 2, 3, 7 and 14 days gives 0.19, 0.27, 0.52 and 0.77 | A single wild reading after a long gap moves the trend more. Mitigation: the existing plausibility checks on entry |
| **B3. Interpolate missing days** (TrendWeight, MacroFactor) | Matches two popular apps | More code; it invents values; B2 gives nearly the same curve |

### C. Smoothing strength

**Keep α = 0.1.** It's the Hacker's Diet and TrendWeight default, and its effective memory (about 10 readings) matches the noise above.

## 5. If options are chosen

| Piece | Owner | Size |
|---|---|---|
| `emaTrend` (B2) and the one-per-day rule (A2, with "manual beats import") in shared code, with tests: gaps, several per day, manual vs import | Build: Server (shared) | **S** |
| `weighInsSince` and `readWeights.ts`'s `trendNow` (the trend that imported weigh-ins are checked against) use the same one-per-day rule as `emaTrend` | App 2 | **S** |
| The check-in rate (least squares) uses the same one-per-day rule | App 2 | **S** |
| Copy: an info sheet line such as "Nokaru uses your first weigh-in each day; morning readings vary least" (per the health copy guide, #491) | App 2 | **S** |

**No data change:** every weigh-in is still stored; only the trend's choice per day changes. **Older apps** compute their own trend with the old rule, so the two may differ by a little on multi-weigh-in days; nothing else is affected.

## 6. Decisions (PM, 2026-12-02)

1. **The same-day rule: A2.** The first weigh-in of the day counts, and a manual entry beats imports.
2. **Gaps: B2.** A time-aware α.
3. **A copy line** saying which weigh-in counts: yes.

## Sources (read 2026-12-02)

| Kind | Source |
|---|---|
| vendor-doc | Walker J. *The Hacker's Diet*: "Signal and Noise", https://www.fourmilab.ch/hackdiet/e4/signalnoise.html · "Pencil and Paper", https://www.fourmilab.ch/hackdiet/e4/pencilpaper.html |
| vendor-doc | TrendWeight source code (trend presets, measurement computation, stats): https://github.com/twistymaze/trendweight |
| vendor-doc | MacroFactor: weight trend, https://help.macrofactorapp.com/dashboard/weight_trend/ · algorithms, https://macrofactor.com/macrofactors-algorithms-and-core-philosophy/ |
| vendor-doc | Happy Scale support: https://happyscale.com/support |
| review · vendor-doc | Exponential smoothing (time constant and α), https://en.wikipedia.org/wiki/Exponential_smoothing · utsOperators `ema` (irregular time series), https://rdrr.io/github/andreas50/utsOperators/man/ema.html |
| peer-reviewed | Cheuvront SN et al. 2004, *Int J Sport Nutr Exerc Metab* (PMID 15673099) |
| peer-reviewed | Orsama AL et al. Weight rhythms. *Obes Facts* 2014 (PMID 24504358); Turicchi J et al. *PLoS One* 2020 (PMID 32353079) |
| peer-reviewed | Helander EE, Wansink B, Chieh A. Weight gain over the holidays. *N Engl J Med* 2016 (PMID 27653588; letter, full text not collected) |
| peer-reviewed | Kreitzman SN et al. 1992 (glycogen and water; PMID 1615908); Heer M et al. 2000 (sodium; PMID 10751219); Kanellakis S et al. 2023 (menstrual cycle; PMID 37395124) |
| peer-reviewed | Steinberg DM et al. *Obesity* 2013 (PMID 23512320) |
| review | Cleveland Clinic, "When is the best time to weigh yourself" (2023): https://health.clevelandclinic.org/when-is-the-best-time-to-weigh-yourself |
| internal | `server/src/shared/trend.ts` (`emaTrend`), `app/src/data/queries.ts` (`weighInsSince`, `WEIGH_IN_WINDOW_DAYS`), `app/src/features/health/readWeights.ts` (`trendNow`), `app/src/features/progress/chart.ts` (`weekChangeKg`), the design spec §8.4 and §10 |
| not collected | Withings blog (403); the NEJM full text (403); Libra documentation (forum posts only) |
