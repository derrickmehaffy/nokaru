# Body measurements and progress photos

**The question (P10 in the feature-gap study, #384):**
- What should a beginner losing weight while starting to lift measure, and how often?
- How should progress photos be kept private: on the device or the server, and the connector, EXIF and backups?
- What would Nokaru build?

**The short answer:**
- **Measure the waist** every 2 weeks: one site, the same way each time, as an average of two readings. Arm, thigh, chest and hips are optional.
- **Show only the trend.** No risk bands, and no waist-to-height categories.
- **Progress photos:** opt-in and **on the device only**, in app-private storage, re-encoded without EXIF. Screenshots are blocked, and the photos never reach the server, Claude or backups. At most a monthly prompt.

Checked 2026-12-01. Labels:
- **guideline:** WHO, NIH or NICE.
- **peer-reviewed:** a journal abstract or full text read.
- **review:** a narrative, systematic or consensus review.
- **vendor-doc:** an official app or platform page.
- **unverified:** a search excerpt or issue tracker.
- **inference:** our own reasoning.

This describes what the app could show, not health advice.

## 1. What to measure

| Site | Why | In Nokaru |
|---|---|---|
| **Waist** | It can fall with or without scale weight change: aerobic exercise reduced waist in a meta-analysis, including without weight loss (peer-reviewed, Armstrong 2022). That's the "scale stalled but…" signal for recomposition (inference). | **On by default** in the Body section |
| Upper arm, thigh | Muscle-gain signals for a lifter (review; vendor-doc, MacroFactor's measurement tips) | Optional |
| Chest, hips | Common in apps; hips also give a waist-to-hip view | Optional |
| Neck | Low value here (inference) | Not offered |

### How to measure the waist

The three guidelines use slightly different landmarks:
- **WHO STEPS:** midpoint between the lowest palpable rib and the top of the hip bone (iliac crest), at the end of a normal breath out, with the tape snug but not compressing (guideline).
- **NIH:** at the top of the right hip bone (guideline).
- **NICE NG246:** midway between the bottom of the ribs and the top of the hips, roughly just above the belly button (guideline).

A 2020 international consensus says either site works if you **always use the same one** (review, Ross 2020). Sites give different values (peer-reviewed, Wang 2003; Mason & Katzmarzyk 2009).

**The in-app instruction card:**
- the WHO/NICE midpoint, with the "just above the belly button" cue;
- morning, before eating;
- standing relaxed, at the end of a normal breath out;
- the tape level and snug, not pressing in.

### Reliability: what change is real

- **Self-measured vs trained:** self-measured waist agrees closely with a trained measurer (ICC about 0.97), with people tending to read **1–3 cm low** (peer-reviewed, Barrios 2016; Khunti 2012; Nádas 2008).
- **Day to day:** the same trained measurer differed by about **1.5 cm** between consecutive days, and two different measurers by about 2.2 cm (peer-reviewed, Nádas 2008). Self-measured duplicate readings varied by about 0.2–1.9 cm (peer-reviewed, Barrios 2016).
- **Repeat readings:** ISAK practice is **two readings, averaged, with a third if they differ by more than ~1%** (peer-reviewed, second-hand; the ISAK manual is paywalled and wasn't read). WHO STEPS takes one.
- **Nokaru:** asks for **two readings** and stores the average. It offers a third when the two differ by more than **1 cm** (inference: about 1% of a typical waist).
- **The smallest real change:** no published figure was found for self-measured waist. From a same-person error of about 0.5–1 cm, the usual formula (1.96 × √2 × error) gives about **1.4–2.8 cm** for single readings, or about 1–2 cm when two readings are averaged (inference). So treat **changes under ~2 cm as noise**: the app shows the trend line, and only comments when the 4-week change is **≥ 2 cm**.

### How often

- **Waist:** every **2 weeks**.
- **Photos:** about **monthly**.
- **Why:** expected change in two weeks is often within measuring noise, so more frequent measuring mostly shows noise (inference; consistent with MacroFactor's measurement tips, vendor-doc). An optional reminder can ride on a Monday check-in every other week.

### What not to show

- **No waist-to-height ratio bands.** NICE's bands (0.4–0.49, 0.5–0.59, ≥ 0.6) are health-risk categories (guideline), and showing them turns a progress view into a risk assessment (inference). Nokaru shows **the user's own trend**, in cm or inches.
- **No body-fat estimates from tape formulas.**
- **No targets**, no "ideal" values, and no comparison with other people.

## 2. Progress photos

### Body-image care

- **The concern:** frequent body checking is associated with body dissatisfaction and eating-disorder symptoms (peer-reviewed, a meta-analysis, Nikodijevic 2018; Shafran 2007; a systematic review, Hofschröer 2025).
- **So:**
  - **off by default;**
  - **never on Today;**
  - at most a **monthly** gentle prompt (and the user can turn that off);
  - **no filters, editing, scoring or sharing;**
  - comparisons only with the user's own earlier photo;
  - one-tap **delete all**.
- **Copy stays neutral:** "Photos can show changes the scale and tape miss. They're optional and only on this phone."

### Consistency

Vendor guidance (MacroFactor, Hevy) agrees with common sense:
- same place, light, distance and time of day;
- similar clothing;
- front, side and back poses.

**Nokaru:** a pose guide, plus an optional **faint outline of the last photo** to line up with (inference).

### Privacy design (the recommended defaults)

| Concern | Design | Basis |
|---|---|---|
| **Where photos live** | **App-private storage on the device only** (`noBackupFilesDir`), never MediaStore or the gallery | vendor-doc, Android app-specific storage |
| **Server and Claude** | **Never uploaded.** No server type, no connector tool, no AI reading of body photos | inference; matches brief 03's device-only vitals |
| **EXIF** (location, device, time) | Re-encode every photo as JPEG with no metadata, as label photos already do (`labelPhoto.ts`, `exif: false`). Strip before anything is written to disk | vendor-doc, ExifInterface; Nokaru code |
| **Getting the image** | The in-app camera, or Android's **photo picker**, which needs no permission. **`READ_MEDIA_IMAGES` stays blocked** (app.config.ts). The photo picker hiding location by default is reported, not documented (unverified); we strip anyway | vendor-doc, photo picker; unverified issue tracker |
| **Screenshots and recents** | **FLAG_SECURE** on the photo and compare screens, through the existing module (today used for two-step sign-in, SEC-060) | vendor-doc, FLAG_SECURE; Nokaru code |
| **Backups** | `allowBackup` is already false; the no-backup directory also keeps photos out of any future backup rule | vendor-doc, Auto Backup; Nokaru config |
| **Losing the phone** | Photos are lost with it. That's the price of device-only, said plainly in the setup sheet. Opt-in encrypted sync would be a separate design with Security | inference |
| **Sign-out** | Delete local photos, with a warning and a count first | inference; owner question |
| **Optional app lock** | Ask for the device's screen lock before opening photos (later) | owner question |

**Other apps:**
- Hevy keeps progress photos private with a side-by-side view (vendor-doc).
- MacroFactor has front, side and back photos and a gallery (vendor-doc).
- Strong and Libra weren't collected: their help pages and Play listing didn't load.

## 3. What the user sees

- **Progress › Body**, next to Weight:
  - a **waist trend** line;
  - optional site lines;
  - "**Measure**", which opens the instruction card, then two quick number fields (a third if they're > 1 cm apart).
- **The check-in,** every other week: "Waist: 96.5 cm, down 2.5 cm in 4 weeks" only when the change is ≥ 2 cm. Otherwise nothing.
- **Photos (opt-in):** "Take today's photos", with the pose guide (front, side, back) and the faint outline. A **Compare** view shows two dates side by side (FLAG_SECURE). Delete one, or all.

## 4. Data and contract

### Measurements: a new per-user type `body-measurements` (Server, contract first)

| Field | Type | Rules |
|---|---|---|
| `clientId` | uuid v4 | as every type |
| `localDate` | `YYYY-MM-DD` | **one live row per owner and `localDate`** (the `day-offs` 409-adopt rule) |
| `measuredAt` | ISO datetime | |
| `waistCm`, `hipsCm`, `chestCm`, `armCm`, `thighCm` | number 20–250, 1 decimal, or null | the averaged value; at least one present |
| `armSide` | `left` / `right`, or null | keep the same side |
| `documentId`, `updatedAt`, `deletedAt` | server | as every synced type |

- **Units:** stored in cm and shown in the user's unit.
- **Health Connect:** no circumference types (vendor-doc, data-types list), so nothing is written. `BodyFatRecord` could be read later.
- **The connector:** these are the user's own entries. Recommended as their **own area, `body`, off by default**, like `foods` (security to decide).
- **Capability flag:** app-config `bodyMeasurements: true`.

### Photos

**No server, shared or contract change.** On the device only:
- a local `body_photos` table (`localDate`, `pose`, `file`);
- files in `noBackupFilesDir`;
- cleared on sign-out.

## 5. Proposal summary (for the backlog)

| Item | Value |
|---|---|
| **What the user sees** | Progress › Body: a waist trend (plus optional arm, thigh, chest and hips), an instruction card, two-reading entry, and a check-in line only for changes ≥ 2 cm. Optional, device-only progress photos with a pose guide and a compare view. |
| **Data** | A `body-measurements` row per date on the server. Photos only in app-private, no-backup storage on the phone. |
| **Permissions** | None new: the existing camera permission, the permission-free photo picker, and `READ_MEDIA_IMAGES` still blocked. |
| **Privacy line** (Site) | "If you add body measurements, they're saved to Nokaru's server with your other entries. Progress photos never leave your phone: they aren't uploaded, backed up or shown to Claude, and Nokaru removes location data from them." |
| **Owner sessions** | Server (type, contract, flag) → App 2 (Progress › Body, check-in line, photos). Site (privacy). Security (connector area, photo storage review). |
| **Size** | **M** overall: measurements S–M (Server S, App 2 S), photos M (App 2). |

## 6. Open questions for the PM or the owner

1. **Waist-to-height:** leave it out entirely (recommended), or show the ratio without bands?
2. **Photos on sign-out:** delete them (recommended), or keep them on the device for the next sign-in?
3. **App lock** before opening photos: now, later, or never?
4. **The `body` connector area,** off by default: agree?
5. **Reminders:** waist every other check-in, and photos monthly; both off by default?

## Sources (read 2026-12-01)

| Kind | Source |
|---|---|
| guideline | WHO STEPS Manual, Part 3 §5 (waist): https://cdn.who.int/media/docs/default-source/ncds/ncd-surveillance/steps/part3-section5.pdf |
| guideline | NHLBI Practical Guide (2000): https://www.nhlbi.nih.gov/files/docs/guidelines/prctgd_c.pdf · NHLBI waist page: https://www.nhlbi.nih.gov/health/educational/lose_wt/BMI/bmi_dis.htm |
| guideline | NICE NG246, identifying and assessing overweight, obesity and central adiposity: https://www.nice.org.uk/guidance/ng246/chapter/Identifying-and-assessing-overweight-obesity-and-central-adiposity |
| review | Ross R et al. 2020, *Nat Rev Endocrinol*, IAS/ICCR consensus on waist (PMID 32020062): https://pmc.ncbi.nlm.nih.gov/articles/PMC7027970/ |
| peer-reviewed | Wang/Horlick 2003, *Am J Clin Nutr*, four waist sites (PMID 12540397); Mason & Katzmarzyk 2009, *Obesity* (PMID 19343017) |
| peer-reviewed | Barrios 2016, *BMC Med Res Methodol* (PMID 27145829); Khunti 2012, *Diabet Med* (PMID 21988535); Nádas 2008, *Med Sci Monit* (PMID 18160939) |
| review · peer-reviewed | Ulijaszek & Kerr 1999, *Br J Nutr*, measurement error (PMID 10655963); Mills 2020, ISAK TEM criteria: https://eprints.glos.ac.uk/8888/25/8888-Mills-%282020%29-Measurement-reliability-AMENDED.pdf |
| peer-reviewed | Armstrong 2022, *Obes Rev*, aerobic exercise and waist (PMID 35383401) |
| peer-reviewed · review | Nikodijevic 2018, *Eur Eat Disord Rev*, body checking meta-analysis (PMID 29528168); Shafran 2007, *Behav Res Ther* (PMID 16542638); Hofschröer 2025, *J Eat Disord* (PMID 41353193) |
| vendor-doc | MacroFactor: progress photos, https://help.macrofactorapp.com/en/articles/349-tips-for-taking-good-progress-photos · measurements, https://help.macrofactorapp.com/en/articles/350-tips-for-taking-good-body-measurements · Hevy progress photos, https://www.hevyapp.com/features/progress-photos/ |
| vendor-doc | Android: ExifInterface, https://developer.android.com/reference/androidx/exifinterface/media/ExifInterface · photo picker, https://developer.android.com/training/data-storage/shared/photo-picker · app-specific storage, https://developer.android.com/training/data-storage/app-specific · FLAG_SECURE, https://developer.android.com/reference/android/view/WindowManager.LayoutParams#FLAG_SECURE · Auto Backup, https://developer.android.com/identity/data/autobackup |
| unverified | Photo-picker location redaction: Google issue tracker 243294058 and press (search snippets only) |
| internal | `app/src/features/meal/labelPhoto.ts` (re-encode, `exif: false`), `app/modules/nokaru-flag-secure` (SEC-060), `app/app.config.ts` (`allowBackup: false`, `READ_MEDIA_IMAGES` blocked), `server/src/shared/schemas.ts` (`WeightEntryInput`) |
| not collected | Hevy help centre (bot check), Strong help centre, Libra's Play listing, the ISAK manual (paywalled), the WHO 2008 waist consultation PDF |
