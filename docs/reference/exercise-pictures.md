# Exercise pictures: what's open, and options

**The question:** today every exercise has a "What it looks like ↗" link that opens a DuckDuckGo image search. Is there now a way to show a picture or a short demo **inside** the app that is:
- openly licensed;
- not AI-generated (the owner tried an image model and turned the results down);
- readable on the Fold's cover screen?

**Where this starts:**
- Earlier research covered still images (Everkinetic line drawings, wger photos, free-exercise-db, commissioning) and is summarised in §2.
- The owner's standing decision is **no pictures for now, with an image search link per exercise**. This brief adds what's new; changing that decision is the owner's call.

**The short answer:**
- **New: wger has 176 exercise videos, all CC BY-SA 4.0 by one author.** They match **16 of the 34 ids** (12 close, 4 variants), mostly the machines and dumbbell moves. They're 1080p and 3–21 MB each, so they'd need trimming to short loops before bundling, and the author's identity needs checking before anything ships.
- **New: a non-AI route to a full, consistent set.** Pose a **MakeHuman** figure in Blender and render it: its assets are CC0, and the project claims nothing over renders. Nokaru would own the poses. It's the only route that covers all 34 ids in one style without paying an illustrator.
- **On the cover screen,** a picture fits at full width (360 dp, about 1080 px). A demo should start as a still frame and play on tap, because a looping animation longer than 5 seconds needs a pause control.

Checked 2026-12-02. Labels:
- **vendor-doc:** an API, repository or library documentation.
- **standard:** W3C WCAG 2.2.
- **review:** earlier project research, re-summarised.
- **unverified:** not confirmed from a primary source.
- **inference:** our own reasoning (not legal advice).

## 1. What the app does today (main)

- `ImageSearchLink` ("What it looks like ↗") is on each gym-day exercise, each swap and the cardio cards. It's a link with a 48 dp target, spoken as "Search images of …, opens browser".
- The query is a **fixed, curated string per library id** (`imageSearch.ts`, 34 ids, checked by a test), never user or gym data.
- The library still has an `imageId` on each entry, so pictures could be mapped 1:1 later.
- **SEC-038** (the lint rule in `app/eslint.config.js`) forbids rendering SVG markup at runtime. Pictures would be raster (WebP), or SVG compiled into components at build time.

## 2. Sources

| Source | What it has | Licence | Fit for us | Label |
|---|---|---|---|---|
| **wger videos** | 176 videos, all by one credited author ("Goulart"). H.264 MP4, 1920×1080, 5.7–45.9 s, about 3–21 MB | **CC BY-SA 4.0** on every video (`license` = 2). The author URL is blank on all. | Matches for 16 of 34 ids: 12 close, 4 variants (table below). No cardio, core or stretch moves. | vendor-doc (wger API, 2026-12-02) |
| **Everkinetic** line drawings | Two-frame line art, about 290 exercises | CC BY-SA 4.0 (repo); 3.0 on Commons | 15 of 34 ids. Used briefly as placeholders, then dropped by the owner for the search link | review (research 17 and 29) |
| **wger images** | 395 mixed-style images | Mostly CC BY-SA; some blank authors, some AI-flagged, some laundered | Only single images that pass vetting; the styles don't match | review (research 17) |
| **free-exercise-db** | 873 exercises, two JPEGs each | Unlicense on the repo, but the images were scraped | **Don't use** | review (research 17) |
| **Wikimedia Commons** animations | No exercise-animation category. A file search finds generic stock-style GIF loops | Per file; not checked | Not a usable set | vendor-doc (Commons API); licences unverified |
| **MakeHuman + Blender** (make our own) | A parametric human model; we pose it and render it | Assets **CC0 1.0**. The project "makes no claim whatsoever" over exports and renders. | All 34 ids, one style, no AI | vendor-doc (MakeHuman `LICENSE.md`, read on GitHub) |

**wger videos against the library** (wger exercise names; ✓ close, ~ a variant):

