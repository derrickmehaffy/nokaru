# Reminder budget: how many nudges, when, and how

**The question:** reminders are piling up. Today there are the evening check, the Monday check-in and water (about every 2 hours). Proposals add waist (every other check-in), progress photos (monthly), sleep timing, weigh-ins and routines. How many reminders a day is calm, when should they come, and how should Nokaru send them?

**The short answer:** a **budget of 3 reminder notifications a day at most**, sent in **three windows** (morning, afternoon, evening), with these rules:
- **quiet hours** by default;
- **every reminder off until the user turns it on;**
- **skipped when already done;**
- **one Android channel per kind;**
- **one Nokaru reminder visible at a time.**

New "every N weeks" nudges (waist, photos) **ride inside the Monday check-in** instead of sending their own notification. **Water drops from up to 7 a day to at most 3.**

Checked 2026-12-02. Labels:
- **peer-reviewed:** a paper or abstract read.
- **review:** a systematic review.
- **vendor-doc:** Android, Google Play or app vendor documentation.
- **unverified:** search snippets only.
- **inference:** our own reasoning.

## 1. The evidence

| Finding | Source |
|---|---|
| People in a field study got **about 64 notifications a day** and viewed most within minutes | peer-reviewed, Pielot 2014 |
| **Batching notifications into 3 deliveries a day** (09:00, 15:00, 21:00) improved well-being: fewer unlocks (d = −0.60), more sense of control (d = 0.58), less inattention (d = −0.65), better concentration (d = 0.54). **Hourly batches barely beat no batching.** Getting **no** notifications at all raised anxiety (d = 0.56) and fear of missing out (d = 0.59). | peer-reviewed, Fitz 2019 (n = 237, randomised) |
| Weeks with alerts on brought more inattention and hyperactivity symptoms than weeks with them off | peer-reviewed, Kushlev 2016 (n = 221) |
| Prompts barely raise engagement in health apps on average (RR 1.27, 95% CI 1.01–1.60, high heterogeneity) | review, Alkhaldi 2016 |
| In an alcohol-reduction app, a prompt made opening the app in the next hour 3.5× more likely. But **time to drop-out was the same** with daily, random or no prompts. | peer-reviewed, Bidargaddi 2018; Bell 2023 |
| Walking-suggestion prompts raised steps at first (+107%), and the **effect faded over the study** (habituation) | peer-reviewed, Klasnja 2019 (HeartSteps) |
| Choosing the moment well (a learned model) gave up to **40% better receptivity** than random times | peer-reviewed, Mishra 2021 |
| **Daily self-weighing** helped weight loss (6.1 vs 1.1 weigh-ins a week; −6.55% vs −0.35% at 6 months), with **no adverse psychological effects** in adults. One trial in women aged 18–22 found more weight-related stress. | peer-reviewed, Steinberg 2013, 2014, 2015; Appl Psychol Health Well Being 2023 |
| Habit research favours tying a reminder to an existing routine rather than a clock time. **No trial** compares user-chosen with app-chosen times, or tests water reminders. | peer-reviewed (secondary), Stawarz 2015; gap noted |

**What this means for Nokaru** (inference):
- **A few, predictable, batched reminders beat many.**
- **Reminders help in the moment, not over the long run,** so they should stay optional and quiet.
- **A daily weigh-in nudge is reasonable,** but off by default.

## 2. Android rules that shape it (vendor-doc)

- **Channels:** users control each channel (sound, importance, off). An app **can't change a channel's importance after creating it**, so choose well at creation.
- **The notification permission** (Android 13+) is off until granted, and should be asked for **in context**: when the user turns a reminder on, never at first launch. Android shows users how many notifications an app sends a day.
- **Inexact alarms** fire within about an hour of the set time, with windows of at least 10 minutes. **`USE_EXACT_ALARM` is reserved by Google Play for alarm, timer and calendar apps.** Reminders use inexact scheduling. Exact alarms stay for the rest timer, where the user started the timer.
- **Grouping and cooldown:** the system auto-groups 4 or more ungrouped notifications. Android 15 mutes rapid repeat alerts from one app for up to 2 minutes. Use `setOnlyAlertOnce` when updating a notification.

## 3. The budget

### What counts

**Reminders count:** notifications Nokaru starts without the user acting right then.

**These don't count:**
- the live workout and rest-timer notifications, which the user started;
- server notices (the in-app notices feature), which are rare and operational.

### The rules

1. **At most 3 reminder notifications a day,** one per window:
   - **morning** (07:00–11:00);
   - **afternoon** (12:00–17:00);
   - **evening** (18:00–21:30).

   Each window sends **at most one** notification. If several reminders are due in the same window, they **combine into one** ("Time for water and to weigh in?"). The user picks the time within each window. Fitz's 3-batch schedule is the model.
2. **Quiet hours,** 21:30–07:00 by default and editable: no reminders at all.
3. **Off by default.** Each reminder is turned on by the user, and the permission is asked for then.
4. **Skip when done:** no water nudge right after water was logged (already the rule), no weigh-in nudge if a weight is already in today, no evening check if anything is logged (already the rule).
5. **One Nokaru reminder visible at a time:** a new one **replaces** the last (the same notification id), never stacks.
6. **One channel per reminder kind,** so Android's own settings can silence one without the others:

   | Channel | Importance |
   |---|---|
   | Evening check | default |
   | Weekly check-in | default |
   | Water | low: no sound |
   | Weigh-in | default |
   | Gym day | default |

