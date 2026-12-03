# Two suggested libraries: free-exercise-db and react-native-body-highlighter

**The question:** two open-source projects were suggested to the owner:
- **free-exercise-db,** an exercise database with pictures, for the exercise-pictures decision ([exercise-pictures.md](exercise-pictures.md), options B–E);
- **react-native-body-highlighter,** a muscle diagram for React Native, for the session-review body outline in P5 ([muscle-map.md](muscle-map.md) §3).

Can Nokaru use either? This brief checks the licences, upkeep, compatibility, coverage and fit on the cover screen.

**The short answer:**
- **free-exercise-db: don't use its pictures.**
  - The repo is under the Unlicense, but its maintainer says they don't know where the images came from. The project it was forked from says they were **"scraped off the internet"**.
  - It covers our library well (21 of 34 ids close, 8 variants), but the only usable part would be text and muscle tags, which Nokaru already has.
  - **The exercise-pictures decision doesn't change:** A (the image search link) stands, and B–E are as before.
- **react-native-body-highlighter: usable for the P5 outline, with one open question.**
  - The code is MIT, pure JavaScript on `react-native-svg` (already in the app), and actively maintained.
  - It maps cleanly onto our 11 muscle groups, and every colour can be set, so it works in dark mode.
  - **Open question:** nobody has confirmed the body drawing is the maintainer's own work. Two open issues ask, with no answer yet.
  - **Recommended:** copy its path data into a Nokaru component (option M2), once the owner accepts that risk or it's answered. Otherwise, draw our own outline (M3).

Checked 2026-12-03, from public pages only. Nothing was installed. The pictures in the image set weren't downloaded: only free-exercise-db's combined JSON (names and tags) and the diagram's two README screenshots were read.

Labels:
- **vendor-doc:** a project's own README, licence, source or issue tracker.
- **registry:** npm's public registry and download counts.
- **review:** earlier project research.
- **inference:** our own reasoning (not legal advice).

## 1. free-exercise-db

### Licence

| Part | Licence | Compatible with our AGPL repo? | Label |
|---|---|---|---|
| **Code** (the site and build scripts) | Unlicense | Yes, but we wouldn't use it | vendor-doc |
| **Data** (the JSON: names, instructions, muscle tags) | Unlicense, by repo licence | Probably, but **where the text came from isn't stated**. It's a reworked fork of an older dataset (exercises.json), which doesn't say either. | vendor-doc; inference |
| **Images** (two JPEGs per exercise, about 1,750) | **None that holds.** The maintainer's answer to an image-licence issue (#2, 2023): they "have no idea where the images are from", so use is "at your own risk". The upstream project's CONTRIBUTING says the images "have been scraped off the internet" and advises against commercial use. | **No.** A licence file can't grant rights the publisher doesn't have. | vendor-doc |

