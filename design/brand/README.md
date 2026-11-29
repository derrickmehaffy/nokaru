# Nokaru — brand mark

Nokaru is an invented word that echoes *nokoru* (残る, "what remains"). The mark is part of the
"Instrument" identity: calm, matte, low-chroma, with colour only where there is data.

Every full-size mark is drawn on the Android adaptive-icon grid (viewBox `0 0 108 108`). All content
sits inside the 66dp safe circle centred on 54,54. Coordinates are whole or half units of that grid.
Arc endpoints (Remain and Settle) follow their circles.

## The three directions

| | Direction | Idea | Status |
|---|---|---|---|
| 01 | **Remain** | A ring with its top-right quadrant pared away along the grid axes; one mint point remains. | Alternate. Its icon set is archived in `alt/remain/`. |
| 02 | **Step** | A monogram N whose diagonal is the app's milestone staircase, three even treads descending left to right. | **Chosen** |
| 03 | **Settle** | The current placeholder gauge, refined: a 270° track, a mint value arc and a needle at rest. | Alternate |

Mark and lockup files for all three stay at the top level (`nokaru-mark-<dir>.svg`,
`nokaru-lockup-<dir>.svg`).

## Chosen: Step

- **It is specific to Nokaru.** It is the initial N, and its diagonal is the milestone staircase the
  app already uses. It is not a generic fitness symbol.
- **It is calm.** The treads are even, so it reads as a staircase, not a cliff. Round caps and joins
  keep it soft.
- **It follows the colour rule.** The stems are in text colour. The staircase, which is the progress,
  is the only coloured part.

### Construction (108 grid)

- **Stroke:** 8 units, round caps, round joins.
- **Staircase:** `M34 34 H47.5 V54 H60.5 V74 H74`. It owns both corners of the N, top-left and
  bottom-right.
- **Stems:** left stem `M34 45 V74`, right stem `M74 34 V63`.
- **Notches:** each stem stops 3 units short of the staircase's cap. Because of these notches the
  staircase stays legible in the single-colour themed icon, where stems and stair are the same
  colour. Never close the notches.
- **Bounds:** the outermost points are 32.3 units from the centre, inside the 33-unit safe circle.

## Small-size variant (24px and below)

At 24px and below, the three-tread mark fills in. Below that size, use the pixel-snapped
**two-tread** cut. It has one riser in the middle and is drawn natively on its own grid, not scaled
down:

| File | Grid | Strokes | Counters | Notches | Content |
|---|---|---|---|---|---|
| `nokaru-mark-step-24.svg` | 24px | 4px | 3px | 1px | 3–21 |
| `nokaru-mark-step-16.svg` | 16px | 2px | 3px | 1px | 2–14 |
| `nokaru-favicon.svg` | 16px | same as the 16px mark, on a `#131917` tile (rx 3.5) | | | |
| `nokaru-icon-monochrome-small-24.svg` | 24px | single-colour version of the 24px mark | | | |

Rules:

- **Above 24px** (launcher 32/48dp and up, splash, store): use the full three-tread mark.
- **At 17–24px:** use the 24px cut.
- **At 16px or less:** use the 16px cut.
- Render the small cuts only at exactly 1×, 2× or 3× their grid. Never at fractional scales, because
  that blurs the 1px notches.
- I checked true 1× renders at 16, 24 and 32px. Treads, counters and notches stay distinct, and
  edges are pixel-crisp at 16 and 24.

## Colour

| Use | Dark (default) | Light |
|---|---|---|
| Stems / wordmark | `#EDF2EF` (text) | `#131816` (text) |
| Staircase (accent, "glacier mint") | `#4CE0BE` | `#0A7563` |
| Icon background | `#131917` (surface) | `#FFFFFF` (surface) |
| Splash background | `#0A0E0D` (bg) | `#F3F5F1` (bg) |
| Themed icon | single colour `#000000`; Android tints it | — |

- The launcher icon is always the dark version. The light colours are for lockups on light surfaces
  (docs, store listing, web).
- Gold (`#F0C35A`) is never part of the mark. It stays reserved for milestones in the product.
- Never swap the colours: the stair is the coloured part and the stems are not. Never use a
  gradient, glow or drop shadow.

## Clear space and minimum size

- **Unit `x`** = the stroke width (8 units on the 108 grid; it is 1/6 of the mark's 48-unit
  width).
- **Clear space:** keep at least `2x` free around the mark's bounds, and the same `2x` around the
  lockup's bounding box.
- **Lockup spacing:** the wordmark starts `20/72` of the mark height after the mark. Its cap height
  is about 45% of the mark height and is centred on the mark. Do not re-space it.
