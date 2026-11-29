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

