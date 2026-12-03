# How accurate are meal estimates? Evidence and options

**The question:** Nokaru estimates calories and protein from a typed meal, a meal photo, a nutrition-label photo, a barcode or a recipe. How accurate are estimates like these, how does the error behave over a week, and what should the "estimated" wording, the photo calibration and the adaptive target assume?

**The short answer:**
- **Per meal, AI estimates are rough:**
  - **photo only:** about **30–36% average error** for energy;
  - **a photo plus ingredient amounts:** about **14–18%**;
  - **text descriptions of single foods:** within ±10% only about 40–47% of the time;
  - **fat and protein:** worse than energy.
- **The error isn't only random.** Bigger portions and mixed dishes are **underestimated more**. That supports the photo factor (×1.2). A portion-aware nudge to "say about how much" would help more than any factor.
- **People are no better.** Self-reports run about 12–20% low even on careful recalls, and people misjudge portions by eye by 40–50%.
- **For the weekly target, consistency matters more than accuracy.** The check-in adapts the target from logged intake against the weight trend, so a **steady bias is absorbed** and random errors largely average out. The weight trend needs about **3–4 weeks** to say much, which the check-in's window already respects.
- **Re-asking the same question gives a different answer** (test-retest ICC 0.53–0.71), so an estimate should stay stable once stored.

Checked 2026-12-02. Labels:
- **validation study**, **cross-sectional**, **systematic review**, **RCT**: peer-reviewed, mostly abstracts.
- **preprint:** arXiv.
- **regulation:** US eCFR.
- **vendor-doc:** an app's own page.
- **unverified:** a conference abstract or press report.
- **inference:** our own reasoning.

Most studies tested earlier models. Only one tested a current Claude model, on text.

## 1. What the app does today

| Source | How it's estimated | What the user sees |
|---|---|---|
| **Typed meal** | The model returns items with a **confidence** (high, medium or low). Low confidence marks the meal `estimateStatus: low`. A `restaurantPortion` flag exists. | Calories and protein, marked estimated |
| **Meal photo** | As above, then **item calories × 1.2** (`DEFAULT_PHOTO_MEAL_FACTOR`, configurable 1–2), unless the note states an amount. Protein is unchanged. | The total plus a **range**: ×0.8–1.25, or ×0.7–1.4 at low confidence |
| **Label photo, barcode, recipe** | Read or computed from stated values (`estimateExact`) | As read |
| **Weekly check-in** | Uses logged intake and the weight trend over days 8–28 to offer target changes (targets-check.md) | Offers, never automatic |

## 2. The evidence

### AI estimates from text

| Finding | Source | Label |
|---|---|---|
| GPT-4: about **46–47%** of foods within ±10% for energy; protein within ±10% for 36–43%. It struggled with household units. | Hoang 2023 (222 foods) | cross-sectional |
| Four current models, including **Claude Opus 4.5**: high agreement with a research database for energy and macros. **Condiments and mixed dishes** drove much of the variability. | Lawabni 2026 | cross-sectional |
| On 11,857 meal descriptions, **error rose with the number of items**. Step-by-step reasoning helped, and metric amounts beat household units for most models. Nutritionists without lookup did worse than the best model. | Hua 2024 (NutriBench) | preprint |
| **The same input gave different estimates on re-runs:** ICC 0.71 for text, 0.53 with a photo | López Torres 2026 (13,073 logs) | reliability study |

### AI estimates from photos

| Finding | Source | Label |
|---|---|---|
| Energy MAPE about **36%** for GPT-4o and Claude 3.5 Sonnet, 64% for Gemini 1.5; protein about 61%. **Underestimation grew with portion size.** | Fridolfsson 2025 (52 weighed photos) | validation study |
| Median energy error about 0%, but portions were **underestimated by 27% (medium) and 34% (large)** | O'Hara 2025 (114 weighed meals) | validation study |
| Energy MAPE **30.5% from a photo alone**, 24.4% with descriptors, **13.9% with ingredient amounts** | Rodríguez-Jiménez 2025 (195 dishes) | validation study |
| Within ±10–20% of weighed records, using a model tuned for food recognition; portion fidelity was the key factor | Chen 2025 (714 images) | validation study |
| All models **overestimated fat** by more than 20% | Isobe 2026 | validation study |
| Being told the true weight cut error from 57% to 20% | Mu 2025 | validation study |
| Across 52 papers, calorie error ranged from 0.1% to 38%; simple foods did best | Shonkoff 2023 | systematic review |
| Four consumer apps **underestimated by about 250–345 kcal per meal**, worst for high-fat meals | NIH, NUTRITION 2026 conference abstract | unverified |

