# Phase 1b estimator notes

Status, 2026-11-29: phase 1 ships **prompt v2** on **Claude Sonnet 5.5 at low effort** (the
defaults of `AI_MODEL_TEXT` and `AI_EFFORT_TEXT`). The owner accepted it for phase 1 although it
doesn't meet the full accuracy bar. This page records where it stands, so phase 1b starts from
the known gaps. The estimator code and the golden set land with server PR #5
(`server/src/services/estimator/`, `server/tests/golden/golden-set-v2.json`,
`server/scripts/golden/run.ts`). Prompt v1, for comparison, is in git history (removed from the
code after #5).

## Where it stands (golden set v2, 39 sourced cases)

| | Prompt v1 | Prompt v2 (shipped) | Bar |
|---|---|---|---|
| kcal MAPE | 25.4% | **20.5%** | ≤ 25% |
| Mean signed bias | +18.7% | **+3.8%** | ± 10% |
| p90 abs error | 74.3% | **40.7%** | ≤ 45% |
| Cases > 40% off | 20.5% | 12.8% | ≤ 10% |
| In range | 66.7% | 69.2% | ≥ 80% |
| Protein MAPE | 24.2% | **20.0%** | ≤ 30% |
| Hold-out vs tuning MAPE | +4.9 pts | +19.6 pts | ≤ 5 pts |

How v2 was scored:
- 3 runs on each of the 30 tuning cases, 1 run on each of the 9 hold-out cases, median scoring.
- Spend: $0.41.
- Per-category bias:
  - **high-fat +32.7%**;
  - mixed +13.9%;
  - hidden-oil −8.9%;
  - breakfast −4.9%, snack −4.7%;
  - rice and pasta +2.4%;
  - chain −1.0%.

**Possible overfit.** On the 9 hold-out cases, prompt v2 scored **35.5% MAPE** and **44% in range**,
against **16.0% MAPE** and **77% in range** on the 30 tuning cases it was written against. The gap (+19.6 points, bar ≤5) may mean the prompt
is overfit to the tuning set. The hold-out cases had one run each, though, so the figure is noisy.
**Plan: re-test the hold-out set 3×** before trusting either number.

## Known big misses (prompt v2)

| Case | Meal | Estimate | Reference | Error | Hypothesis (not yet checked) |
|---|---|---|---|---|---|
| hf-03 | Order of beef nachos at a bar | 1,430 kcal | 662 | **+116%** | "Bar order" read as a large shared platter; the reference is one FNDDS portion |
| mx-05 | California roll + spicy tuna roll | 610 | 439 | +39% | Spicy-mayo and rice weight overestimated |
| mx-06 | Caesar salad with dressing and croutons | 258 | 435 | −41% | Dressing and croutons undercounted now that sauces aren't added by default |
| sn-05 | Peanut butter on a slice of toast | 169 | 268 | −37% | Peanut butter taken as a thin smear instead of a standard tablespoon or two |
| bk-04 | Stack of 3 pancakes with butter and syrup at a diner | 752 | 1,083 | −31% | Diner pancakes sized like home pancakes; syrup undercounted |

Other misses outside their range:
- **Over:**
  - takeout beef stir fry +67%;
  - turkey sandwich, chips and Diet Coke +41%;
  - restaurant lasagna +35%;
  - Domino's pizza +33%.
- **Under:**
  - Subway 6-inch turkey sub −43%;
  - a pint of IPA −17%.
- **Just over the top of its narrow ±15% band:** two eggs fried in butter, +15%.

The hypotheses are unconfirmed: the golden v2 runner doesn't record the items the model
returned, so the next run should log them.

The errors now run **both ways**. v1 over-estimated almost everything (+18.7%). v2 is close to
unbiased on average, but its spread is wide on restaurant and dressed dishes.

## Next, for phase 1b

- **Photo cases.** Add a photo golden set (meal, label and scale captures) for the vision
  estimator. Phase 1b adds camera capture, so it needs its own cases and bar.
- **3× hold-out runs.** Run the 9 hold-out cases 3 times as well. The 1-run hold-out numbers
  above are noisy, and the CV of the hold-out cases couldn't be computed.
- **Targeted prompt work, measured against the misses above:**
  - "dressing as served" for salads;
  - standard spreads (1–2 tbsp) for nut butters;
  - diner and restaurant pancake sizes;
  - one-person portions for "an order of" bar food.

  Each change is a variant run on the tuning cases only, with the hold-out cases unseen.
- **Log items in the golden runner** (as v1's runner did), so misses can be explained instead of
  guessed.
- **Chain values.** The estimate drifts even for named chains (Subway, Domino's). Phase 1b's plan
  to use chains' published values (spec memo) should look them up rather than recall them.
- **Cost:** about $0.0042 per estimate at the current default. A full golden run (39 × 3) costs
  about $0.50.

## `GET /api/meal-entries/:documentId/estimate-info` (developer options)

For the app's developer options (spec §8.8: "show the model used and the token count per
estimate"). A signed-in **Member's own** meal only: anyone else's meal is **404**, the same as
none (and so is a deleted, tombstoned meal); no token or a Pending user gets 403.

```json
{
  "data": {
    "estimateStatus": "done",
    "attempts": [
      { "model": "claude-sonnet-5-5", "inputTokens": 900, "outputTokens": 0, "at": "2026-11-30T12:00:00.000Z" },
      { "model": "claude-opus-4-8", "inputTokens": 900, "outputTokens": 300, "at": "2026-11-30T12:00:01.000Z" }
    ]
  }
}
```

- `attempts` are the usage ledger's rows for the meal (by its `clientId`), oldest first, at most 20:
  the model that answered and its tokens.
- `[]` means no estimate ran, as for a label or manual entry.
- Never the prompt, the cost or another user's data.
- The estimate itself (the `items`) is the meal entry's own fields, as everywhere else.