| Our id | wger video | | Our id | wger video |
|---|---|---|---|---|
| leg-press | ✓ Leg Press | | db-row | ✓ Single-arm dumbbell row |
| chest-press | ✓ Flat Machine Press | | db-pullover | ✓ Dumbbell pullover |
| seated-row | ✓ Seated Row (Machine) | | db-shoulder-press | ✓ Shoulder Press, Dumbbells |
| cable-row | ✓ Seated Cable Row | | high-incline-db-press | ~ Incline Bench Press, Dumbbell |
| lat-pulldown | ✓ Lat Pull Down | | assisted-pullup | ~ Pull Ups on Machine |
| seated-leg-curl | ✓ Leg Curls (sitting) | | db-rdl | ~ Romanian Deadlift |
| lying-leg-curl | ✓ Leg Curls (lying) | | glute-bridge | ~ Hip Thrust |
| shoulder-press | ✓ Shoulder Press, on Machine | | db-bench | ✓ Dumbbell bench press |

- **No video:**
  - goblet and box squats (only barbell squats);
  - incline push-up;
  - the band moves;
  - single-arm cable pulldown;
  - standing dumbbell press;
  - cardio, core and stretches.
- **The ~ rows are different set-ups:** for example, wger's hip thrust is done against a bench, while the glute bridge is on the floor. A variant shows the movement, not the same exercise, so B's real coverage is the 12 close matches.
- The match is by name only. **The videos weren't watched**, so whether each one shows the move well is unverified.

## 3. What each route would take

### Licences and credits (inference, building on research 17)

- **CC BY-SA files** (wger videos, Everkinetic) can ship as **separate asset files** next to the AGPL code: AGPL §5's aggregate clause.
  - They keep their own licence and need a credit: author, licence link, source, and "modified" if trimmed or recoloured.
  - Trimming a clip or turning it into a loop is likely an adaptation, so the result stays CC BY-SA. Re-encoding alone probably isn't one (unverified).
- **Credits screen:** Settings › About › Image credits, generated from a per-file metadata sidecar. A CI check fails any asset without a licence row.
- **Before shipping any wger video:**
  - confirm who "Goulart" is and that the videos are their own work (the author URL is blank);
  - spot-check that the person filmed agreed to publication, for example on the uploader's wger profile or the wger forum (unverified).
- **MakeHuman renders** have no share-alike or credit duty. Nokaru could dedicate them **CC0** like its own work.
  - Community-contributed MakeHuman assets (some skins and clothes) may carry other licences. Use only the bundled CC0 assets (unverified for community assets).

### Sizes on the cover screen (inference)

- **The cover is 360×840 dp, about 1080 px wide** (dev-environment.md). A full-width picture of 360×200 dp is about 1080×600 px.
- **A still in WebP** is likely tens of KB. All 34 ids, two frames each, would be roughly 2–5 MB of APK.
- **A 3–5 s loop** at that size as animated WebP or MP4 is likely a few hundred KB. 16 wger clips would add roughly 3–6 MB. Streaming the clips from wger instead would send the user's IP address to a third party, so bundling (or serving them from Nokaru's own server) is the privacy-safe choice.
- **The inner screen** shows the same asset at its natural size beside the set list.

### Motion and accessibility

| Rule | What it means here | Label |
|---|---|---|
| **WCAG 2.2.2 Pause, Stop, Hide** | Motion that starts on its own, lasts **more than 5 s** and runs beside other content needs a pause, stop or hide control | standard |
| **Reduce motion** | `AccessibilityInfo.isReduceMotionEnabled()`. On Android, the event docs tie it to "Animation off" in Developer options | vendor-doc; the Android mapping of the query is unverified |
| **Animated WebP on Android** | React Native's `Image` needs Fresco's `animated-webp` module when the app builds native code, which Nokaru's dev builds do. `expo-image` (not a dependency today) documents animated WebP. | vendor-doc |

**So:** show the **first frame as a still**, with a "Play ▸" button (48 dp) that plays the loop a few times and stops. With reduce motion on, it never auto-plays.

