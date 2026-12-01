# Chain restaurant nutrition and order modifiers

**The question (#364):** when a receipt photo shows a chain order like "8" turkey, no mayo, add bacon", how far can the estimator trust the chain's published nutrition, and how should each modifier move calories and protein?

**The short answer:**
- Large US chains must publish per-item nutrition, and on average their calorie figures hold up.
- About one item in five runs at least 100 kcal over its label.
- Use the chain's item value as the anchor, adjust it with modifier deltas, and treat the result as an estimate.

Checked 2026-12-01/02. US menus only. Every value below is a **summary** of the chain's own guide or page (linked) at the stated portion, not a copy of its tables. Labels:
- **vendor-doc:** read from the chain's own file.
- **vendor-page:** read from the chain's web pages or ordering site.
- **derived:** the difference between two of the chain's listed items.
- **research** and **regulation:** studies and rules.
- **inference:** our own reasoning.

No medical claims.

## 1. How reliable published nutrition is

- **Who has to publish.** The FDA's menu-labelling rule (21 CFR 101.11, in force since May 2018) covers chains with 20 or more US locations. They must:
  - post calories on menus and menu boards;
  - have written nutrition for each standard menu item available on request, including protein, carbohydrate and fat.

  Restaurant values need a "reasonable basis", such as a lab analysis or a nutrient database. Unlike packaged labels, they have no fixed percentage tolerance (**regulation**; rule text linked below, not re-read this session).
- **How accurate it is.** Urban et al. 2011 (JAMA) measured 269 items from 42 chains:
  - On average, stated calories were close to measured, about +10 kcal per portion.
  - **19% of items came in at least 100 kcal over** their stated value.
  - Lower-calorie items were the most under-stated (**research**).
- **Non-chain food is the hard case.** Urban 2016 measured popular meals at non-chain restaurants: about 1,200 kcal on average, similar to the matching chain meals (**research**). With no published value, the estimator falls back on photo estimates.
- **What each chain publishes.** The FDA rule only requires these figures on request. In practice, here is what the chains publish (**vendor**, checked 2026-12-02):

| Chain | What it publishes | Modifier detail | Notes |
|---|---|---|---|
| Jimmy John's | PDF guide, effective 2024-07-22 | **Best of the set:** add-ons and freebies at EZ / REG / XTRA for each bread size | Still the hosted file in December 2026, despite the 2024 date |
| Subway | US PDF, October 2026 | Per 6" component (cheese, sauce, veg, meat, bread) | The PDF has no text layer, so values were read at high zoom in a browser. Its metadata says Canada, but its page header says US |
| Chipotle | US paper-menu PDF (file named 3-2025) | Every component per scoop, so a bowl is a sum | Closest to a build-your-own model |
| Five Guys | US guide, September 2026 | Per topping, patty and bun, with two suppliers' values | A "hamburger" is two patties |
| Panera | US nutrition guide PDF, effective 2026-11-04 | Sandwich sauces and spreads per portion; half and whole salads, with and without chicken; dressings per cup | Linked from Panera's allergen-and-nutrition page |
| Jersey Mike's | "Master Menu Label Report" PDF (created November 2026) | Whole subs only, for each size (Mini, Regular, Giant) and bread, including Sub in a Tub | Its web calculator was down on 2026-12-02. The page links this guide instead |
| McDonald's | Product pages | Calories and protein per item. No add-on rows | Deltas come from item pairs (Hamburger vs Cheeseburger) |
| Taco Bell | A full table hosted by Nutritionix, embedded on Taco Bell's nutrition page | Per item, with macros. No add-on rows | Deltas come from item pairs ("Supreme" vs plain) |
| Burger King | Nutrition explorer | **Calories only** on item cards | Deltas come from item pairs (Whopper with or without bacon and cheese) |
| Wendy's | Ordering site menu | **Calories only** in the menu listing | Deltas come from item pairs |
| Chick-fil-A | Web pages | Entrées with macros. **Sauces have calories only** | Component rows (buns, cheese) weren't in the page text |

## 2. Modifier deltas (summary)

Each row gives the range across the chains we could read, and the portion behind each value matters. Each value is what the modifier **adds** (or, when negative, removes) compared with the standard build. Protein is given where the chain publishes it.

| Modifier | kcal | Protein | Where the range comes from |
|---|---|---|---|
| **Mayo**, regular portion | +100 to +160 | 0 g | Subway 6" 100 · Five Guys ~107 · Panera sandwich portion 130 · Jimmy John's 8" REG 160 |
| **Extra mayo** | about +120 more | 0 g | Jimmy John's 8" XTRA minus REG |
| **"Light" or "easy" mayo** | about 110 | 0 g | Jimmy John's EZ portion. No chain lists a light-mayo product now |
| **Lettuce, onion, tomato** (add or remove) | 0 to +11 each | 0 g | Jimmy John's, Subway, Chipotle, Five Guys. Treat as 0 |
| **Cheese**, one portion | +40 to +120 | +3 to +8 g | Wendy's and Burger King small burgers +40 · McDonald's slice +50 / +3 g · Five Guys slice 70 · Subway 6" 80–100 · Burger King Whopper +80 · Chipotle 1 oz 110 · Jimmy John's 8" 120 |
| **Bacon** | +40 to +90 | +5 to +7 g | Wendy's and Burger King Jr. +40 · Burger King Whopper +60 · Five Guys 2 pieces 70 · Subway 6" 2 strips 80 / 5 g · Jimmy John's 8" 90 |
| **Egg** | +80 | +6 g | McDonald's Sausage McMuffin with vs without egg |
| **Avocado / guacamole** | +25 (spread) to +230 (Chipotle 4 oz guac) | 0–2 g | Jimmy John's 8" spread 25 · Subway 6" smashed 70 · Chipotle guac 230 |
| **Creamy sauce, aioli or dressing** | +60 to +150 a portion; whole salad dressings up to ~440 | 0–2 g | Panera hummus 60, aiolis 100–110 · Subway 6" sauces 70–80 · Chick-fil-A dipping sauces 25–140 · Jimmy John's ranch cup 150 · Panera dressing cup 80–220 · Chick-fil-A ranch dressing packet 280 |
| **Sour cream** | +110 (Chipotle 2 oz) | +2 g | Chipotle |
| **"Supreme"** (sour cream and tomato on a taco) | +20 | 0–1 g | Taco Bell |
| **Queso** | +120 (2 oz) | +5 g | Chipotle |
| **Double or extra meat** | +50 to +300 | **+8 to +32 g** | Subway 6" turkey +50 / +11 g, other meats up to +110 · Taco Bell chicken or steak on a quesadilla +50–60 / +8 g · Jimmy John's 8" XTRA +60–110 · Panera chicken on a salad +70 (half) to +140 (whole) / +11–22 g · Chipotle double scoop +150–210 (chicken +180 / +32 g) · Wendy's and Burger King extra patty +250–290 · Five Guys extra patty +302 / +16 g |
| **No bun or lettuce wrap** | −230 to −240 | −7 to −9 g | Jimmy John's Unwich −230 · Five Guys no bun −240 |
| **Bowl or tub instead of bread** | Jersey Mike's Regular: Sub in a Tub −310. Subway: bowl −420 vs a footlong. Chipotle: bowl −320 vs a burrito | −8 to −16 g | Jersey Mike's #7 · Subway bread rows · Chipotle tortilla row |
| **Size** | Subway footlong = 2× the 6" row. Jimmy John's 16" bread +240 over 8", and fillings double. Jersey Mike's #7 Mini ≈ 480, Regular ≈ 820, Giant ≈ 1,550. Panera whole salad = 2× half | about proportional | Subway · Jimmy John's · Jersey Mike's · Panera |
| **"Deluxe" toppings** | +70 | +3 g | Chick-fil-A Deluxe vs the original sandwich |

**Rules of thumb for the estimator prompt** (**inference** from the table):
1. **Spreads and sauces** (mayo, ranch, aioli, avocado) move calories by about 60–160 and protein by nothing.
2. **Cheese** adds about 40–120 kcal and 3–8 g protein; use about 80 kcal and 5 g when the portion is unknown. **Bacon** adds about 40–90 kcal and 5–7 g.
3. **Extra meat** is the only common modifier that moves protein a lot: +8 to +30 g. An extra burger patty is the largest calorie jump, at +250 to +300.
4. **Removing the bread** takes off about 230–310 kcal per 6–8" serving and about 8–12 g protein.
5. **Salad vegetables** are 0 kcal. Ignore "no onion" and "add lettuce" for calories.
6. **Start from the chain's listed item, then add the deltas.** Rebuilding an item from rounded components rarely matches the listed total.

## 3. Pitfalls

- **Size names differ by chain:**
  - Jimmy John's portions are EZ / REG / XTRA within each bread size (Little John, 8", 16"). XTRA is the total portion, so "extra" means XTRA minus REG.
  - Subway lists everything per 6" and says to double it for a footlong.
  - Jersey Mike's sizes are Mini, Regular and Giant. A Giant is roughly twice a Regular, not a footlong to Subway's 6".
  - Chipotle's "double" is a full extra 4 oz scoop. An "extra" at the counter is an unweighed partial scoop, with no published value.
  - At Five Guys, a "hamburger" is two patties and a "little hamburger" one.
  - At Panera, salads come as half or whole, and a whole salad's dressing is two cups.
- **Defaults are already in the item.** Subway's 6" rows include the default cheese and sauce, and Chick-fil-A's Deluxe includes cheese. Only add what the receipt adds beyond the standard build.
- **Some deltas are calories only.** Burger King and Wendy's listings show calories but no protein, so deltas from item pairs have no protein value. Item pairs can also differ by more than the named modifier; Wendy's Jr. Bacon Cheeseburger, for instance, also swaps the condiments.
- **Packet vs cup.** Chick-fil-A dressing packets carry two to three times the calories of a dipping-sauce container.
- **Renamed or dropped items.** Subway's October 2026 US guide has no light mayo, Chipotle Southwest or plain ranch; its current equivalents are Baja Chipotle and Peppercorn Ranch. Map old receipt text to the nearest current item.
- **Regional and limited menus.** Subway "Local Favorites", "menu items vary by location" at Jimmy John's and Jersey Mike's, Panera's "menu variations", Taco Bell's regional breakfast, and limited-time items may not appear in the guide. Values are US national recipes, so don't use Canadian or UK guides for US receipts.
- **Stale or mismatched files:**
  - Jimmy John's current guide is dated 2024.
  - Chipotle's file name and creation date disagree.
  - Subway's US URL serves a file whose metadata title says Canada.

  Trust the page header, and note the edition with any value.
- **Labels run low on light items.** See Urban 2011 in §1. A 300 kcal "lighter" item is more likely than a 900 kcal one to be under-stated.

## 4. What this means for Nokaru (inference)

- **Use the deltas as prompt guidance, not a lookup table.** The estimator recognises the chain and item, starts from the chain's listed value, and applies the modifier rules of thumb above.
- **Keep the estimate honest.** Say "based on <chain>'s published value" in the assumptions note. Don't add an upward bias, since labels are accurate on average.
- **Hard-coding chain values is a separate decision.** Menus change several times a year, and each chain's guide is its own copyrighted document. A small, dated, cited set of deltas like this one is low-risk; mirroring full menus is not.

## Sources (checked 2026-12-01/02)

| Kind | Source |
|---|---|
| regulation | 21 CFR 101.11, nutrition labelling of standard menu items in covered establishments: https://www.ecfr.gov/current/title-21/chapter-I/subchapter-B/part-101/subpart-A/section-101.11 |
| research | Urban LE et al. Accuracy of stated energy contents of restaurant foods. *JAMA* 2011;306(3):287–93. PMID 21771989: https://pubmed.ncbi.nlm.nih.gov/21771989/ |
| research | Urban LE et al. Energy contents of frequently ordered restaurant meals… *J Acad Nutr Diet* 2016;116(4):590–8. PMID 26803805: https://pubmed.ncbi.nlm.nih.gov/26803805/ |
| vendor-doc | Jimmy John's Nutrition Guide (effective 2024-07-22): https://resources.jimmyjohns.com/downloadable-files/NutritionGuide.pdf |
| vendor-doc | Subway U.S. Nutrition Information (October 2026; image-only PDF, read at high zoom): https://media.subway.com/dam/urn:aaid:aem:f20a4541-8c88-496b-940d-4aa8318cae26/original/as/us-nutrition-en.pdf |
| vendor-doc | Chipotle US Nutrition Facts paper menu (3-2025): https://www.chipotle.com/content/dam/chipotle/menu/nutrition/US-Nutrition-Facts-Paper-Menu-3-2025.pdf |
| vendor-doc | Five Guys US Nutrition & Allergen Guide (September 2026): https://www.fiveguys.com/wp-content/uploads/2026/09/Five-Guys-US-Nutrition-Allergen-Guide-English-September-2026.pdf |
| vendor-doc | Panera Nutrition Guide (effective 2026-11-04), linked from https://www.panerabread.com/en-us/menu/nutritious-eating/allergen-and-nutrition-information.html: https://www.panerabread.com/content/dam/panerabread/documents/c10-26-nutrition-guide.pdf |
| vendor-doc | Jersey Mike's Master Menu Label Report, linked from https://www.jerseymikes.com/menu/nutrition: https://assets.ctfassets.net/lkal9b5unnor/4yCqomJo5gMpiUqaIrrqaD/65d392fba3b86d012e94644712de9774/Jersey_Mikes_Master_Menu_Label_Report_V2_final.pdf |
| vendor-page | McDonald's product pages, for example https://www.mcdonalds.com/us/en-us/product/cheeseburger.html (also hamburger, mcdouble, double-cheeseburger, sausage-mcmuffin, sausage-mcmuffin-with-egg) |
| vendor-page | Taco Bell nutrition page https://www.tacobell.com/nutrition/info, which embeds https://www.nutritionix.com/taco-bell/menu/premium |
| vendor-page | Burger King nutrition explorer (calories): https://www.bk.com/nutrition-explorer |
| vendor-page | Wendy's ordering menu (calories): https://order.wendys.com/us/en/national/menu/hamburgers |
| vendor-page | Chick-fil-A nutrition and allergens (entrées): https://www.chick-fil-a.com/nutrition-allergens · sauces and dressings (calories): https://www.chick-fil-a.com/menu/dipping-sauces-and-dressings · Chick-fil-A Sauce: https://www.chick-fil-a.com/menu/chick-fil-a-sauce |