### People

| Finding | Source | Label |
|---|---|---|
| Energy was **under-reported 12–20% on 24-hour recalls**, and more on questionnaires. Higher BMI predicted more under-reporting. | Subar 2003 (OPEN, doubly labelled water); Freedman 2014 (pooled) | validation studies |
| Most methods, including app-based ones, under-reported against doubly labelled water | Burrows 2019 (59 studies) | systematic review |
| Fast-food diners underestimated their meal by **175 kcal**, more for bigger meals | Block 2013 | cross-sectional |
| By eye, plate mass was off by about 53% (non-experts) and 41% (nutritionists) | Thames 2021 (Nutrition5k) | dataset paper |

### Labels and menus

| Finding | Source | Label |
|---|---|---|
| US labels are misbranded only if calories are **more than 20% over** the label. In effect, a label may understate calories by up to 20%. | 21 CFR 101.9(g) | regulation |
| Restaurant stated calories were accurate on average, but 19% of items were 100 kcal or more over | Urban 2011 | measurement study |
| Packaged snacks had a median 4.3% more calories than labelled | Jumpertz 2013 | measurement study |

### Error over a week

| Finding | Source | Label |
|---|---|---|
| Self-report error is mostly **bias, not noise**. Averaging three recalls barely improved the match with true intake. | Freedman 2014 | pooled analysis |
| Working intake back from daily weigh-ins needs **more than 28 days** for a ±300 kcal/day estimate | Hall & Chow 2011 | modelling |
| Intake inferred from weight was within 40 kcal/day for groups, but about 215 kcal/day off for individuals | Sanghvi 2015 (CALERIE) | validation study |
| An adaptive expenditure estimate **absorbs a consistent logging bias**: "consistency trumps accuracy". Partial logging on more than about 5% of days hurt accuracy. | MacroFactor help and algorithm pages | vendor-doc |

## 3. What this means for Nokaru (inference)

1. **The "estimated" label is right, and the photo range is about right.** ±20–25%, or ±30–40% at low confidence, matches the 30–36% photo error. **Typed meals show no range today**, though text estimates of mixed dishes are similarly uncertain.
2. **The ×1.2 photo factor points the right way** (portions and fat are under-read), but the evidence says the bias **grows with portion size**. A flat factor overcorrects small snacks and undercorrects large plates.
3. **The cheapest accuracy gain is an amount.** Adding amounts more than halved photo error, and the app already skips the factor when the note states an amount. Asking for an amount on low-confidence, large or mixed items would do more than any factor.
4. **Stable estimates matter.** Re-running gives different numbers, so an estimate should change only when the user asks. That's today's behaviour (corrected 2026-12-03 from the contracts):
   - **A hand edit doesn't re-estimate.** Edited calories, protein or items are stored as typed, and `estimateStatus` doesn't change (`sync.md`, "Meal entries edited by hand").
   - **Only two things re-estimate:** setting `restaurantPortion: true` (once) and a `correction` (`meal-finetune.md` §C). Both count toward the daily limit and the budget.
   - **The connector never re-estimates:** `update_meal` doesn't call the model (`mcp-write.md`).
5. **The weekly target is robust to steady bias**, provided logging is **consistent**. The check-in already requires at least 5 logged days a week. Missing meals, not wrong numbers, are the bigger risk to the target. The maintenance estimate in goal-and-maintenance.md (C1) inherits that: it's an estimate, refined by the band.
6. **Labels aren't exact either** (up to 20% under is legal), but they're the best input there is. Keep `estimateExact` and the "as read" wording.

## 4. Options

| Option | What changes | For | Against | Owner, size |
|---|---|---|---|---|
| **E1. Ask for an amount on uncertain items** (recommended) | For low-confidence, mixed or large items, a one-tap prompt: "About how much? small / medium / large / I'll type it". The estimate is refined from the answer. | The biggest error source is portion; amounts cut photo error by more than half | One more tap, only on uncertain items | App 3 (meal logging) + Build: Server (estimator); **S–M** |
| **E2. A range on typed meals too** | Typed meals at medium or low confidence show a range like photos | Honest; consistent | Busier meal cards | App 3; **S** |
| **E3. A portion-aware photo factor** | Replace the flat ×1.2 with, for example, ×1.1 under 300 kcal, ×1.2 for 300–700, ×1.3 above (to be set from a test, not guessed) | Matches the evidence that bias grows with portion | Needs E4's data to set the steps | Build: Server; **S** after E4 |
| **E4. A small offline accuracy test on public data** | Build: Server runs the estimator on about 100 **Nutrition5k** dishes (CC BY 4.0; weighed, USDA nutrients) and about 100 typed meals written from **USDA FNDDS** foods (public domain). Report the error, the bias by portion size, and re-run consistency. Never user data. | Sets E3's numbers; a baseline to catch regressions when the model changes | **It spends API money** (a few hundred calls), so it needs the owner's OK; the dataset is large (download only the subset) | Build: Server; **S–M** |
| **E5. "Log consistently" copy** | One line in the check-in's info sheet: "Logging most meals, even roughly, matters more than exact numbers" | Matches the evidence; no build | — | App 2; **S** |