- **Alt text:** "Leg press: push the platform away until the legs are almost straight". This reuses the existing cues, so TalkBack users get the same information.
- **Never colour-only.** Follow the accessible-charts rules for any arrows or highlights.

## 4. Options for the owner

| Option | What the user sees | For | Against | Size and owner |
|---|---|---|---|---|
| **A. Keep the image search link** (today) | A link that opens a browser image search | No assets, no licences, any exercise | Leaves the app; the results vary and can show bad form; a query goes to DuckDuckGo | none |
| **B. wger video loops for the 16 matched ids**, with the search link kept for the rest | A still with "Play ▸" on those exercises | Real people on real machines; free; filmed by a human, not generated | CC BY-SA credits; author vetting first; half coverage; the clips must be trimmed and hosted by us | **M**: App 1 (player, credits) and Research (vetting) |
| **C. MakeHuman renders for all 34 ids** | One consistent 3D figure: start and end stills, optionally a short loop | Full coverage, one style, CC0, no AI | Someone has to pose 34 moves well, so there's a quality risk; it's a new skill for the team; a 3D look, not a photo | **L**: a design or modelling session, then App 1 |
| **D. Everkinetic line drawings for 15 ids** | Two-frame line art | Ready-made | The owner already moved away from it; half coverage | **S–M**: App 1 |
| **E. Commission an illustrator** | A custom set in the brand style | Best fit and full ownership (CC0 by contract) | About $1.3k–10k (research 17's estimate) | **M**: the owner, then App 1 |

**If a picture route is chosen, the build pieces are the same:**
- an `ExercisePicture` component keyed by `imageId`, which falls back to the search link;
- a metadata sidecar and a CI licence check;
- an Image credits screen;
- the still-plus-Play pattern above.

**No data, permission or server change**, except optionally serving clips from Nokaru's own server. **Privacy:** bundling sends nothing anywhere; the search link (A) already sends only the curated query.

## 5. Open questions (for the PM, then the owner)

1. **Keep A,** or try **B** for the matched machines (after vetting the author), or **C** for a full set?
2. **If B or C:** a still with "Play ▸", or stills only?

## Sources (read 2026-12-02)

| Kind | Source |
|---|---|
| vendor-doc | wger REST API (metadata only): videos, https://wger.de/api/v2/video/ · licences, https://wger.de/api/v2/license/ · exercise names (English), https://wger.de/api/v2/exercise-translation/?language=2 |
| vendor-doc | MakeHuman `LICENSE.md` (the assets under CC0 1.0; no claim over exports, renders or screenshots): https://github.com/makehumancommunity/makehuman/blob/master/LICENSE.md |
| vendor-doc | Wikimedia Commons API: category queries (no exercise-animation category) and a file search for "exercise animation", https://commons.wikimedia.org/w/api.php |
| vendor-doc | React Native `Image` (GIF and WebP on Android), https://reactnative.dev/docs/image · `AccessibilityInfo`, https://reactnative.dev/docs/accessibilityinfo · Expo `expo-image`, https://docs.expo.dev/versions/latest/sdk/image/ |
| standard | WCAG 2.2, Understanding 2.2.2 Pause, Stop, Hide: https://www.w3.org/WAI/WCAG22/Understanding/pause-stop-hide.html |
| review | The project's private research 17 (exercise images, 2026-11-29) and 29 (demo image sourcing): Everkinetic, wger images, free-exercise-db, commissioning costs, CC BY-SA under the AGPL |
| internal | `app/src/features/exercises/` (`ImageSearchLink`, `imageSearch.ts`), `server/src/shared/gym/library.ts` (`imageId`, 34 ids), `app/eslint.config.js` (SEC-038), docs/dev-environment.md (cover geometry); the owner's earlier image decisions (recorded in the project's private notes) |
| not collected | MakeHuman's licence pages on its own site (404); the Galaxy Z Fold7 spec page (no specs shown); GSMArena (redirected to another host, not followed); licences of individual Commons GIFs; the wger video contents (not watched or downloaded) |
