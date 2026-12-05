# Connect Claude to your Nokaru account

Claude can read your Nokaru data (food log, calories and protein, weight and trend, gym sessions,
steps and targets) so you can ask it about your progress. **It's read-only unless you allow more:**
area by area, you can let it log meals, weigh-ins and days off, and change or delete meals. You
can see and undo every change it makes.

## Add the connector (once)

1. In Claude (claude.ai, or the desktop or mobile app), open **Settings › Connectors** and choose
   **Add custom connector**.
2. Name it `Nokaru` and paste the server URL:

   ```
   https://api.nokaru.app/api/fitness/mcp
   ```

3. Choose **Connect**. A Nokaru page opens in your browser.

Connectors you add on claude.ai also show up in the desktop and mobile apps.

## What the Nokaru pages show

1. **Sign in to Nokaru:** your Nokaru email and password.
2. **Enter your sign-in code** (only if two-step sign-in is on): the 6-digit code from your
   authenticator app, or a backup code (each works once).
3. **Let claude.ai use your Nokaru data?** The consent screen shows:
   - **what Claude will be able to see**, area by area: meals, weights, days off, gym, check-ins,
     steps, water and targets;
   - **if Claude asked for write access**, what it could change: log meals, weigh-ins and days
     off, and change or delete meals. It can never change your weights, days off or targets once
     logged, and you can see and undo every change in the app;
   - where access is sent back to (`claude.ai`);
   - that your data goes to your own Claude account at Anthropic, whose terms and your Claude
     settings apply there, and that Nokaru can't delete what Claude has already seen;
   - that Nokaru never sells your data or uses it for ads;
   - a link to the privacy policy.

   Then choose one of these:
   - **Allow (read only):** every area at read, nothing can be changed;
   - **Allow (read & write):** every area at its highest level (write for meals, weights and days
     off, read for the rest). Only offered when Claude asked for write access;
   - **Advanced: choose for each area:** none, read or write, area by area;
   - **Don't allow:** shares nothing. It's the same size as Allow.

   **Health areas** (Health Connect data, and hurt reports) are never included by a preset. Each
   has its own checkbox, unticked, with a line saying what it shares (for example **Include
   Health Connect data**). They're read-only: Claude can never change them.

   Allowing turns on sharing and sends you back to Claude, which is then connected.

Only an approved (Member) account can connect. A Pending account is told to wait for approval.

## Using it

Ask Claude things like "How did my protein look this week?" or "What's my weight trend?". Claude
uses these read tools, within the areas you allowed: `get_today`, `get_days`, `list_meals`,
`get_targets`, `get_weights`, `get_gym`, `list_workouts` and `get_next_session`. A tool for an
area you didn't allow isn't offered, and a part of an answer from such an area is left out.

**If you allowed writing**, you can also say things like "Log a turkey sandwich for lunch" or "I
weighed 82.4 kg this morning". Claude then uses these tools:

| Tool | Needs | What it does |
|---|---|---|
| `log_meal` | Meals: write | Logs a meal from text. It's estimated the same way as one you type in the app. |
| `update_meal` | Meals: write | Changes one of your meals by hand (calories, protein, description, slot or time). It never re-estimates. |
| `delete_meal` | Meals: write | Deletes one of your meals (you can undo it). |
| `log_weight` | Weights: write | Adds a weigh-in. It can't change or delete one. |
| `mark_day_off` | Days off: write | Marks a day off. It can't change or delete one. |

**Limits:**
- **The last 30 days only:** Claude can log for today or up to 30 days back (never a future
  date), and can change or delete only meals from the last 30 days. An older meal answers as if it
  didn't exist.
- **One entry at a time:** there are no bulk changes.
- **Daily limits** on how many changes Claude can make, and on how many meals it can have
  estimated, on top of the app's own estimate limits.

## Settings › Claude access (in the app)

Open **Settings › Claude** to get to **Claude access**. There you can:

- **Change what each app can do,** with the same choices as the consent screen: **Read only**,
  **Read & write all**, or **Advanced** (none, read or write for each area). Health areas are
  under **Health-sensitive**: off by default, raised one at a time, and Health Connect shows what
  it shares before you turn it on.
  - **Lowering** an area, or turning writing off, takes effect at once.
  - **Raising** one asks for your two-step code (or a backup code), or your password if two-step
    is off, unless you signed in or confirmed in the last 10 minutes.
  - You can raise an area only up to what you allowed on the consent screen. Above that, the app
    shows "Reconnect in Claude to allow": remove and add the connector again in Claude.
- **See Claude's changes:** **Changes by Claude** lists what connected apps logged, changed or
  deleted in the last 30 days, each with **Undo**.
  - Undo puts the entry back exactly as it was: a logged entry is removed, a change is reversed,
    and a deleted meal comes back (without its photo).
  - It won't overwrite something you changed yourself afterwards ("You've changed this since, so it
    can't be undone here").
  - Each change can be undone once, and Undo needs a connection.
  - The list keeps 30 days of changes.
- **Disconnect** one app, or all of them.

## Disconnect

- **In Nokaru:** Settings › Claude access, then disconnect one app or all of them. This ends the
  access at once. Turning off **Let apps I connect read my data** disconnects every app too.
- **Automatically:** turning on two-step sign-in, changing your password or resetting it
  disconnects every connected app.
- **In Claude:** remove the connector in Settings › Connectors. Claude stops using it. Its access
  also ends on the Nokaru side once its tokens expire (an hour for access; a month for an unused
  refresh), but to end it at once, disconnect in Nokaru too.

See the [privacy policy](https://nokaru.app/privacy/#connector) for what's stored and for how
long.
