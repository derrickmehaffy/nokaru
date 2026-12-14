# Voice commands for a device pass

`server/scripts/qa-voice.ts` sends live voice commands to a **local** server, so a device pass can check how the app handles them (voice part 2: start, log, skip, set weight, add, end). It works the way Claude does: a main-connector grant at Gym: write, then real `tools/call` requests to the MCP endpoint. The area check, caps, audit, "Recent changes by Claude" rows and the live lock all run as in production.

It's test-only: `server/scripts/` is outside the server build, and it adds no route.

## Guards

- **`grant` and `revoke`** boot Strapi against the worktree's `server/.env`. They refuse unless all of these hold:
  - `NODE_ENV` isn't production;
  - the database is the SQLite file inside `server/.tmp/`;
  - `HOST` is 127.0.0.1, localhost or ::1;
  - there's no `CLOUD_APP_URL`, and any public URL is local.

  `server/scripts/local-env.sh` writes a `.env` that passes.
- **The account** must be an `@example.test` one. It also needs Claude access on (in the app, Settings › Claude access) and to be an approved Member (`npm run user:approve -- <email>`).
- **`call`** only sends to the local origin saved by `grant`, and only for the live voice tools: `workout_status`, `start_workout`, `log_set`, `do_later`, `undo_last`, `skip_lift`, `set_next_weight`, `add_lift`, `find_lift`, `end_workout`.
- **The token** lasts one hour. It is saved to `server/.tmp/qa-voice/<email>.json` (mode 600) and never printed.

## Use

With the local server running (build, then start) and the app signed in as the QA account, from `server/`:

```bash
npm run -s qa:voice -- grant qa1@example.test
```

```bash
npm run -s qa:voice -- call qa1@example.test start_workout
```

Then start the workout on the phone. Each call below prints the tool's answer (`status`, `say` and the rest):

```bash
npm run -s qa:voice -- call qa1@example.test log_set '{"reps":8}'
npm run -s qa:voice -- call qa1@example.test skip_lift '{"confirm":true}'
npm run -s qa:voice -- call qa1@example.test set_next_weight '{"weight":70}'
npm run -s qa:voice -- call qa1@example.test find_lift '{"query":"curl"}'
npm run -s qa:voice -- call qa1@example.test add_lift '{"exerciseId":"<an id from find_lift>"}'
npm run -s qa:voice -- call qa1@example.test end_workout '{"confirm":true}'
```

When you're done:

```bash
npm run -s qa:voice -- revoke qa1@example.test
```

Each call gets a fresh `clientId` unless you pass one. To check a repeat, pass the same `"clientId"` twice. The grant shows in the app's Connected apps as `qa-voice.example.test`, so its level can be changed there too, for example to check the Gym: read refusals.
