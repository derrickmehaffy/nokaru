# Lift library: catalogue content, equipment families and barbell safety

Date: 2026-12-07 · Public-safe · Status: for review (Security and QA 3).
Data: `catalog[]` in [server/tests/fixtures/gym/exercise-library.json](../../server/tests/fixtures/gym/exercise-library.json).

This is the Research part of the lift library build. It covers:
- the catalogue's content;
- the equipment families the catalogue needs;
- safety notes for the barbell compound lifts;
- copy for the picker, the keep question, "Not set up at {gym}" and Settings › Gym › Added lifts.

Server builds the generator, schema and storage side. App builds the screens.

**Labels:**
- **guideline:** official guidance or a position stand.
- **peer-reviewed:** a journal paper.
- **review:** a systematic review or independent reviewer.
- **inference:** our own reasoning.
- **internal:** Nokaru code or docs on main.

## 1. The catalogue

- **124 lifts** in `catalog[]`:
  - **26 existing lifts by reference:** the 24 plan, slot and swap lifts, plus the dead bug and bird dog from the finisher. None is defined twice.
  - **98 new entries.**
- **Left out:** cardio, the stretches and the program itself, because they aren't lifts.
- **Also left out:** timed holds and carries (plank, side plank, wall sit, farmer's and suitcase carries). A set records reps, not seconds or metres, so they can't be logged as an added lift. The finisher keeps the plank.

| Body area | Lifts |
|---|---|
| Legs (21) | Leg press *(plan)*, Goblet squat to a bench *(plan)*, Bodyweight box squat *(plan)*, Seated leg curl *(plan)*, Lying leg curl *(plan)*, Back squat (barbell), Smith machine squat, Hack squat (machine), Leg extension (machine), Split squat (dumbbells), Reverse lunge (bodyweight), Walking lunge (dumbbells), Step-up (dumbbells), Rear-foot-elevated split squat (dumbbells), Goblet squat (kettlebell), Sumo squat (dumbbell), Standing calf raise (machine), Seated calf raise (machine), Calf raise (dumbbell), Calf raise (bodyweight), Standing leg curl (cable) |
| Glutes and hips (18) | Dumbbell Romanian deadlift (light) *(plan)*, Glute bridge *(plan)*, Deadlift (barbell), Romanian deadlift (barbell), Hip thrust (barbell), Hip thrust (dumbbell), Single-leg glute bridge, Deadlift (kettlebell), Kettlebell swing, Single-leg Romanian deadlift (dumbbell), Hip abduction (machine), Hip adduction (machine), Glute kickback (cable), Cable pull-through, Back extension (45° bench), Lateral band walk, Glute bridge (band), Hip thrust (Smith machine) |
| Chest (15) | Chest press *(plan)*, Dumbbell bench press *(plan)*, Incline push-up *(plan)*, Bench press (barbell), Incline press (dumbbells), Chest fly (dumbbells), Pec deck (machine), Cable fly, Low-to-high cable fly, Push-up, Push-up from the knees, Dip (chest-leaning), Chest press (band), Floor press (dumbbells), Bench press (Smith machine) |
| Back (21) | Seated row *(plan)*, One-arm dumbbell row *(plan)*, Seated cable row *(plan)*, Band seated row *(plan)*, Lat pulldown *(plan)*, Assisted pull-up machine *(plan)*, Single-arm cable pulldown *(plan)*, Dumbbell pullover *(plan)*, Band pulldown *(plan)*, Bent-over row (barbell), Chest-supported row (dumbbells), Single-arm row (cable), Straight-arm pulldown (cable), Pull-up, Chin-up, Inverted row, Close-grip pulldown, Shrug (dumbbells), Shrug (barbell), Row (kettlebell), Bent-over row (Smith machine) |
| Shoulders (18) | Shoulder press *(plan)*, Seated dumbbell shoulder press *(plan)*, High-incline dumbbell press *(plan)*, Standing dumbbell shoulder press *(plan)*, Band overhead press *(plan)*, Overhead press (barbell), Band pull-apart, Lateral raise (dumbbells), Lateral raise (cable), Reverse fly (machine), Rear-delt fly (dumbbells), Face pull (cable), Front raise (dumbbells), Arnold press (dumbbells), Shoulder press (Smith machine), Pike push-up, Lateral raise (band), Overhead press (kettlebell) |
| Arms (19) | Biceps curl (dumbbells), Hammer curl (dumbbells), Biceps curl (barbell), Biceps curl (EZ bar), Biceps curl (cable), Preacher curl, Incline curl (dumbbells), Biceps curl (band), Concentration curl, Triceps pushdown (cable), Overhead triceps extension (cable), Overhead triceps extension (dumbbell), Lying triceps extension (EZ bar), Bench dip, Triceps kickback (dumbbell), Triceps pushdown (band), Close-grip push-up, Wrist curl (dumbbells), Reverse curl (EZ bar) |
| Core (12) | Dead bug *(plan)*, Bird dog *(plan)*, Cable crunch, Pallof press (cable), Pallof press (band), Hanging knee raise, Knee raise (captain's chair), Woodchop (cable), Reverse crunch, Crunch, Lying leg raise, Kettlebell halo |

| Main equipment family | Lifts |
|---|---|
| `dumbbells` | 32 |
| `cable` | 17 |
| `bodyweight` | 16 |
| `bands` | 11 |
| `barbell` | 9 |
| `kettlebells` | 6 |
| `smith` | 5 |
| `pullup-bar` | 3 |
| `ez-bar` | 3 |
| `lat-pulldown` | 2 |
| `leg-curl` | 2 |
| `calf-raise` | 2 |
| `pec-deck` | 2 |
| `dip-station` | 2 |
| `leg-press` | 1 |
| `chest-press` | 1 |
| `seated-row` | 1 |
| `assisted-pullup` | 1 |
| `shoulder-press` | 1 |
| `hack-squat` | 1 |
| `leg-extension` | 1 |
| `hip-abductor` | 1 |
| `hip-adductor` | 1 |
| `back-extension` | 1 |
| `rack` | 1 |
| `preacher-curl` | 1 |

**What every new entry carries:**
- the same fields as a plan exercise: name, equipment, pattern, muscles, warm-up flag, cues, common mistake and stop-sign refs, plus an `imageId` that defaults to the id;
- `bodyArea`.

**What's derived or kept elsewhere** (the contract in [gym.md](../contracts/gym.md), "Lift library"):
- **`equipmentFamily` and `load`** are derived by the generator from each lift's requirements in `gym-equipment.json`. This PR adds requirements for the 100 lifts that had none: the 98 new lifts and the two core moves, which need nothing.
- **`muscleMap`** comes from `muscle-map.json`, which gains 100 maps.
  - A lift is never mapped to a muscle it doesn't work.
  - Four groups were added after #763 (2026-12-13): `side_shoulders`, `forearms`, `lower_back` and `calves`.
    - The calf raises map to calves, the wrist and reverse curls to forearms, and the lateral raises to side shoulders.
    - The back extension maps to lower back and glutes. The barbell deadlift, RDL and back squat, and the bird dog, add lower back as secondary.
    - Hammer curl adds forearms, and Arnold press adds side shoulders, both as secondary.
  - The plan's 24 main exercises and swaps keep their reviewed maps ([muscle-map.md](muscle-map.md) §2).

**References:**
- A reference is `{ "ref": "<id>", "bodyArea": "…" }`.
- The six plan lifts add nothing else.
- The 18 swaps add the five main-exercise fields they lack: `category`, `pattern`, `muscles`, `warmupSet` and `stopSigns`. A swap's warm-up flag follows its slot's plan lift.
- The two core moves add `category`, `equipment`, `pattern`, `muscles`, `warmupSet`, `cues`, `commonMistake` and `stopSigns`.
  - Their name, image and finisher dose and cue are unchanged.
  - No reference overrides a field its definition already has.

**Warm-up flag:**
- Compound lifts with free weights or a big machine have `warmupSet: true`.
- Isolation lifts have it false.
- The existing Settings › Gym › Warm-up sets switch still decides whether the app shows warm-up sets (internal, #466).

**Stop signs:**
- Every new lift carries the same four refs as a plan lift: cardiac, rhabdo, joint and the statin note.

**What's deliberately not in it:**
- Olympic lifts (cleans, snatches).
- Behind-the-neck presses, upright rows and good mornings, whose risk is high for what they add.
- Nordic curls, ab wheels and other lifts that need a partner, unusual kit or a strong base.

**Progression and rep range:**
- Every entry, the barbell lifts included, uses the plan's double progression in the 10–12 range. The big-jump and back-off rules apply per exercise id, as the design says.
- No entry overrides the rep range (inference).
  - At 3–4 reps in reserve, 10–12 reps on a deadlift or squat is a moderate load. That suits someone new to the lift.
  - Strength gains are similar across a wide range of loads when sets are taken near effort (review, ACSM 2026; research 01 [14][20]).

## 2. Equipment families

Server's equipment PR (#753, merged) added the 15 families below. Before it, `EquipmentProfile` had 14 families: leg-press, chest-press, seated-row, lat-pulldown, leg-curl, shoulder-press, assisted-pullup, cable, dumbbells, bench, bike, elliptical, treadmill and bands. The catalogue needs the new ones. All are additive.

| Family id | Name | Attributes | Needed by |
|---|---|---|---|
| `barbell` | Barbell (plates from the gym's Plates section) | — | barbell-back-squat, barbell-deadlift, barbell-bench-press, barbell-overhead-press … (9) |
| `rack` | Squat rack, power rack or bench-press station | `safeties`: boolean (true = safety arms, pins or straps that catch the bar) | barbell-back-squat, barbell-bench-press, barbell-overhead-press, inverted-row … (5) |
| `smith` | Smith machine | — | smith-squat, smith-hip-thrust, smith-bench-press, smith-row … (5) |
| `ez-bar` | EZ curl bar | — | ez-bar-curl, ez-skullcrusher, reverse-curl (3) |
| `kettlebells` | Kettlebells | `maxLb`: number | kb-goblet-squat, kb-deadlift, kb-swing, kb-row … (6) |
| `pullup-bar` | Pull-up bar | — | pullup, chinup, hanging-knee-raise (3) |
| `dip-station` | Dip station or captain's chair | — | chest-dip, captains-chair-knee-raise (2) |
| `hack-squat` | Hack squat machine | — | hack-squat (1) |
| `leg-extension` | Leg extension machine | — | leg-extension (1) |
| `calf-raise` | Calf raise machine | `variants`: ['standing', 'seated'] | standing-calf-raise, seated-calf-raise (2) |
| `hip-abductor` | Hip abductor machine | — | hip-abduction-machine (1) |
| `hip-adductor` | Hip adductor machine | — | hip-adduction-machine (1) |
| `back-extension` | Back extension bench (45° or 90°) | — | back-extension (1) |
| `pec-deck` | Pec deck / rear-delt fly machine | — | pec-deck, reverse-pec-deck (2) |
| `preacher-curl` | Preacher curl bench | — | preacher-curl (1) |

**Notes for Server:**
- **`rack.safeties`** is what makes the back squat and the bench press available. A rack without safety arms or pins still allows the overhead press, the shrug and the inverted row.
  - A gym with a bench-press station that has safety arms should record it as `rack` with `safeties: true`.
  - "Not set up at {gym}" then explains the gap (§4).
- **Load class:** the generator derives `load` from families. The new families are all `external`, except:
  - `pullup-bar` and `dip-station`, which are bodyweight, like `bench`. They join the generator's no-load set.
  - Lifts with an empty requirements list are bodyweight, as today.
- **Who adds them:** Server's equipment PR (#753) added the families, their schema and the presets to `gym-equipment.json` and `EquipmentProfile`. This PR adds only the lifts' requirements.
- **Plates:** `barbell` has no plate attribute. Plates come from the gym's existing Plates section.
- **Presets:** `big-box` should gain barbell, rack (with safeties), smith, ez-bar, kettlebells, pullup-bar, dip-station, hack-squat, leg-extension, calf-raise (both variants), hip-abductor, hip-adductor, back-extension, pec-deck and preacher-curl. The other presets are unchanged (inference: hotel and home gyms rarely have them).

## 3. Barbell compound lifts: guidance for someone new to them

**The five lifts:** deadlift, back squat, bench press, overhead press and barbell row. The Romanian deadlift (barbell) is treated the same way, because it loads the lower back like the deadlift.
- Each has cues, a common mistake and a `startingLoad` line.
- Each carries `tierNote: "tierNotes.barbell-compound"`, a path to `readiness.tierNotes` in the fixture (§3.3).

### 3.1 What the evidence says

- **Free weights aren't needed, and they aren't riskier as a group.**
  - Machines and free weights give similar strength and size gains in beginners (research 01 [23]).
  - Traditional strength training has among the lowest injury rates of the resistance-training styles. The rate is about 1–4 injuries per 1,000 hours even in competitive powerlifting, and the shoulder, lower back and knee are the usual sites (review: Keogh & Winwood 2017; Serafim 2023).
  - So the barbell lifts are offered as options, never pushed.
- **The real barbell-specific risk is a bar you can't get out from under.**
  - Most bench-press injuries in US emergency-department data were to the face, neck or chest, after losing control of the bar.
  - Most weight-training deaths in the same period were asphyxia, nearly all on the bench press (CPSC estimates, cited in a 2021 forensic case report).
  - That's why the bench press and back squat **require a rack with safeties** (§2), and their first cue is to set them.
- **Heavy lifting raises blood pressure briefly, and holding your breath raises it further.**
  - In a classic study of trained lifters, a heavy double-leg press with a held breath (Valsalva) produced very high peaks (peer-reviewed: MacDougall 1985).
  - Breathing out during the lift lowered the peak considerably compared with holding the breath (peer-reviewed: 1995 follow-up).
  - Every barbell compound has the cue "Breathe out as you push or pull; don't hold your breath through the whole rep". The Smith bench press has it too.
  - At 10–12 reps with 3–4 in reserve, loads stay well below the near-maximal range where a brief breath-hold becomes hard to avoid (inference from the same work).

### 3.2 Starting weight

The first-time starting-weight sheet stays as it is. The barbell entries' `startingLoad` text says to:
- **start with the empty bar** (a standard bar is about 20 kg or 45 lb; many gyms also have lighter bars);
- **raise the deadlift and RDL on blocks or plates** so a light bar starts at mid-shin;
- **add a small plate each side per set** only while every rep looks the same;
- **stop at a weight you could lift about 15 times,** then do 10–12 reps with 3–4 left, the same rule as the plan's week 1.

The plan's 10% big-jump rule then handles the jumps naturally: the smallest jump on a bar is two of the smallest plates.

### 3.3 Tier note (`readiness.tierNotes.barbell-compound`), agreed with Security on #763

The readiness tiers stay as they are:
- **hold:** there's no gym plan, so there's no Add a lift.
- **refer** and **caution:** unchanged.

The proposal adds one note for lifts with that `tierNote`:

| Tier | Behaviour |
|---|---|
| none | The lift is offered like any other. Its info view shows the cues and the common mistake. |
| caution (bone or joint issue) | Every time the lift is added on a caution day, whatever its history (the tier is about today: the PM, after Security on #790), a one-screen note shows before it's added: start with the empty bar, skip it if it hurts, and machines work just as well. The user taps **Add it** or **Pick another**. A first time is titled `tierNote.barbell.title`; a lift done before, `tierNote.kept.title`. |
| refer (known condition or medication) | The same note, plus this line: heavy barbell lifts raise blood pressure more than most machine lifts, so check with your doctor or exercise professional first. **Pick another** is first in focus order. |

**A lift that comes in at Start** (a kept lift, or one from a repeated session) isn't picked, so the note can't come before an add. On every caution or refer day, whatever the lift's history (the PM, after Security on #789), the same note shows the first time its card opens that day. Its buttons are **Keep it today** and **Skip it today**; on a refer day **Skip it today** is first. The answer holds for the session.

- **No hard block** (inference). The refer tier already lets the plan run, and these lifts aren't more dangerous than the plan's machines at the same effort. The breath-hold and the pinned bar are what differ, and the cues and safeties address them.
- **If Security prefers it,** a stricter option is to hide the six barbell compounds in the refer tier.

**The statin note: no change.**
- It's about muscle pain that isn't explained by a workout.
- The risk factor for exertional muscle breakdown is a large amount of unaccustomed work, especially lowering a weight under load.
- The empty-bar start and the 10–12 range at 3–4 in reserve keep the first sessions small.
- The existing `care.rhabdo` and `note.statin` refs are on every barbell entry.

## 4. Copy deck

These follow the gym deck's tone rules: calm, short enough to read mid-set, no hype. `{lift}` is the catalogue name and `{gym}` the gym's name.

### Add a lift (row and picker)

| Key | Copy |
|---|---|
| `lift.add.row` | Add a lift |
| `picker.title` | Add a lift |
| `picker.search` | Search lifts |
| `picker.area.all` | All |
| `picker.area.legs` | Legs |
| `picker.area.glutes-hips` | Glutes and hips |
| `picker.area.chest` | Chest |
| `picker.area.back` | Back |
| `picker.area.shoulders` | Shoulders |
| `picker.area.arms` | Arms |
| `picker.area.core` | Core |
| `picker.equip` | Equipment |
| `picker.equip.any` | Any equipment |
| `picker.group.here` | At {gym} |
| `picker.group.notSetUp` | Not set up at {gym} |
| `picker.group.notSetUp.sub` | You can still pick these. |
| `picker.addEquip.ask` | {gym} doesn't have {equipment} in its list. Add it? |
| `picker.addEquip.yes` | Add to {gym} |
| `picker.addEquip.no` | Just pick the lift |
| `picker.empty` | No lift matches "{query}". |
| `picker.empty.sub` | Try another word, or clear the filters. |
| `picker.empty.clear` | Clear filters |
| `picker.a11y.lift` | {lift}, {area}, {equipment} |

### Keep it for later?

| Key | Copy |
|---|---|
| `keep.ask` | Keep {lift} in your next sessions? |
| `keep.today` | Just today |
| `keep.keep` | Keep it |
| `keep.kept` | {lift} will be in your next sessions. |
| `keep.kept.where` | Change this in Settings › Gym › Added lifts. |

`keep.today` is the default and first in focus order, as the design says.

### In the session

| Key | Copy |
|---|---|
| `lift.added.badge` | Added |
| `lift.added.kept.badge` | Kept |
| `lift.menu.removeToday` | Remove from today |
| `lift.menu.stopAdding` | Stop adding this |
| `lift.menu.stopAdding.done` | {lift} won't be added to your next sessions. |
| `lift.notSetUp` | Not set up at {gym} |
| `lift.notSetUp.sub` | Skipped today unless you add the equipment or do it anyway. |
| `lift.notSetUp.sub.gated` | Skipped today unless you add the equipment. |
| `lift.notSetUp.addEquip` | Add equipment |
| `lift.notSetUp.anyway` | Do it anyway |
| `lift.firstTime.start` | First time? Start with the empty bar. |

`lift.firstTime.start` shows only for barbell entries with no history, in the lift card's first-time block (the app's starting-weight guidance, shown until the lift has a weight), before the line on how to pick a weight. `lift.notSetUp.sub.gated` is the row's line for a lift behind the safeties question, which offers no **Do it anyway**.

### Tier note (§3.3)

| Key | Copy |
|---|---|
| `tierNote.barbell.title` | Before your first {lift} |
| `tierNote.barbell.body` | Start with the empty bar and add weight slowly. Skip it if it hurts. Machines build strength just as well. |
| `tierNote.barbell.refer` | Heavy barbell lifts raise blood pressure more than most machine lifts. Check with your doctor or exercise professional first. |
| `tierNote.barbell.breath` | Breathe out as you push or pull. |
| `tierNote.barbell.add` | Add it |
| `tierNote.barbell.other` | Pick another |
| `tierNote.kept.title` | Before your {lift} today |
| `tierNote.kept.keep` | Keep it today |
| `tierNote.kept.skip` | Skip it today |

### Settings › Gym › Added lifts

| Key | Copy |
|---|---|
| `settings.gym.added` | Added lifts |
| `settings.gym.added.sub` | Lifts you chose to keep. They come after your plan lifts in every session. |
| `settings.gym.added.empty` | No added lifts. Add one during a gym day with "Add a lift". |
| `settings.gym.added.remove` | Remove |
| `settings.gym.added.removed` | Removed {lift}. |
| `settings.gym.added.undo` | Undo |
| `settings.gym.added.a11y.remove` | Remove {lift} from your next sessions |

Removing a kept lift happens at once, with Undo. It's reversible: past sets stay in History either way.

## 5. Sources

| Source | Label |
|---|---|
| Research 01 (exercise), refs [14] ACSM 2026 position stand, [20] RIR, [23] machines vs free weights: the internal library on main's research basis | review / guideline |
| Keogh JWL, Winwood PW. The epidemiology of injuries across the weight-training sports. *Sports Med* 2017;47(3):479–501. https://pubmed.ncbi.nlm.nih.gov/27328853/ | review |
| Serafim TT et al. Which resistance training is safest to practice? A systematic review. *J Orthop Surg Res* 2023. https://pubmed.ncbi.nlm.nih.gov/37046275/ | review |
| Tung MJ et al. Injuries in weightlifting and powerlifting: an updated systematic review. *BMJ Open Sport Exerc Med* 2024. https://pubmed.ncbi.nlm.nih.gov/39650568/ | review |
| A case of fatal asphyxia by a barbell during a bench press (2021), citing CPSC estimates for 2002 and 1999–2002. https://www.mdpi.com/2673-6756/2/1/1 | peer-reviewed |
| MacDougall JD et al. Arterial blood pressure response to heavy resistance exercise. *J Appl Physiol* 1985;58(3):785–90. https://pubmed.ncbi.nlm.nih.gov/3980383/ | peer-reviewed |
| Narloch JA, Brandstater ME. Influence of breathing technique on arterial blood pressure during heavy weight lifting. *Arch Phys Med Rehabil* 1995;76(5):457–62. https://pubmed.ncbi.nlm.nih.gov/7741618/ | peer-reviewed |