- **Minimum sizes:**
  - Full mark: 25px. At or below 24px, switch to the small cuts above.
  - Lockup: 24px mark height. Below that, set the wordmark alone, or build the lockup from the 24px
    cut.

## Wordmark

- Set in Space Grotesk Medium (500), letter-spacing −0.01em, sentence case: "Nokaru".
- The lockup SVGs are **already outlined**: glyph paths were taken from `SpaceGrotesk-Medium.ttf`
  with fontTools, so they do not depend on fonts being installed.
- Before final release, a designer should still optically kern and tune the outlines and then lock
  them. Never ship a `<text>`-based wordmark in a production asset.

## Files

| File | What |
|---|---|
| `nokaru-mark-step.svg` | Chosen mark, 108×108 adaptive grid, transparent, dark-mode colours |
| `nokaru-mark-step-24.svg`, `nokaru-mark-step-16.svg` | Small-size two-tread cuts |
| `nokaru-lockup-step.svg` / `nokaru-lockup-step-light.svg` | Mark and outlined wordmark, for dark and light backgrounds |
| `nokaru-icon-foreground.svg` | Adaptive icon foreground layer (Step), transparent |
| `nokaru-icon-background.svg` | Adaptive icon background layer, flat `#131917` |
| `nokaru-icon-monochrome.svg` | Android 13+ themed icon layer, single colour, notched |
| `nokaru-icon-monochrome-small-24.svg` | Single-colour 24px cut |
| `nokaru-favicon.svg` | 16px cut on its own tile |
| `nokaru-mark-remain.svg`, `nokaru-lockup-remain.svg` | Alternate: Remain |
| `nokaru-mark-settle.svg`, `nokaru-lockup-settle.svg` | Alternate: Settle |
| `alt/remain/` | Archived Remain icon set (foreground, background, monochrome, favicon, light lockup, PNGs) |
| `png/` | PNG exports of the chosen Step set (see below) |

## Wiring into Expo

The PNGs in `png/` were exported from these SVGs with headless Chrome (rsvg-convert and Inkscape
were not available). Foreground, monochrome, splash and favicon PNGs are RGBA with transparency.

| PNG | Size | Use |
|---|---|---|
| `nokaru-icon-foreground-1024.png` | 1024×1024, transparent | `android.adaptiveIcon.foregroundImage` |
| `nokaru-icon-monochrome-1024.png` | 1024×1024, transparent, black | `android.adaptiveIcon.monochromeImage` |
| `nokaru-icon-background-1024.png` | 1024×1024 | optional `android.adaptiveIcon.backgroundImage` (prefer `backgroundColor`) |
| `nokaru-icon-1024.png` | 1024×1024, opaque | top-level `icon` (legacy launchers, Play listing source) |
| `nokaru-splash-1024.png` | 1024×1024, transparent | `expo-splash-screen` image |
| `nokaru-favicon-48.png` | 48×48 (16px cut at 3×) | `web.favicon` |
| `nokaru-favicon-192.png` | 192×192 (16px cut at 12×) | web manifest / PWA |

The Play Store listing icon is 512×512: downscale `nokaru-icon-1024.png`. Google Play applies its
own mask.

Copy the PNGs into the app's `assets/` folder, then:

```json
{
  "expo": {
    "icon": "./assets/nokaru-icon-1024.png",
    "android": {
      "adaptiveIcon": {
        "foregroundImage": "./assets/nokaru-icon-foreground-1024.png",
        "monochromeImage": "./assets/nokaru-icon-monochrome-1024.png",
        "backgroundColor": "#131917"
      }
    },
    "web": { "favicon": "./assets/nokaru-favicon-48.png" },
    "plugins": [
      ["expo-splash-screen", {
        "image": "./assets/nokaru-splash-1024.png",
        "imageWidth": 112,
        "resizeMode": "contain",
        "backgroundColor": "#0A0E0D",
        "dark": { "image": "./assets/nokaru-splash-1024.png", "backgroundColor": "#0A0E0D" }
      }]
    ]
  }
}
```

Notes:

- Keep all three adaptive layers at the same 108:108 geometry. Do not crop the foreground: Android
  scales the full 1024px canvas to 108dp and masks it.
- The splash is dark in both system themes, because the app is dark by default. For a light splash,
  use `#F3F5F1` with a light-palette foreground (`#131816` stems, `#0A7563` stair).
- Re-export after any SVG change. Example command:
  `google-chrome --headless=new --default-background-color=00000000 --window-size=1024,1024 --screenshot=out.png wrapper.html`,
  where `wrapper.html` contains `<img>` tags sized to 1024px. If they become available,
  `rsvg-convert -w 1024 -h 1024 in.svg -o out.png` and Inkscape are equivalent.
