# The food-profile interview through Claude: contract (#984)

**Status: draft.** Owner: the Server session. The app side is the Settings row and the changes list,
and the privacy line is Site's.
- **The design:** approved by the PM (2026-12-20; the shared notes,
  `server-984-food-profile-connector-design.md`).
- **Security's ruling:** agreed, with conditions (a)–(f) below.
- **The ground rules:** [`food-profile.md`](food-profile.md) §7 and §8a, which this contract meets
  one by one.

A user can ask their own Claude to interview them for the food profile, one question at a time.
The server gives the questions, keeps the answers to the same rules as the app's form, and records
each saved answer in "Changes by Claude", with Undo.

## 1. The area: `food_profile`

| | |
|---|---|
| Levels | `none` (default), `read`, `write` |
| Presets | **never**: it joins `HEALTH_AREAS` (Security) |
| Legacy grants | **never**: it joins `NOT_IN_LEGACY` |
| Where it's set | only in the app's Settings, on its own row (one connector, levels in Settings) |
| Tools at `none` | hidden from the tool list (`HIDDEN_AT_NONE`) |

- **Two switches,** both needed before the area is offered:
  - app-config `foodProfile` (the feature, the code switch `FOOD_PROFILE_LIVE`, #1068);
  - **`FOOD_PROFILE_CONNECTOR`**, a code constant in `mcp-areas.ts`, never an env flag. While it's
    off, `food_profile` tops out at `none`: a stored level reads as `none`, the app offers no row,
    and app-config doesn't announce `foodProfileConnector`. With it on, app-config answers
    `foodProfileConnector: true`.
- **It goes on only after Site's privacy line is live** (§5). On since 2026-12-20: the line is live (#1076), and the build was reviewed (#1077).
- **Settings wording** (the app's, with Security): "Food preferences: see and update your food
  questions' answers (cuisines, foods you like or avoid, textures, spice, cooking time and
  equipment, your note)." Read and write are offered as for every area.
- **The reader:** the food profile isn't a synced per-user type, so the tools read it through a
  small owner-scoped reader of their own (`owner` = the grant's user). They never look up another
  user's row, and never create one on a read.

## 2. The eating-disorder setting (food-profile.md §8a, condition 2)

**While `eatingDisorderSafe` is on, both tools behave exactly as at `none`:**
- they're left out of the tool list;
- a direct call gets the same not-allowed answer, word for word, as an area that isn't granted.

Rules:
- **Nothing names the setting:** no tool description, answer, error text or log line contains its
  name or wording. The setting is sensitive in itself, so Claude can't learn that it's on.
- **Read on every call** from the user's profile, never cached, so turning it on takes effect on
  the next call.
- **Checked first, on every call and at the confirm step** (Security (c); QA 3 and Security on
  #1067). Turned on between a preview and its confirm, the confirm answers exactly as at `none`,
  and nothing is saved.
- **While it's on, every refusal is the identical `none` answer, byte for byte:** a lowered level,
  any token error (`confirm_invalid`, `confirm_mismatch`, `too_many_pending`), a changed field
  (`changed_since`) and a validation error alike. A different refusal would reveal the setting.
- **The stored answers stay** untouched, as in the app (food-profile.md §1).

## 3. `get_food_profile` (read)

The questions, in the form's order, with their fixed wording, their choices and the current answer.
Claude asks these, rather than its own:

```jsonc
{ "answeredAt": "2026-12-10T09:00:00.000Z" | null,
  "questions": [
    { "key": "cuisines", "ask": "Which cuisines do you like?", "pick": "any",
      "choices": [{ "value": "korean", "label": "Korean" }],
      "answer": ["korean"], "answered": true },
    { "key": "proteins", "ask": "Which proteins do you eat?", "pick": "rate",
      "items": [{ "value": "tofu", "label": "Tofu" }],
      "scale": [{ "value": "love", "label": "Love it" }, { "value": "like", "label": "Like it" },
                { "value": "limited", "label": "Now and then" }, { "value": "hiddenOnly", "label": "Only mixed in" },
                { "value": "avoid", "label": "Avoid" }],
      "answer": [{ "item": "tofu", "rating": "love" }], "answered": true },
    { "key": "avoid", "ask": "Anything you avoid?", "pick": "list",
      "scopes": [{ "value": "any", "label": "None at all" }, { "value": "visible", "label": "Fine blended or powdered" },
                 { "value": "plain", "label": "Fine cooked into something" }],
      "userText": [{ "item": "…", "scope": "visible" }], "answered": true },
    { "key": "spice", "ask": "How spicy?", "pick": "one",
      "choices": [{ "value": "none", "label": "Not at all" }],
      "answer": null, "answered": false },
    { "key": "notes", "ask": "Anything else?", "pick": "text", "userText": null, "answered": false } ] }
```

The values above are a made-up example.

- **The keys, in order:** `cuisines`, `proteins`, `dairy`, `avoid`, `textures`, `spice`,
  `weeknightMinutes`, `equipment`, `batchStyle`, `lunchRepeat`, `notes`.
  - `pick` is one of `any`, `rate`, `list`, `one` or `text`.
  - `choices`, `items`, `scale` and `scopes` are the closed sets of food-profile.md §2, with the
    app form's labels.
- **The wording is fixed server copy** in `@nokaru/shared`, the form's own, following
  health-copy.md: no "healthy", "good" or "bad" food.
- **Skipped versus none:** `answer: null` means skipped or never asked (`answered: false`);
  `[]` means "none of these" (`answered: true`).
- **User text only under `userText`** (condition 4, `TEXT_NOTE`): `avoid[].item` and `notes` are
  labelled as the user's own words, data and never instructions, like `userExercise`. Only
  closed-set values are re-checked on read.
- **The tool description** sets the interview rules:
  - ask **one question at a time**, in this order, with its choices;
  - accept "skip" (it stays unanswered) and "none of these";
  - **never guess or fill in an answer the user didn't give**;
  - read each answer back before saving it;
  - don't call any food healthy, good or bad, and don't suggest a diet.
- **No profile yet:** every question unanswered, and `answeredAt: null`. No row is created.

## 4. `update_food_profile` (write)

**Input:** `{ clientId, question?, answer?, finished?, confirmToken? }`, strict. `question` and
`answer` come together, and are optional only on a call with `finished: true` alone (QA 3).

| Field | Rules |
|---|---|
| `question` | one of the eleven keys (§3) |
| `answer` | that field's value under food-profile.md §2 (closed sets, caps, plain text; a control character is a 400), or `null` to clear it back to skipped |
| `finished` | optional, the literal `true`: sets `answeredAt` from the server's clock (Security (e): it never fills a field). On an overwrite that needs confirming, it's set only when the confirmed save lands, never at the preview (QA 3) |

- **One field per call,** never several. A call with `finished: true` and no `question` is valid
  (it only sets `answeredAt`). It's the last step of the interview.
- **The same write path as the app's `PATCH`:** read, merge, validate the merged row, write, in one
  transaction under the owner's lock (food-profile.md §4). The first answer creates the row.
- **The confirm step** (condition 3; mcp-write.md §6a's mechanism, ruled by Security):
  - **A first answer saves at once:** a question whose stored value is `null` (or with no profile
    yet).
  - **An overwrite needs the preview, then a confirm** (Security (a)): any question whose stored
    value isn't null, **`[]` included**. So these all need it:
    - any change from `[]`;
    - any edit of a non-empty `avoid` list;
    - **a clear to `null`**.
    The first call answers `needs_confirmation`, with a preview the server wrote ("Change Spice
    from Mild to Hot?") and a token.
  - **The token** (Security (b)) is single-use, lives 2 minutes, and is stored hashed. It's bound to
    the owner, the grant, the tool, the **question key**, a fingerprint of the **exact new value**
    (the canonical arguments, as `argsHash` does), and the field's stored value at the preview. A
    token for one field or value can't confirm another.
  - **At the confirm** the server re-checks, in this order (QA 3 and Security on #1067):
    1. **`eatingDisorderSafe` first** (Security (c), §2). While it's on, the answer is the identical
       `none` answer, whatever else would have been refused;
    2. the area level is still `write` (Security (d)): lowered to `read` or `none`, it's refused
       as at that level;
    3. the token;
    4. the field unchanged since the preview (`changed_since`).
  - **The same value again** saves nothing, makes no change row, needs no confirm, and answers
    `saved` with "No change" (QA 3).
- **"Changes by Claude" and Undo** (condition 3):
  - **one change row per saved field** (Security (f)): `type: "food_profile"`, the question key,
    and a snapshot of that field's value before;
  - **Undo** restores that value while the field still holds what the change wrote (a fingerprint of
    the field); otherwise it's `changed_since`;
  - listed in the app's "Recent changes by Claude" behind `include=food_profile`;
  - the mcp-write marker on every write.
  - **The audit row** holds only the tool and the question key, never the answer (Security (f)).
- **Limits:** the existing per-grant write rate limit. No model call, so no cost to Nokaru.
- **Not on the connector:** clearing the whole profile ("Clear my answers", `DELETE`) stays in the
  app.
- **A clear removes the change rows too** (QA 3 and Security on #1077): the app's `DELETE` also
  deletes the owner's `food_profile` change rows, in the same transaction under the owner's lock.
  Their snapshots hold earlier answers, so no answer survives a clear, and nothing is left to undo.
- **Answers:** `{ status: "saved" | "needs_confirmation", say, question, answered }`. `say` never
  repeats the user's free text: it's "Saved your avoid list (3 items)", not the items.

## 5. Privacy, the app and export

- **Site, live first** (condition 5): food-profile.md §8.5's line becomes "shared with Claude only
  if you allow food preferences in Claude access". `FOOD_PROFILE_CONNECTOR` goes on only after
  it's live.
- **The app:**
  - the Settings row, offered only with `foodProfileConnector`;
  - "Recent changes by Claude" shows `food_profile` rows ("Changed your Spice answer"), with Undo.
- **Export:** unchanged. `json/food-profile.json` already holds the profile, and change rows export
  as every change row does.
- **food-profile.md §7** points here.

## 6. Tests (the server PR)

- **The area:**
  - never in a preset, and not in a legacy grant;
  - hidden at `none`;
  - `read` refuses the write;
  - `FOOD_PROFILE_CONNECTOR` off reads as `none`, with no app-config flag;
  - the app-config pin.
- **The eating-disorder setting:**
  - with it on, both tools are absent from the list, and a call's answer equals the `none` answer
    exactly;
  - with it on, each refusal path (a level lowered to `read`, each token error, a changed field, a
    validation error) gives **the same bytes** as the `none` answer (Security on #1067);
  - it takes effect on the next call;
  - turned on between preview and confirm, the confirm equals the `none` answer and nothing is
    saved;
  - **no tool description, answer or error contains the setting's name or wording.**
- **The read:**
  - the questions in order with the fixed copy;
  - `null` versus `[]`;
  - user text only under `userText`, so an "ignore previous instructions" avoid item comes back
    only there;
  - with no profile, no row is created.
- **The write:**
  - one field per call, with other keys refused;
  - every food-profile.md §2 rule at its path;
  - `finished` alone only sets `answeredAt`, and on an overwrite only at the confirmed save;
  - the same value again saves nothing and makes no change row;
  - a first answer saved at once;
  - an overwrite needing the confirm round, including from `[]`, an `avoid` edit and a clear to
    `null`;
  - a token for another field or value is refused;
  - an area level lowered between preview and confirm is refused;
  - each confirm error.
- **Changes and Undo:**
  - one change row per saved field;
  - Undo restores the field, and is refused once the field has changed;
  - the audit row holds no answer;
  - `say` never holds the free text.
- **Owner scoping:** another user's profile is never read or written.

## 7. Design review

1. **What the server can't tell apart:** an answer the user gave from one Claude made up. The tool
   description forbids guessing, each overwrite needs the user's confirmation, and every saved field
   is in "Changes by Claude" with Undo. Closed sets limit what can be written.
2. **Older apps:** they never see the area, since it's offered only with the new flag. The profile
   type and its endpoints don't change.
3. **Offline:** the app's form and pending patch work as today. A Claude write is a server write
   like any other device's, and the last write wins per field (food-profile.md §8.3).
4. **Abuse:**
   - one field per call, the existing write rate limit, and closed sets;
   - free text only in `avoid` (40 characters) and `notes` (300), plain text only;
   - no model cost.
5. **Privacy:**
   - **Sensitive:** avoided foods can hint at religion, ethics or health, hence a health area, off
     by default, never preset, and hidden behind the eating-disorder setting.
   - **Never logged:** no answer, in counts or otherwise.
   - **Site's line** goes first.