**Not recommended:** a photo-only hidden-fat factor. The evidence is mixed: Isobe found fat overestimated, the NIH abstract found high-fat meals underestimated.

## 5. Open questions for the PM, then the owner

1. **E1 + E5 now** (recommended)?
2. **E4, the accuracy test:** it spends a little API money, so it's the owner's OK. If yes, run it before changing the photo factor (E3).
3. **E2:** show a range on typed meals?

**Decided (PM and the owner, 2026-12-02):**
- **E1 and E5:** approved for the backlog.
- **E3:** waits for E4's results.
- **E4:** approved at a **hard $25 cap**. The owner runs it by hand on the owner's own machine with a separate, non-production API key; no session, CI job or server sees the key ([the run guide](../ops/estimate-accuracy-e4.md)).
- **E2:** not decided.

## Sources (read 2026-12-02; mostly abstracts)

| Kind | Source |
|---|---|
| cross-sectional | Hoang YN et al. *JAMA Netw Open* 2023;6(12). PMID 38150258 · Lawabni R et al. *J Nutr* 2026;156(9):101712. PMID 42401322 · Block JP et al. *BMJ* 2013. PMID 23704170 |
| validation study | Haman M et al. *Nutrition* 2024;119:112325. PMID 38194819 · Fridolfsson J et al. *Curr Dev Nutr* 2025;9(10):107556. PMID 41081011 · O'Hara C et al. *Nutrients* 2025;17(4):607. PMID 40004936 · Rodríguez-Jiménez M et al. *Nutrients* 2025;17(22):3613. PMID 41305663 · Chen YJ et al. *Am J Clin Nutr* 2025;122(6):1836. PMID 41138916 · Isobe T et al. *Nutrients* 2026;18(6):966. PMID 41901141 · Mu Y et al. ACM BCB 2025. PMID 42502812 · López Torres JF et al. *Nutrients* 2026;18(19):3233. PMID 42884684 · Subar AF et al. *Am J Epidemiol* 2003. PMID 12835280 · Sanghvi A et al. *Am J Clin Nutr* 2015. PMID 26040640 |
| systematic review | Shonkoff E et al. *Ann Med* 2023;55(2):2273497. PMID 38060823 · Burrows TL et al. *Front Endocrinol* 2019. PMID 31920966 |
| pooled analysis | Freedman LS et al. *Am J Epidemiol* 2014. PMID 24918187 |
| modelling | Hall KD, Chow CC. *Am J Clin Nutr* 2011. PMID 21562087 |
| measurement study | Urban LE et al. *JAMA* 2011. PMID 21771989 · Jumpertz R et al. *Obesity* 2013. PMID 23505182 |
| preprint / dataset | Hua et al. NutriBench, arXiv:2407.12843 (ICLR 2025) · Thames Q et al. Nutrition5k, CVPR 2021, arXiv:2103.03375 (dataset CC BY 4.0) · USDA FoodData Central and FNDDS (public domain) |
| regulation | 21 CFR 101.9(g), via Cornell LII, https://www.law.cornell.edu/cfr/text/21/101.9 |
| vendor-doc | MacroFactor, "How accurately do I need to log my food" and the algorithm-accuracy page (updated 2026-10-25), help.macrofactorapp.com / macrofactor.com |
| unverified | NIH evaluation of four calorie apps, NUTRITION 2026 conference abstract (via ScienceDaily) |
| not collected | The full texts of Lawabni 2026 and Hoang 2023; Beaton 1979; the original Calorie Mama study; any peer-reviewed SnapCalorie validation |
| internal | `server/src/shared/photo-calibration.ts` (`DEFAULT_PHOTO_MEAL_FACTOR`, the ranges), `server/src/services/estimator/` (confidence, `restaurantPortion`), the meal-entry schema (`estimateStatus`, `estimateExact`), `server/src/shared/checkin/decision.ts` (5 logged days), targets-check.md, goal-and-maintenance.md (#525) |
