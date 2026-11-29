# Estimation golden set v2

`golden-set-v2.json` holds 39 text meal cases in 8 categories. 9 are hold-out cases (`"holdout": true`), never used while tuning the prompt. The meals are generic, and nothing in the set is personal.

- **Reference values:** built component by component from USDA FoodData Central:
  - [SR Legacy](https://fdc.nal.usda.gov/) (April 2018) for single ingredients;
  - FNDDS 2024-10-31 for mixed dishes and portion weights.

  Each component carries its FDC id and URL.
- **Chain meals** (Chipotle, Subway, Chick-fil-A, Domino's, Five Guys, Starbucks, Wendy's): each chain's published nutrition information.
- **Ranges:** the reference ± a band set by how specific the description is: exact ±15%, typical ±25%, restaurant ±30%, chain ±12%. Protein uses the same band with a minimum half-width of 3 g.

Run it with `npm run golden` (real API calls, costs money, never in CI). See `scripts/golden/run.ts` for the protocol (3 runs per case, median scoring) and the accuracy bar.
