# Month in review on the connector: contract (#961)

**Status: draft.** Owner: the Server session. The app's card is App's
(`features/progress/MonthReview.tsx`); the design is
[review-share-sleep-media.md §1](../reference/review-share-sleep-media.md) (owner decision
2026-12-03).

## 1. One function

`monthReview`, `personalBests`, `monthSpan`, `shownDay`, `REVIEW_MIN_WEIGH_INS` and
`REVIEW_TREND_LEAD_DAYS` move into `@nokaru/shared` (`shared/month-review.ts`), unchanged from the
app's. The app's card switches to them in its own PR, so the card and the tool give the same answer.
`tests/shared/month-review.test.ts` runs the app's own cases against the shared functions.

What the review is, unchanged: the days with a workout or an activity, the personal bests (one per
session and lift, loaded lifts only, strictly better than every earlier session on weight × reps in
kg) and the weight trend's change over the month (with at least 3 weigh-ins in it). No streaks, no
scores, no comparison between months, and **no most-logged meals** (decided 2026-12-03).

## 2. `get_month_review`

| | |
|---|---|
| Needs | `gym` or `weights` at read (`any`): a part whose area is off is left out (absent); neither is `area_off` |
| Input | `{ month? }`, "YYYY-MM"; last month by default; never after this month in the user's zone, never before 2010-01 |
| Answer | `{ month, units, workoutDays?, personalBests?: { count, lifts: [{ exerciseId, name }] } \| null, trendChangeKg? }` |

- **`workoutDays` and `personalBests`** (gym): every live workout session marks its day, and so does
  every activity the grant reads (a Health Connect import only with `health_connect`, SEC-031).
  Personal bests read every strength session up to the month's end, since a best is measured against
  everything before it. Lift names come from the library, never user text: a stored id that isn't a
  slug is left out of `lifts` (still counted), and a lift outside the library has `name: null`
  (Security on #1021).
- **`trendChangeKg`** (weights): the shared `emaTrend` over the month and the 90 days before it.
  Each day's weigh-in is picked by the trend's own rule (weight-trend.md A2: a manual entry beats an
  import, then the earliest), as `get_weights` picks it. Rounded to 0.1 kg; negative is down.
- **The start date:** with `targets` at read, days before the profile's `startDate` don't count, as
  in the app. `startDate` joins the targets area's readable profile fields as a filter only, and is
  never in an answer. Without `targets`, every day up to today counts.
- **A part with nothing in it is null**, never 0.
- **Caps** (guards, not pages): 5,000 sessions, 1,000 activities and 2,000 weigh-ins.

## 3. Design review

1. **What the server can't tell apart:** nothing new. It reads the rows the app syncs.
2. **Older apps:** not affected. It's a read-only tool, and the app's card keeps its own copy until
   App switches.
3. **Offline:** rows not yet synced are missing from the answer, as for every connector read.
4. **Abuse:** read-only, with the connector's rate limits, and the caps above.
5. **Privacy:** the same rows `list_workouts` and `get_weights` already give at those areas. The
   start date is used, never answered.

**For App when switching the card:** the card pre-picks the latest weigh-in of each day
(`weighInsSince`) before `emaTrend`. The tool passes every weigh-in, so the trend's A2 rule picks.
To match exactly, pass the raw weigh-ins with `measuredAt` and `manual`.
