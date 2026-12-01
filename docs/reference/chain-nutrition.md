# Chain restaurant nutrition and order modifiers

**The question (#364):** when a receipt photo shows a chain order like "8" turkey, no mayo, add bacon", how far can the estimator trust the chain's published nutrition, and how should each modifier move calories and protein?

**The short answer:**
- Large US chains must publish per-item nutrition, and on average their calorie figures hold up.
- About one item in five runs at least 100 kcal over its label.
- Use the chain's item value as the anchor, adjust it with modifier deltas, and treat the result as an estimate.

Checked 2026-12-01/02. US menus only. Every value below is a **summary** of the chain's own guide (linked) at the stated portion, not a copy of its tables. Labels:
- **vendor-doc:** read from the chain's own file.
- **vendor-page:** read from the chain's web page, calories only unless stated.
- **unverified:** a value we couldn't confirm.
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
| Subway | US PDF, October 2026 | Per 6" component (cheese, sauce, veg, meat, bread) | The PDF's metadata says Canada, but its page header says US. Values were read from the page images (see §3) |
| Chipotle | US paper-menu PDF (file named 3-2025) | Every component per scoop, so a bowl is a sum | Closest to a build-your-own model |
| Five Guys | US guide, September 2026 | Per topping, patty and bun, with two suppliers' values | A "hamburger" is two patties |
| Chick-fil-A | Web pages | Entrées with macros. **Sauces have calories only** | Component rows (buns, cheese) weren't in the page text |
| McDonald's, Panera, Wendy's, Jersey Mike's, Taco Bell, Burger King | Web calculators or apps | Not collected | Returned 403 or 404, or the page needs scripts to load. Each has an official calculator a person can open |

## 2. Modifier deltas (summary)

Each row gives the range across the chains we could read, and the portion behind each value matters. Each value is what the modifier **adds** (or, when negative, removes) compared with the standard build.

| Modifier | kcal | Protein | Where the range comes from |
|---|---|---|---|
| **Mayo**, regular portion | +100 to +160 | 0 g | Subway 6" 100 · Five Guys ~107 · Jimmy John's 8" REG 160 |
| **Extra mayo** | about +120 more | 0 g | Jimmy John's 8" XTRA minus REG |
| **"Light" or "easy" mayo** | about 110 | 0 g | Jimmy John's EZ portion. No chain lists a light-mayo product now |
| **Lettuce, onion, tomato** (add or remove) | 0 to +11 each | 0 g | All four chains. Treat as 0 |
| **Cheese**, one portion | +70 to +120 | +4 to +8 g | Five Guys slice 70 · Subway 6" 80–100 · Chipotle 1 oz 110 · Jimmy John's 8" 120 |
| **Bacon** | +50 to +90 | +5 to +7 g | Subway 6" 50 (**unverified**, §3) · Five Guys 2 pieces 70 · Jimmy John's 8" 90 |
| **Avocado / guacamole** | +25 (spread) to +230 (Chipotle 4 oz guac) | 0–2 g | Jimmy John's 8" spread 25 · Subway 6" smashed 70 · Chipotle guac 230 |
| **Creamy sauce or dressing** | +70 to +150 a portion; dressing packets up to ~280 | 0–2 g | Subway 6" sauces 70–80 · Chick-fil-A dipping sauces 25–140 · Jimmy John's ranch cup 150 · Chick-fil-A ranch dressing packet 280 |
| **Sour cream** | +110 (2 oz) | +2 g | Chipotle |
| **Queso** | +120 (2 oz) | +5 g | Chipotle |
| **Double or extra meat** | +50 to +300 | **+10 to +32 g** | Subway 6" +50–110 (turkey **unverified**) · Jimmy John's 8" XTRA +60–110 · Chipotle double scoop +150–210 (chicken +180 / +32 g) · Five Guys extra patty +302 / +16 g |
| **No bun or lettuce wrap** | −230 to −240 | −7 to −9 g | Jimmy John's Unwich −230 · Five Guys no bun −240 |
| **Bowl instead of bread** | Subway: −420 vs a footlong. Chipotle: a bowl is −320 vs a burrito | −8 to −16 g | Subway's bread rows · Chipotle's tortilla row |
| **Size up** | Subway footlong = 2× the whole 6" row. Jimmy John's 16" bread adds +240 over 8", and fillings double | about double | Subway · Jimmy John's |
| **"Deluxe" toppings** | +70 | +3 g | Chick-fil-A Deluxe vs the original sandwich |

**Rules of thumb for the estimator prompt** (**inference** from the table):
1. **Spreads and sauces** (mayo, ranch, aioli, avocado) move calories by about 70–160 and protein by nothing.
2. **Cheese** adds about 100 kcal and 5 g protein. **Bacon** adds about 70 kcal and 6 g.
3. **Extra meat** is the only common modifier that moves protein a lot: +10 to +30 g.
4. **Removing the bread** takes off about 230 kcal per 6–8" serving and about 8 g protein.
5. **Salad vegetables** are 0 kcal. Ignore "no onion" and "add lettuce" for calories.
6. **Start from the chain's listed item, then add the deltas.** Rebuilding an item from rounded components rarely matches the listed total.

## 3. Pitfalls

- **Size names differ by chain:**
  - Jimmy John's portions are EZ / REG / XTRA within each bread size (Little John, 8", 16"). XTRA is the total portion, so "extra" means XTRA minus REG.
  - Subway lists everything per 6" and says to double it for a footlong.
  - Chipotle's "double" is a full extra 4 oz scoop. An "extra" at the counter is an unweighed partial scoop, with no published value.
  - At Five Guys, a "hamburger" is two patties and a "little hamburger" one.
- **Defaults are already in the item.** Subway's 6" rows include the default cheese and sauce, and Chick-fil-A's Deluxe includes cheese. Only add what the receipt adds beyond the standard build.
- **Packet vs cup.** Chick-fil-A dressing packets carry two to three times the calories of a dipping-sauce container.
- **Renamed or dropped items.** Subway's October 2026 US guide has no light mayo, Chipotle Southwest or plain ranch; its current equivalents are Baja Chipotle and Peppercorn Ranch. Map old receipt text to the nearest current item.
- **Regional and limited menus.** Subway "Local Favorites", "menu items vary by location" at Jimmy John's, and limited-time items may not appear in the guide. Values are US national recipes, so don't use Canadian or UK guides for US receipts.
- **Stale or mismatched files:**
  - Jimmy John's current guide is dated 2024.
  - Chipotle's file name and creation date disagree.
  - Subway's US URL serves a file whose metadata title says Canada.

  Trust the page header, and note the edition with any value.
- **Subway values are lower confidence.** Its PDF wouldn't download here for text extraction, so its numbers were read from the rendered page images. **Bacon (50 kcal / 5 g)** and **turkey (50 kcal / 10 g per 6")** had uncertain protein digits and are **unverified**. Recheck them before hard-coding either.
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
| vendor-doc | Subway U.S. Nutrition Information (October 2026; read from page images): https://media.subway.com/dam/urn:aaid:aem:f20a4541-8c88-496b-940d-4aa8318cae26/original/as/us-nutrition-en.pdf |
| vendor-doc | Chipotle US Nutrition Facts paper menu (3-2025): https://www.chipotle.com/content/dam/chipotle/menu/nutrition/US-Nutrition-Facts-Paper-Menu-3-2025.pdf |
| vendor-doc | Five Guys US Nutrition & Allergen Guide (September 2026): https://www.fiveguys.com/wp-content/uploads/2026/09/Five-Guys-US-Nutrition-Allergen-Guide-English-September-2026.pdf |
| vendor-page | Chick-fil-A nutrition and allergens (entrées): https://www.chick-fil-a.com/nutrition-allergens · sauces and dressings (calories): https://www.chick-fil-a.com/menu/dipping-sauces-and-dressings · Chick-fil-A Sauce: https://www.chick-fil-a.com/menu/chick-fil-a-sauce |
| not collected | McDonald's calculator: https://www.mcdonalds.com/us/en-us/about-our-food/nutrition-calculator.html · Wendy's: https://wendys.com/nutrition-allergens · Jersey Mike's: https://subs.jerseymikes.com/nutrition · Taco Bell: https://www.tacobell.com/nutrition/info · Burger King: https://www.bk.com/nutrition-explorer |
