# Food ideas: taste profile, shared recipes, better orders, fasting timer, water and weight writes

**The question:** five food backlog entries are still ideas. For each one: what Nokaru already does, what the evidence and other apps show, what it would cost in permissions, privacy and MCP work, and whether to build it.

**What this isn't:** advice for any person, or legal advice. It's about the app's screens and rules. **Changes to anyone's targets are the owner's call.** Example figures are made up and are nothing like a real person's.

**The short answer:**
- **1. Taste profile: build a small version.** Ten skippable questions in a form (no AI), stored as a profile that ranks recipes. Hold the Claude interview back. Liked food plausibly helps people stick with a plan, but letting people choose their diet hasn't improved weight loss in trials. Keep it cheap and don't promise results. **App 3 + Server, M.**
- **2. User recipes: build the Claude tools, defer community sharing.**
  - Private recipes, photo import and link import are already on main.
  - `list_recipes`, `create_recipe` and `update_recipe` are a small server job (**Server, S–M**).
  - Community sharing needs a new public type, a review queue, copyright rules and admin time. Defer it until there are enough users to share with (**L**).
- **3. "Better order" cards: build, after receipts and My usuals settle.** Calorie labels on their own do little (about −47 kcal a meal, low-certainty evidence). Swap offers and lower-calorie defaults did more, but mostly in simulated shops. A card on a takeout usual the user logs often fits that evidence. **App 3 + Server, M.**
- **4. Fasting timer: defer.** Time-restricted eating gives about the same weight loss as a daily calorie cut. Fasting is associated with eating-disorder symptoms. It needs medication and pregnancy caveats that Nokaru can't check. Nothing in the evidence beats the daily target Nokaru already has. If the owner wants something, a descriptive "first and last meal" line in History is the least risky (**App 3, S**).
- **5. Water and weight writes to Health Connect: build after P4's first write lands.** Each is one setting, off by default, writing only what the user typed in Nokaru. Like any health write, it needs the manifest allowlist, a Security review, privacy-page lines and a Play declaration update. **App 2 + Site, S–M.** Meal writes are covered in [meals-write.md](../health-connect/meals-write.md) (parked).

Checked 2026-12-03, against origin/main `ac3eb2e0`. Labels:
- **peer-reviewed:** meta-analysis, RCT, cohort and so on, read from PubMed or Europe PMC abstracts;
- **guideline:** a health body's guidance;
- **vendor-doc:** an app's, Google's or a regulator's own page;
- **store-listing:** an app store page;
- **community:** forums;
- **review:** earlier private research (cited as "review (private research NN)");
- **internal:** Nokaru code or docs on origin/main;
- **inference:** our own reasoning;
- **unverified:** a search snippet or secondary source;
- **not collected:** a source we couldn't open (login, 403 or bot wall).

---

## 1. AI taste-profile interview

### The question and the short answer
- **The question:** should Nokaru ask each user about the food they like (cuisines, proteins, dislikes and their scope, cooking time and equipment, eating out), store the answers, and use them to rank and adapt recipes?
- **Recommendation: build a small version.**
  - **v1:** a 10-question form with no Claude call, editable in Settings. It ranks recipes and fills "Not for me" more quickly.
  - **Defer the conversational Claude interview.** It costs estimator budget on every turn and adds safety copy. The method notes say a structured core already captures most of the value.
- **Why not more:** trials that let people *choose* their diet found no extra weight loss. The case for the feature is lower friction and better recipe fit, not a proven result (peer-reviewed; inference).

### What the app does today
- **No taste profile exists.** `server/src/shared/schemas.ts` mentions taste only in an ingredient comment ("to taste", line ~1180). No profile field holds cuisines, dislikes or cooking style (internal).
- **What it has instead (internal):**
  - `favoriteRecipes` and `hiddenRecipes` on the profile, at most 500 each (`schemas.ts`; `app/src/features/recipes/prefs.ts`). "Not for me" hides a recipe; Settings › Hidden recipes brings it back.
  - My recipes (`user-recipe`, private, owner-scoped; [user-recipes.md](../contracts/user-recipes.md)).
  - "Fits today" and log-to-remaining (`app/src/features/recipes/fill/`).
  - Recipe tags from the shared closed `RecipeTag` set.
- **Estimator budget (internal, `server/src/services/ledger.ts`; user-recipes.md §3):**
  - a per-user daily estimate limit of 60, shared by meals and recipes;
  - a per-user monthly cap (`AI_USER_MONTHLY_BUDGET_USD`, default 3);
  - an all-users monthly cap (`AI_MONTHLY_BUDGET_USD`, default 20).

  A multi-turn Claude interview would draw on the same caps.
- **No eating-disorder flag exists in the app or server code** (a `git grep` on origin/main found none). The backlog's "skip it for anyone who flags an eating-disorder concern" refers to the design spec's §10 safety rule. That spec is git-ignored and wasn't checked here (internal).

### Evidence it helps
| Finding | Label | Confidence |
|---|---|---|
| In a US survey of 2,967 adults, taste was the strongest influence on food choice, then cost. Nutrition ranked lower (Glanz 1998). | peer-reviewed (survey) | moderate, old |
| Across four named diets over a year, weight loss tracked self-reported adherence (r = 0.60), not diet type (r = 0.07). Completion was only 50–65% (Dansinger 2005, n = 160). | peer-reviewed (RCT) | moderate |
| Healthy low-fat and healthy low-carb diets lost similar weight over 12 months (DIETFITS, Gardner 2018, n = 609). | peer-reviewed (RCT) | high |
| **Letting people choose their diet didn't help.** At 48 weeks, choosers lost 5.7 kg and assigned people 6.7 kg (not significant). Adherence didn't differ (Yancy 2015, n = 207 veterans, two diets offered). | peer-reviewed (RCT, null) | moderate |
| A meta-analysis of 9 trials (n = 1,804) found no benefit from choice. The no-choice groups lost slightly more (Leavy 2018). | peer-reviewed (meta-analysis, null) | moderate |
| The manual interview's method notes: 4 options plus "Other" worked; ask the **scope of a dislike** ("hidden or blended OK?") and the **form** of a protein; build automatic follow-ups for omitted items; about 10 core questions plus optional rounds; re-ask after about 8 weeks, or after several "Not for me" taps. | review (private research, food-interview-lessons; n = 1, design hypotheses only) | low |

