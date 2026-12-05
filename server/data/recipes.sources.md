# Recipe seed: sources

Per-ingredient sources for `recipes.json`, kept here and out of the text users see. Values are USDA FoodData Central (SR Legacy, April 2018; FNDDS 2024-10-31) on **raw** weights; protein is kept to the nearest 1 g and kcal to the nearest 10.

## Meat recipes (raw basis)

| Recipe | New meat line (raw) | FDC id | kcal / protein per serving | Was (claimed) |
|---|---|---|---|---|
| Steak and eggs | "8 oz top sirloin steak, raw weight" | 168726 | **630 / 59** | 530 / 60 |
| Garlic beef and broccoli rice bowl | "6.5 oz flank steak, raw weight, thinly sliced" | 169563 | **600 / 48** | 565 / 47 |
| Lemon garlic chicken thighs with rice | "8 oz boneless, skinless chicken thighs, raw weight" | 173627 | **540 / 50** | 550 / 42 |
| Chili-lime chicken tacos | "6.5 oz chicken breast, raw weight, sliced" | 171077 | **410 / 47** | 400 / 47 |
| Ground beef taco rice bowl | "6.5 oz 90% lean ground beef, raw weight" | 174030 | **580 / 46** | 565 / 43 |
| Steak salad with feta | "6.5 oz top sirloin steak, raw weight" | 168726 | **510 / 43** | 460 / 48 |
| Beef and egg fried rice | "5 oz 90% lean ground beef, raw weight" | 174030 | **690 / 49** | 645 / 48 |
| Steak fajita bowl | "6.5 oz flank steak, raw weight" | 169563 | **560 / 45** | 515 / 45 |
| Cheeseburger lettuce wraps with grapes | "5 oz 90% lean ground beef patty, raw weight" (**keep 5 oz**: its numbers were already on a raw basis) | 174030 | **490 / 38** | 490 / 37 |

