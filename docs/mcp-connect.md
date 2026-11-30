# Connect Claude to your Nokaru account

Claude can read your Nokaru data (food log, calories and protein, weight and trend, gym sessions,
steps and targets) so you can ask it about your progress. **It can't change anything.**

## Add the connector (once)

1. In Claude (claude.ai, or the desktop or mobile app), open **Settings › Connectors** and choose
   **Add custom connector**.
2. Name it `Nokaru` and paste the server URL:

   ```
   https://api.nokaru.app/api/end-users-mcp/mcp
   ```

3. Choose **Connect**. A Nokaru page opens in your browser.

Connectors you add on claude.ai also show up in the desktop and mobile apps.

## What the Nokaru pages show

1. **Sign in to Nokaru:** your Nokaru email and password.
2. **Enter your sign-in code** (only if two-step sign-in is on): the 6-digit code from your
   authenticator app, or a backup code (each works once).
3. **Let claude.ai use your Nokaru data?** The consent screen says:
   - what Claude will be able to read, and that it can't change anything;
   - where access is sent back to (`claude.ai`);
   - that your data goes to your own Claude account at Anthropic, whose terms and your Claude
     settings apply there, and that Nokaru can't delete what Claude has already seen;
   - that Nokaru never sells your data or uses it for ads;
   - **Include Health Connect data:** off unless you tick it;
   - **Allow** and **Don't allow**, the same size, and a link to the privacy policy.

   **Allow** turns on sharing and sends you back to Claude, which is then connected. **Don't allow**
   shares nothing.

Only an approved (Member) account can connect. A Pending account is told to wait for approval.

## Using it

Ask Claude things like "How did my protein look this week?" or "What's my weight trend?". Claude
uses these read-only tools: `get_today`, `get_days`, `list_meals`, `get_targets`, `get_weights`,
`get_gym`, `list_workouts` and `get_next_session`.

## Disconnect

- **In Nokaru:** Settings › Claude access, then disconnect one app or all of them. This ends the
  access at once. *(The app screen is still to come; the server side is ready.)*
- **Automatically:** turning on two-step sign-in, changing your password or resetting it
  disconnects every connected app.
- **In Claude:** remove the connector in Settings › Connectors. Claude stops using it. Its access
  also ends on the Nokaru side once its tokens expire (an hour for access; a month for an unused
  refresh), but to end it at once, disconnect in Nokaru too.