**Reading (inference):** the evidence supports making a plan out of food the person already eats. It doesn't show that a questionnaire, or picking a diet type, improves weight loss by itself. Frame the profile as "recipes that suit you", never as a result.

### What comparable apps do
- **Noom:** its Welli Meal Planner setup asks about dietary preferences, dislikes, favourite cuisines and cooking time. It's Premium only and not in the UK (vendor-doc, undated, read 2026-12-03). Noom's "Your Big Picture" onboarding quiz is about goals, not food (vendor-doc).
- **Eat This Much:** Food Exclusions use a pick-list plus custom keywords matched against recipe titles and ingredients. They apply to new plans (vendor-doc, updated 2026-05-05).
- **Samsung Food (Family Hub meal planning):** preferences cover cuisines, ingredients to avoid, dislikes, diets, nutrition goals, cooking skill and household members (vendor-doc, undated).
- **MacroFactor:** "preferences" means the macro split (balanced, low-carb, keto), not liked foods (vendor-doc).
- **MyFitnessPal meal planner, Mealime and PlateJoy:** not collected (a bot wall and 404s). A search snippet says MyFitnessPal's planner asks about cuisines, allergies and dislikes (unverified).

### Permissions
- None. No Android or Health Connect permission.

### Privacy
- **New data stored:** a per-user `food-profile` with structured answers (cuisines, proteins and their forms, dislikes and their scope, cooking time, equipment, batch style, how often they eat out) and a free-text "anything else" of at most 300 characters.
- **Sent to Anthropic:** nothing in v1, which has no Claude call. If a later Claude interview or Claude-adapted recipes use the profile, the profile text is sent the way meal text is, and the privacy page's AI section needs a line.
- **Site privacy page:** yes. A "Food preferences" bullet under what's stored, in the same release.
- **Claude connector:** the profile isn't health data. It would sit in a new non-health area, `food_profile`, kept out of every preset and ticked on its own. See MCP parity.

### MCP parity
| Tool | Area | Level |
|---|---|---|
| `get_food_profile` | `food_profile` (new) | read |
| `update_food_profile` (partial patch, same caps as the app) | `food_profile` | write |

With these, the Claude interview could run **in the user's own Claude chat**, using the user's own Claude usage rather than Nokaru's estimator budget. That's a cheap path to the conversational version (inference).

### What the user sees on the cover screen
- **Entry points:** a dismissible Recipes card, "Tell us what you like (2 min)", and Settings › Food preferences. Never in first-run setup, so it's never a gate.
- **One question per screen.** Four to six options as full-width rows of at least 48 dp, plus "Other…" (a text field) and a **Skip** button the same size as **Next**.
- **Dislike follow-up:** tapping "Coriander" under "Anything you avoid?" opens a sheet: "Any coriander, or just leaves you can see?" with rows **Any** / **Visible leaves only** / **Blended into a sauce is fine**.
- **States use words:** a picked row shows a check icon and the text "Picked", never colour alone. At 200% text, rows wrap to two lines and the list scrolls, with Next and Skip pinned at the bottom.
- **Copy:** no "good" or "bad" food, no "healthy" (health-copy.md §2). "We'll show recipes that suit you first" is fine; "eat better" is not.