| Recipe | Proposed cut and raw weight | Trim level | FDC id | kcal / protein | Notes |
|---|---|---|---|---|---|
| **Steak and eggs** | **Filet mignon** (beef tenderloin steak), **7 oz raw** | 0" trim, lean + fat, all grades | 173988 | **470 / 56** | The leanest cut and the most protein per kcal. Filets are usually sold at 6–8 oz. |
| **Steak salad with feta** | **Ribeye**, boneless, **6 oz raw** (kept modest on purpose) | 0" trim, lean + fat, all grades | 173402 | **530 / 39** (fat 38 g) | Ribeye has about 55% more kcal per gram than filet, so it gets the light side: a salad. For 45+ g protein, use 6.5 oz sirloin (510 / 43) instead. |
| **Garlic beef and broccoli rice bowl** | **Flank steak**, **6.5 oz raw**, thinly sliced | 0" trim, lean + fat, all grades | 169563 | **600 / 48** | The classic stir-fry cut. |
| **Steak fajita bowl** | **Inside skirt steak**, **6.5 oz raw** | 0" trim, lean + fat, all grades | 172158 | **620 / 44** | The classic fajita cut. Fattier than flank (+60 kcal); flank swaps in at 560 / 45. |
| *(proposed 19th recipe)* **Steak and rice bowl** (03 pattern #5) | **Top sirloin**, **7 oz raw** | 1/8" trim, lean + fat, all grades | 168726 | ≈ **700 / 50** with 150 g rice, 200 g broccoli and 1 tsp oil | Keeps sirloin in the set. A well-trimmed (lean-only, 174055) steak gives ≈ 560 / 54. |

## Swap the cut (per 100 g raw)

| Cut | Trim | FDC id | kcal / 100 g | protein g / 100 g | fat g / 100 g | per 6 oz raw (kcal / P) | protein per 100 kcal |
|---|---|---|---|---|---|---|---|
| Filet mignon (tenderloin steak) | 0" trim, lean + fat | 173988 | 147 | 21.7 | 6.7 | 250 / 37 | 14.8 |
| Ribeye steak, boneless, lip off | 0" trim, lean + fat | 173402 | 228 | 19.3 | 16.7 | 388 / 33 | 8.4 |
| Top sirloin steak | 1/8" trim, lean + fat | 168726 | 201 | 20.3 | 12.7 | 342 / 35 | 10.1 |
| Top sirloin, well trimmed | 1/8" trim, lean only | 174055 | 131 | 22.1 | 4.1 | 223 / 38 | 16.9 |
| Flank steak | 0" trim, lean + fat | 169563 | 155 | 21.2 | 7.2 | 264 / 36 | 13.7 |
| Inside skirt steak | 0" trim, lean + fat | 172158 | 187 | 20.4 | 11.7 | 318 / 35 | 10.9 |
| Ground beef 93/7 | — | 173110 | 152 | 20.9 | 7.0 | 259 / 35 | 13.7 |
| Ground beef 90/10 | — | 174030 | 176 | 20.0 | 10.0 | 299 / 34 | 11.4 |

## Additions (recipes 20–25)


### 1. Cottage cheese egg scramble on toast: 600 kcal · 48 g protein · 10 min total (3 prep, 7 cook)
| Ingredient | g | kcal | P g | FDC id |
|---|---|---|---|---|
| 3 large eggs | 150 | 214 | 18.8 | 171287 |
| 1 cup 2% cottage cheese | 226 | 183 | 23.6 | 172182 |
| 1 tsp butter | 4.7 | 34 | 0.0 | 173410 |
| 2 slices white bread | 58 | 154 | 5.1 | 174924 |
| ½ cup cherry tomatoes | 75 | 14 | 0.7 | 170457 |

### 2. Protein fruit smoothie: 295 kcal · 33 g protein · 3 min total
| Ingredient | g | kcal | P g | FDC id |
|---|---|---|---|---|
| 1 scoop vanilla whey | ~31 | 120 | 24.0 | label value (check yours) |
| 1 cup 2% milk | 245 | 125 | 8.5 | 170870 |
| 1 cup frozen strawberries | 140 | 49 | 0.6 | 168173 |

### 3. Sirloin with air-fryer potatoes and garlic-butter green beans: 720 kcal · 49 g protein · 30 min total (10 prep, 20 cook)
| Ingredient | g | kcal | P g | FDC id |
|---|---|---|---|---|
| 7 oz top sirloin, raw (1/8" trim, lean + fat, all grades) | 198.5 | 399 | 40.3 | 168726 |
| 250 g potatoes (russet, raw) | 250 | 198 | 5.4 | 170027 |
| 1 tsp oil | 4.5 | 40 | 0 | 172336 |
| 150 g green beans | 150 | 47 | 2.7 | 169961 |
| 1 tsp butter | 4.7 | 34 | 0.0 | 173410 |
| 2 garlic cloves | 6 | 9 | 0.4 | 169230 |

Trimming all the visible fat (FDC 174055, lean only) gives ≈ 590 kcal / 52 g. 720 is the conservative value. Filet (FDC 173988) gives ≈ 620 / 52.

### 4. Turkey bolognese spaghetti: 680 kcal · 49 g protein · 25 min total (5 prep, 20 cook)
| Ingredient | g | kcal | P g | FDC id |
|---|---|---|---|---|
| 6.5 oz 93% ground turkey, raw | 184 | 276 | 34.5 | 172850 |
| Spaghetti, cooked (≈55 g dry) | 150 | 237 | 8.7 | 169737 |
| ½ cup marinara | 125 | 62 | 1.7 | 171192 |
| 2 tbsp grated parmesan | 10 | 42 | 2.8 | 171247 |
| Garlic / onion powder, herbs | 2 | 7 | 0.3 | 171325 |
| Lettuce + cucumber | 100 | 16 | 0.9 | 169247 / 168409 |
| 1 tbsp Italian dressing | 15 | 36 | 0.1 | 171019 |

### 5. Turkey and mozzarella tortilla pizza: 660 kcal · 49 g protein · 15 min total (3 prep, 12 cook)
| Ingredient | g | kcal | P g | FDC id |
|---|---|---|---|---|
| 1 large (10") flour tortilla | 72 | 220 | 5.9 | 175037 |
| ¼ cup marinara | 60 | 30 | 0.8 | 171192 |
| 1.5 oz part-skim mozzarella | 42 | 107 | 10.2 | 170847 |
| 6 oz 93% ground turkey, raw | 170 | 255 | 31.8 | 172850 |
| Side salad + 1 tbsp dressing | 65 | 44 | 0.7 | 169247 / 171019 |

### 6. Spicy salmon rice bowl: 440 kcal · 43 g protein · 10 min total
| Ingredient | g | kcal | P g | FDC id |
|---|---|---|---|---|
| 5 oz canned pink salmon, drained, skinless | 142 | 193 | 35.0 | 173724 |
| 1 cup cooked white rice | 158 | 205 | 4.3 | 168878 |
| ½ cucumber | 80 | 12 | 0.5 | 168409 |
| 1 tbsp soy sauce | 16 | 8 | 1.3 | 174277 |
| 2 tsp sriracha | 10 | 9 | 0.2 | 171186 |
| 1 tbsp plain Greek yogurt | 15 | 9 | 1.5 | 170894 |

Using 1 tbsp light mayo instead of yogurt adds about 30–40 kcal (label-dependent). This is a lighter dinner, so it pairs well with a snack.

## Batch 1: dinners (recipes 26–37)

From batch 1 on, per-100 g values come from the FoodData Central SR Legacy CSV download (April 2018 release, the same data the FDC API serves), read by FDC id.

Same method: USDA FoodData Central SR Legacy per 100 g, on raw weights for meat and vegetables (cooked weights only where the line says cooked: rice, pasta). Per-serving values are the total divided by the servings, kcal to the nearest 10 and protein to the nearest 1 g. Salt, pepper and water count as zero. Totals are the exact sums, shown to two decimals (more where two would hide the rounding), so the rounding can be checked: for example 2499.95 kcal over 4 servings is 624.99, which rounds to 620.

### Filet with garlic mashed potatoes and asparagus: 590 kcal · 47 g protein per serving · 30 min
| Ingredient | g | kcal | P g | FDC id |
|---|---|---|---|---|
| 6 oz filet mignon (beef tenderloin steak), raw weight | 170 | 250 | 36.9 | 173988 |
| 7 oz russet potato, cubed, skin on | 200 | 158 | 4.3 | 170027 |
| 1/4 cup 2% milk | 61 | 31 | 2.1 | 170870 |
| 2 tsp butter | 9.4 | 67 | 0.1 | 173410 |
| 2 cloves garlic | 6 | 9 | 0.4 | 169230 |
| 5 oz asparagus, woody ends snapped off | 150 | 30 | 3.3 | 168389 |
| 1 tsp olive oil | 4.5 | 40 | 0.0 | 171413 |
| **Total** | | **585.13** | **47.09** | |

### Sweet soy beef bowl with cucumber: 570 kcal · 42 g protein per serving · 15 min
| Ingredient | g | kcal | P g | FDC id |
|---|---|---|---|---|
| 6 oz 93% lean ground beef, raw weight | 170 | 258 | 35.4 | 173110 |
| 1 cup cooked white rice | 158 | 205 | 4.3 | 168878 |
| 1 tbsp soy sauce | 16 | 8 | 1.3 | 174277 |
| 2 tsp brown sugar | 9 | 34 | 0.0 | 168833 |
| 1 tsp sesame oil | 4.5 | 40 | 0.0 | 171016 |
| 2 cloves garlic, minced | 6 | 9 | 0.4 | 169230 |
| 1 tsp fresh ginger, grated | 2 | 2 | 0.0 | 169231 |
| 1/2 cucumber, sliced | 80 | 12 | 0.5 | 168409 |
| 1 tsp sriracha (optional) | 5 | 5 | 0.1 | 171186 |
| **Total** | | **573.45** | **42.04** | |

### Cheeseburger skillet macaroni: 620 kcal · 52 g protein per serving · 25 min · 4 servings
| Ingredient | g | kcal | P g | FDC id |
|---|---|---|---|---|
| 1.5 lb 93% lean ground beef, raw weight | 680 | 1034 | 141.8 | 173110 |
| 8 oz dry elbow macaroni | 227 | 842 | 29.6 | 169736 |
| 2 tbsp tomato paste | 32 | 26 | 1.4 | 170459 |
| 1 tsp onion powder | 2.4 | 8 | 0.2 | 171327 |
| 1 tsp garlic powder | 3 | 10 | 0.5 | 171325 |
| 1 cup 2% milk | 244 | 124 | 8.5 | 170870 |
| 4 oz sharp cheddar, shredded | 113 | 455 | 25.8 | 173414 |
| **Total (whole recipe)** | | **2499.95** | **207.84** | |

### Ribeye with sweet potato wedges and broccoli: 650 kcal · 40 g protein per serving · 30 min
| Ingredient | g | kcal | P g | FDC id |
|---|---|---|---|---|
| 6 oz boneless ribeye steak, raw weight | 170 | 388 | 32.7 | 173402 |
| 7 oz sweet potato, cut in wedges | 200 | 172 | 3.1 | 168482 |
| 5 oz broccoli florets | 150 | 51 | 4.2 | 170379 |
| 1 tsp olive oil | 4.5 | 40 | 0.0 | 171413 |
| **Total** | | **650.38** | **40.11** | |

### Chimichurri flank steak with rice and green beans: 560 kcal · 45 g protein per serving · 20 min
| Ingredient | g | kcal | P g | FDC id |
|---|---|---|---|---|
| 6.5 oz flank steak, raw weight | 184 | 285 | 39.0 | 169563 |
| 3/4 cup cooked white rice | 119 | 155 | 3.2 | 168878 |
| 3.5 oz green beans | 100 | 31 | 1.8 | 169961 |
| 1/4 cup fresh parsley, finely chopped | 15 | 5 | 0.4 | 170416 |
| 2 tsp olive oil | 9 | 80 | 0.0 | 171413 |
| 1 tsp cider or red wine vinegar | 5 | 1 | 0.0 | 173469 |
| 1 clove garlic, minced | 3 | 4 | 0.2 | 169230 |
| **Total** | | **561.38** | **44.71** | |

FDC lists cider vinegar (173469); red wine vinegar is close enough at 1 tsp.

### Teriyaki sirloin and green bean stir-fry: 620 kcal · 42 g protein per serving · 20 min
| Ingredient | g | kcal | P g | FDC id |
|---|---|---|---|---|
| 6 oz top sirloin steak, raw weight, sliced into strips | 170 | 342 | 34.5 | 168726 |
| 5 oz green beans, halved | 150 | 46 | 2.7 | 169961 |
| 3/4 cup cooked white rice | 119 | 155 | 3.2 | 168878 |
| 1 tbsp soy sauce | 16 | 8 | 1.3 | 174277 |
| 1 tsp honey | 7 | 21 | 0.0 | 169640 |
| 1 tsp cornstarch | 2.7 | 10 | 0.0 | 169698 |
| 1 tsp fresh ginger, grated | 2 | 2 | 0.0 | 169231 |
| 1 tsp canola oil | 4.5 | 40 | 0.0 | 172336 |
| **Total** | | **624.33** | **41.82** | |

### Turkey meatballs in marinara with zucchini: 410 kcal · 40 g protein per serving · 30 min · 4 servings
| Ingredient | g | kcal | P g | FDC id |
|---|---|---|---|---|
| 1.5 lb 93% lean ground turkey, raw weight | 680 | 1020 | 127.4 | 172850 |
| 1 large egg | 50 | 72 | 6.3 | 171287 |
| 1/3 cup grated parmesan | 30 | 126 | 8.5 | 171247 |
| 1/3 cup quick or rolled oats | 27 | 102 | 3.6 | 173904 |
| 1 tsp garlic powder + 1 tsp Italian seasoning | 3 | 10 | 0.5 | 171325 |
| 2 cups marinara | 500 | 250 | 7.0 | 171192 |
| 2 medium zucchini, sliced into half-moons | 400 | 68 | 4.8 | 169291 |
| **Total (whole recipe)** | | **1647.76** | **158.01** | |

Italian seasoning (about 1 g) is counted inside the garlic-powder line; its share is under 5 kcal.

### Turkey burrito bowl with black beans and corn: 570 kcal · 43 g protein per serving · 15 min
| Ingredient | g | kcal | P g | FDC id |
|---|---|---|---|---|
| 5 oz 93% lean ground turkey, raw weight | 142 | 213 | 26.6 | 172850 |
| 1/2 cup cooked white rice | 79 | 103 | 2.1 | 168878 |
| 1/3 cup black beans, rinsed | 57 | 75 | 5.1 | 173735 |
| 1/4 cup corn kernels (frozen is fine) | 36 | 31 | 1.2 | 169998 |
| 1/4 cup salsa | 65 | 19 | 1.0 | 174524 |
| 1 oz cheddar, shredded | 28 | 113 | 6.4 | 173414 |
| 1 tsp chili powder | 2.7 | 8 | 0.4 | 171319 |
| 1/2 tsp ground cumin | 1 | 4 | 0.2 | 170923 |
| 1 cup shredded romaine | 50 | 8 | 0.6 | 169247 |
| **Total** | | **573.45** | **43.497** | |

Black beans use the cooked-from-dry entry (173735); canned and rinsed are within a few kcal.

### Beef enchilada skillet: 560 kcal · 47 g protein per serving · 25 min · 4 servings
| Ingredient | g | kcal | P g | FDC id |
|---|---|---|---|---|
| 1.25 lb 93% lean ground beef, raw weight | 567 | 862 | 118.2 | 173110 |
| 1 can (15 oz) black beans, drained and rinsed | 258 | 341 | 22.9 | 173735 |
| 1 cup corn kernels | 145 | 125 | 4.7 | 169998 |
| 1.5 cups salsa | 390 | 113 | 5.9 | 174524 |
| 6 corn tortillas, cut into strips | 156 | 340 | 8.9 | 175036 |
| 4 oz cheddar, shredded | 113 | 455 | 25.8 | 173414 |
| 2 tsp chili powder | 5.4 | 15 | 0.7 | 171319 |
| 1 tsp ground cumin | 2 | 8 | 0.4 | 170923 |
| **Total (whole recipe)** | | **2258.40** | **187.57** | |

### Steak and pepper quesadilla: 580 kcal · 44 g protein per serving · 15 min
| Ingredient | g | kcal | P g | FDC id |
|---|---|---|---|---|
| 5 oz flank steak, raw weight, thinly sliced | 142 | 220 | 30.1 | 169563 |
| 1 large (10") flour tortilla | 72 | 220 | 5.9 | 175037 |
| 1/2 red bell pepper, sliced | 60 | 16 | 0.6 | 170108 |
| 1 oz part-skim mozzarella, shredded | 28 | 71 | 6.8 | 170847 |
| 1/2 tsp chili powder | 2 | 6 | 0.3 | 171319 |
| 1 tsp oil | 4.5 | 40 | 0.0 | 172336 |
| 2 tbsp salsa, for dipping | 32 | 9 | 0.5 | 174524 |
| **Total** | | **581.84** | **44.18** | |

### Beef and potato hash with fried eggs: 570 kcal · 47 g protein per serving · 25 min
| Ingredient | g | kcal | P g | FDC id |
|---|---|---|---|---|
| 5 oz 93% lean ground beef, raw weight | 142 | 216 | 29.6 | 173110 |
| 7 oz russet potato, diced small | 200 | 158 | 4.3 | 170027 |
| 1/2 green bell pepper, diced | 60 | 12 | 0.5 | 170427 |
| 1 tsp canola oil | 4.5 | 40 | 0.0 | 172336 |
| 2 large eggs | 100 | 143 | 12.6 | 171287 |
| 1/2 tsp smoked paprika + 1/2 tsp onion powder | 2 | 6 | 0.3 | 171329 |
| **Total** | | **574.26** | **47.25** | |

The spice line is counted at paprika values (171329); onion powder is within 1 kcal at this amount.

### Sirloin cheesesteak with peppers: 670 kcal · 44 g protein per serving · 15 min
| Ingredient | g | kcal | P g | FDC id |
|---|---|---|---|---|
| 5 oz top sirloin steak, raw weight, sliced paper-thin | 142 | 285 | 28.8 | 168726 |
| 1 hoagie or French roll (about 3 oz) | 85 | 235 | 7.3 | 172795 |
| 1 oz provolone (about 1.5 slices) | 28 | 98 | 7.2 | 170850 |
| 1/2 green bell pepper, thinly sliced | 60 | 12 | 0.5 | 170427 |
| 1 tsp oil | 4.5 | 40 | 0.0 | 172336 |
| **Total** | | **670.93** | **43.81** | |

## Batch 2: breakfasts (recipes 38–50)

Same method as batch 1. Protein powder uses a label value of about 120 kcal and 24 g protein per scoop, as in the earlier entries. Frozen peas use the cooked-from-frozen entry (170017).

### Turkey patty, egg and cheese muffins: 430 kcal · 36 g protein per serving · 30 min · 4 servings
| Ingredient | g | kcal | P g | FDC id |
|---|---|---|---|---|
| 1 lb 93% lean ground turkey, raw weight | 454 | 681 | 85.0 | 172850 |
| 1 tsp ground sage | 1 | 3 | 0.1 | 170935 |
| 1/2 tsp garlic powder + 1/2 tsp onion powder | 2 | 7 | 0.3 | 171325 |
| 1 tsp maple syrup | 7 | 18 | 0.0 | 169661 |
| 4 large eggs | 200 | 286 | 25.1 | 171287 |
| 4 English muffins, split | 228 | 518 | 20.2 | 174994 |
| 2 oz cheddar (4 thin slices) | 56 | 226 | 12.8 | 173414 |
| **Total (whole recipe)** | | **1738.21** | **143.63** | |

Onion powder is counted at garlic-powder values (both about 3.3–3.4 kcal/g).

### Steak and egg breakfast tacos: 560 kcal · 41 g protein per serving · 15 min
| Ingredient | g | kcal | P g | FDC id |
|---|---|---|---|---|
| 4 oz top sirloin steak, raw weight, diced small | 113 | 227 | 22.9 | 168726 |
| 2 large eggs | 100 | 143 | 12.6 | 171287 |
| 3 corn tortillas | 78 | 170 | 4.4 | 175036 |
| 3 tbsp salsa | 48 | 14 | 0.7 | 174524 |
| 1 tbsp fresh cilantro or parsley (optional) | 4 | 1 | 0.1 | 170416 |
| **Total** | | **555.53** | **40.79** | |

### Egg white, spinach and feta wrap: 470 kcal · 37 g protein per serving · 10 min
| Ingredient | g | kcal | P g | FDC id |
|---|---|---|---|---|
| 3/4 cup liquid egg whites | 182 | 95 | 19.8 | 172183 |
| 1 large egg | 50 | 72 | 6.3 | 171287 |
| 1 cup baby spinach | 30 | 7 | 0.9 | 168462 |
| 1 oz feta, crumbled | 28 | 74 | 4.0 | 173420 |
| 1 large (10") flour tortilla | 72 | 220 | 5.9 | 175037 |
| 1/4 cup cherry tomatoes, quartered | 38 | 7 | 0.3 | 170457 |
| **Total** | | **474.40** | **37.19** | |

### Cottage cheese oat pancakes: 530 kcal · 36 g protein per serving · 20 min
| Ingredient | g | kcal | P g | FDC id |
|---|---|---|---|---|
| 3/4 cup 2% cottage cheese | 170 | 138 | 17.8 | 172182 |
| 2 large eggs | 100 | 143 | 12.6 | 171287 |
| 1/2 cup rolled oats | 40 | 152 | 5.3 | 173904 |
| 1/2 tsp baking powder | 2 | 2 | 0.0 | 172805 |
| 1/2 tsp cinnamon | 1 | 2 | 0.0 | 171320 |
| 1/2 cup strawberries, sliced | 75 | 26 | 0.3 | 168173 |
| 1 tbsp maple syrup | 20 | 52 | 0.0 | 169661 |
| 1/2 tsp butter, for the pan | 2.4 | 17 | 0.0 | 173410 |
| **Total** | | **532.17** | **35.98** | |

### Vanilla protein French toast: 480 kcal · 35 g protein per serving · 15 min
| Ingredient | g | kcal | P g | FDC id |
|---|---|---|---|---|
| 2 large eggs | 100 | 143 | 12.6 | 171287 |
| 1/4 cup 2% milk | 61 | 31 | 2.1 | 170870 |
| 1/2 scoop vanilla whey protein | 15.5 | 60 | 12.0 | label value (check yours) |
| 1/2 tsp cinnamon | 1 | 2 | 0.0 | 171320 |
| 2 slices whole-wheat bread | 64 | 161 | 8.0 | 172688 |
| 1/2 banana, sliced | 59 | 53 | 0.6 | 173944 |
| 1 tsp butter, for the pan | 4.7 | 34 | 0.0 | 173410 |
| **Total** | | **484.07** | **35.37** | |

### Egg and potato breakfast bake: 350 kcal · 30 g protein per serving · 60 min · 6 servings
| Ingredient | g | kcal | P g | FDC id |
|---|---|---|---|---|
| 10 large eggs | 500 | 715 | 62.8 | 171287 |
| 2 cups liquid egg whites | 486 | 253 | 53.0 | 172183 |
| 1 cup 2% cottage cheese | 226 | 183 | 23.6 | 172182 |
| 1 lb russet potatoes, diced small | 454 | 359 | 9.7 | 170027 |
| 1 red bell pepper, diced | 120 | 31 | 1.2 | 170108 |
| 4 oz cheddar, shredded | 113 | 455 | 25.8 | 173414 |
| 1/2 cup 2% milk | 122 | 62 | 4.2 | 170870 |
| 1 tsp oil | 4.5 | 40 | 0.0 | 172336 |
| 1 tsp garlic powder + 1 tsp smoked paprika | 5 | 17 | 0.8 | 171325 |
| **Total (whole recipe)** | | **2114.58** | **181.21** | |

Most of the 60 minutes is hands-off oven time. Paprika is counted at garlic-powder values.

### Turkey and pepper scramble with toast: 430 kcal · 36 g protein per serving · 10 min
| Ingredient | g | kcal | P g | FDC id |
|---|---|---|---|---|
| 3 large eggs | 150 | 214 | 18.8 | 171287 |
| 3 oz deli turkey breast, chopped | 85 | 90 | 12.6 | 172941 |
| 1/2 green or red bell pepper, diced | 60 | 12 | 0.5 | 170427 |
| 1 slice whole-wheat bread | 32 | 81 | 4.0 | 172688 |
| 1 tsp butter | 4.7 | 34 | 0.0 | 173410 |
| **Total** | | **430.94** | **35.97** | |

### Peanut butter protein waffles: 530 kcal · 43 g protein per serving · 15 min
| Ingredient | g | kcal | P g | FDC id |
|---|---|---|---|---|
| 1/2 cup rolled oats, blended to flour | 40 | 152 | 5.3 | 173904 |
| 1 scoop vanilla whey protein | 31 | 120 | 24.0 | label value (check yours) |
| 1 large egg | 50 | 72 | 6.3 | 171287 |
| 1/3 cup 2% milk | 81 | 41 | 2.8 | 170870 |
| 1/2 tsp baking powder | 2 | 2 | 0.0 | 172805 |
| 1 tbsp peanut butter, warmed | 16 | 96 | 3.6 | 172470 |
| 1/2 banana, sliced | 59 | 53 | 0.6 | 173944 |
| **Total** | | **534.54** | **42.56** | |

### Black bean and egg breakfast quesadilla: 540 kcal · 41 g protein per serving · 10 min
| Ingredient | g | kcal | P g | FDC id |
|---|---|---|---|---|
| 2 large eggs | 100 | 143 | 12.6 | 171287 |
| 1/2 cup liquid egg whites | 122 | 63 | 13.3 | 172183 |
| 1/4 cup black beans, rinsed | 43 | 57 | 3.8 | 173735 |
| 1 oz cheddar, shredded | 28 | 113 | 6.4 | 173414 |
| 1 medium (8") flour tortilla | 49 | 150 | 4.0 | 175037 |
| 3 tbsp salsa | 48 | 14 | 0.7 | 174524 |
| **Total** | | **539.90** | **40.82** | |

### Chocolate peanut butter protein shake: 400 kcal · 38 g protein per serving · 5 min
| Ingredient | g | kcal | P g | FDC id |
|---|---|---|---|---|
| 1 scoop vanilla whey protein | 31 | 120 | 24.0 | label value (check yours) |
| 1 cup 2% milk | 244 | 124 | 8.5 | 170870 |
| 1 tbsp unsweetened cocoa powder | 5.4 | 12 | 1.1 | 169593 |
| 1 tbsp peanut butter | 16 | 96 | 3.6 | 172470 |
| 1/2 frozen banana | 59 | 53 | 0.6 | 173944 |
| **Total** | | **404.94** | **37.75** | |

### Turkey, egg and cheese bagel: 540 kcal · 36 g protein per serving · 10 min
| Ingredient | g | kcal | P g | FDC id |
|---|---|---|---|---|
| 1 plain bagel (about 3.5 oz) | 98 | 259 | 10.3 | 174899 |
| 2 large eggs | 100 | 143 | 12.6 | 171287 |
| 2 oz deli turkey breast | 56 | 59 | 8.3 | 172941 |
| 1 slice cheddar (2/3 oz) | 19 | 77 | 4.3 | 173414 |
| **Total** | | **537.65** | **35.55** | |

### Cottage cheese with pineapple and almonds: 280 kcal · 26 g protein per serving · 2 min
| Ingredient | g | kcal | P g | FDC id |
|---|---|---|---|---|
| 1 cup 2% cottage cheese | 226 | 183 | 23.6 | 172182 |
| 1/2 cup pineapple chunks | 82 | 41 | 0.4 | 169124 |
| 1 tbsp sliced almonds | 9 | 52 | 1.9 | 170567 |
| **Total** | | **276.17** | **25.96** | |

### Breakfast fried rice with turkey and peas: 470 kcal · 32 g protein per serving · 10 min
| Ingredient | g | kcal | P g | FDC id |
|---|---|---|---|---|
| 3/4 cup cooked white rice (day-old is best) | 119 | 155 | 3.2 | 168878 |
| 2 large eggs | 100 | 143 | 12.6 | 171287 |
| 3 oz deli turkey breast, chopped | 85 | 90 | 12.6 | 172941 |
| 1/3 cup frozen peas | 45 | 35 | 2.3 | 170017 |
| 2 tsp soy sauce | 11 | 6 | 0.9 | 174277 |
| 1 tsp sesame oil | 4.5 | 40 | 0.0 | 171016 |
| 1/4 tsp garlic powder | 1 | 3 | 0.2 | 171325 |
| **Total** | | **471.82** | **31.73** | |

## Batch 3: lunches (recipes 51–63)

Same method as batch 1: FoodData Central SR Legacy per ingredient on raw weights; kcal to the nearest 10, protein to the nearest 1 g.

### Tuna melt on whole wheat: 450 kcal · 44 g protein per serving · 10 min
| Ingredient | g | kcal | P g | FDC id |
|---|---|---|---|---|
| 1 can (5 oz) light tuna in water, drained | 113 | 131 | 28.8 | 171986 |
| 1 tbsp light mayonnaise | 15 | 36 | 0.1 | 173594 |
| 1 tsp yellow mustard | 5 | 3 | 0.2 | 172234 |
| 1 stalk celery, finely diced | 30 | 4 | 0.2 | 169988 |
| 2 slices whole-wheat bread | 64 | 161 | 8.0 | 172688 |
| 1 oz cheddar, sliced | 28 | 113 | 6.4 | 173414 |
| **Total** | | **448.10** | **43.65** | |

### Crispy salmon patties with side salad: 410 kcal · 45 g protein per serving · 15 min
| Ingredient | g | kcal | P g | FDC id |
|---|---|---|---|---|
| 1 can (5 oz) pink salmon, drained, skinless and boneless | 142 | 193 | 35.0 | 173724 |
| 1 large egg | 50 | 72 | 6.3 | 171287 |
| 2 tbsp quick or rolled oats | 10 | 38 | 1.3 | 173904 |
| 1 tsp lemon juice | 5 | 1 | 0.0 | 167747 |
| 1/4 tsp garlic powder + 1/4 tsp onion powder | 1.5 | 5 | 0.2 | 171325 |
| 1 tsp oil | 4.5 | 40 | 0.0 | 172336 |
| 3 oz romaine, chopped | 85 | 14 | 1.0 | 169247 |
| 1/2 cup cherry tomatoes, halved | 75 | 14 | 0.7 | 170457 |
| 1 tbsp Italian dressing | 15 | 36 | 0.1 | 171019 |
| **Total** | | **412.31** | **44.59** | |

### Turkey club wrap: 490 kcal · 35 g protein per serving · 5 min
| Ingredient | g | kcal | P g | FDC id |
|---|---|---|---|---|
| 5 oz deli turkey breast | 142 | 151 | 21.0 | 172941 |
| 1 large (10") flour tortilla | 72 | 220 | 5.9 | 175037 |
| 1 oz part-skim mozzarella, sliced | 28 | 71 | 6.8 | 170847 |
| 1 cup shredded romaine | 30 | 5 | 0.4 | 169247 |
| 1/2 tomato, sliced | 50 | 9 | 0.4 | 170457 |
| 1 tbsp light mayonnaise | 15 | 36 | 0.1 | 173594 |
| **Total** | | **491.76** | **34.59** | |

### Roast beef and cheddar sandwich: 420 kcal · 40 g protein per serving · 5 min
| Ingredient | g | kcal | P g | FDC id |
|---|---|---|---|---|
| 5 oz deli roast beef | 142 | 163 | 26.4 | 174570 |
| 2 slices whole-wheat bread | 64 | 161 | 8.0 | 172688 |
| 1 slice cheddar (2/3 oz) | 19 | 77 | 4.3 | 173414 |
| 2 tsp yellow or spicy brown mustard | 10 | 6 | 0.4 | 172234 |
| 1/2 tomato, sliced | 50 | 9 | 0.4 | 170457 |
| 1 leaf romaine | 20 | 3 | 0.2 | 169247 |
| **Total** | | **419.55** | **39.81** | |

### Steak cobb-style salad with ranch: 550 kcal · 43 g protein per serving · 20 min
| Ingredient | g | kcal | P g | FDC id |
|---|---|---|---|---|
| 5 oz top sirloin steak, raw weight | 142 | 285 | 28.8 | 168726 |
| 1 large egg, hard-boiled | 50 | 72 | 6.3 | 171287 |
| 5 oz romaine, chopped | 150 | 26 | 1.8 | 169247 |
| 1/2 cup cherry tomatoes, halved | 75 | 14 | 0.7 | 170457 |
| 1/2 cucumber, diced | 80 | 12 | 0.5 | 168409 |
| 1/4 cup corn kernels | 36 | 31 | 1.2 | 169998 |
| 1/2 oz cheddar, shredded | 14 | 56 | 3.2 | 173414 |
| 2 tbsp light ranch dressing | 30 | 59 | 0.4 | 173593 |
| **Total** | | **554.10** | **42.88** | |

Hard-boiling a batch of eggs ahead keeps this at 20 minutes. The egg is counted raw (171287); boiling does not change it.

### Greek beef rice bowl with tzatziki: 520 kcal · 45 g protein per serving · 15 min
| Ingredient | g | kcal | P g | FDC id |
|---|---|---|---|---|
| 5 oz 93% lean ground beef, raw weight | 142 | 216 | 29.6 | 173110 |
| 3/4 cup cooked white rice | 119 | 155 | 3.2 | 168878 |
| 1/2 cucumber (half grated for the sauce, half diced) | 80 | 12 | 0.5 | 168409 |
| 1/2 cup cherry tomatoes, halved | 75 | 14 | 0.7 | 170457 |
| 1 oz feta, crumbled | 28 | 74 | 4.0 | 173420 |
| 1/4 cup plain nonfat Greek yogurt (for the sauce) | 70 | 41 | 7.1 | 170894 |
| 1 clove garlic, grated | 3 | 4 | 0.2 | 169230 |
| 1 tsp lemon juice | 5 | 1 | 0.0 | 167747 |
| **Total** | | **517.11** | **45.31** | |

Dried oregano (1 g, about 3 kcal) is left out of the total.

### Tuna pasta salad with peas: 410 kcal · 35 g protein per serving · 20 min · 4 servings
| Ingredient | g | kcal | P g | FDC id |
|---|---|---|---|---|
| 3 cans (5 oz each) light tuna in water, drained | 340 | 394 | 86.7 | 171986 |
| 8 oz dry short pasta (rotini or shells) | 227 | 842 | 29.6 | 169736 |
| 1 cup frozen peas | 145 | 113 | 7.5 | 170017 |
| 2 stalks celery, diced | 100 | 14 | 0.7 | 169988 |
| 1/3 cup light mayonnaise | 80 | 190 | 0.3 | 173594 |
| 1/2 cup plain nonfat Greek yogurt | 140 | 83 | 14.3 | 170894 |
| 1 tbsp lemon juice | 15 | 3 | 0.1 | 167747 |
| 2 tsp yellow mustard | 10 | 6 | 0.4 | 172234 |
| **Total (whole recipe)** | | **1645.97** | **139.48** | |

### Tuna and white bean salad: 390 kcal · 40 g protein per serving · 5 min
| Ingredient | g | kcal | P g | FDC id |
|---|---|---|---|---|
| 1 can (5 oz) light tuna in water, drained | 113 | 131 | 28.8 | 171986 |
| 1/2 cup white beans (cannellini), rinsed | 130 | 148 | 9.4 | 175204 |
| 1/2 cucumber, diced | 80 | 12 | 0.5 | 168409 |
| 1/2 cup cherry tomatoes, halved | 75 | 14 | 0.7 | 170457 |
| 2 tbsp fresh parsley, chopped | 8 | 3 | 0.2 | 170416 |
| 2 tsp olive oil | 9 | 80 | 0.0 | 171413 |
| 1 tbsp lemon juice | 15 | 3 | 0.1 | 167747 |
| **Total** | | **390.52** | **39.73** | |

White beans use the canned entry (175204), drained.

### BBQ turkey burger with crunchy slaw: 470 kcal · 33 g protein per serving · 15 min
| Ingredient | g | kcal | P g | FDC id |
|---|---|---|---|---|
| 5 oz 93% lean ground turkey, raw weight | 142 | 213 | 26.6 | 172850 |
| 1 hamburger bun | 50 | 140 | 4.9 | 172796 |
| 2 tbsp barbecue sauce | 34 | 58 | 0.3 | 174523 |
| 1 cup shredded cabbage (coleslaw mix) | 100 | 25 | 1.3 | 169975 |
| 1 tbsp light mayonnaise | 15 | 36 | 0.1 | 173594 |
| 1 tsp cider vinegar | 5 | 1 | 0.0 | 173469 |
| **Total** | | **472.73** | **33.10** | |

### Turkey and provolone hoagie: 530 kcal · 36 g protein per serving · 5 min
| Ingredient | g | kcal | P g | FDC id |
|---|---|---|---|---|
| 5 oz deli turkey breast | 142 | 151 | 21.0 | 172941 |
| 1 hoagie or French roll (about 3 oz) | 85 | 235 | 7.3 | 172795 |
| 1 oz provolone | 28 | 98 | 7.2 | 170850 |
| 1 cup shredded romaine | 30 | 5 | 0.4 | 169247 |
| 1/2 tomato, sliced | 50 | 9 | 0.4 | 170457 |
| 1 tbsp Italian dressing | 15 | 36 | 0.1 | 171019 |
| **Total** | | **534.35** | **36.37** | |

### Sriracha ranch chicken wrap: 540 kcal · 39 g protein per serving · 15 min
| Ingredient | g | kcal | P g | FDC id |
|---|---|---|---|---|
| 5 oz boneless, skinless chicken breast, raw weight, sliced thin | 142 | 170 | 31.9 | 171077 |
| 1 tbsp sriracha | 16 | 15 | 0.3 | 171186 |
| 1 tsp honey | 7 | 21 | 0.0 | 169640 |
| 1 tsp oil | 4.5 | 40 | 0.0 | 172336 |
| 1 large (10") flour tortilla | 72 | 220 | 5.9 | 175037 |
| 1 cup shredded romaine | 40 | 7 | 0.5 | 169247 |
| 1 stalk celery, thinly sliced | 30 | 4 | 0.2 | 169988 |
| 2 tbsp light ranch dressing | 30 | 59 | 0.4 | 173593 |
| **Total** | | **536.46** | **39.26** | |

### Extra-protein egg salad sandwich: 470 kcal · 38 g protein per serving · 10 min
| Ingredient | g | kcal | P g | FDC id |
|---|---|---|---|---|
| 3 large eggs, hard-boiled | 150 | 214 | 18.8 | 171287 |
| 2 extra hard-boiled egg whites | 66 | 34 | 7.2 | 172183 |
| 1 tbsp light mayonnaise | 15 | 36 | 0.1 | 173594 |
| 2 tbsp plain nonfat Greek yogurt | 35 | 21 | 3.6 | 170894 |
| 1 tsp yellow mustard | 5 | 3 | 0.2 | 172234 |
| 1 stalk celery, finely diced | 30 | 4 | 0.2 | 169988 |
| 2 slices whole-wheat bread | 64 | 161 | 8.0 | 172688 |
| **Total** | | **473.65** | **38.02** | |

Uses pre-boiled eggs; 10 minutes assumes they are cooked. Eggs are counted raw (171287, 172183).

### Beef and cheddar loaded baked potato: 570 kcal · 40 g protein per serving · 15 min
| Ingredient | g | kcal | P g | FDC id |
|---|---|---|---|---|
| 1 large russet potato (about 9 oz) | 250 | 198 | 5.3 | 170027 |
| 4 oz 93% lean ground beef, raw weight | 113 | 172 | 23.6 | 173110 |
| 1 tsp chili powder | 2.7 | 8 | 0.4 | 171319 |
| 1 oz cheddar, shredded | 28 | 113 | 6.4 | 173414 |
| 3.5 oz broccoli florets | 100 | 34 | 2.8 | 170379 |
| 2 tbsp reduced-fat sour cream | 30 | 40 | 0.9 | 171256 |
| 2 tbsp salsa | 32 | 9 | 0.5 | 174524 |
| **Total** | | **573.49** | **39.87** | |

## Batch 4: snacks (recipes 64–76)

Same method as batch 1: FoodData Central SR Legacy per ingredient on raw weights; kcal to the nearest 10, protein to the nearest 1 g.

### Savory cottage cheese bowl with cucumber and tomato: 210 kcal · 25 g protein per serving · 3 min
| Ingredient | g | kcal | P g | FDC id |
|---|---|---|---|---|
| 1 cup 2% cottage cheese | 226 | 183 | 23.6 | 172182 |
| 1/2 cucumber, diced | 80 | 12 | 0.5 | 168409 |
| 1/2 cup cherry tomatoes, halved | 75 | 14 | 0.7 | 170457 |
| **Total** | | **208.56** | **24.80** | |

A pinch of everything seasoning (under 1 g) is left out of the total.

### Eggs and string cheese snack plate: 210 kcal · 19 g protein per serving · 2 min
| Ingredient | g | kcal | P g | FDC id |
|---|---|---|---|---|
| 2 large eggs, hard-boiled | 100 | 143 | 12.6 | 171287 |
| 1 part-skim mozzarella string cheese (1 oz) | 28 | 71 | 6.8 | 170847 |
| **Total** | | **214.12** | **19.35** | |

Eggs counted raw (171287); boiling does not change them. Time assumes the eggs are already boiled.

### Spicy tuna cucumber bites: 180 kcal · 30 g protein per serving · 5 min
| Ingredient | g | kcal | P g | FDC id |
|---|---|---|---|---|
| 1 can (5 oz) light tuna in water, drained | 113 | 131 | 28.8 | 171986 |
| 2 tsp light mayonnaise | 10 | 24 | 0.0 | 173594 |
| 1 tsp sriracha | 5 | 5 | 0.1 | 171186 |
| 1 cucumber, cut into thick rounds | 150 | 22 | 1.0 | 168409 |
| **Total** | | **182.03** | **29.93** | |

### Turkey and provolone roll-ups: 160 kcal · 18 g protein per serving · 5 min
| Ingredient | g | kcal | P g | FDC id |
|---|---|---|---|---|
| 3 oz deli turkey breast | 85 | 90 | 12.6 | 172941 |
| 1 slice provolone (2/3 oz), cut in strips | 19 | 67 | 4.9 | 170850 |
| 3 leaves romaine | 30 | 5 | 0.4 | 169247 |
| 1 tsp yellow mustard | 5 | 3 | 0.2 | 172234 |
| **Total** | | **164.89** | **18.00** | |

### Chocolate protein pudding: 190 kcal · 30 g protein per serving · 5 min
| Ingredient | g | kcal | P g | FDC id |
|---|---|---|---|---|
| 3/4 cup plain nonfat Greek yogurt | 170 | 100 | 17.3 | 170894 |
| 1/2 scoop vanilla whey protein | 15.5 | 60 | 12.0 | label value (check yours) |
| 1 tbsp unsweetened cocoa powder | 5.4 | 12 | 1.1 | 169593 |
| 1 tsp maple syrup | 7 | 18 | 0.0 | 169661 |
| **Total** | | **190.81** | **30.38** | |

The splash of water is counted as zero; with milk add about 10 kcal.

### Roast beef and cheddar lettuce wraps: 170 kcal · 20 g protein per serving · 5 min
| Ingredient | g | kcal | P g | FDC id |
|---|---|---|---|---|
| 3 oz deli roast beef | 85 | 98 | 15.8 | 174570 |
| 1/2 oz cheddar, sliced thin | 14 | 56 | 3.2 | 173414 |
| 3 large leaves romaine | 45 | 8 | 0.6 | 169247 |
| 2 tsp spicy brown or yellow mustard | 10 | 6 | 0.4 | 172234 |
| **Total** | | **167.82** | **19.96** | |

### Egg white mug omelet with cheddar: 200 kcal · 31 g protein per serving · 4 min
| Ingredient | g | kcal | P g | FDC id |
|---|---|---|---|---|
| 1 cup liquid egg whites | 243 | 126 | 26.5 | 172183 |
| 1/2 oz cheddar, shredded | 14 | 56 | 3.2 | 173414 |
| 1 handful baby spinach | 15 | 3 | 0.4 | 168462 |
| 2 tbsp salsa | 32 | 9 | 0.5 | 174524 |
| **Total** | | **195.51** | **30.60** | |

### Cottage cheese with strawberries and honey: 230 kcal · 24 g protein per serving · 2 min
| Ingredient | g | kcal | P g | FDC id |
|---|---|---|---|---|
| 1 cup 2% cottage cheese | 226 | 183 | 23.6 | 172182 |
| 1/2 cup strawberries, sliced (thawed frozen is fine) | 75 | 26 | 0.3 | 168173 |
| 1 tsp honey | 7 | 21 | 0.0 | 169640 |
| **Total** | | **230.59** | **23.96** | |

### Turkey, cheddar and pineapple snack box: 260 kcal · 19 g protein per serving · 3 min
| Ingredient | g | kcal | P g | FDC id |
|---|---|---|---|---|
| 3 oz deli turkey breast | 85 | 90 | 12.6 | 172941 |
| 1/2 oz cheddar, cubed | 14 | 56 | 3.2 | 173414 |
| 1/2 cup pineapple chunks | 82 | 41 | 0.4 | 169124 |
| 10 almonds | 12 | 69 | 2.5 | 170567 |
| **Total** | | **257.00** | **18.77** | |

### No-bake chocolate peanut protein bars: 250 kcal · 18 g protein per serving · 15 min · 8 servings
| Ingredient | g | kcal | P g | FDC id |
|---|---|---|---|---|
| 1.5 cups rolled oats | 120 | 455 | 15.8 | 173904 |
| 4 scoops vanilla whey protein | 124 | 480 | 96.0 | label value (check yours) |
| 1/2 cup peanut butter | 128 | 765 | 28.4 | 172470 |
| 3 tbsp honey | 63 | 192 | 0.2 | 169640 |
| 2 tbsp unsweetened cocoa powder | 11 | 25 | 2.2 | 169593 |
| 1/2 cup 2% milk | 122 | 62 | 4.2 | 170870 |
| **Total (whole recipe)** | | **1979.06** | **146.80** | |

15 minutes of hands-on time, plus at least 1 hour in the fridge.

### Lemon salmon salad on cucumber rounds: 240 kcal · 36 g protein per serving · 5 min
| Ingredient | g | kcal | P g | FDC id |
|---|---|---|---|---|
| 1 can (5 oz) pink salmon, drained, skinless and boneless | 142 | 193 | 35.0 | 173724 |
| 2 tsp light mayonnaise | 10 | 24 | 0.0 | 173594 |
| 1 tsp lemon juice | 5 | 1 | 0.0 | 167747 |
| 1/2 stalk celery, finely diced | 20 | 3 | 0.1 | 169988 |
| 1 cucumber, cut into thick rounds | 150 | 22 | 1.0 | 168409 |
| **Total** | | **243.32** | **36.13** | |

### Spinach and cheese egg white bites: 170 kcal · 27 g protein per serving · 30 min · 3 servings
| Ingredient | g | kcal | P g | FDC id |
|---|---|---|---|---|
| 2 cups liquid egg whites | 486 | 253 | 53.0 | 172183 |
| 1/2 cup 2% cottage cheese | 113 | 92 | 11.8 | 172182 |
| 2 oz part-skim mozzarella, shredded | 56 | 142 | 13.6 | 170847 |
| 2 cups baby spinach, chopped | 60 | 14 | 1.7 | 168462 |
| 1/2 red bell pepper, diced | 60 | 16 | 0.6 | 170108 |
| 1/2 tsp garlic powder | 1.5 | 5 | 0.2 | 171325 |
| **Total (whole recipe)** | | **520.86** | **80.93** | |

### Vanilla protein hot cocoa: 210 kcal · 22 g protein per serving · 5 min
| Ingredient | g | kcal | P g | FDC id |
|---|---|---|---|---|
| 1 cup 2% milk | 244 | 124 | 8.5 | 170870 |
| 1/2 scoop vanilla whey protein | 15.5 | 60 | 12.0 | label value (check yours) |
| 1 tbsp unsweetened cocoa powder | 5.4 | 12 | 1.1 | 169593 |
| 1 tsp maple syrup | 7 | 18 | 0.0 | 169661 |
| **Total** | | **214.95** | **21.55** | |

Adding the powder off the heat keeps it from clumping.

## Batch 5: dinners (recipes 77–88)

Same method as batch 1: FoodData Central SR Legacy download (April 2018 release), per ingredient on raw weights; kcal to the nearest 10, protein to the nearest 1 g.

### Salmon fried rice with peas and egg: 530 kcal · 50 g protein per serving · 12 min
| Ingredient | g | kcal | P g | FDC id |
|---|---|---|---|---|
| 1 can (5 oz) pink salmon, drained, skinless and boneless | 142 | 193 | 35.0 | 173724 |
| 3/4 cup cooked white rice (day-old is best) | 119 | 155 | 3.2 | 168878 |
| 1 large egg | 50 | 72 | 6.3 | 171287 |
| 1/2 cup frozen peas | 73 | 57 | 3.8 | 170017 |
| 1 tbsp soy sauce | 16 | 8 | 1.3 | 174277 |
| 1 tsp sesame oil | 4.5 | 40 | 0.0 | 171016 |
| 1/2 tsp garlic powder | 1.5 | 5 | 0.2 | 171325 |
| **Total** | | **529.49** | **49.75** | |

### Lemon pepper chicken with orzo and spinach: 500 kcal · 43 g protein per serving · 25 min
| Ingredient | g | kcal | P g | FDC id |
|---|---|---|---|---|
| 5 oz boneless, skinless chicken breast, raw weight, cubed | 142 | 170 | 31.9 | 171077 |
| 1/3 cup dry orzo | 57 | 211 | 7.4 | 169736 |
| 2 cups baby spinach | 60 | 14 | 1.7 | 168462 |
| 1 tbsp grated parmesan | 5 | 21 | 1.4 | 171247 |
| 1 tbsp lemon juice, plus zest | 15 | 3 | 0.1 | 167747 |
| 1 tsp butter | 4.7 | 34 | 0.0 | 173410 |
| 1 tsp olive oil | 4.5 | 40 | 0.0 | 171413 |
| 1 clove garlic, minced | 3 | 4 | 0.2 | 169230 |
| **Total** | | **497.92** | **42.80** | |

### Honey sriracha chicken with broccoli: 490 kcal · 41 g protein per serving · 20 min
| Ingredient | g | kcal | P g | FDC id |
|---|---|---|---|---|
| 5 oz boneless, skinless chicken breast, raw weight, cubed | 142 | 170 | 31.9 | 171077 |
| 5 oz broccoli florets | 150 | 51 | 4.2 | 170379 |
| 3/4 cup cooked white rice | 119 | 155 | 3.2 | 168878 |
| 1 tbsp sriracha | 16 | 15 | 0.3 | 171186 |
| 2 tsp honey | 14 | 43 | 0.0 | 169640 |
| 2 tsp soy sauce | 11 | 6 | 0.9 | 174277 |
| 1 tsp cornstarch | 2.7 | 10 | 0.0 | 169698 |
| 1 tsp canola oil | 4.5 | 40 | 0.0 | 172336 |
| **Total** | | **489.44** | **40.63** | |

### Crispy turkey smash tacos: 530 kcal · 39 g protein per serving · 15 min
| Ingredient | g | kcal | P g | FDC id |
|---|---|---|---|---|
| 5 oz 93% lean ground turkey, raw weight | 142 | 213 | 26.6 | 172850 |
| 3 corn tortillas | 78 | 170 | 4.4 | 175036 |
| 1 tsp chili powder | 2.7 | 8 | 0.4 | 171319 |
| 1/2 tsp ground cumin | 1 | 4 | 0.2 | 170923 |
| 1 oz cheddar, shredded | 28 | 113 | 6.4 | 173414 |
| 1 cup shredded romaine | 40 | 7 | 0.5 | 169247 |
| 3 tbsp salsa | 48 | 14 | 0.7 | 174524 |
| **Total** | | **527.96** | **39.21** | |

### Sirloin lo mein-style noodles: 610 kcal · 39 g protein per serving · 20 min
| Ingredient | g | kcal | P g | FDC id |
|---|---|---|---|---|
| 5 oz top sirloin steak, raw weight, sliced thin | 142 | 285 | 28.8 | 168726 |
| 2 oz dry spaghetti | 57 | 211 | 7.4 | 169736 |
| 1 cup shredded cabbage (coleslaw mix) | 70 | 18 | 0.9 | 169975 |
| 1/2 red bell pepper, sliced | 60 | 16 | 0.6 | 170108 |
| 1 tbsp soy sauce | 16 | 8 | 1.3 | 174277 |
| 1 tsp sesame oil | 4.5 | 40 | 0.0 | 171016 |
| 1 tsp honey | 7 | 21 | 0.0 | 169640 |
| 1 tsp fresh ginger, grated | 2 | 2 | 0.0 | 169231 |
| 1 clove garlic, minced | 3 | 4 | 0.2 | 169230 |
| **Total** | | **605.60** | **39.30** | |

### Sheet-pan garlic steak bites and potatoes: 630 kcal · 42 g protein per serving · 30 min
| Ingredient | g | kcal | P g | FDC id |
|---|---|---|---|---|
| 6 oz top sirloin steak, raw weight, cut into 1" cubes | 170 | 342 | 34.5 | 168726 |
| 6 oz baby or russet potatoes, cut small | 170 | 134 | 3.6 | 170027 |
| 4 oz broccoli florets | 113 | 38 | 3.2 | 170379 |
| 1 tsp olive oil | 4.5 | 40 | 0.0 | 171413 |
| 2 tsp butter, melted | 9.4 | 67 | 0.1 | 173410 |
| 2 cloves garlic, minced | 6 | 9 | 0.4 | 169230 |
| **Total** | | **630.54** | **41.80** | |

### Turkey sloppy joes: 440 kcal · 35 g protein per serving · 15 min
| Ingredient | g | kcal | P g | FDC id |
|---|---|---|---|---|
| 5 oz 93% lean ground turkey, raw weight | 142 | 213 | 26.6 | 172850 |
| 2 tbsp tomato paste | 32 | 26 | 1.4 | 170459 |
| 1 tbsp barbecue sauce | 17 | 29 | 0.1 | 174523 |
| 1 tsp yellow mustard | 5 | 3 | 0.2 | 172234 |
| 1/2 green bell pepper, finely diced | 60 | 12 | 0.5 | 170427 |
| 1/2 tsp onion powder | 1.2 | 4 | 0.1 | 171327 |
| 1 hamburger bun | 50 | 140 | 4.9 | 172796 |
| 1 cup shredded cabbage, on the side | 70 | 18 | 0.9 | 169975 |
| **Total** | | **444.57** | **34.73** | |

### Flank steak tacos with lime crema: 460 kcal · 37 g protein per serving · 20 min
| Ingredient | g | kcal | P g | FDC id |
|---|---|---|---|---|
| 5 oz flank steak, raw weight | 142 | 220 | 30.1 | 169563 |
| 3 corn tortillas | 78 | 170 | 4.4 | 175036 |
| 2 tbsp reduced-fat sour cream | 30 | 40 | 0.9 | 171256 |
| 1 tbsp lime juice | 15 | 4 | 0.1 | 168156 |
| 1/2 tsp chili powder | 1.3 | 4 | 0.2 | 171319 |
| 1 cup shredded cabbage | 70 | 18 | 0.9 | 169975 |
| 2 tbsp salsa | 32 | 9 | 0.5 | 174524 |
| **Total** | | **464.84** | **37.08** | |

### Turkey and rice stuffed peppers: 440 kcal · 36 g protein per serving · 40 min · 4 servings
| Ingredient | g | kcal | P g | FDC id |
|---|---|---|---|---|
| 4 large bell peppers, halved and seeded | 640 | 166 | 6.3 | 170108 |
| 1.25 lb 93% lean ground turkey, raw weight | 567 | 850 | 106.2 | 172850 |
| 1.5 cups cooked white rice | 237 | 308 | 6.4 | 168878 |
| 1.5 cups marinara | 375 | 188 | 5.2 | 171192 |
| 3 oz part-skim mozzarella, shredded | 85 | 216 | 20.6 | 170847 |
| 1 tsp garlic powder + 1 tsp Italian seasoning | 4 | 13 | 0.7 | 171325 |
| **Total (whole recipe)** | | **1741.64** | **145.41** | |

Italian seasoning is counted inside the garlic-powder line.

### Pepper steak with rice: 540 kcal · 35 g protein per serving · 20 min
| Ingredient | g | kcal | P g | FDC id |
|---|---|---|---|---|
| 5 oz top sirloin steak, raw weight, sliced thin | 142 | 285 | 28.8 | 168726 |
| 1 green bell pepper, sliced | 120 | 24 | 1.0 | 170427 |
| 1/2 red bell pepper, sliced | 60 | 16 | 0.6 | 170108 |
| 3/4 cup cooked white rice | 119 | 155 | 3.2 | 168878 |
| 1 tbsp soy sauce | 16 | 8 | 1.3 | 174277 |
| 1 tsp cornstarch | 2.7 | 10 | 0.0 | 169698 |
| 1 tsp fresh ginger, grated | 2 | 2 | 0.0 | 169231 |
| 1 tsp canola oil | 4.5 | 40 | 0.0 | 172336 |
| **Total** | | **539.87** | **35.00** | |

### Turkey egg roll bowl: 370 kcal · 36 g protein per serving · 15 min
| Ingredient | g | kcal | P g | FDC id |
|---|---|---|---|---|
| 6 oz 93% lean ground turkey, raw weight | 170 | 255 | 31.8 | 172850 |
| 3 cups coleslaw mix (shredded cabbage) | 210 | 52 | 2.7 | 169975 |
| 1 tbsp soy sauce | 16 | 8 | 1.3 | 174277 |
| 1 tsp sesame oil | 4.5 | 40 | 0.0 | 171016 |
| 1 tsp fresh ginger, grated | 2 | 2 | 0.0 | 169231 |
| 2 cloves garlic, minced | 6 | 9 | 0.4 | 169230 |
| 1 tsp sriracha | 5 | 5 | 0.1 | 171186 |
| **Total** | | **370.95** | **36.35** | |

### Lemon salmon spaghetti with peas: 530 kcal · 48 g protein per serving · 15 min
| Ingredient | g | kcal | P g | FDC id |
|---|---|---|---|---|
| 1 can (5 oz) pink salmon, drained, skinless and boneless | 142 | 193 | 35.0 | 173724 |
| 2 oz dry spaghetti | 57 | 211 | 7.4 | 169736 |
| 1/2 cup frozen peas | 73 | 57 | 3.8 | 170017 |
| 1 tbsp lemon juice, plus zest | 15 | 3 | 0.1 | 167747 |
| 1 tbsp grated parmesan | 5 | 21 | 1.4 | 171247 |
| 1 tsp olive oil | 4.5 | 40 | 0.0 | 171413 |
| 1 clove garlic, minced | 3 | 4 | 0.2 | 169230 |
| **Total** | | **530.08** | **47.82** | |

## Batch 6: meal prep (recipes 89–100)

Same method as batch 1: USDA FoodData Central SR Legacy per ingredient on raw weights; kcal to the nearest 10, protein to the nearest 1 g.

### Big-batch beef and bean chili: 420 kcal · 43 g protein per serving · 40 min · 6 servings
| Ingredient | g | kcal | P g | FDC id |
|---|---|---|---|---|
| 2 lb 93% lean ground beef, raw weight | 907 | 1379 | 189.1 | 173110 |
| 2 cans (15 oz) kidney beans, drained and rinsed | 516 | 640 | 41.2 | 174285 |
| 1 can (14.5 oz) diced tomatoes with their juice | 411 | 66 | 3.2 | 170051 |
| 2 tbsp tomato paste | 32 | 26 | 1.4 | 170459 |
| 2 tbsp chili powder | 16 | 45 | 2.2 | 171319 |
| 1 tbsp ground cumin | 6 | 22 | 1.1 | 170923 |
| 1 tsp onion powder + 1 tsp garlic powder | 5 | 17 | 0.8 | 171325 |
| 3 oz cheddar, shredded, to serve | 85 | 343 | 19.4 | 173414 |
| **Total (whole recipe)** | | **2537.20** | **258.40** | |

Onion powder is counted at garlic-powder values. Kidney beans use the canned, drained and rinsed entry.

### White bean turkey chili: 410 kcal · 39 g protein per serving · 35 min · 6 servings
| Ingredient | g | kcal | P g | FDC id |
|---|---|---|---|---|
| 2 lb 93% lean ground turkey, raw weight | 907 | 1360 | 169.9 | 172850 |
| 2 cans (15 oz) white beans (cannellini), drained | 524 | 597 | 38.0 | 175204 |
| 1 can (4 oz) diced mild green chiles | 113 | 24 | 0.8 | 168577 |
| 1 cup corn kernels | 145 | 125 | 4.7 | 169998 |
| 1 tbsp ground cumin | 6 | 22 | 1.1 | 170923 |
| 1 tsp garlic powder | 3 | 10 | 0.5 | 171325 |
| 2 tbsp lime juice | 30 | 8 | 0.1 | 168156 |
| 3 oz pepper jack or cheddar, shredded, to serve | 85 | 343 | 19.4 | 173414 |
| **Total (whole recipe)** | | **2488.77** | **234.61** | |

Broth adds about 5–10 kcal a serving; the total counts water. Dried oregano is left out (about 3 kcal in all). The cheese is counted at cheddar values.

### Slow-cooker salsa shredded beef: 460 kcal · 53 g protein per serving · 20 min · 6 servings
| Ingredient | g | kcal | P g | FDC id |
|---|---|---|---|---|
| 3 lb beef chuck roast, trimmed of visible fat, raw weight | 1361 | 1905 | 287.6 | 169445 |
| 2 cups salsa | 520 | 151 | 7.9 | 174524 |
| 2 tsp chili powder | 5.4 | 15 | 0.7 | 171319 |
| 2 tsp ground cumin | 4 | 15 | 0.7 | 170923 |
| 1 tsp garlic powder | 3 | 10 | 0.5 | 171325 |
| 2 tbsp lime juice | 30 | 8 | 0.1 | 168156 |
| 12 corn tortillas, to serve | 312 | 680 | 17.8 | 175036 |
| **Total (whole recipe)** | | **2784.02** | **315.33** | |

20 minutes hands-on; the slow cooker does the rest. Chuck is counted lean-only (169445) because the visible fat is trimmed.

### Beef, bean and cheese freezer burritos: 590 kcal · 39 g protein per serving · 35 min · 8 servings
| Ingredient | g | kcal | P g | FDC id |
|---|---|---|---|---|
| 2 lb 93% lean ground beef, raw weight | 907 | 1379 | 189.1 | 173110 |
| 1 can (15 oz) black beans, drained and rinsed | 258 | 341 | 22.9 | 173735 |
| 2 cups cooked white rice | 316 | 411 | 8.5 | 168878 |
| 1 cup salsa | 260 | 75 | 4.0 | 174524 |
| 6 oz cheddar, shredded | 170 | 685 | 38.9 | 173414 |
| 1 tbsp chili powder | 8 | 23 | 1.1 | 171319 |
| 2 tsp ground cumin | 4 | 15 | 0.7 | 170923 |
| 8 large (10") flour tortillas | 576 | 1763 | 47.2 | 175037 |
| **Total (whole recipe)** | | **4690.62** | **312.32** | |

### BBQ turkey meatloaf muffins with mashed potatoes: 500 kcal · 35 g protein per serving · 40 min · 4 servings
| Ingredient | g | kcal | P g | FDC id |
|---|---|---|---|---|
| 1.25 lb 93% lean ground turkey, raw weight | 567 | 850 | 106.2 | 172850 |
| 1 large egg | 50 | 72 | 6.3 | 171287 |
| 1/2 cup quick or rolled oats | 40 | 152 | 5.3 | 173904 |
| 1/4 cup barbecue sauce | 68 | 117 | 0.6 | 174523 |
| 1 tsp onion powder | 2.4 | 8 | 0.2 | 171327 |
| 1.75 lb russet potatoes, cubed | 800 | 632 | 17.1 | 170027 |
| 1/2 cup 2% milk | 122 | 62 | 4.2 | 170870 |
| 1 tbsp butter | 14 | 100 | 0.1 | 173410 |
| **Total (whole recipe)** | | **1993.34** | **140.03** | |

### Sesame ginger beef with sweet potato and green beans: 510 kcal · 42 g protein per serving · 35 min · 4 servings
| Ingredient | g | kcal | P g | FDC id |
|---|---|---|---|---|
| 1.5 lb 93% lean ground beef, raw weight | 680 | 1034 | 141.8 | 173110 |
| 1.75 lb sweet potatoes, cubed | 800 | 688 | 12.6 | 168482 |
| 1 lb green beans | 454 | 141 | 8.3 | 169961 |
| 3 tbsp soy sauce | 48 | 25 | 3.9 | 174277 |
| 1 tbsp honey | 21 | 64 | 0.1 | 169640 |
| 2 tsp sesame oil | 9 | 80 | 0.0 | 171016 |
| 1 tbsp fresh ginger, grated | 6 | 5 | 0.1 | 169231 |
| 4 cloves garlic, minced | 12 | 18 | 0.8 | 169230 |
| **Total (whole recipe)** | | **2053.86** | **167.49** | |

### Turkey baked ziti with ricotta: 540 kcal · 37 g protein per serving · 45 min · 6 servings
| Ingredient | g | kcal | P g | FDC id |
|---|---|---|---|---|
| 12 oz dry ziti or penne | 340 | 1261 | 44.3 | 169736 |
| 1.25 lb 93% lean ground turkey, raw weight | 567 | 850 | 106.2 | 172850 |
| 3 cups marinara | 750 | 375 | 10.4 | 171192 |
| 1 cup part-skim ricotta | 246 | 339 | 28.0 | 171248 |
| 4 oz part-skim mozzarella, shredded | 113 | 287 | 27.4 | 170847 |
| 1/4 cup grated parmesan | 20 | 84 | 5.7 | 171247 |
| 1 tsp garlic powder + 1 tsp Italian seasoning | 4 | 13 | 0.7 | 171325 |
| **Total (whole recipe)** | | **3210.64** | **222.74** | |

### Freezer breakfast burritos with turkey and potato: 580 kcal · 36 g protein per serving · 35 min · 6 servings
| Ingredient | g | kcal | P g | FDC id |
|---|---|---|---|---|
| 10 large eggs | 500 | 715 | 62.8 | 171287 |
| 1 lb 93% lean ground turkey, raw weight | 454 | 681 | 85.0 | 172850 |
| 10 oz russet potato, diced small | 300 | 237 | 6.4 | 170027 |
| 4 oz cheddar, shredded | 113 | 455 | 25.8 | 173414 |
| 6 large (10") flour tortillas | 432 | 1322 | 35.4 | 175037 |
| 1 tsp ground sage + 1 tsp smoked paprika | 4 | 13 | 0.4 | 170935 |
| 1 tsp oil | 4.5 | 40 | 0.0 | 172336 |
| **Total (whole recipe)** | | **3462.69** | **215.95** | |

The spice line is counted at sage values.

### Beef and potato stew: 450 kcal · 44 g protein per serving · 120 min · 5 servings
| Ingredient | g | kcal | P g | FDC id |
|---|---|---|---|---|
| 2 lb beef chuck roast, trimmed, cut into 1" cubes, raw weight | 907 | 1270 | 191.6 | 169445 |
| 1.5 lb potatoes, cut in chunks | 700 | 553 | 15.0 | 170027 |
| 4 carrots, thickly sliced | 400 | 164 | 3.7 | 170393 |
| 1 cup frozen peas | 145 | 113 | 7.5 | 170017 |
| 1/4 cup tomato paste | 64 | 52 | 2.8 | 170459 |
| 2 tbsp cornstarch | 16 | 61 | 0.0 | 169698 |
| 1 tsp garlic powder + 1 tsp onion powder | 5 | 17 | 0.8 | 171325 |
| **Total (whole recipe)** | | **2229.89** | **221.45** | |

About 25 minutes hands-on; the rest is simmering. Thyme (about 3 kcal in all) is left out; broth adds about 5–10 kcal a serving.

### Salmon cakes with lemon dill sauce: 390 kcal · 47 g protein per serving · 30 min · 4 servings
| Ingredient | g | kcal | P g | FDC id |
|---|---|---|---|---|
| 4 cans (5 oz each) pink salmon, drained, skinless and boneless | 568 | 772 | 139.8 | 173724 |
| 2 large eggs | 100 | 143 | 12.6 | 171287 |
| 3/4 cup quick or rolled oats | 60 | 227 | 7.9 | 173904 |
| 2 tbsp lemon juice, plus zest | 30 | 7 | 0.1 | 167747 |
| 1 tsp onion powder | 2.4 | 8 | 0.2 | 171327 |
| 2 tbsp oil, for the pan | 27 | 239 | 0.0 | 172336 |
| 1 cup plain nonfat Greek yogurt (for the sauce) | 280 | 165 | 28.5 | 170894 |
| 2 tbsp fresh dill, chopped | 4 | 2 | 0.1 | 172233 |
| **Total (whole recipe)** | | **1563.26** | **189.32** | |

### Turkey and sweet potato hash: 620 kcal · 48 g protein per serving · 35 min · 4 servings
| Ingredient | g | kcal | P g | FDC id |
|---|---|---|---|---|
| 2 lb 93% lean ground turkey, raw weight | 907 | 1360 | 169.9 | 172850 |
| 2 lb sweet potatoes, diced small | 900 | 774 | 14.1 | 168482 |
| 2 bell peppers, diced | 240 | 62 | 2.4 | 170108 |
| 4 cups baby spinach | 120 | 28 | 3.4 | 168462 |
| 2 tbsp olive oil | 27 | 239 | 0.0 | 171413 |
| 2 tsp smoked paprika + 2 tsp garlic powder | 10 | 28 | 1.4 | 171329 |
| **Total (whole recipe)** | | **2491.38** | **191.23** | |

The spice line is counted at paprika values.

### Flank steak, black bean and pepper burrito bowls: 600 kcal · 52 g protein per serving · 30 min · 4 servings
| Ingredient | g | kcal | P g | FDC id |
|---|---|---|---|---|
| 1.5 lb flank steak, raw weight | 680 | 1054 | 144.3 | 169563 |
| 2 cans (15 oz) black beans, drained and rinsed | 516 | 681 | 45.7 | 173735 |
| 2 cups cooked white rice | 316 | 411 | 8.5 | 168878 |
| 3 bell peppers, sliced | 360 | 94 | 3.6 | 170108 |
| 1 cup salsa | 260 | 75 | 4.0 | 174524 |
| 2 tbsp lime juice | 30 | 8 | 0.1 | 168156 |
| 2 tsp chili powder + 2 tsp ground cumin | 8 | 23 | 1.1 | 171319 |
| 1 tsp oil | 4.5 | 40 | 0.0 | 172336 |
| **Total (whole recipe)** | | **2384.76** | **207.23** | |

The spice line is counted at chili-powder values.

## Batch 7: breakfasts and snacks (recipes 101–113)

Same method as batch 1: USDA FoodData Central SR Legacy per ingredient on raw weights; kcal to the nearest 10, protein to the nearest 1 g.

### Beef jerky, cheddar and apple snack plate: 280 kcal · 16 g protein per serving · 3 min
| Ingredient | g | kcal | P g | FDC id |
|---|---|---|---|---|
| 1 oz beef jerky | 28 | 115 | 9.3 | 167536 |
| 1 oz cheddar, sliced | 28 | 113 | 6.4 | 173414 |
| 1/2 apple, sliced | 90 | 51 | 0.3 | 168202 |
| **Total** | | **278.94** | **15.95** | |

### Tuna-stuffed mini sweet peppers: 200 kcal · 30 g protein per serving · 5 min
| Ingredient | g | kcal | P g | FDC id |
|---|---|---|---|---|
| 1 can (5 oz) light tuna in water, drained | 113 | 131 | 28.8 | 171986 |
| 1 tbsp light mayonnaise | 15 | 36 | 0.1 | 173594 |
| 1 tsp lemon juice | 5 | 1 | 0.0 | 167747 |
| 6 mini sweet peppers, halved and seeded | 120 | 31 | 1.2 | 170108 |
| **Total** | | **199.08** | **30.09** | |

Mini sweet peppers are counted as red bell pepper.

### Salted edamame with a cheese stick: 200 kcal · 20 g protein per serving · 4 min
| Ingredient | g | kcal | P g | FDC id |
|---|---|---|---|---|
| 1 cup frozen shelled edamame | 118 | 129 | 13.2 | 168410 |
| 1 part-skim mozzarella string cheese (1 oz) | 28 | 71 | 6.8 | 170847 |
| **Total** | | **199.74** | **20.03** | |

### Cottage cheese ranch dip with crunchy vegetables: 260 kcal · 20 g protein per serving · 5 min
| Ingredient | g | kcal | P g | FDC id |
|---|---|---|---|---|
| 3/4 cup 2% cottage cheese | 170 | 138 | 17.8 | 172182 |
| 1 tbsp ranch dressing | 15 | 64 | 0.2 | 173592 |
| 1/4 tsp garlic powder + 1/4 tsp dried dill | 1 | 3 | 0.2 | 171325 |
| 1 carrot, cut into sticks | 60 | 25 | 0.6 | 170393 |
| 1/2 cucumber, sliced | 80 | 12 | 0.5 | 168409 |
| 1/2 red bell pepper, sliced | 60 | 16 | 0.6 | 170108 |
| **Total** | | **257.71** | **19.80** | |

The seasoning line is counted at garlic-powder values.

### Strawberry banana protein smoothie: 350 kcal · 34 g protein per serving · 3 min
| Ingredient | g | kcal | P g | FDC id |
|---|---|---|---|---|
| 1 cup 2% milk | 244 | 124 | 8.5 | 170870 |
| 1 scoop vanilla whey protein | 31 | 120 | 24.0 | label value (check yours) |
| 1 cup frozen strawberries | 150 | 52 | 0.6 | 168173 |
| 1/2 banana | 59 | 53 | 0.6 | 173944 |
| **Total** | | **349.45** | **33.78** | |

### Greek yogurt deviled eggs: 240 kcal · 23 g protein per serving · 10 min
| Ingredient | g | kcal | P g | FDC id |
|---|---|---|---|---|
| 3 large eggs, hard-boiled | 150 | 214 | 18.8 | 171287 |
| 2 tbsp plain nonfat Greek yogurt | 35 | 21 | 3.6 | 170894 |
| 1 tsp yellow mustard | 5 | 3 | 0.2 | 172234 |
| **Total** | | **238.15** | **22.59** | |

Eggs counted raw (171287); boiling does not change them. Time assumes the eggs are already boiled.

### Chocolate protein mug cake: 240 kcal · 32 g protein per serving · 4 min
| Ingredient | g | kcal | P g | FDC id |
|---|---|---|---|---|
| 1 scoop vanilla whey protein | 31 | 120 | 24.0 | label value (check yours) |
| 1 large egg | 50 | 72 | 6.3 | 171287 |
| 1 tbsp unsweetened cocoa powder | 5.4 | 12 | 1.1 | 169593 |
| 2 tbsp 2% milk | 30 | 15 | 1.0 | 170870 |
| 1/2 tsp baking powder | 2 | 1 | 0.0 | 172804 |
| 1 tsp maple syrup | 7 | 18 | 0.0 | 169661 |
| **Total** | | **238.33** | **32.39** | |

### Turkey and cheese snack quesadilla: 290 kcal · 20 g protein per serving · 6 min
| Ingredient | g | kcal | P g | FDC id |
|---|---|---|---|---|
| 1 8" flour tortilla | 49 | 150 | 4.0 | 175037 |
| 2 oz deli turkey breast | 56 | 59 | 8.3 | 172941 |
| 1 oz part-skim mozzarella, shredded | 28 | 71 | 6.8 | 170847 |
| 2 tbsp salsa | 32 | 9 | 0.5 | 174524 |
| **Total** | | **289.70** | **19.59** | |

### Sage turkey breakfast patties with eggs and toast: 410 kcal · 38 g protein per serving · 20 min · 4 servings
| Ingredient | g | kcal | P g | FDC id |
|---|---|---|---|---|
| 1 lb 93% lean ground turkey, raw weight | 454 | 681 | 85.0 | 172850 |
| 1 tsp ground sage + 1 tsp smoked paprika | 4 | 13 | 0.4 | 170935 |
| 1/2 tsp garlic powder | 1.5 | 5 | 0.2 | 171325 |
| 8 large eggs | 400 | 572 | 50.2 | 171287 |
| 4 slices whole-wheat bread | 128 | 323 | 15.9 | 172688 |
| 1 tsp oil | 4.5 | 40 | 0.0 | 172336 |
| **Total (whole recipe)** | | **1632.90** | **151.88** | |

The spice line is counted at sage values.

### Blueberry protein muffins: 270 kcal · 23 g protein per serving · 35 min · 6 servings
| Ingredient | g | kcal | P g | FDC id |
|---|---|---|---|---|
| 2 cups rolled oats, blended to flour | 160 | 606 | 21.0 | 173904 |
| 3 scoops vanilla whey protein | 93 | 360 | 72.0 | label value (check yours) |
| 2 large eggs | 100 | 143 | 12.6 | 171287 |
| 1 cup plain nonfat Greek yogurt | 280 | 165 | 28.5 | 170894 |
| 1/2 cup unsweetened applesauce | 122 | 51 | 0.2 | 171695 |
| 1/4 cup maple syrup | 80 | 208 | 0.0 | 169661 |
| 2 tsp baking powder | 8 | 4 | 0.0 | 172804 |
| 1 cup blueberries (frozen is fine) | 148 | 84 | 1.1 | 171711 |
| **Total (whole recipe)** | | **1622.28** | **135.47** | |

### Turkey and pepper jack omelet with toast: 500 kcal · 38 g protein per serving · 10 min
| Ingredient | g | kcal | P g | FDC id |
|---|---|---|---|---|
| 3 large eggs | 150 | 214 | 18.8 | 171287 |
| 2 oz deli turkey breast, chopped | 56 | 59 | 8.3 | 172941 |
| 1 oz pepper jack, shredded | 28 | 104 | 6.9 | 170844 |
| 1/4 red bell pepper, diced | 30 | 8 | 0.3 | 170108 |
| 1 slice whole-wheat bread | 32 | 81 | 4.0 | 172688 |
| 1 tsp butter | 5 | 36 | 0.0 | 173410 |
| **Total** | | **502.59** | **38.31** | |

Pepper jack is counted as Monterey Jack.

### Egg white and turkey English muffin sandwich: 330 kcal · 32 g protein per serving · 7 min
| Ingredient | g | kcal | P g | FDC id |
|---|---|---|---|---|
| 1 whole-wheat English muffin | 66 | 134 | 5.8 | 172762 |
| 1/2 cup liquid egg whites | 122 | 63 | 13.3 | 172183 |
| 2 oz deli turkey breast | 56 | 59 | 8.3 | 172941 |
| 1 slice cheddar (2/3 oz) | 19 | 77 | 4.3 | 173414 |
| **Total** | | **333.35** | **31.74** | |

### Black bean and egg breakfast tostadas: 490 kcal · 35 g protein per serving · 10 min
| Ingredient | g | kcal | P g | FDC id |
|---|---|---|---|---|
| 2 corn tostada shells | 26 | 123 | 1.6 | 167525 |
| 1/2 cup black beans, drained and mashed | 86 | 114 | 7.6 | 173735 |
| 2 large eggs | 100 | 143 | 12.6 | 171287 |
| 1/2 cup 2% cottage cheese | 113 | 92 | 11.8 | 172182 |
| 1/4 cup salsa | 65 | 19 | 1.0 | 174524 |
| 1/4 tsp ground cumin | 0.5 | 2 | 0.1 | 170923 |
| **Total** | | **492.01** | **34.66** | |

## Batch 8: quick dinners (recipes 114–125)

Same method as batch 1: USDA FoodData Central SR Legacy per ingredient on raw weights; kcal to the nearest 10, protein to the nearest 1 g.

### Beef stroganoff skillet with egg noodles: 400 kcal · 38 g protein per serving · 25 min · 4 servings
| Ingredient | g | kcal | P g | FDC id |
|---|---|---|---|---|
| 1 lb 93% lean ground beef, raw weight | 454 | 690 | 94.7 | 173110 |
| 6 oz dry egg noodles | 170 | 653 | 24.1 | 169731 |
| 1 cup plain nonfat Greek yogurt | 280 | 165 | 28.5 | 170894 |
| 1 tbsp Worcestershire sauce | 17 | 13 | 0.0 | 171610 |
| 2 tsp smoked paprika | 4.6 | 13 | 0.7 | 171329 |
| 1 tsp garlic powder + 1 tsp onion powder | 5 | 17 | 0.8 | 171325 |
| 1 cup low-sodium beef broth | 240 | 14 | 2.9 | 171179 |
| 1 tbsp cornstarch | 8 | 30 | 0.0 | 169698 |
| **Total (whole recipe)** | | **1595.57** | **151.64** | |

Adding the yogurt off the heat keeps the sauce smooth.

### One-pot turkey chili mac: 570 kcal · 40 g protein per serving · 25 min · 4 servings
| Ingredient | g | kcal | P g | FDC id |
|---|---|---|---|---|
| 1 lb 93% lean ground turkey, raw weight | 454 | 681 | 85.0 | 172850 |
| 8 oz dry elbow macaroni | 227 | 842 | 29.6 | 169736 |
| 1 can (15 oz) kidney beans, drained and rinsed | 258 | 320 | 20.6 | 174285 |
| 1 can (14.5 oz) diced tomatoes with their juice | 411 | 66 | 3.2 | 170051 |
| 1 tbsp chili powder | 8 | 23 | 1.1 | 171319 |
| 1 tsp ground cumin | 2 | 8 | 0.4 | 170923 |
| 3 oz cheddar, shredded | 85 | 343 | 19.4 | 173414 |
| **Total (whole recipe)** | | **2281.46** | **159.34** | |

### Black pepper beef with snap peas: 540 kcal · 37 g protein per serving · 20 min · 3 servings
| Ingredient | g | kcal | P g | FDC id |
|---|---|---|---|---|
| 1 lb top sirloin steak, raw weight, sliced thin | 454 | 913 | 92.2 | 168726 |
| 8 oz snap peas | 227 | 95 | 6.4 | 170010 |
| 2 cups cooked white rice | 316 | 411 | 8.5 | 168878 |
| 3 tbsp soy sauce | 48 | 25 | 3.9 | 174277 |
| 1 tbsp honey | 21 | 64 | 0.1 | 169640 |
| 1 tsp coarse black pepper | 2.3 | 6 | 0.2 | 170931 |
| 1 tbsp cornstarch | 8 | 30 | 0.0 | 169698 |
| 2 cloves garlic, minced | 6 | 9 | 0.4 | 169230 |
| 2 tsp oil | 9 | 80 | 0.0 | 172336 |
| **Total (whole recipe)** | | **1632.71** | **111.63** | |

### Cajun turkey and rice skillet: 460 kcal · 34 g protein per serving · 30 min · 3 servings
| Ingredient | g | kcal | P g | FDC id |
|---|---|---|---|---|
| 1 lb 93% lean ground turkey, raw weight | 454 | 681 | 85.0 | 172850 |
| 3/4 cup dry long-grain white rice | 139 | 507 | 9.9 | 169756 |
| 1 can (14.5 oz) diced tomatoes with their juice | 411 | 66 | 3.2 | 170051 |
| 2 bell peppers, diced | 240 | 62 | 2.4 | 170108 |
| 2 tsp Cajun seasoning (or smoked paprika plus a pinch of cayenne) | 5 | 14 | 0.7 | 171329 |
| 1 tsp garlic powder | 3 | 10 | 0.5 | 171325 |
| 1 tsp oil | 4.5 | 40 | 0.0 | 172336 |
| **Total (whole recipe)** | | **1380.32** | **101.77** | |

The seasoning is counted at paprika values. Dry rice uses the raw long-grain entry (169756).

### Italian beef, white bean and spinach skillet: 400 kcal · 43 g protein per serving · 20 min · 3 servings
| Ingredient | g | kcal | P g | FDC id |
|---|---|---|---|---|
| 1 lb 93% lean ground beef, raw weight | 454 | 690 | 94.7 | 173110 |
| 1 can (15 oz) white beans (cannellini), drained | 262 | 299 | 19.0 | 175204 |
| 1 can (14.5 oz) diced tomatoes with their juice | 411 | 66 | 3.2 | 170051 |
| 4 cups baby spinach | 120 | 28 | 3.4 | 168462 |
| 1 oz grated parmesan | 28 | 118 | 8.0 | 171247 |
| 3 cloves garlic, minced | 9 | 13 | 0.6 | 169230 |
| **Total (whole recipe)** | | **1213.13** | **128.89** | |

Italian seasoning (about 3 kcal) is left out.

### Cheesy beef and potato tacos: 670 kcal · 46 g protein per serving · 25 min · 3 servings
| Ingredient | g | kcal | P g | FDC id |
|---|---|---|---|---|
| 1 lb 93% lean ground beef, raw weight | 454 | 690 | 94.7 | 173110 |
| 12 oz russet potato, diced small | 340 | 269 | 7.3 | 170027 |
| 1 tbsp chili powder | 8 | 23 | 1.1 | 171319 |
| 1 tsp ground cumin | 2 | 8 | 0.4 | 170923 |
| 9 corn tortillas | 234 | 510 | 13.3 | 175036 |
| 3 oz cheddar, shredded | 85 | 343 | 19.4 | 173414 |
| 1/2 cup salsa | 130 | 38 | 2.0 | 174524 |
| 1 tbsp oil | 13.5 | 119 | 0.0 | 172336 |
| **Total (whole recipe)** | | **1998.45** | **138.12** | |

### Tuna and pea skillet pasta: 480 kcal · 39 g protein per serving · 20 min · 3 servings
| Ingredient | g | kcal | P g | FDC id |
|---|---|---|---|---|
| 8 oz dry short pasta | 227 | 842 | 29.6 | 169736 |
| 2 cans (5 oz each) light tuna in water, drained | 226 | 262 | 57.7 | 171986 |
| 1 cup frozen peas | 145 | 113 | 7.5 | 170017 |
| 1/2 cup plain nonfat Greek yogurt | 140 | 83 | 14.3 | 170894 |
| 1 oz grated parmesan | 28 | 118 | 8.0 | 171247 |
| 2 tbsp lemon juice, plus zest | 30 | 7 | 0.1 | 167747 |
| 1 tsp garlic powder | 3 | 10 | 0.5 | 171325 |
| **Total (whole recipe)** | | **1434.16** | **117.55** | |

### Turkey shepherd's pie skillet: 470 kcal · 38 g protein per serving · 30 min · 4 servings
| Ingredient | g | kcal | P g | FDC id |
|---|---|---|---|---|
| 1.25 lb 93% lean ground turkey, raw weight | 567 | 850 | 106.2 | 172850 |
| 1.5 lb russet potatoes, cubed | 680 | 537 | 14.6 | 170027 |
| 2 cups frozen peas and carrots (counted as peas) | 280 | 218 | 14.4 | 170017 |
| 1/2 cup 2% milk | 122 | 62 | 4.2 | 170870 |
| 1 tbsp Worcestershire sauce | 17 | 13 | 0.0 | 171610 |
| 2 tbsp tomato paste | 32 | 26 | 1.4 | 170459 |
| 1 tbsp cornstarch | 8 | 30 | 0.0 | 169698 |
| 1 tsp garlic powder + 1 tsp onion powder | 5 | 17 | 0.8 | 171325 |
| 1 cup low-sodium beef broth | 240 | 14 | 2.9 | 171179 |
| 1 oz cheddar, shredded | 28 | 113 | 6.4 | 173414 |
| **Total (whole recipe)** | | **1881.92** | **150.93** | |

The frozen peas and carrots are counted as peas.

### Turkey pesto panini: 400 kcal · 33 g protein per serving · 10 min
| Ingredient | g | kcal | P g | FDC id |
|---|---|---|---|---|
| 2 slices whole-wheat bread | 64 | 161 | 8.0 | 172688 |
| 4 oz deli turkey breast | 113 | 120 | 16.7 | 172941 |
| 1 oz part-skim mozzarella, sliced | 28 | 71 | 6.8 | 170847 |
| 2 tsp basil pesto | 10 | 42 | 1.0 | 171579 |
| 3 slices tomato | 60 | 11 | 0.5 | 170457 |
| **Total** | | **404.78** | **33.01** | |

### Steak gyro plates with tzatziki: 560 kcal · 45 g protein per serving · 20 min · 3 servings
| Ingredient | g | kcal | P g | FDC id |
|---|---|---|---|---|
| 1 lb top sirloin steak, raw weight | 454 | 913 | 92.2 | 168726 |
| 3 whole-wheat pitas (6.5") | 192 | 503 | 18.8 | 174916 |
| 3/4 cup plain nonfat Greek yogurt (for the sauce) | 210 | 124 | 21.4 | 170894 |
| 1 cucumber (half grated for the sauce, half diced) | 300 | 45 | 1.9 | 168409 |
| 1 cup cherry tomatoes, halved | 150 | 27 | 1.3 | 170457 |
| 2 tbsp lemon juice | 30 | 7 | 0.1 | 167747 |
| 1 tsp dried oregano + 1 tsp garlic powder | 3 | 10 | 0.5 | 171325 |
| 1 tsp olive oil | 4.5 | 40 | 0.0 | 171413 |
| **Total (whole recipe)** | | **1667.79** | **136.25** | |

The spice line is counted at garlic-powder values.

### Cajun chicken and pepper pasta: 450 kcal · 40 g protein per serving · 25 min · 4 servings
| Ingredient | g | kcal | P g | FDC id |
|---|---|---|---|---|
| 1 lb boneless, skinless chicken breast, raw weight, cubed | 454 | 545 | 102.2 | 171077 |
| 8 oz dry penne | 227 | 842 | 29.6 | 169736 |
| 2 bell peppers, sliced | 240 | 62 | 2.4 | 170108 |
| 1 can (14.5 oz) diced tomatoes with their juice | 411 | 66 | 3.2 | 170051 |
| 1/2 cup plain nonfat Greek yogurt | 140 | 83 | 14.3 | 170894 |
| 1 oz grated parmesan | 28 | 118 | 8.0 | 171247 |
| 1 tbsp Cajun seasoning (or smoked paprika plus cayenne) | 7 | 20 | 1.0 | 171329 |
| 2 tsp oil | 9 | 80 | 0.0 | 172336 |
| **Total (whole recipe)** | | **1814.63** | **160.59** | |

The seasoning is counted at paprika values.

### Garlic butter steak and broccoli bites: 550 kcal · 37 g protein per serving · 20 min · 3 servings
| Ingredient | g | kcal | P g | FDC id |
|---|---|---|---|---|
| 1 lb top sirloin steak, raw weight, cubed | 454 | 913 | 92.2 | 168726 |
| 12 oz broccoli florets | 340 | 116 | 9.6 | 170379 |
| 2 cups cooked white rice | 316 | 411 | 8.5 | 168878 |
| 1 tbsp butter | 14 | 100 | 0.1 | 173410 |
| 4 cloves garlic, minced | 12 | 18 | 0.8 | 169230 |
| 2 tsp oil | 9 | 80 | 0.0 | 172336 |
| **Total (whole recipe)** | | **1636.76** | **111.13** | |

## Batch 9: breakfasts, snacks and meal prep (recipes 126–138)

Same method as batch 1: USDA FoodData Central SR Legacy per ingredient on raw weights; kcal to the nearest 10, protein to the nearest 1 g.

### Banana bread protein loaf: 420 kcal · 33 g protein per serving · 60 min · 4 servings
| Ingredient | g | kcal | P g | FDC id |
|---|---|---|---|---|
| 3 ripe bananas, mashed | 354 | 315 | 3.9 | 173944 |
| 2 cups rolled oats, blended to flour | 160 | 606 | 21.0 | 173904 |
| 3 scoops vanilla whey protein | 93 | 360 | 72.0 | label value (check yours) |
| 3 large eggs | 150 | 214 | 18.8 | 171287 |
| 1/2 cup plain nonfat Greek yogurt | 140 | 83 | 14.3 | 170894 |
| 2 tbsp maple syrup | 40 | 104 | 0.0 | 169661 |
| 2 tsp baking powder | 8 | 4 | 0.0 | 172804 |
| 1 tsp ground cinnamon | 2.6 | 6 | 0.1 | 171320 |
| **Total (whole recipe)** | | **1693.06** | **130.13** | |

About 10 minutes hands-on; the rest is baking.

### Tortilla breakfast pizza: 430 kcal · 32 g protein per serving · 10 min
| Ingredient | g | kcal | P g | FDC id |
|---|---|---|---|---|
| 1 8" flour tortilla | 49 | 150 | 4.0 | 175037 |
| 2 large eggs | 100 | 143 | 12.6 | 171287 |
| 2 oz deli turkey breast, chopped | 56 | 59 | 8.3 | 172941 |
| 1 oz part-skim mozzarella, shredded | 28 | 71 | 6.8 | 170847 |
| 2 tbsp salsa | 32 | 9 | 0.5 | 174524 |
| **Total** | | **432.70** | **32.15** | |

### Peanut butter toast with an iced protein latte: 440 kcal · 39 g protein per serving · 5 min
| Ingredient | g | kcal | P g | FDC id |
|---|---|---|---|---|
| 1 cup brewed coffee, cooled | 237 | 2 | 0.3 | 171890 |
| 3/4 cup 2% milk | 183 | 93 | 6.4 | 170870 |
| 1 scoop vanilla whey protein | 31 | 120 | 24.0 | label value (check yours) |
| 1 slice whole-wheat bread | 32 | 81 | 4.0 | 172688 |
| 1 tbsp peanut butter | 16 | 96 | 3.6 | 172470 |
| 1/2 banana, sliced | 59 | 53 | 0.6 | 173944 |
| **Total** | | **444.53** | **38.83** | |

### Spinach and feta cottage cheese egg bake: 330 kcal · 32 g protein per serving · 45 min · 4 servings
| Ingredient | g | kcal | P g | FDC id |
|---|---|---|---|---|
| 10 large eggs | 500 | 715 | 62.8 | 171287 |
| 1 cup liquid egg whites | 243 | 126 | 26.5 | 172183 |
| 1 cup 2% cottage cheese | 226 | 183 | 23.6 | 172182 |
| 3 oz feta, crumbled | 85 | 225 | 12.1 | 173420 |
| 4 cups baby spinach, chopped | 120 | 28 | 3.4 | 168462 |
| 1 red bell pepper, diced | 120 | 31 | 1.2 | 170108 |
| 1/2 tsp garlic powder | 1.5 | 5 | 0.2 | 171325 |
| **Total (whole recipe)** | | **1313.43** | **129.85** | |

About 10 minutes hands-on; the rest is baking.

### Tuna salad on whole-wheat crackers: 290 kcal · 32 g protein per serving · 5 min
| Ingredient | g | kcal | P g | FDC id |
|---|---|---|---|---|
| 1 can (5 oz) light tuna in water, drained | 113 | 131 | 28.8 | 171986 |
| 1 tbsp light mayonnaise | 15 | 36 | 0.1 | 173594 |
| 1/2 stalk celery, finely diced | 20 | 3 | 0.1 | 169988 |
| 1 tsp lemon juice | 5 | 1 | 0.0 | 167747 |
| 8 whole-wheat crackers | 28 | 116 | 3.2 | 167933 |
| **Total** | | **287.16** | **32.21** | |

### Warm cottage cheese queso with tortilla chips: 340 kcal · 24 g protein per serving · 5 min
| Ingredient | g | kcal | P g | FDC id |
|---|---|---|---|---|
| 3/4 cup 2% cottage cheese | 170 | 138 | 17.8 | 172182 |
| 1/2 oz cheddar, shredded | 14 | 56 | 3.2 | 173414 |
| 2 tbsp salsa | 32 | 9 | 0.5 | 174524 |
| 1/4 tsp ground cumin | 0.5 | 2 | 0.1 | 170923 |
| 1 oz tortilla chips (about 10) | 28 | 132 | 2.0 | 167558 |
| **Total** | | **337.44** | **23.53** | |

### Turkey and pepper jack pinwheels: 300 kcal · 21 g protein per serving · 5 min
| Ingredient | g | kcal | P g | FDC id |
|---|---|---|---|---|
| 1 8" flour tortilla | 49 | 150 | 4.0 | 175037 |
| 3 oz deli turkey breast | 85 | 90 | 12.6 | 172941 |
| 1/2 oz pepper jack, shredded | 14 | 52 | 3.4 | 170844 |
| 1 handful baby spinach | 15 | 3 | 0.4 | 168462 |
| 1 tsp yellow mustard | 5 | 3 | 0.2 | 172234 |
| **Total** | | **298.71** | **20.65** | |

Pepper jack is counted as Monterey Jack.

### Spicy tuna rice cakes: 250 kcal · 31 g protein per serving · 5 min
| Ingredient | g | kcal | P g | FDC id |
|---|---|---|---|---|
| 1 can (5 oz) light tuna in water, drained | 113 | 131 | 28.8 | 171986 |
| 1 tbsp light mayonnaise | 15 | 36 | 0.1 | 173594 |
| 1 tsp sriracha | 5 | 5 | 0.1 | 171186 |
| 2 plain rice cakes | 18 | 71 | 1.3 | 168107 |
| 1/4 cucumber, thinly sliced | 40 | 6 | 0.3 | 168409 |
| **Total** | | **247.99** | **30.52** | |

### Teriyaki turkey meatballs with rice and broccoli: 540 kcal · 42 g protein per serving · 30 min · 4 servings
| Ingredient | g | kcal | P g | FDC id |
|---|---|---|---|---|
| 1.5 lb 93% lean ground turkey, raw weight | 680 | 1020 | 127.4 | 172850 |
| 1 large egg | 50 | 72 | 6.3 | 171287 |
| 1/3 cup quick or rolled oats | 27 | 102 | 3.6 | 173904 |
| 1 tbsp fresh ginger, grated | 6 | 5 | 0.1 | 169231 |
| 3 cloves garlic, minced | 9 | 13 | 0.6 | 169230 |
| 1/4 cup soy sauce | 64 | 34 | 5.2 | 174277 |
| 2 tbsp honey | 42 | 128 | 0.1 | 169640 |
| 1 tbsp cornstarch | 8 | 30 | 0.0 | 169698 |
| 3 cups cooked white rice | 474 | 616 | 12.8 | 168878 |
| 1 lb broccoli florets | 454 | 154 | 12.8 | 170379 |
| **Total (whole recipe)** | | **2174.68** | **168.79** | |

### Greek turkey meatball orzo bowls: 570 kcal · 49 g protein per serving · 30 min · 4 servings
| Ingredient | g | kcal | P g | FDC id |
|---|---|---|---|---|
| 1.5 lb 93% lean ground turkey, raw weight | 680 | 1020 | 127.4 | 172850 |
| 8 oz dry orzo | 227 | 842 | 29.6 | 169736 |
| 1 cup plain nonfat Greek yogurt (for the sauce) | 280 | 165 | 28.5 | 170894 |
| 1 cucumber, diced | 300 | 45 | 1.9 | 168409 |
| 1 cup cherry tomatoes, halved | 150 | 27 | 1.3 | 170457 |
| 2 oz feta, crumbled | 57 | 151 | 8.1 | 173420 |
| 2 tbsp lemon juice | 30 | 7 | 0.1 | 167747 |
| 1 tsp dried oregano + 1 tsp garlic powder | 3 | 10 | 0.5 | 171325 |
| **Total (whole recipe)** | | **2266.95** | **197.47** | |

The spice line is counted at garlic-powder values.

### Steak and potato meal-prep boxes: 540 kcal · 40 g protein per serving · 40 min · 4 servings
| Ingredient | g | kcal | P g | FDC id |
|---|---|---|---|---|
| 1.5 lb top sirloin steak, raw weight | 680 | 1367 | 138.0 | 168726 |
| 1.5 lb baby or russet potatoes, cut small | 680 | 537 | 14.6 | 170027 |
| 12 oz green beans | 340 | 105 | 6.2 | 169961 |
| 1 tbsp olive oil | 13.5 | 119 | 0.0 | 171413 |
| 2 tbsp Worcestershire sauce | 34 | 26 | 0.0 | 171610 |
| 1 tsp garlic powder + 1 tsp smoked paprika | 5 | 17 | 0.8 | 171325 |
| **Total (whole recipe)** | | **2171.47** | **159.64** | |

The spice line is counted at garlic-powder values.

### Italian turkey pasta salad: 500 kcal · 32 g protein per serving · 20 min · 5 servings
| Ingredient | g | kcal | P g | FDC id |
|---|---|---|---|---|
| 10 oz dry rotini | 284 | 1054 | 37.0 | 169736 |
| 1 lb deli turkey breast, diced | 454 | 481 | 67.2 | 172941 |
| 6 oz part-skim mozzarella, cubed | 170 | 432 | 41.2 | 170847 |
| 2 bell peppers, diced | 240 | 62 | 2.4 | 170108 |
| 1 cucumber, diced | 300 | 45 | 1.9 | 168409 |
| 1/2 cup Italian dressing | 120 | 288 | 0.5 | 171019 |
| 1 oz grated parmesan | 28 | 118 | 8.0 | 171247 |
| **Total (whole recipe)** | | **2479.68** | **158.29** | |

### Taco beef stuffed sweet potatoes: 630 kcal · 51 g protein per serving · 25 min · 4 servings
| Ingredient | g | kcal | P g | FDC id |
|---|---|---|---|---|
| 1.5 lb 93% lean ground beef, raw weight | 680 | 1034 | 141.8 | 173110 |
| 4 medium sweet potatoes | 800 | 688 | 12.6 | 168482 |
| 1 can (15 oz) black beans, drained and rinsed | 258 | 341 | 22.9 | 173735 |
| 1 cup salsa | 260 | 75 | 4.0 | 174524 |
| 3 oz cheddar, shredded | 85 | 343 | 19.4 | 173414 |
| 1 tbsp chili powder | 8 | 23 | 1.1 | 171319 |
| 1 tsp ground cumin | 2 | 8 | 0.4 | 170923 |
| **Total (whole recipe)** | | **2510.17** | **202.02** | |

## Batch 10: breakfasts, snacks and dinners (recipes 139–150)

Same method as batch 1: USDA FoodData Central SR Legacy per ingredient on raw weights; kcal to the nearest 10, protein to the nearest 1 g.

### Turkey breakfast burrito bowl: 540 kcal · 41 g protein per serving · 15 min
| Ingredient | g | kcal | P g | FDC id |
|---|---|---|---|---|
| 4 oz 93% lean ground turkey, raw weight | 113 | 170 | 21.2 | 172850 |
| 2 large eggs | 100 | 143 | 12.6 | 171287 |
| 5 oz russet potato, diced small | 140 | 111 | 3.0 | 170027 |
| 1/2 oz cheddar, shredded | 14 | 56 | 3.2 | 173414 |
| 1/4 cup salsa | 65 | 19 | 1.0 | 174524 |
| 1/2 tsp chili powder + 1/2 tsp garlic powder | 2 | 6 | 0.3 | 171319 |
| 1 tsp oil | 4.5 | 40 | 0.0 | 172336 |
| **Total** | | **543.79** | **41.18** | |

The spice line is counted at chili-powder values.

### Steak and egg English muffin sandwich: 450 kcal · 34 g protein per serving · 10 min
| Ingredient | g | kcal | P g | FDC id |
|---|---|---|---|---|
| 3 oz top sirloin steak, raw weight, sliced thin | 85 | 171 | 17.3 | 168726 |
| 1 large egg | 50 | 72 | 6.3 | 171287 |
| 1 whole-wheat English muffin | 66 | 134 | 5.8 | 172762 |
| 1 slice cheddar (2/3 oz) | 19 | 77 | 4.3 | 173414 |
| **Total** | | **452.90** | **33.69** | |

### Chocolate protein milk: 340 kcal · 38 g protein per serving · 2 min
| Ingredient | g | kcal | P g | FDC id |
|---|---|---|---|---|
| 1.5 cups 2% milk | 366 | 187 | 12.7 | 170870 |
| 1 scoop vanilla whey protein | 31 | 120 | 24.0 | label value (check yours) |
| 1 tbsp unsweetened cocoa powder | 5.4 | 12 | 1.1 | 169593 |
| 1 tsp maple syrup | 7 | 18 | 0.0 | 169661 |
| **Total** | | **337.17** | **37.80** | |

### Roast beef pickle roll-ups: 260 kcal · 28 g protein per serving · 4 min
| Ingredient | g | kcal | P g | FDC id |
|---|---|---|---|---|
| 4 oz deli roast beef | 113 | 130 | 21.0 | 174570 |
| 2 dill pickle spears | 70 | 8 | 0.3 | 168558 |
| 1 oz cheddar, cut in sticks | 28 | 113 | 6.4 | 173414 |
| 2 tsp spicy brown or yellow mustard | 10 | 6 | 0.4 | 172234 |
| **Total** | | **257.19** | **28.17** | |

### Peanut butter protein dip with apple slices: 360 kcal · 30 g protein per serving · 5 min
| Ingredient | g | kcal | P g | FDC id |
|---|---|---|---|---|
| 1/2 cup plain nonfat Greek yogurt | 140 | 83 | 14.3 | 170894 |
| 1/2 scoop vanilla whey protein | 15.5 | 60 | 12.0 | label value (check yours) |
| 1 tbsp peanut butter | 16 | 96 | 3.6 | 172470 |
| 1 tsp maple syrup | 7 | 18 | 0.0 | 169661 |
| 1 apple, sliced | 180 | 103 | 0.5 | 168202 |
| **Total** | | **359.08** | **30.33** | |

### Cottage cheese stuffed mini peppers: 210 kcal · 25 g protein per serving · 5 min
| Ingredient | g | kcal | P g | FDC id |
|---|---|---|---|---|
| 1 cup 2% cottage cheese | 226 | 183 | 23.6 | 172182 |
| 6 mini sweet peppers, halved and seeded | 120 | 31 | 1.2 | 170108 |
| **Total** | | **214.26** | **24.80** | |

Mini sweet peppers are counted as red bell pepper; a pinch of seasoning (under 1 g) is left out.

### Turkey taco pasta skillet: 580 kcal · 41 g protein per serving · 25 min · 4 servings
| Ingredient | g | kcal | P g | FDC id |
|---|---|---|---|---|
| 1 lb 93% lean ground turkey, raw weight | 454 | 681 | 85.0 | 172850 |
| 8 oz dry short pasta | 227 | 842 | 29.6 | 169736 |
| 1 cup salsa | 260 | 75 | 4.0 | 174524 |
| 1 can (15 oz) black beans, drained and rinsed | 258 | 341 | 22.9 | 173735 |
| 1 tbsp chili powder | 8 | 23 | 1.1 | 171319 |
| 1 tsp ground cumin | 2 | 8 | 0.4 | 170923 |
| 3 oz cheddar, shredded | 85 | 343 | 19.4 | 173414 |
| **Total (whole recipe)** | | **2311.74** | **162.32** | |

### Turkey meatballs in creamy gravy with egg noodles: 470 kcal · 40 g protein per serving · 30 min · 4 servings
| Ingredient | g | kcal | P g | FDC id |
|---|---|---|---|---|
| 1.25 lb 93% lean ground turkey, raw weight | 567 | 850 | 106.2 | 172850 |
| 1 large egg | 50 | 72 | 6.3 | 171287 |
| 1/3 cup quick or rolled oats | 27 | 102 | 3.6 | 173904 |
| 1/2 tsp ground allspice + 1/2 tsp onion powder | 2 | 7 | 0.2 | 171327 |
| 6 oz dry egg noodles | 170 | 653 | 24.1 | 169731 |
| 1.5 cups low-sodium beef broth | 360 | 22 | 4.3 | 171179 |
| 1 tbsp cornstarch | 8 | 30 | 0.0 | 169698 |
| 1 tbsp Worcestershire sauce | 17 | 13 | 0.0 | 171610 |
| 1/2 cup plain nonfat Greek yogurt | 140 | 83 | 14.3 | 170894 |
| 1 tsp oil | 4.5 | 40 | 0.0 | 172336 |
| **Total (whole recipe)** | | **1871.50** | **158.92** | |

The spice line is counted at onion-powder values.

### Beef and broccoli noodles: 520 kcal · 34 g protein per serving · 20 min · 4 servings
| Ingredient | g | kcal | P g | FDC id |
|---|---|---|---|---|
| 1 lb top sirloin steak, raw weight, sliced thin | 454 | 913 | 92.2 | 168726 |
| 8 oz dry spaghetti | 227 | 842 | 29.6 | 169736 |
| 12 oz broccoli florets | 340 | 116 | 9.6 | 170379 |
| 1/4 cup soy sauce | 64 | 34 | 5.2 | 174277 |
| 1 tbsp honey | 21 | 64 | 0.1 | 169640 |
| 1 tbsp fresh ginger, grated | 6 | 5 | 0.1 | 169231 |
| 3 cloves garlic, minced | 9 | 13 | 0.6 | 169230 |
| 1 tbsp cornstarch | 8 | 30 | 0.0 | 169698 |
| 2 tsp oil | 9 | 80 | 0.0 | 172336 |
| **Total (whole recipe)** | | **2096.32** | **137.33** | |

### Beef burrito skillet with rice: 530 kcal · 39 g protein per serving · 30 min · 4 servings
| Ingredient | g | kcal | P g | FDC id |
|---|---|---|---|---|
| 1 lb 93% lean ground beef, raw weight | 454 | 690 | 94.7 | 173110 |
| 3/4 cup dry long-grain white rice | 139 | 507 | 9.9 | 169756 |
| 1 can (15 oz) black beans, drained and rinsed | 258 | 341 | 22.9 | 173735 |
| 1 cup corn kernels | 145 | 125 | 4.7 | 169998 |
| 1 cup salsa | 260 | 75 | 4.0 | 174524 |
| 1 tbsp chili powder | 8 | 23 | 1.1 | 171319 |
| 3 oz cheddar, shredded | 85 | 343 | 19.4 | 173414 |
| **Total (whole recipe)** | | **2103.20** | **156.64** | |

Dry rice uses the raw long-grain entry (169756).

### Tuna, egg and potato salad plate: 540 kcal · 48 g protein per serving · 20 min
| Ingredient | g | kcal | P g | FDC id |
|---|---|---|---|---|
| 1 can (5 oz) light tuna in water, drained | 113 | 131 | 28.8 | 171986 |
| 2 large eggs, hard-boiled | 100 | 143 | 12.6 | 171287 |
| 6 oz baby potatoes, halved | 170 | 134 | 3.6 | 170027 |
| 4 oz green beans | 113 | 35 | 2.1 | 169961 |
| 1/2 cup cherry tomatoes, halved | 75 | 14 | 0.7 | 170457 |
| 2 tsp olive oil | 9 | 80 | 0.0 | 171413 |
| 1 tsp Dijon or yellow mustard | 5 | 3 | 0.2 | 172234 |
| 1 tbsp lemon juice | 15 | 3 | 0.1 | 167747 |
| **Total** | | **542.77** | **47.99** | |

Eggs counted raw (171287); boiling does not change them.

### BBQ beef sliders with crunchy slaw: 540 kcal · 42 g protein per serving · 20 min · 3 servings
| Ingredient | g | kcal | P g | FDC id |
|---|---|---|---|---|
| 1 lb 93% lean ground beef, raw weight | 454 | 690 | 94.7 | 173110 |
| 1/4 cup barbecue sauce | 68 | 117 | 0.6 | 174523 |
| 6 slider or small hamburger buns | 210 | 586 | 20.5 | 172796 |
| 3 cups shredded cabbage | 210 | 52 | 2.7 | 169975 |
| 2 tbsp light mayonnaise | 30 | 71 | 0.1 | 173594 |
| 1 oz cheddar, sliced | 28 | 113 | 6.4 | 173414 |
| **Total (whole recipe)** | | **1629.68** | **124.94** | |

Vinegar (about 3 kcal) counts as zero.

## Batch 11: breakfasts, snacks and dinners (recipes 151–165)

Same method as batch 1: USDA FoodData Central SR Legacy per ingredient on raw weights; kcal to the nearest 10, protein to the nearest 1 g.

### Pumpkin spice protein muffins: 260 kcal · 21 g protein per serving · 35 min · 6 servings
| Ingredient | g | kcal | P g | FDC id |
|---|---|---|---|---|
| 2 cups rolled oats, blended to flour | 160 | 606 | 21.0 | 173904 |
| 3 scoops vanilla whey protein | 93 | 360 | 72.0 | label value (check yours) |
| 1 can (15 oz) pumpkin puree (not pie filling) | 425 | 144 | 4.7 | 168450 |
| 2 large eggs | 100 | 143 | 12.6 | 171287 |
| 1/2 cup plain nonfat Greek yogurt | 140 | 83 | 14.3 | 170894 |
| 1/4 cup maple syrup | 80 | 208 | 0.0 | 169661 |
| 2 tsp pumpkin pie spice | 4 | 14 | 0.2 | 171332 |
| 2 tsp baking powder | 8 | 4 | 0.0 | 172804 |
| **Total (whole recipe)** | | **1562.26** | **124.81** | |

### Egg migas with salsa and cheddar: 560 kcal · 42 g protein per serving · 10 min
| Ingredient | g | kcal | P g | FDC id |
|---|---|---|---|---|
| 3 large eggs | 150 | 214 | 18.8 | 171287 |
| 1/2 cup liquid egg whites | 122 | 63 | 13.3 | 172183 |
| 2 corn tortillas, cut into strips | 52 | 113 | 3.0 | 175036 |
| 1 oz cheddar, shredded | 28 | 113 | 6.4 | 173414 |
| 1/4 cup salsa | 65 | 19 | 1.0 | 174524 |
| 1 tsp oil | 4.5 | 40 | 0.0 | 172336 |
| **Total** | | **562.77** | **42.49** | |

### Turkey, pepper and cheddar egg bites: 350 kcal · 35 g protein per serving · 35 min · 4 servings
| Ingredient | g | kcal | P g | FDC id |
|---|---|---|---|---|
| 8 large eggs | 400 | 572 | 50.2 | 171287 |
| 1 cup liquid egg whites | 243 | 126 | 26.5 | 172183 |
| 8 oz 93% lean ground turkey, raw weight | 227 | 340 | 42.5 | 172850 |
| 1 red bell pepper, diced | 120 | 31 | 1.2 | 170108 |
| 3 oz cheddar, shredded | 85 | 343 | 19.4 | 173414 |
| 1/2 tsp smoked paprika + 1/2 tsp onion powder | 2 | 6 | 0.3 | 171329 |
| **Total (whole recipe)** | | **1418.25** | **140.15** | |

The spice line is counted at smoked-paprika values.

### Maple turkey waffle breakfast sandwich: 480 kcal · 30 g protein per serving · 8 min
| Ingredient | g | kcal | P g | FDC id |
|---|---|---|---|---|
| 2 frozen whole-wheat waffles | 70 | 180 | 5.0 | 174085 |
| 2 large eggs | 100 | 143 | 12.6 | 171287 |
| 2 oz deli turkey breast | 56 | 59 | 8.3 | 172941 |
| 1 slice cheddar (2/3 oz) | 19 | 77 | 4.3 | 173414 |
| 1 tsp maple syrup | 7 | 18 | 0.0 | 169661 |
| **Total** | | **477.03** | **30.20** | |

### Cottage cheese toast with cinnamon apples: 370 kcal · 26 g protein per serving · 6 min
| Ingredient | g | kcal | P g | FDC id |
|---|---|---|---|---|
| 2 slices whole-wheat bread | 64 | 161 | 8.0 | 172688 |
| 3/4 cup 2% cottage cheese | 170 | 138 | 17.8 | 172182 |
| 1/2 apple, diced | 90 | 51 | 0.3 | 168202 |
| 1 tsp honey | 7 | 21 | 0.0 | 169640 |
| 1/4 tsp cinnamon | 0.6 | 1 | 0.0 | 171320 |
| **Total** | | **373.04** | **26.03** | |

### Buffalo chicken dip with celery and carrots: 250 kcal · 31 g protein per serving · 35 min · 4 servings
| Ingredient | g | kcal | P g | FDC id |
|---|---|---|---|---|
| 12 oz boneless, skinless chicken breast, raw weight | 340 | 408 | 76.5 | 171077 |
| 1 cup plain nonfat Greek yogurt | 280 | 165 | 28.5 | 170894 |
| 1/3 cup hot pepper sauce | 80 | 9 | 0.4 | 174527 |
| 2 tbsp light ranch dressing | 30 | 59 | 0.4 | 173593 |
| 2 oz cheddar, shredded | 57 | 230 | 13.0 | 173414 |
| 1/2 tsp garlic powder | 1.5 | 5 | 0.2 | 171325 |
| 4 celery stalks, cut into sticks | 160 | 22 | 1.1 | 169988 |
| 4 carrots, cut into sticks | 240 | 98 | 2.2 | 170393 |
| **Total (whole recipe)** | | **996.27** | **122.44** | |

### Turkey caprese skewers: 290 kcal · 26 g protein per serving · 8 min
| Ingredient | g | kcal | P g | FDC id |
|---|---|---|---|---|
| 3 oz deli turkey breast | 85 | 90 | 12.6 | 172941 |
| 2 oz fresh mozzarella, cubed | 57 | 170 | 12.6 | 170845 |
| 8 cherry tomatoes | 136 | 24 | 1.2 | 170457 |
| 2 tsp balsamic vinegar | 10 | 9 | 0.0 | 172241 |
| **Total** | | **293.81** | **26.47** | |

A few basil leaves (under 1 g) are left out.

### Cottage cheese pizza bowl: 320 kcal · 33 g protein per serving · 5 min
| Ingredient | g | kcal | P g | FDC id |
|---|---|---|---|---|
| 1 cup 2% cottage cheese | 226 | 183 | 23.6 | 172182 |
| 1/4 cup marinara | 62 | 31 | 0.9 | 171192 |
| 1 oz part-skim mozzarella, shredded | 28 | 71 | 6.8 | 170847 |
| 1/2 tsp dried oregano | 0.5 | 1 | 0.0 | 171328 |
| 1 red bell pepper, cut into strips | 120 | 31 | 1.2 | 170108 |
| **Total** | | **317.70** | **32.50** | |

### Honey mustard turkey and pretzel snack box: 340 kcal · 22 g protein per serving · 4 min
| Ingredient | g | kcal | P g | FDC id |
|---|---|---|---|---|
| 3 oz deli turkey breast | 85 | 90 | 12.6 | 172941 |
| 1 oz cheddar, cubed | 28 | 113 | 6.4 | 173414 |
| 1 oz hard pretzels | 28 | 108 | 2.8 | 167555 |
| 2 tsp spicy brown or yellow mustard | 10 | 6 | 0.4 | 172234 |
| 1 tsp honey | 7 | 21 | 0.0 | 169640 |
| **Total** | | **337.74** | **22.20** | |

### Peanut turkey noodles with crunchy vegetables: 500 kcal · 33 g protein per serving · 20 min · 4 servings
| Ingredient | g | kcal | P g | FDC id |
|---|---|---|---|---|
| 1 lb 93% lean ground turkey, raw weight | 454 | 681 | 85.0 | 172850 |
| 8 oz dry spaghetti | 227 | 842 | 29.6 | 169736 |
| 3 tbsp peanut butter | 48 | 287 | 10.7 | 172470 |
| 3 tbsp soy sauce | 48 | 25 | 3.9 | 174277 |
| 1 tbsp honey | 21 | 64 | 0.1 | 169640 |
| 2 tbsp lime juice | 30 | 8 | 0.1 | 168156 |
| 2 cloves garlic, minced | 6 | 9 | 0.4 | 169230 |
| 2 cups shredded cabbage | 140 | 35 | 1.8 | 169975 |
| 1 carrot, shredded | 60 | 25 | 0.6 | 170393 |
| 1 tsp sriracha (optional) | 5 | 5 | 0.1 | 171186 |
| **Total (whole recipe)** | | **1980.18** | **132.22** | |

### Beef kofta with couscous and cucumber salad: 400 kcal · 34 g protein per serving · 25 min · 4 servings
| Ingredient | g | kcal | P g | FDC id |
|---|---|---|---|---|
| 1 lb 93% lean ground beef, raw weight | 454 | 690 | 94.7 | 173110 |
| 1 tsp ground cumin + 1 tsp ground coriander | 4 | 15 | 0.7 | 170923 |
| 1/2 tsp onion powder | 1.5 | 5 | 0.2 | 171327 |
| 2 tbsp fresh parsley, finely chopped | 8 | 3 | 0.2 | 170416 |
| 1 cup dry couscous | 173 | 650 | 22.1 | 169699 |
| 1 cucumber, diced | 200 | 30 | 1.3 | 168409 |
| 1 cup cherry tomatoes, halved | 150 | 27 | 1.3 | 170457 |
| 1/2 cup plain nonfat Greek yogurt | 140 | 83 | 14.3 | 170894 |
| 1 clove garlic, grated | 3 | 4 | 0.2 | 169230 |
| 2 tsp olive oil | 9 | 80 | 0.0 | 171413 |
| 1 tbsp lemon juice | 15 | 3 | 0.1 | 167747 |
| **Total (whole recipe)** | | **1590.48** | **134.97** | |

The spice line is counted at cumin values.

### Turkey lasagna soup: 430 kcal · 34 g protein per serving · 30 min · 5 servings
| Ingredient | g | kcal | P g | FDC id |
|---|---|---|---|---|
| 1 lb 93% lean ground turkey, raw weight | 454 | 681 | 85.0 | 172850 |
| 2 cups marinara | 500 | 250 | 7.0 | 171192 |
| 4 cups low-sodium beef broth | 960 | 58 | 11.5 | 171179 |
| 6 oz dry lasagna noodles, broken | 170 | 631 | 22.2 | 169736 |
| 3 cups baby spinach | 90 | 21 | 2.6 | 168462 |
| 1 cup part-skim ricotta | 246 | 339 | 28.0 | 171248 |
| 2 oz part-skim mozzarella, shredded | 57 | 145 | 13.8 | 170847 |
| 1 tsp dried oregano | 1 | 3 | 0.1 | 171328 |
| 2 cloves garlic, minced | 6 | 9 | 0.4 | 169230 |
| **Total (whole recipe)** | | **2135.85** | **170.57** | |

Lasagna noodles are counted as dry pasta (169736).

### Beef picadillo with rice: 410 kcal · 29 g protein per serving · 30 min · 4 servings
| Ingredient | g | kcal | P g | FDC id |
|---|---|---|---|---|
| 1 lb 93% lean ground beef, raw weight | 454 | 690 | 94.7 | 173110 |
| 1 can (8 oz) tomato sauce | 227 | 54 | 2.7 | 170054 |
| 1 russet potato, diced small | 200 | 158 | 4.3 | 170027 |
| 1/4 cup sliced green olives | 35 | 51 | 0.4 | 169096 |
| 1 tsp ground cumin + 1 tsp dried oregano | 3 | 11 | 0.5 | 170923 |
| 2 cloves garlic, minced | 6 | 9 | 0.4 | 169230 |
| 1 cup dry long-grain white rice | 185 | 675 | 13.2 | 169756 |
| **Total (whole recipe)** | | **1648.75** | **116.13** | |

The spice line is counted at cumin values.

### Sheet-pan beef nachos: 600 kcal · 40 g protein per serving · 20 min · 4 servings
| Ingredient | g | kcal | P g | FDC id |
|---|---|---|---|---|
| 1 lb 93% lean ground beef, raw weight | 454 | 690 | 94.7 | 173110 |
| 6 oz tortilla chips | 170 | 802 | 12.1 | 167558 |
| 1 can (15 oz) black beans, drained and rinsed | 258 | 341 | 22.9 | 173735 |
| 4 oz cheddar, shredded | 113 | 455 | 25.8 | 173414 |
| 1 tbsp chili powder | 8 | 23 | 1.1 | 171319 |
| 1 tsp ground cumin | 2 | 8 | 0.4 | 170923 |
| 1 cup salsa | 260 | 75 | 4.0 | 174524 |
| **Total (whole recipe)** | | **2393.89** | **160.82** | |

### Greek turkey burgers with cucumber salad: 380 kcal · 34 g protein per serving · 20 min · 4 servings
| Ingredient | g | kcal | P g | FDC id |
|---|---|---|---|---|
| 1 lb 93% lean ground turkey, raw weight | 454 | 681 | 85.0 | 172850 |
| 3 oz feta, crumbled | 85 | 225 | 12.1 | 173420 |
| 1 tsp dried oregano | 1 | 3 | 0.1 | 171328 |
| 1 tsp garlic powder | 3 | 10 | 0.5 | 171325 |
| 4 whole-wheat hamburger buns | 172 | 463 | 21.3 | 174090 |
| 1/2 cup plain nonfat Greek yogurt | 140 | 83 | 14.3 | 170894 |
| 1 cucumber | 200 | 30 | 1.3 | 168409 |
| 1 cup cherry tomatoes, halved | 150 | 27 | 1.3 | 170457 |
| 1 tbsp lemon juice | 15 | 3 | 0.1 | 167747 |
| **Total (whole recipe)** | | **1524.41** | **135.93** | |

## Batch 12: dinners, lunches, a breakfast and snacks (recipes 166–175)

Same method as batch 1: USDA FoodData Central SR Legacy per ingredient on raw weights; kcal to the nearest 10, protein to the nearest 1 g.

### Beef keema with peas and rice: 430 kcal · 32 g protein per serving · 30 min · 4 servings
| Ingredient | g | kcal | P g | FDC id |
|---|---|---|---|---|
| 1 lb 93% lean ground beef, raw weight | 454 | 690 | 94.7 | 173110 |
| 1 can (14 oz) crushed tomatoes | 400 | 128 | 6.6 | 170501 |
| 1.5 cups frozen peas | 200 | 156 | 10.3 | 170017 |
| 1 tbsp curry powder | 6 | 20 | 0.9 | 170924 |
| 1/2 tsp ground turmeric + 1/2 tsp onion powder | 2 | 6 | 0.2 | 172231 |
| 1 tbsp fresh ginger, grated | 6 | 5 | 0.1 | 169231 |
| 3 cloves garlic, minced | 9 | 13 | 0.6 | 169230 |
| 1 cup dry long-grain white rice | 185 | 675 | 13.2 | 169756 |
| 1 tsp oil | 4.5 | 40 | 0.0 | 172336 |
| **Total (whole recipe)** | | **1733.06** | **126.44** | |

The turmeric line is counted at turmeric values.

### Turkey tikka masala with rice: 460 kcal · 36 g protein per serving · 30 min · 4 servings
| Ingredient | g | kcal | P g | FDC id |
|---|---|---|---|---|
| 1.25 lb 93% lean ground turkey, raw weight | 567 | 850 | 106.2 | 172850 |
| 1 can (14 oz) crushed tomatoes | 400 | 128 | 6.6 | 170501 |
| 1/2 cup plain nonfat Greek yogurt | 140 | 83 | 14.3 | 170894 |
| 1 tbsp curry powder | 6 | 20 | 0.9 | 170924 |
| 1 tsp ground cumin + 1 tsp smoked paprika | 4 | 15 | 0.7 | 170923 |
| 1 tbsp fresh ginger, grated | 6 | 5 | 0.1 | 169231 |
| 3 cloves garlic, minced | 9 | 13 | 0.6 | 169230 |
| 1 cup dry long-grain white rice | 185 | 675 | 13.2 | 169756 |
| 1 tsp oil | 4.5 | 40 | 0.0 | 172336 |
| **Total (whole recipe)** | | **1828.84** | **142.47** | |

The cumin line is counted at cumin values.

### Masala omelet with toast: 440 kcal · 34 g protein per serving · 10 min
| Ingredient | g | kcal | P g | FDC id |
|---|---|---|---|---|
| 3 large eggs | 150 | 214 | 18.8 | 171287 |
| 1/4 cup liquid egg whites | 61 | 32 | 6.6 | 172183 |
| 1/2 tomato, diced | 60 | 11 | 0.5 | 170457 |
| 1/4 green bell pepper, diced | 30 | 6 | 0.3 | 170427 |
| 1/2 tsp curry powder | 1 | 3 | 0.1 | 170924 |
| 1/2 oz cheddar, shredded | 14 | 56 | 3.2 | 173414 |
| 1 slice whole-wheat bread | 32 | 81 | 4.0 | 172688 |
| 1 tsp oil | 4.5 | 40 | 0.0 | 172336 |
| **Total** | | **443.11** | **33.60** | |

The tomato is counted as cherry tomato (170457).

### Protein chai latte: 270 kcal · 33 g protein per serving · 8 min
| Ingredient | g | kcal | P g | FDC id |
|---|---|---|---|---|
| 1 cup strong brewed black tea | 240 | 2 | 0.0 | 173227 |
| 1 cup 2% milk | 244 | 124 | 8.5 | 170870 |
| 1 scoop vanilla whey protein | 31 | 120 | 24.0 | label value (check yours) |
| 1/4 tsp cinnamon + 1/4 tsp ground ginger + 1/4 tsp cardamom | 1.5 | 4 | 0.1 | 171320 |
| 1 tsp honey | 7 | 21 | 0.0 | 169640 |
| **Total** | | **271.83** | **32.57** | |

The spice line is counted at cinnamon values.

### Korean-style beef bulgogi bowls: 560 kcal · 35 g protein per serving · 25 min · 4 servings
| Ingredient | g | kcal | P g | FDC id |
|---|---|---|---|---|
| 1 lb top sirloin steak, raw weight, sliced thin | 454 | 913 | 92.2 | 168726 |
| 1/4 cup soy sauce | 64 | 34 | 5.2 | 174277 |
| 2 tbsp brown sugar | 25 | 95 | 0.0 | 168833 |
| 1 tbsp sesame oil | 13.6 | 120 | 0.0 | 171016 |
| 4 cloves garlic, grated | 12 | 18 | 0.8 | 169230 |
| 1 tbsp fresh ginger, grated | 6 | 5 | 0.1 | 169231 |
| 1 cup dry long-grain white rice | 185 | 675 | 13.2 | 169756 |
| 1 cucumber, thinly sliced | 200 | 30 | 1.3 | 168409 |
| 4 large eggs | 200 | 286 | 25.1 | 171287 |
| 1 tbsp sesame seeds | 9 | 52 | 1.6 | 170150 |
| **Total (whole recipe)** | | **2227.18** | **139.48** | |

### Crispy sesame tofu and edamame rice bowls: 600 kcal · 46 g protein per serving · 30 min · 4 servings
| Ingredient | g | kcal | P g | FDC id |
|---|---|---|---|---|
| 2 blocks (14 oz each) extra-firm tofu, pressed and cubed | 794 | 1143 | 137.1 | 172475 |
| 2 cups frozen shelled edamame | 236 | 257 | 26.5 | 168410 |
| 2 tbsp cornstarch | 16 | 61 | 0.0 | 169698 |
| 1/4 cup soy sauce | 64 | 34 | 5.2 | 174277 |
| 2 tbsp honey | 42 | 128 | 0.1 | 169640 |
| 1 tbsp fresh ginger, grated | 6 | 5 | 0.1 | 169231 |
| 3 cloves garlic, minced | 9 | 13 | 0.6 | 169230 |
| 1 tbsp oil | 13.6 | 120 | 0.0 | 172336 |
| 1 tsp sesame oil | 4.5 | 40 | 0.0 | 171016 |
| 3/4 cup dry long-grain white rice | 139 | 507 | 9.9 | 169756 |
| 1 cucumber, diced | 200 | 30 | 1.3 | 168409 |
| 1 tbsp sesame seeds | 9 | 52 | 1.6 | 170150 |
| **Total (whole recipe)** | | **2390.29** | **182.47** | |

Extra-firm tofu is counted as firm tofu with calcium sulfate (172475).

### Turkey shawarma pitas with hummus: 430 kcal · 31 g protein per serving · 15 min · 4 servings
| Ingredient | g | kcal | P g | FDC id |
|---|---|---|---|---|
| 1 lb 93% lean ground turkey, raw weight | 454 | 681 | 85.0 | 172850 |
| 1 tsp ground cumin + 1 tsp smoked paprika + 1 tsp turmeric | 4.5 | 17 | 0.8 | 170923 |
| 1/2 tsp garlic powder | 1.5 | 5 | 0.2 | 171325 |
| 1/2 cup hummus | 120 | 284 | 9.3 | 174289 |
| 4 whole-wheat pitas | 256 | 671 | 25.1 | 174916 |
| 1 cucumber, sliced | 200 | 30 | 1.3 | 168409 |
| 1 cup cherry tomatoes, halved | 150 | 27 | 1.3 | 170457 |
| 1 tbsp lemon juice | 15 | 3 | 0.1 | 167747 |
| **Total (whole recipe)** | | **1718.26** | **123.18** | |

The spice line is counted at cumin values.

### Lentil, tuna and feta salad: 350 kcal · 35 g protein per serving · 10 min · 3 servings
| Ingredient | g | kcal | P g | FDC id |
|---|---|---|---|---|
| 2 cups cooked lentils (canned or vacuum-packed, drained) | 396 | 459 | 35.7 | 172421 |
| 2 cans (5 oz each) light tuna in water, drained | 226 | 262 | 57.7 | 171986 |
| 1 cucumber, diced | 200 | 30 | 1.3 | 168409 |
| 1 cup cherry tomatoes, halved | 150 | 27 | 1.3 | 170457 |
| 2 oz feta, crumbled | 57 | 151 | 8.1 | 173420 |
| 1 tbsp olive oil | 13.5 | 119 | 0.0 | 171413 |
| 2 tbsp lemon juice | 30 | 7 | 0.1 | 167747 |
| 1 tsp dried oregano | 1 | 3 | 0.1 | 171328 |
| **Total (whole recipe)** | | **1058.16** | **104.29** | |

Lentils are counted cooked (172421), as they are sold ready to eat.

### Lemon salmon and chickpea salad: 520 kcal · 52 g protein per serving · 8 min
| Ingredient | g | kcal | P g | FDC id |
|---|---|---|---|---|
| 1 can (6 oz) pink salmon, drained, skinless and boneless | 170 | 231 | 41.9 | 173724 |
| 1/2 cup chickpeas, drained and rinsed | 82 | 113 | 5.8 | 173801 |
| 1/2 cucumber, diced | 100 | 15 | 0.7 | 168409 |
| 1/2 red bell pepper, diced | 60 | 16 | 0.6 | 170108 |
| 1 tbsp fresh parsley, chopped | 4 | 1 | 0.1 | 170416 |
| 1 tsp olive oil | 4.5 | 40 | 0.0 | 171413 |
| 1 tbsp lemon juice | 15 | 3 | 0.1 | 167747 |
| 6 whole-wheat crackers | 24 | 100 | 2.7 | 167933 |
| **Total** | | **519.32** | **51.76** | |

### Whipped cottage cheese hummus with pita and peppers: 360 kcal · 26 g protein per serving · 5 min
| Ingredient | g | kcal | P g | FDC id |
|---|---|---|---|---|
| 3/4 cup 2% cottage cheese | 170 | 138 | 17.8 | 172182 |
| 3 tbsp hummus | 45 | 107 | 3.5 | 174289 |
| 1 tsp lemon juice | 5 | 1 | 0.0 | 167747 |
| 1/4 tsp smoked paprika | 0.5 | 1 | 0.1 | 171329 |
| 1/2 whole-wheat pita, cut in wedges | 32 | 84 | 3.1 | 174916 |
| 1 red bell pepper, cut into strips | 120 | 31 | 1.2 | 170108 |
| **Total** | | **361.90** | **25.68** | |