7. **No health values** in notification text (health-copy.md §7). Neutral questions only: "Time for some water?", "Ready to weigh in?"
8. **Calm cadence:** a reminder the user dismisses **3 times in a row** without opening the app offers, next time they open Nokaru, "Fewer water reminders?" (inference, from the habituation finding). It never turns anything off silently.

### Each reminder under the budget

| Reminder | Today | Proposal |
|---|---|---|
| Evening check | 1 a day at the chosen time, only if nothing logged | Unchanged; the **evening** window |
| Monday check-in | Mondays at the chosen time | Unchanged. **Waist** (every other week, P10) and **photos** (monthly) appear **inside** the check-in, never as their own push |
| Water | about every 2 h between 09:00 and 21:00 (09:00 to 21:00 inclusive, so **up to 7 a day**) | **At most one per window (≤ 3 a day)**, still skipped after logging. The rest of the day relies on the water card. **This is the main change.** |
| Weigh-in (new, optional) | none | **Morning** window, skipped if a weight is already in. Off by default (the daily-weighing evidence supports offering it) |
| Gym day (new, optional) | none | "Today's workout is ready", on plan days, the user picks the window. It combines with others in that window |
| Sleep timing (proposed, brief 02) | none | **No push**: a bedtime nudge is a notification about sleep, which health-copy.md §7 rules out. Shown in-app only, if ever |
| Recovery hint, effort, muscle balance | none | **Never pushed** (health-copy.md §7) |

**The owner's worst case with everything on:**
- **Morning:** weigh-in plus water, combined into one.
- **Afternoon:** water.
- **Evening:** an evening check or water, combined into one.

That's **3 notifications**, compared with 6–8 under today's rules.

## 4. Data and build

- **No server change.** Reminder settings already live on the device (`reminders.v1` in kv), cleared on sign-out.
- **The app** (App 2, which owns reminders today):
  - a small **scheduler** that owns all reminder kinds, places them in windows, combines same-window ones, and applies quiet hours and skip rules;
  - one channel per kind (new channels for new kinds; the existing "Reminders" channel can't change importance, so water moves to a new low-importance channel);
  - the settings UI: the three windows' times, the quiet hours, and a toggle per kind;
  - the "Fewer reminders?" offer;
  - tests for windows, combining, quiet hours, the skip rules, and the replace-not-stack id.
- **The privacy page:** unchanged (no new data).
- **Size:** **S–M** (App 2).

## 5. Open questions for the PM or the owner

1. **The budget:** at most **3 a day** in three windows (recommended)?
2. **Water:** cut to at most one per window, from about every 2 h?
3. **Quiet hours** 21:30–07:00 by default?
4. **New optional reminders:** weigh-in (morning) and gym day; both off by default?
5. **The "Fewer reminders?" offer** after 3 ignored in a row: yes, or never?

## Sources (read 2026-12-02)

| Kind | Source |
|---|---|
| peer-reviewed | Pielot M, Church K, de Oliveira R. An in-situ study of mobile phone notifications. MobileHCI 2014: https://ic.unicamp.br/~oliveira/doc/MHCI2014_An-in-situ-study-of-mobile-phone-notifications.pdf |
| peer-reviewed | Fitz N et al. Batching smartphone notifications can improve well-being. *Comput Hum Behav* 2019;101:84-94 |
| peer-reviewed | Kushlev K, Proulx J, Dunn EW. "Silence your phones": smartphone notifications increase inattention and hyperactivity symptoms. CHI 2016 |
| review | Alkhaldi G et al. The effectiveness of prompts to promote engagement with digital interventions. *JMIR* 2016 (PMID 26747176) |
| peer-reviewed | Bidargaddi N et al. To prompt or not to prompt? *JMIR mHealth uHealth* 2018 (PMID 30497999); Bell L et al. *JMIR mHealth uHealth* 2023 (PMID 37294612) |
| peer-reviewed | Klasnja P et al. HeartSteps micro-randomized trial. *Ann Behav Med* 2019 (PMID 30192907); Mishra V et al. Detecting receptivity for mHealth interventions. *IMWUT* 2021 (PMID 34926979) |
| peer-reviewed | Steinberg DM et al. *Obesity* 2013 (PMID 23512320); *Am J Prev Med* 2014 (PMID 24355668); *J Acad Nutr Diet* 2015 (PMID 25683820); daily self-weighing in emerging adult women, *Appl Psychol Health Well Being* 2023 (PMID 37339756) |
| peer-reviewed | Stawarz K, Cox AL, Blandford A. Beyond self-tracking and reminders. CHI 2015: https://discovery.ucl.ac.uk/id/eprint/1468224/ |
| vendor-doc | Android: notification channels, https://developer.android.com/develop/ui/views/notifications/channels · notification permission, https://developer.android.com/develop/ui/views/notifications/notification-permission · about notifications, https://developer.android.com/develop/ui/compose/notifications · schedule alarms, https://developer.android.com/develop/background-work/services/alarms/schedule · build a notification, https://developer.android.com/develop/ui/views/notifications/build-notification |
| vendor-doc | Google Play policy: exact alarms, https://support.google.com/googleplay/android-developer/answer/13986130 |
| vendor-doc | MacroFactor: weigh-in frequency, https://help.macrofactorapp.com/en/articles/109-how-frequently-do-i-need-to-log-my-weight-for-the-expenditure-algorithm-and-weekly-coaching-updates · Samsung Health notifications, https://www.samsung.com/us/support/answer/ANS10001350 |
| not collected | MyFitnessPal, Cronometer and Yazio help pages (403); Noom FAQ (404) |
| internal | `app/src/features/reminders/` (prefs.ts, notify.ts, copy.ts); health-copy.md §7 (#491) |