### Options
| Option | What the user sees | For | Against | Owner | Size |
|---|---|---|---|---|---|
| **A. A 10-question form (recommended)** | The cover flow above; recipes ranked by fit; a "Matches what you like" line on recipe cards | No AI cost; fast; deterministic; easy to test | Less adaptive than a conversation | App 3 + Server (contract, shared schema) | M |
| B. A Claude interview in the app | A chat-style flow with follow-ups | Adapts; catches "Other" detail | Spends the user's estimate budget; prompt-injection surface; harder copy QA | App 3 + Server | L |
| C. Over the connector only | The user asks their own Claude to interview them; `update_food_profile` saves it | No Nokaru AI cost | Only for connector users | Server | S (after A's contract) |
| D. Drop it, and rely on "Not for me" | Nothing new | No work | Slow to learn; recipe ranking stays generic | — | — |

**Recommended:** A, then C. Revisit B only if users skip A in large numbers.

---

## 2. User recipes: community sharing and adding recipes through Claude

### The question and the short answer
- **The question:** private recipes already ship. Should users be able to share recipes with everyone (with an admin review queue), and should Claude be able to create and edit a user's recipes?
- **Recommendation:**
  - **Build the Claude tools** (`list_recipes`, `get_recipe`, `create_recipe`, `update_recipe`). It's the MCP-parity gap, and the contract already plans it (user-recipes.md §9).
  - **Defer community sharing.** It needs a separate public type, caching rules, moderation, copyright handling and the owner's time as reviewer, for a small user base.

### What the app does today
- **Private recipes are built (internal):**
  - `server/src/api/user-recipe` is a per-user collection: owner relation, title ≤ 120, summary ≤ 500, `source` ≤ 120, 1–60 ingredients `{qty, name}`, 0–40 steps, servings, prep minutes, tags, per-serving kcal and protein, server-owned `estimate`, private `estimateKey`, tombstones.
  - Its schema description says "Never public".
  - At most 200 live recipes per owner. The estimator runs inline on create or re-estimate (user-recipes.md §2–§3).
- **Import is built (internal):**
  - a photo with `mode=recipe` on `/api/estimate/photo` ([recipe-import.md](../contracts/recipe-import.md) §2);
  - a link with `POST /api/recipes/import`, Member only, as a POST so the address stays out of logs (`server/src/api/recipe-import/routes/recipe-import.ts`).

  Both return a draft; the app saves it as a normal `user-recipe`.
- **Not on main:**
  - any `visibility`, `pending` or `community` field;
  - any review queue;
  - any recipe tool on the connector. `TOOL_AREAS` in `server/src/lib/mcp-tool-areas.ts` has `get_today`, `get_days`, `list_meals`, `get_targets`, `get_weights`, `list_workouts`, `get_next_session`, `get_gym`, `log_weight`, `mark_day_off`, `log_meal`, `update_meal` and `delete_meal`, plus the gym connector's `workout_status`, `log_set`, `do_later` and `undo_last`.
- **The contract already plans it:** user-recipes.md §9 puts `create_recipe` / `list_recipes` in the **`meals` area**, own recipes only, private, with the same validation and estimates, rate-limited and logged. The backlog entry proposed a separate `recipes:write` scope instead. Open question 3.
- **The privacy page says** My recipes are "not available to the Claude connector" (`site/src/pages/privacy.astro`). That line changes when the tools ship.

### Evidence it helps
- **Adherence:** see §1. Recipes a person already likes are plausibly easier to keep cooking (inference from Dansinger 2005; Glanz 1998).
- **No study** was found on community recipe sharing and diet outcomes (not collected).
- **Copyright (US), vendor-doc plus inference, not legal advice:**
  - The US Copyright Office says a mere list of ingredients isn't protected. Substantial literary expression, such as an explanation or commentary, or a collection like a cookbook, can be (Circular 33; the FAQ).
  - *Publications International v. Meredith* (7th Cir. 1996): ingredient lists are facts. Directions are a process (17 U.S.C. §102(b)). A cookbook's protection covers selection and arrangement.
  - **Inference for Nokaru:** sharing a user's ingredient list with amounts and short, rewritten steps carries little risk. Copying a blog's headnote, story or photos does carry risk.
  - Imported recipes already keep only the site's name as `source`, and the link isn't stored (privacy page). A shared imported recipe should still be **blocked or rewritten**, not passed through as is.

### What comparable apps do
- **Cronometer:** no public recipe library. Recipes are shared only between "friends", and one of the pair needs Gold (community, staff forum replies, 2018–2022).
- **Paprika:** private sharing only (messages, family accounts, export), with no public community (vendor-doc).
- **Samsung Food:** large public communities and a recipe builder. The listing doesn't clearly describe publishing your own recipes (store-listing; Samsung's launch release not collected).
- **Cookpad terms** (an example of rules for user-submitted recipes): the user keeps ownership, grants a licence and promises the right to post; posts aren't screened first; Cookpad can remove anything (vendor-doc, terms valid from 2018-11-01).
- **Yummly:** closed in December 2024 (unverified, a competitor's blog).
- **MyFitnessPal and Lose It!:** not collected (bot wall, 403). A snippet says MyFitnessPal has no direct recipe sharing (unverified).
- **Reading (inference):** the trackers keep recipes private. Public libraries belong to recipe-first apps with moderation staff.

### Permissions
- None.

### Privacy
- **Claude tools:** no new data. Recipe text already goes to Anthropic for estimates. New: Claude can read the user's recipes once the area allows it.
  - **Privacy page:** replace "not available to the Claude connector" with a line naming what Claude can read and change, and add recipes to the "What Claude can change" bullet.
  - The connector's request log already records no content.
- **Community sharing (deferred):** it adds a public copy of the recipe with a display name or "anonymous". It needs:
  - a privacy-page section (what's public, how to un-share, that copies others saved may persist);
  - export and deletion rules;
  - the rest-cache rule that only approved items are cacheable.
- **Health data:** none. A recipe is text and two numbers (user-recipes.md §3).

### MCP parity
| Tool | Area | Level | Notes |
|---|---|---|---|
| `list_recipes` | `recipes` (new) or `meals` | read | Own recipes, plus the seed library with a flag |
| `get_recipe` | same | read | One recipe with ingredients and steps |
| `create_recipe` | same | write | Always private. The same caps and estimate as the app. Counts toward the daily estimate limit. Logged in Changes by Claude with Undo |
| `update_recipe` | same | write | Own recipes only; `reestimate` only when asked |
| `delete_recipe` | same | write | A tombstone, undoable |
| `favorite_recipe` / `hide_recipe` | same | write | Parity with the profile lists |
| *never* `share_recipe` or `approve_recipe` | — | — | Sharing stays an in-app, human action (backlog) |

**Proposed:** a **new `recipes` area** rather than widening `meals`. Someone may want Claude to log meals but not edit their recipes, or the other way round, and per-area levels already exist (`mcp-areas.ts`) (inference).

### What the user sees on the cover screen
- **Claude tools:** a recipe Claude made shows in My recipes with a small "Added by Claude" line (text, not just an icon). It also appears in Settings › Claude access › Changes by Claude with **Undo** (a 48 dp target). The consent screen gains a "Recipes" row.
- **Sharing (later):** on a recipe, a **Share with others** row opens a sheet with:
  - "Show my name" / "Share anonymously" (radio rows of at least 48 dp);
  - a line: "Share recipes you wrote or changed yourself, not text copied from a site or book";
  - **Send for review** and **Cancel**, the same size.

  The status line reads "Waiting for review", "Shared" or "Not shared: <reason>", in words, never colour alone.

### Options
| Option | What the user sees | For | Against | Owner | Size |
|---|---|---|---|---|---|
| **A. Claude recipe tools, in a new `recipes` area (recommended)** | "Save this as a recipe" in Claude works; the changes show in the app with Undo | MCP parity; reuses validation, estimates and undo | A new consent row; the privacy line changes | Server (+ Site line, App 3 "Added by Claude") | S–M |
| B. Same tools in the `meals` area (the contract's plan) | Same, with no new consent row | Less consent UI | Couples two different permissions | Server | S |
| C. Community sharing with a review queue | The sharing sheet above; a Community filter in Recipes | Grows the library | A new public type, moderation load on the owner, copyright handling, caching rules | Server + App 3 + Site | L |
| D. Share a recipe by link or file, privately | "Send to a friend" exports a card or file the friend imports | No public library, no moderation | Less discovery | App 3 | S–M |

**Recommended:** A now. D if users ask to swap recipes. C only once there are enough users and someone other than the owner can moderate.

---

## 3. "Better order" cards for takeout

### The question and the short answer
- **The question:** for takeout the user orders often, show a card with the usual order's estimate and a lighter order from the same place, each loggable in one tap.
- **Recommendation: build (M), after receipt logging and My usuals are stable.** Swap offers and lighter defaults have better evidence than labels alone, and Nokaru already has chain guidance and use counts.

### What the app does today
- **Chain values:** [chain-nutrition.md](chain-nutrition.md) gives the estimator modifier rules of thumb and chain anchors. It says not to mirror full menus (internal).
- **Receipts:** a photo meal can be a receipt (`photoKind: 'receipt'`). The receipt answer carries `place` (the restaurant, ≤ 80 characters, identifiers stripped), items, calories, protein and a range (`schemas.ts`). The **meal entry stores `photoKind` but not `place`** (internal; `MealEntryInput`).
- **Frequency:** saved meals (My usuals) have server-owned `useCount` and `lastUsedAt`, bumped when a meal is logged from them (`schemas.ts`, `SavedMealUse`). Meals carry `restaurantPortion` (internal).
- **No better-order card or swap suggestion exists** (internal).

### Evidence it helps
| Finding | Label | Confidence |
|---|---|---|
| Menu calorie labels cut energy purchased by about 47 kcal a meal (3 restaurant RCTs). The effect on consumption wasn't significant (Cochrane, Crockett 2018). | peer-reviewed (systematic review) | low (Cochrane grading) |
| After calorie labels came in at a 104-restaurant franchise, purchases fell about 60 kcal (4%) per transaction, and the gap shrank over the following year (Petimar 2019, BMJ). | peer-reviewed (quasi-experimental) | moderate |
| At McDonald's, labelling made no detectable difference (Petimar 2019, IJBNPA). | peer-reviewed (quasi-experimental, null) | moderate |
| A 2023 review of 17 studies found small, mostly non-significant effects of calorie labels (Robinson 2023). | peer-reviewed (systematic review) | moderate |
| Offered lower-calorie swaps cut hypothetical canteen lunches by about 47 kcal; about 65% found swaps acceptable (Breathnach 2022). | peer-reviewed (online experiment) | low–moderate |
| Ordering a simulated delivery platform lowest-calorie first cut baskets by about 15% (Bianchi 2023, n = 9,003). | peer-reviewed (simulated RCT) | moderate, not real orders |
| Servers offering to downsize starchy sides: 14–33% accepted, saving over 200 kcal a meal with no compensation seen. Labels in the same study did nothing (Schwartz 2012). | peer-reviewed (field experiment) | moderate |
| In an online supermarket, swap offers helped a little; re-ordering products helped more; both together added nothing (Koutoukidis 2019). | peer-reviewed (RCT, simulated shop) | moderate |
| Chain values hold on average; about 1 item in 5 runs 100 kcal or more over its label (Urban 2011, via chain-nutrition.md). | peer-reviewed | moderate |
| The manual interview found eating-out frequency was among the questions that most changed the plan (method note only). | review (private research, food-interview-lessons) | low |

**Reading (inference):** a number on its own does little. A concrete alternative at the moment of choice does more. Nokaru can't change a restaurant's menu order, but it can offer a ready-made lighter order. The effects come mostly from simulated settings, so expect modest change.

### What comparable apps do
- No surveyed tracker was found offering same-restaurant swap cards. MyFitnessPal's restaurant logging and Lose It!'s restaurant foods log items; they don't suggest alternatives (not collected in detail: both help sites blocked the fetch; unverified).
- The backlog's own framing is "better orders, not banned food" (internal, design spec §4 tone).

### How frequent orders would be detected (inference)
1. **From My usuals:** a saved meal with `useCount` ≥ 3 in the last 30 days whose items look like takeout: logged from a receipt, `restaurantPortion: true`, or a chain recognised in its description.
2. **From receipt meals:** group receipt meals by restaurant. This needs `place` (or a normalised `placeKey`) **stored on the meal entry**, a small additive contract change. Two or more receipts from the same place in 30 days count.
3. **From the taste profile (§1):** "How often do you eat out, and where?" seeds a card before any history exists.
4. **Computing the better order:** one Claude call per usual, **cached on the saved meal** (`betterOrder: { items, kcal, proteinG, at }`) and recomputed only when the usual changes. It counts as one estimate against the daily limit. The prompt follows chain-nutrition.md's rules: start from the chain's listed item and change one or two modifiers. Keep protein near the usual's.

### Permissions
- None.

### Privacy
- **New stored data:** an optional `placeKey` on receipt meals; a cached `betterOrder` on a saved meal.
- **Sent to Anthropic:** the usual's items and the restaurant name, as with meal estimates today.
- **Site privacy page:** yes, one line under Food ("for a usual you order often, a lighter order from the same place, estimated by Claude").
- **Claude connector:** inside the `meals` area, read only.

### MCP parity
| Tool | Area | Level |
|---|---|---|
| `list_usuals` (with `useCount` and any `betterOrder`) | `meals` | read |
| `log_meal` (existing) with `savedMeal` and a `variant: 'usual' \| 'better'` | `meals` | write |
| `dismiss_better_order` | `meals` | write |

### What the user sees on the cover screen
- **On a usual's row, or after logging it:** a card that reads "Your usual · about 1,180 kcal · 42 g protein" and "A lighter order here · about 760 kcal · 44 g protein" (synthetic figures).
- **Actions:** **Log usual** and **Log lighter order** as two full-width 48 dp buttons, plus "What's different?" (a sheet listing the one or two changes, such as "grilled instead of crispy").
- **Rules:**
  - Never red; never "good", "bad", "healthier" or "cheat" (health-copy.md §2).
  - Both orders get the same visual weight, so the usual is never shown as a failure.
  - "Estimated" is always shown, with "based on <chain>'s published values" when true.
  - "Not now" hides the card for 30 days. "Don't suggest for this" hides it for good.
- **200% text:** the two numbers stack under their labels and the buttons stay full width. The figures are never in colour alone.

### Options
| Option | What the user sees | For | Against | Owner | Size |
|---|---|---|---|---|---|
| **A. A card on frequent usuals, cached per usual (recommended)** | The card above | Fits the swap evidence; one estimate per usual | Needs takeout detection; modest effect | App 3 + Server | M |
| B. A card only when typing a chain name | A suggestion under the text box | Catches new orders | An estimate per typing session; noisier | App 3 + Server | M |
| C. A static "lighter at <chain>" list | A curated list | No AI cost | Menus change several times a year; copyright on full menus (chain-nutrition.md §4) | Server | M, plus upkeep |
| D. Defer | — | — | Misses the users who mostly order in | — | — |

**Recommended:** A. Add `placeKey` to receipt meals first (a Server contract, S).

---

## 4. Fasting timer

### The question and the short answer
- **The question:** should Nokaru add an eating-window timer like MyFitnessPal, Cronometer and Lose It!?
- **Recommendation: defer.**
  - The evidence says time-restricted eating works about as well as a daily calorie cut, not better.
  - Fasting is associated with eating-disorder symptoms. It needs medication, pregnancy and diabetes caveats Nokaru can't check.
  - A timer with streaks or countdowns cuts against the calm anti-goals.
  - If the owner wants it, the least risky version is a **descriptive** line in History, off by default: "First meal 11:40 · last meal 19:15" from logged meal times. No timer, no target window, no notifications.

### What the app does today
- **No fasting or eating-window feature** (internal).
- **Meals have times** (`eatenAt`, used in meals-write.md's mapping) and slots, so an eating window could be **derived** from logs with no new data (internal).
- **Reminders follow the reminder budget** (reminder-budget.md). Health-copy.md §7 forbids notifications about health values (internal).

### Evidence it helps
| Finding | Label | Confidence |
|---|---|---|
| A 99-trial network meta-analysis: every fasting pattern and continuous restriction beat eating freely. Time-restricted eating (TRE) was **not better** than continuous restriction. Certainty mostly low to moderate (Semnani-Azad 2025, BMJ). | peer-reviewed (network meta-analysis) | moderate |
| Fasting diets overall matched continuous restriction, and adherence above 80% held only in trials under 3 months (Elortegui Pascual 2023). | peer-reviewed (meta-analysis) | low–moderate |
| TRE added to calorie restriction gave about 1 kg more loss in some pooled analyses (Sun 2023, 8 RCTs: −1.4 kg). Others found no meaningful extra benefit, and a small fat-free-mass loss (Sun 2025). | peer-reviewed (meta-analyses) | low |
| 12 weeks of noon–8 pm eating, without counting, didn't beat three meals a day: −0.26 kg difference (Lowe 2020, TREAT, n = 116, run through an app). | peer-reviewed (RCT, null) | moderate |
| 12 months: the same calorie target with or without an 8-hour window gave no significant difference (Liu 2022, NEJM, n = 139). | peer-reviewed (RCT, null) | moderate–high |
| 12 months: 8-hour TRE beat control and matched a 25% daily cut. Both groups ate about 400 kcal a day less (Lin 2023, n = 90; small, unblinded). | peer-reviewed (RCT) | low–moderate |
| An early window (7 am–3 pm) on top of restriction added about 2.3 kg over 14 weeks (Jamshed 2022, n = 90). | peer-reviewed (RCT) | low–moderate |
| **Eating disorders:** intermittent fasting in the past year was linked to eating-disorder symptoms in Canadians aged 16–30 (Ganson 2022, n = 2,762, cross-sectional). Fasting predicted later symptoms over 8 months (He 2025, n = 491). Trials, which screen out eating disorders, saw no change in questionnaire scores (Vizthum 2023 review). | peer-reviewed (cross-sectional, cohort, review) | moderate for association; causation unknown |
| **Diabetes medication:** low blood sugar is the main risk on insulin or sulfonylureas. Guidance says to agree medication changes with the care team before fasting (Diabetes UK, reviewed 2026-08-28; IDF-DAR 2021 Ramadan guidelines, abstract only). In a trial, 2-day-a-week fasting roughly doubled hypoglycaemia on glucose-lowering drugs even after dose changes (Corley 2018). | guideline; peer-reviewed (RCT) | moderate |
| **Pregnancy:** UK advice doesn't recommend intentional weight loss in pregnancy (SACN summary, 2026-02-03). Observational Ramadan studies show slightly lower birthweight (Giorno 2025). No fasting-specific breastfeeding guideline was found. | guideline; peer-reviewed (meta-analysis of observational studies) | low–moderate |
| **Long-term signal:** in NHANES, eating windows under 8 hours were associated with higher cardiovascular mortality (Chen 2025, HR 2.35, observational, possible confounding; first shown as a 2024 AHA abstract). Another NHANES analysis found a U-shape with the lowest risk around 11–12 hours (Mao 2025). | peer-reviewed (cohort) | low (observational) |

**Reading (inference):** nothing here suggests a timer would add to what Nokaru's daily target already does. The safety groups are exactly the users the app can't identify. Per health-copy.md, Nokaru must not name conditions, so the app couldn't even say who should avoid it in specific terms.

### What comparable apps do (checked 2026-12-03)
- **MyFitnessPal:** the Intermittent Fasting tracker is Premium only (vendor-doc, the Free vs Premium table).
- **Cronometer:** the Fasting Timer is Gold only: schedule, history and chart overlay (vendor-doc, Gold page; blog 2023-04-11).
- **Lose It!:** Intermittent Fasting is listed under Premium features (store-listing, v18.6.305).
- **Zero:** the basic timers, streaks and trends are free; presets, a "Fat-Burning Mode" and longer charts are paid (store-listing, v8.1.1).

  Note: Nokaru's health copy rules out "fat-burning zone" (health-copy.md §2) and streaks.
- **Reading:** the trackers treat fasting as an upsell. A fasting-first app builds streaks around it, which conflicts with Nokaru's anti-goals.

### Permissions
- None. A countdown notification would need `POST_NOTIFICATIONS` (already declared) and would count against the reminder budget.

### Privacy
- **Option A (descriptive line):** no new data. It's computed on the device from meal times.
- **A timer (B or C):** a fast start and end time per day would become new stored data and need a privacy-page line.
- **Claude connector:** derived times could be added to `get_days` in the `meals` area. A stored fasting log would need its own area.

### MCP parity
| Tool | Area | Level |
|---|---|---|
| A: `get_days` gains `firstMealAt` / `lastMealAt` | `meals` | read |
| B/C only: `start_fast`, `end_fast`, `list_fasts` | `fasting` (new) | write / read |

### What the user sees on the cover screen
- **A (if built):** in History › a day, one line: "First meal 11:40 · last meal 19:15". The week view shows "Usual first meal around 11:30". Off by default; Settings › History › **Show meal times** is a 48 dp switch with its label. No target, no colours, no countdown.
- **B/C:** a ring timer is the conventional UI. It's a "gauge with a target", which health-copy.md §3 rules out for health values. That's another reason to defer.

### Options
| Option | What the user sees | For | Against | Owner | Size |
|---|---|---|---|---|---|
| **A. Descriptive meal-time line, off by default (if anything)** | First and last meal times in History | No new data; no target; no notification | Not a "fasting feature" | App 3 | S |
| B. A simple start/stop eating-window timer | A timer on Today | Matches the other trackers | Gauge and target framing; ED association; medication and pregnancy caveats Nokaru can't check | App 3 + Server + Site | M |
| C. B plus scheduled windows and reminders | Windows, reminders, history | Full parity | All of B's concerns, plus reminder budget pressure | App 3 + Server + Site | M–L |
| **D. Defer (recommended)** | — | Consistent with the evidence and anti-goals | Feature-gap list stays open | — | — |

**Recommended:** D. If the owner wants something, A.

---

## 5. Water and weight writes to Health Connect

### The question and the short answer
- **The question:** should Nokaru write water (`HydrationRecord`) and typed weigh-ins (`WeightRecord`) to Health Connect, so Samsung Health or Google Health can show them? Meal writes are in [meals-write.md](../health-connect/meals-write.md) (#521, parked 2026-12-02) and aren't repeated here.
- **Recommendation: build, after P4's `WRITE_EXERCISE` ships.** P4 sets the first-write pattern: allowlist, Security review and privacy wording. Each type is a setting, off by default (spec §11), writing **only entries the user made in Nokaru**. **App 2 + Site, S–M.**

### What the app does today
- **Nokaru writes nothing to Health Connect in release builds (internal):**
  - `app/plugins/withHealthPrivacyRationale.js` puts only `HEALTH_READS` in the main manifest. `WRITE_WEIGHT` is a **dev-only** sample writer (`DEV_WRITES`), in the debug manifest under `NOKARU_HC_DEV_WRITE=1`.
  - `scripts/release/manifest-allowlist.json` pins the release manifest. It lists `READ_WEIGHT` and other reads, and no `health.WRITE_` permission. Its `_about` notes say a PR that adds a permission updates the file in the same PR, under Security review.
  - The privacy page says Nokaru "only reads from it, and writes nothing", and "Nokaru doesn't write your weight to Health Connect" (`privacy.astro`).
- **Weight reads (P3) already skip Nokaru's own records:** `readWeights.ts` uses `isOwnPackage` (`app.nokaru` and `app.nokaru.*`), with a comment that this holds "even once Nokaru writes weight". The only exception is dev samples (`importable`) (internal).
- **Weigh-in sources:** `WeightSource` is `manual | photo | health_connect` (`schemas.ts`) (internal).
- **Water:** `water-entries` store `amountMl`, `loggedAt` and `localDate`. `source` is only `manual`; `health_connect` is reserved ([water.md](../contracts/water.md)). Nokaru doesn't read hydration (internal).
- **Planned writes:** only `WRITE_EXERCISE` (P4; permission-audit-2026-12.md §2) (internal).

### Evidence it helps
- **No health-outcome evidence applies.** This is interoperability, not an intervention (inference).
- **Value:**
  - Google Health reads hydration and weight from Health Connect (unverified: a search summary of its help page).
  - Samsung Health's handling of other apps' hydration and weight isn't documented. Test on the owner's phone, as meals-write.md §5 plans for meals (inference).
- **Google's write guidance (vendor-doc, read 2026-12-03):**
  - **Data read from Health Connect shouldn't be written back.** Imported data is the other app's to write. So imported weigh-ins (`source: health_connect`) must never be written.
  - Upsert by `clientRecordId`, with a `clientRecordVersion` that must rise on every edit.
  - `recordingMethod` and device type are mandatory from connect-client 1.1.0-rc01. Use manual entry here.
  - Don't default the zone offset to UTC.
  - Write in the foreground after the change, or in a one-off WorkManager job.
- **Double counting (vendor-doc via record-types.md):**
  - Health Connect de-duplicates only Activity and Sleep. Hydration is an interval amount **summed across apps**, so water logged in two apps doubles in other apps' totals.
  - Weight isn't de-duplicated either (readWeights.ts says so). A typed weigh-in that also came from a scale shows twice elsewhere.
  - Both need a one-line warning, and the setting stays off by default.

### What comparable apps do
- **Cronometer:** exports Water and Weight (and nutrition and more) to Health Connect, and imports weight (vendor-doc, blog 2024-02-07).
- **MyFitnessPal:** water logged there syncs to Health Connect, one way (unverified: a search summary; the help page returned 403).
- **Lose It!:** its Health Connect page lists weight, steps, nutrition and exercise, but not hydration (unverified: search summary; the page returned 403).

### Permissions
- **New:** `android.permission.health.WRITE_HYDRATION` and `android.permission.health.WRITE_WEIGHT`, each asked when its switch is turned on.
- **No new reads.** `READ_WEIGHT` already exists. `READ_HYDRATION` isn't needed. If it's ever added, it needs the same `isOwnPackage` skip.
- **Release gates (internal, permission-audit-2026-12.md; api.md §11):**
  - `manifest-allowlist.json` gains both entries in the same PR, with an `_about` note, under Security review.
  - The `withHealthPrivacyRationale` test's "no `health.WRITE_` in main" rule changes. P4 will already have changed it for `WRITE_EXERCISE`, which is why this waits for P4.
  - The Play **Health apps declaration** adds both types under "Nutrition and weight management", one justification line each:
    - "Writes water the user logs in Nokaru, when they turn this on, so other health apps can show it."
    - "Writes weigh-ins the user types in Nokaru, when they turn this on, so other health apps can show them."
  - **Data safety:** no change to "collected". Writing to the on-device store at the user's request isn't sharing by Nokaru (inference; check the Console wording when submitting).

### Privacy
- **Data that leaves Nokaru:** water amounts and times, and typed weigh-ins with their times, go into the phone's Health Connect store. Any app the user allows can read them there. Nothing new is stored on the server.
- **Site privacy page:** yes, live **before** the build ships (health-copy.md §10 checklist):
  - change "only reads from it, and writes nothing";
  - change the weight bullet's "doesn't write your weight";
  - add: "If you turn on **Share water with Health Connect** or **Share weigh-ins with Health Connect**, Nokaru writes the water you log, or the weigh-ins you type, to Health Connect on this phone, where other apps you allow can read them. Weigh-ins Nokaru read from Health Connect are never written back."
- **Claude connector:** unchanged. Health Connect settings are per phone and never writable over the connector (`HEALTH_AREAS` are read only).

### MCP parity
- **The writes themselves:** no tool. The switch is a per-phone Android permission. The connector can't grant it, and `health_connect` is never `write` (consent-areas.ts).
- **Gap found:** the `water` area exists at `read` (`mcp-areas.ts`), but **no tool reads or logs water** (`TOOL_AREAS`). For parity:

| Tool | Area | Level |
|---|---|---|
| `list_water` (entries for a day or range, plus the goal) | `water` | read |
| `log_water` (amount in ml, time ≤ 30 days back, the same cap of 100 a day) | `water` (raise `AREAS.water` to `write`) | write |
| `delete_water` (tombstone, undoable) | `water` | write |

- A water entry Claude logs is an ordinary entry, so it's written to Health Connect the next time the app opens, if the switch is on (inference, as meals-write.md §2).

### What the user sees on the cover screen
- **Settings › Health Connect gains two switch rows** (48 dp, label on the left):
  - **Share water with Health Connect.** Subtitle: "Other apps that count water may show it twice if you log there too."
  - **Share weigh-ins with Health Connect.** Subtitle: "Only weigh-ins you type here. Ones from your scale stay with your scale's app."
- **Turning a switch on** opens Health Connect's permission sheet for that one type. If it's refused, the row says "Not allowed. Manage access" in words, as api.md §11's settings UX expects.
- **Backfill:** after it's granted, a one-time choice: **Share the last 30 days** or **From now on**, two full-width buttons.
- **No colour-only states.** At 200% text, subtitles wrap under the label and the switch stays at its 48 dp target.

### Options
| Option | What the user sees | For | Against | Owner | Size |
|---|---|---|---|---|---|
| **A. Two switches, off by default, typed entries only, after P4 (recommended)** | The two rows above | Small; reuses P4's write plumbing; respects Google's no-write-back rule | Duplicates in other apps if the user logs in two places | App 2 + Site; Security review | S–M |
| B. One "Share water and weight" switch | One row | Simpler UI | One permission refusal blocks both; less control | App 2 + Site | S |
| C. Water only | One row | Weight already flows from the scale to Health Connect for scale users | Typed-only weigh-ins stay invisible elsewhere | App 2 + Site | S |
| D. Defer with meals (parked) | — | One Play declaration pass for all writes | Leaves the feature-gap row open | — | — |

**Recommended:** A. Ship it with or after P4, and pair it with the owner's Samsung Health test (does Samsung show other apps' water and weight?).

---

## Open questions for the PM, then the owner

**Decided (owner, 2026-12-03):** the owner accepted the recommendation on every (owner) question below:
- **Q1:** the 10-question form first, in its own `food_profile` area; the Claude interview later, over the connector.
- **Q2:** a new **eating-disorder setting** hides the taste profile, the better-order cards and any fasting line. It's never on the connector.
- **Q3:** a new `recipes` area.
- **Q4:** community sharing waits for more users or a second moderator.
- **Q6:** fasting is deferred.


Each question is marked **(owner)** or **(routine)**: the PM decides the routine ones.

1. **(owner) Taste profile:** a 10-question form first (A), with the Claude interview only over the connector (C)? And should the profile get its own consent area (`food_profile`)?
2. **(owner) Eating-disorder skip:** there's no flag in code today. Should the taste profile, better-order cards and any fasting line be hidden behind a profile setting, as the design spec's §10 suggests? This needs the spec owner's reading.
3. **(owner) Recipe tools' area:** a new `recipes` area (recommended), or the `meals` area as user-recipes.md §9 says?
4. **(owner) Community sharing:** defer until when: a user count, or a second moderator?
5. **(routine) Better orders:** add `placeKey` to receipt meals now (Server, S), so detection has data when the card is built?
6. **(owner) Fasting:** confirm defer. If the owner wants something, is the descriptive meal-time line (A) enough?
7. **(routine) Health Connect writes:** wait for P4, then water and weight as one PR? And the owner's Samsung Health check first?
8. **(routine, with Security) Water over MCP:** raise the `water` area to `write` and add `log_water` / `list_water` (it's in no tool today)?

## Build notes (Security's review of #575)

- **Recipe tools:** a new `recipes` consent area, and a cost review before `create_recipe` and `update_recipe` (each can trigger an estimate).
- **`food_profile`:** kept out of the consent presets.
- **Health Connect writes:** idempotent by `clientRecordId`, with edits and deletions (tombstones) carried through to the written record.
- **Water writes over the connector:** raise `AREAS.water` to `write`. Existing grants keep their stored `read`, so writing water needs a fresh consent at write; legacy grants never include water (`NOT_IN_LEGACY`). Add a test that a `water: read` grant can't call `log_water`.
- **Recipe tools:** never a `share_recipe` or `approve_recipe` tool.
- **The eating-disorder setting:** never on the connector.
- **Health Connect writes:** only for entries the user made in Nokaru, and they stop at sign-out or an account switch.
- **`placeKey`:** a place name only.

## Sources

All read 2026-12-03 unless marked. Peer-reviewed items are from abstracts (PubMed records read through NCBI E-utilities or Europe PMC, because pubmed.ncbi.nlm.nih.gov showed a cookie wall to the fetcher).

| Kind | Source |
|---|---|
| internal | origin/main `ac3eb2e0`: `server/src/shared/schemas.ts` (UserRecipeIngredient, favoriteRecipes/hiddenRecipes, SavedMealUse, PhotoKind, receipt `place`, WeightSource); `server/src/api/user-recipe/content-types/user-recipe/schema.json`; `server/src/api/recipe-import/routes/recipe-import.ts`; `server/src/lib/mcp-tool-areas.ts`; `server/src/lib/mcp-areas.ts`; `server/src/plugins/end-users-mcp/server/lib/consent-areas.ts`; `server/src/services/ledger.ts`; `app/src/features/recipes/prefs.ts`; `app/src/features/health/readWeights.ts` and `ownPackage.ts`; `app/plugins/withHealthPrivacyRationale.js`; `scripts/release/manifest-allowlist.json`; `site/src/pages/privacy.astro` |
| internal | docs on origin/main: `docs/contracts/user-recipes.md`, `recipe-import.md`, `water.md`, `mcp-write.md`; `docs/reference/chain-nutrition.md`, `health-copy.md`, `weekly-budget.md`, `coming-back.md`, `water-and-steps.md`, `reminder-budget.md`, `feature-gap-2026-12.md`; `docs/health-connect/meals-write.md` (#521, parked 2026-12-02), `exercise-write.md`, `permission-audit-2026-12.md`, `api.md` §11, `record-types.md` |
| review | private research food-interview-lessons (method notes only; no personal answers used); the private ideas backlog (Food and recipes; Feature-gap study) |
| peer-reviewed | Glanz K et al. *J Am Diet Assoc* 1998;98(10):1118–26. PMID 9787717 · Dansinger ML et al. *JAMA* 2005;293(1):43–53. PMID 15632335 · Gardner CD et al. *JAMA* 2018;319(7):667–79. PMID 29466592 · Yancy WS et al. *Ann Intern Med* 2015;162(12):805–14. PMID 26075751 · Leavy JM et al. *Nutrients* 2018;10(9):1136. PMID 30134595 |
| peer-reviewed | Crockett RA et al. *Cochrane Database Syst Rev* 2018;2:CD009315. PMID 29482264 · Petimar J et al. *BMJ* 2019. PMID 31666218 · Petimar J et al. *Int J Behav Nutr Phys Act* 2019. PMID 31684961 · Robinson E et al. *Int J Behav Nutr Phys Act* 2023. PMID 36747247 · Breathnach S et al. *Int J Behav Nutr Phys Act* 2022. PMID 35550584 · Bianchi F et al. *Int J Behav Nutr Phys Act* 2023. PMID 37208720 · Schwartz J et al. *Health Aff* 2012. PMID 22323171 · Koutoukidis DA et al. *Int J Behav Nutr Phys Act* 2019. PMID 31174547 · Urban LE et al. *JAMA* 2011. PMID 21771989 (via chain-nutrition.md) |
| peer-reviewed | Semnani-Azad Z et al. *BMJ* 2025;389:e082007. PMID 40533200 · Elortegui Pascual P et al. *Obesity* 2023;31 Suppl 1:9–21. PMID 36349432 · Sun JC et al. *Eur J Clin Nutr* 2023;77(11):1014–25. PMID 37488260 · Sun Y et al. *Int J Behav Nutr Phys Act* 2025;22:121. PMID 41034862 · Lowe DA et al. *JAMA Intern Med* 2020;180(11):1491–9. PMID 32986097 · Liu D et al. *N Engl J Med* 2022;386(16):1495–504. PMID 35443107 · Lin S et al. *Ann Intern Med* 2023;176(7):885–95. PMID 37364268 · Jamshed H et al. *JAMA Intern Med* 2022;182(9):953–62. PMID 35939311 |
| peer-reviewed | Ganson KT et al. *Eat Behav* 2022;47:101681. PMID 36368052 · He J et al. *Int J Eat Disord* 2025;58(1):225–37. PMID 39530408 · Vizthum D et al. *Appetite* 2023;183:106452. PMID 36610542 · Corley BT et al. *Diabet Med* 2018;35(5):588–94. PMID 29405359 · Giorno 2025 *Nutrients* 17(22):3546. PMID 41305597 · Chen M et al. *Diabetes Metab Syndr* 2025;19(7):103278. PMID 40849219 · Mao Z et al. *Aging Cell* 2025;24(11):e70230. PMID 40944446 |
| guideline | Hassanein M et al., IDF-DAR Diabetes and Ramadan Practical Guidelines 2021, *Diabetes Res Clin Pract* 2022;185:109185. PMID 35016991 (abstract only) · Diabetes UK, Fasting (reviewed 2026-08-28): https://www.diabetes.org.uk/living-with-diabetes/eating/fasting · SACN, Nutrition and maternal weight outcomes, summary (2026-02-03): https://www.gov.uk/government/publications/nutrition-and-maternal-weight-outcomes-sacn-report/nutrition-and-maternal-weight-outcomes-sacn-report-summary |
| vendor-doc | AHA newsroom on the 2024 EPI\|Lifestyle abstract (superseded by Chen 2025): https://newsroom.heart.org/news/8-hour-time-restricted-eating-linked-to-a-91-higher-risk-of-cardiovascular-death · NIDDK, Fasting safely with diabetes (expert opinion): https://www.niddk.nih.gov/health-information/professionals/diabetes-discoveries-practice/fasting-safely-with-diabetes |
| vendor-doc | US Copyright Office, Circular 33: https://www.copyright.gov/circs/circ33.pdf · Copyright Office FAQ: https://www.copyright.gov/help/faq/faq-protect.html · *Publications International v. Meredith*, 88 F.3d 473 (7th Cir. 1996): https://law.resource.org/pub/us/case/reporter/F3/088/88.F3d.473.95-3530.95-3485.html · Cookpad terms: https://cookpad.com/us/terms |
| vendor-doc | Noom Welli Meal Planner: https://www.noom.com/support/faqs/using-the-app/daily-features/2025/10/welli-meal-planner-discover-personalized-recipes-in-the-app/ · Noom Your Big Picture: https://www.noom.com/support/faqs/using-the-app/daily-features/2025/10/understanding-your-big-picture-ybp/ · Eat This Much exclusions (updated 2026-05-05): https://help.eatthismuch.com/help/how-do-i-exclude-gluten-dairy-or-other-foods-i-dont-like-slash-want-to-avoid · Samsung Food meal planning: https://www.samsung.com/us/support/answer/ANS10006833/ · MacroFactor: https://macrofactor.com/macrofactor/ · Paprika help: https://paprikaapp.com/help/ios |
| vendor-doc | MyFitnessPal Premium comparison: https://www.myfitnesspal.com/premium · Cronometer Gold: https://cronometer.com/gold · Cronometer fasting blog (2023-04-11): https://cronometer.com/blog/fasting-with-the-cronometer-app/ · Cronometer Health Connect blog (2024-02-07): https://cronometer.com/blog/health-connect · Android Health Connect, Write data: https://developer.android.com/health-and-fitness/guides/health-connect/develop/write-data |
| store-listing | Lose It! (v18.6.305): https://apps.apple.com/us/app/lose-it-calorie-counter/id297368629 · Zero (v8.1.1): https://apps.apple.com/us/app/zero-fasting-food-tracker/id1168348542 · MyFitnessPal (v26.47.0): https://apps.apple.com/us/app/id341232718 · Samsung Food (v5.56.0): https://apps.apple.com/us/app/id1133637674 |
| community | Cronometer forum, Sharing recipes (staff replies 2018–2022): https://forums.cronometer.com/discussion/820/sharing-recipes |
| unverified | Search summaries of the Lose It! (https://loseit.zendesk.com/hc/en-us/articles/47650100219028), MyFitnessPal (https://support.myfitnesspal.com/hc/en-us/articles/10553948248973) and Google Health (https://support.google.com/googlehealth/answer/14237210) Health Connect help pages · Plan to Eat blog on Yummly's closure (2024-12-02) |
| not collected | Lose It! and MyFitnessPal help pages (403 or bot wall); MyFitnessPal meal planner; Mealime; PlateJoy; Allrecipes submission rules; Samsung Food launch release; NICE PH27 (403); ADA Standards of Care fasting text; the IDF-DAR full text; McVay 2016 (not found); the design spec §10 (git-ignored) |