- **Since then:**
  - more issues have asked the same question (#12, #13);
  - commenters on #13 (2026) traced some images to commercial fitness sites;
  - the maintainer said (August 2026) that a first step "could be to swap with placeholders".

  **The images haven't been replaced yet** (checked 2026-12-03).
- **This confirms the earlier research** (review, research 17): don't use these pictures.
- **Attribution:** none required for the Unlicense parts. It doesn't matter, because we'd ship none of it.

### Upkeep

- About 2,200 stars. The last commit was 2026-09-27; there are no tagged releases.
- **12 open issues and PRs**, most of them requests for new exercises; two open PRs add `videoUrl` links.
- **876 exercises:** 584 strength, 123 stretching, 14 cardio, and others.

### Compatibility and size

- **Not a code library:** it's JSON plus JPEGs. It has no Expo or new-architecture questions.
- **The full JSON is 0.98 MB.** Bundling the pictures isn't an option because of the licence.

### Coverage of our library (34 ids)

By name and equipment, from the JSON. These are text matches; the images weren't checked.

| Match | Count | Our ids |
|---|---|---|
| **Close** | **21** | leg-press, chest-press, db-bench, incline-pushup, db-row, cable-row, lat-pulldown, cable-pulldown-1arm, db-pullover, seated-leg-curl, lying-leg-curl, glute-bridge, shoulder-press, db-shoulder-press, standing-db-press, band-overhead-press, warmup-bike, plank, dead-bug, hamstring, hip-flexor |
| **Variant** (a different set-up) | **8** | goblet-squat (kettlebell, no bench), box-squat-bw (bodyweight squat, no box), seated-row (a plate-loaded row), assisted-pullup (band-assisted, not the machine), db-rdl (stiff-legged deadlift), high-incline-db-press (incline press, lower angle), finisher-easy (stationary bike or elliptical), incline-walk (treadmill walk, no incline) |
| **None** | **5** | band-row, band-pulldown, bird-dog, doorway-chest, core-stretch-finisher (a block, not one move) |

### Cover screen and dark mode

- **Not assessed,** because the pictures can't be used. They're photographs on white, so they'd show as bright rectangles in dark mode (inference).

### Proposal

- **Don't adopt it.** It adds no exercise-pictures option.
- **Nothing to build.**
- **If its images are replaced** with openly licensed ones later, look again. The coverage table above can be reused.

## 2. react-native-body-highlighter

### Licence

| Part | Licence | Compatible with our AGPL repo? | Label |
|---|---|---|---|
| **Code** (`index.tsx`, the wrappers) | **MIT** | **Yes.** MIT is compatible with the GPL family. We'd owe the copyright and permission notice in the app's licences list. | vendor-doc; inference |
| **The body drawing** (SVG path strings in `assets/*.ts`, about 100 KB) | Shipped in the repo under the same MIT file | **Probably,** but **unconfirmed.** Two open issues (#102, August 2026; #111, November 2026) ask whether the drawing is the maintainer's own work and whether MIT covers it. **Neither has an answer.** | vendor-doc |

- **What we'd owe:** the MIT notice (the copyright line and the permission text from its LICENSE) on a licences or credits screen. Settings › About already planned one for pictures in [exercise-pictures.md](exercise-pictures.md) §3.
- **The risk:** if the drawing was traced from a copyrighted illustration, MIT on the repo wouldn't protect us. It's a modest, stylised outline, and nothing points to a source, but that's not confirmation (inference).

### Upkeep

| Item | Value | Label |
|---|---|---|
| Latest release | **v3.2.0, 2026-04-13** (3.1.4 in February 2026; 3.1.3 in November 2024) | vendor-doc |
| Last commit | 2026-09-13 (dependency bumps) | vendor-doc |
| Open issues and PRs | 14: feature requests (a neutral body type, split chest sections, a controlled API), the two licence questions, two bugs (#101: the `abductors` slug has no path; #104: a missing ankle path on the female back view), and an open fix for mirrored sides (#109) | vendor-doc |
| Use | About **100,000 npm downloads a month**; about 310 stars | registry; vendor-doc |
| Dependencies | One: `react-native-svg ^15.9.0`; `react` and `react-native` are peers | vendor-doc (`package.json`) |

### Expo, new architecture and size

- **No native code.** It renders `Svg`, `G` and `Path` from `react-native-svg`, which the app already ships (15.16.0, inside `^15.9.0`).
  - So the new architecture and Expo SDK 58 depend only on `react-native-svg`, which already works in the app (inference).
  - The README says "Expo compatible". **Not tested here.**
- **SEC-038 fit:** it uses only primitive `Path` elements with built-in path strings. It never fetches or parses SVG markup, and doesn't use `SvgXml`, `SvgUri` or `Image`. It should pass the rule's intent. The lint applies to our code, so check the import list on any version bump (inference).
- **Size:** the npm package is **173 KB unpacked, 19 files** (registry). It holds four bodies: male and female, front and back. In the JS bundle that's roughly 100 KB of path strings, uncompressed. **APK impact well under 0.1 MB** compressed (inference). Copying only one body (M2) halves that.

### Coverage of our 11 groups

| Our group (muscle-map.md) | Its slug | View |
|---|---|---|
| Chest | `chest` | front |
| Front shoulders | `deltoids` | **front** |
| Rear shoulders | `deltoids` | **back** |
| Back (lats and mid-back) | `upper-back` (and `trapezius` if wanted) | back |
| Biceps | `biceps` | front |
| Triceps | `triceps` | front and back |
| Quads | `quadriceps` | front |
| Glutes | `gluteal` | back |
| Hamstrings | `hamstring` | back |
| Inner thighs | `adductors` | front and back |
| Core (not counted in v1) | `abs`, `obliques` | front |

- **All 11 are covered.** There's no separate front and rear deltoid slug. Shading `deltoids` only on the view that matches the group gives the same result, because each view takes its own `data`.
- **The known bug (#101, `abductors` with no path) doesn't affect us:** we don't have an abductor group.

### Cover screen and dark mode

From the README screenshots and the source (inference; **not run on a device**):
- **Shape:** each view is a fixed 1:2 box (200 × 400 at scale 1). Front and back side by side at **64 dp wide** each gives a 128 × 128 dp pair, which fits beside the muscle list on the 360 dp cover. The large regions (chest, back, quads, glutes) stay readable at that size; the forearm and shin strips blur, but we don't shade them.
- **Dark mode:** the defaults are made for a light background: dark grey muscles (`#3f3f3f`), a light border, and blue highlights. **Every colour is a prop:**
  - `defaultFill` for unshaded muscles;
  - `border`;
  - `colors` for the two intensities (secondary = 1, primary = 2);
  - per-part `styles`.

  So theme tokens can drive both themes. The white gaps between muscles are the background showing through, so they follow the theme.
- **Contrast:** check primary, secondary and unshaded against the surface at **3:1** in both themes ([accessible-charts.md](accessible-charts.md)).
- **Not colour alone:** the one-line list ("Back · Chest · Front shoulders") carries the meaning, as muscle-map.md planned.
- **Screen readers:** its built-in labels are code strings ("male-body-front"). Hide the drawing from TalkBack and let the list speak.
- **The head:** a hair shape sits on the head. `hiddenParts: ['hair']` gives a plainer figure.
- **Bodies:** male or female only; a neutral body is an open request (#71). One body for everyone in v1 is the simplest choice; which one is the owner's call.

### Options for the P5 outline

| Option | What the user sees | For | Against | Owner, size |
|---|---|---|---|---|
| **M1. Add it as a dependency** | A front-and-back figure in session review, primary solid and secondary light, beside the muscle list | Least code; upstream fixes arrive with updates | A new third-party package (supply chain); ships four bodies; the drawing's provenance is open | App 1; **S** |
| **M2. Copy its path data into a Nokaru component** (recommended, if the provenance risk is accepted) | The same | One body only (about half the size); no new dependency; our own a11y and theme wiring; pinned, so it never changes under us | The same provenance question; we keep the MIT notice; upstream fixes come by hand | App 1; **S–M** |
| **M3. Draw our own 11-region outline** (muscle-map.md's original plan) | A simpler figure in Nokaru's style | No provenance question; can be CC0 | Someone has to draw it, and it needs design review | Design, then App 1; **M** |

**For any option:**
- **No data, permission or server change.** The figure is drawn on the device from the existing `muscleMap` (P5 shared, #461).
- **Privacy:** nothing new is sent anywhere.
- **Credits:** M1 and M2 add the MIT notice to the licences list.

## 3. Open questions (for the PM, then the owner)

1. **free-exercise-db:** confirm it's set aside? Recommended yes.
2. **Body outline:** M2 (copy the paths, after accepting or resolving the provenance question), M1, or M3?
3. **If M1 or M2:** the owner could ask the maintainer on issue #102 for a one-line answer. Sessions don't post on outside trackers.
4. **Which body** for v1: male, female, or wait for a neutral one?

**Decided (the owner, through the PM, 2026-12-03):**
- **free-exercise-db: rejected.** Exercise pictures stay at option A, the image search link.
- **Body outline: M1, the library as a dependency.** If the drawing's origin is ever challenged, swap in our own drawing (M3) inside the one wrapper component.
- **The user picks the male or female body** (a setting). It's a display preference only (Security, #574): keep it in device storage, or in a neutral `bodyFigure` field if it must sync. Never tie it to the formula basis, and keep it off the connector.
- **Size:** build to **64 dp per view**, front and back side by side (about 128 × 128 dp), beside the muscle list on the cover screen. This replaces muscle-map.md's "about 96 dp".

**Security's conditions for M1:**
- pin the exact version, with the lockfile's integrity hash;
- confirm it has no install scripts and no dependency beyond `react-native-svg`;
- Security checks its imports on every version bump;
- the MIT notice goes in the app's licences list.

## Sources (read 2026-12-03)

| Kind | Source |
|---|---|
| vendor-doc | free-exercise-db: repo, README and LICENSE.md, https://github.com/yuhonas/free-exercise-db · issues #2, #12 and #13 (image licence) · `dist/exercises.json` (876 exercises; sha256 `5bb747e3…40bf`, read for names and tags only) |
| vendor-doc | exercises.json (the upstream dataset): CONTRIBUTING.md (images "scraped off the internet") and issue #305, https://github.com/wrkout/exercises.json |
| vendor-doc | react-native-body-highlighter: repo, README, LICENSE (MIT), `package.json`, `index.tsx`, `components/SvgMaleWrapper.tsx`, `assets/bodyFront.ts` and `bodyBack.ts` (slugs), the README screenshots, releases, and issues #71, #101, #102, #104, #109 and #111, https://github.com/HichamELBSI/react-native-body-highlighter |
| registry | npm: `react-native-body-highlighter` 3.2.0 (unpacked size, file count, licence), https://registry.npmjs.org/react-native-body-highlighter · downloads for 2026-11-03 to 2026-12-02, https://api.npmjs.org/downloads/point/last-month/react-native-body-highlighter |
| review | The project's private research 17 (exercise images, 2026-11-29): free-exercise-db's pictures not to be used |
| internal | `server/src/shared/gym/library.ts` (34 ids, `muscleMap`), `app/eslint.config.js` (SEC-038), `app/package.json` (`react-native-svg` 15.16.0, Expo ~58), [muscle-map.md](muscle-map.md), [exercise-pictures.md](exercise-pictures.md), [accessible-charts.md](accessible-charts.md) |
| not collected | Whether the diagram's drawing is original (unanswered upstream); a run of the library on the cover screen or an emulator (no install); the free-exercise-db pictures themselves |
