# E4 fixture: nutrition5k-100.json

Credit and licence: Thames et al., "Nutrition5k", CVPR 2021, licensed CC BY 4.0
(https://creativecommons.org/licenses/by/4.0/). This file is derived from it (100 dishes picked
and fields trimmed by Nokaru Research, seed 20261202).

It holds public picks and weighed truth only (dish ids, calorie band, kcal, mass, protein, fat,
carbs, ingredient names), no model output and no user data. The E4 script
(`../run.ts`) checks its sha256 at start-up; change the file and the constant in `../fixtures.ts`
together.
