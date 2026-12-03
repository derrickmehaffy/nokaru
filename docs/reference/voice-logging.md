# Hands-free set logging by voice, through the Claude connector

**The question:** the owner wants to log sets at the gym by voice ("done, 10 at 90") without looking at the phone. The phone is a Galaxy Z Fold, often folded, used with Bluetooth earbuds, and the logging goes through Nokaru's MCP connector.
- Which voice clients can call a remote MCP server hands-free on Android today?
- Do they work with the screen off or locked, and with earbuds?
- How fast is a turn, and how do they confirm writes?
- What would it cost?
- What should Nokaru's tools do to suit voice?

**The short answer:**
1. **Try first: the Claude app's voice mode with the Nokaru connector.** It's the only consumer app that documents voice using connected tools *and* supports a user-added remote MCP server on every plan, including writes. It also lets the user skip the per-call prompt ("Allow always"). The Nokaru connector already does the sign-in it needs. There's no extra cost on an existing plan. **Two things aren't documented and need a 20-minute test:**
   - whether a **custom** connector (not only Google's or Slack's) works in voice;
   - whether voice keeps going with the **phone locked**.
2. **The dependable route: a small voice mode in Nokaru itself,** for the gym session only. It needs no AI and no MCP: on-device speech recognition, a fixed phrase ("done, 10 at 90"), and a spoken reply in the earbuds. It's the only route that's fully hands-free, works locked, and confirms by voice, and it costs nothing to run. Size **M**.
3. **Not now:**
   - ChatGPT: custom-server writes are for business plans, and approvals are on screen only.
   - Gemini: Live can't use custom apps, and every write needs a manual confirmation.
   - Home Assistant: an experimental Android wake word, no earbud mic, and Samsung problems reported.
   - A custom app on a realtime speech API: per-minute costs and a sign-up, for little gain over 2.

Checked 2026-12-02. Labels:
- **vendor-doc:** an official help page, API or platform doc.
- **review:** reputable press, or a vendor-affiliated guide.
- **unverified:** a forum post, an issue or a search snippet.
- **inference:** our own reasoning.

Most help pages show only "updated recently", so their date here is the date read.

## 1. The consumer apps

| | **Claude** (Android) | **ChatGPT** (Android) | **Gemini** / Gemini Live |
|---|---|---|---|
| **User-added remote MCP server** | Yes, on every plan. **Free: one custom connector.** Added on the web, then used in every Claude app, mobile included. Its OAuth includes automatic registration. | Added on the **web only**. Full access including writes on **Business and Enterprise/Edu**; Pro is read and fetch only. | Added at gemini.google.com, then usable in the mobile app. US, English, personal account, 18+. A help-page snippet says custom apps are only for Spark tasks (unverified). |
| **Voice uses tools** | Yes: voice mode uses connected tools (beta). **Custom connectors in voice: not stated.** "Several tools at once can add a short delay." | Yes: apps work in voice (since 2026-09-23). **Custom MCP apps in voice: not stated.** | **Live's list of usable apps doesn't include custom apps** |
| **Confirming a write** | Asks before each tool call, with **"Allow always"** per tool. Whether you can answer by voice: not documented. | Approval on screen; spoken approval isn't supported. "Allow all actions" exists, but high-risk actions still ask. | "Manual confirmation before any write actions" |
| **Hands-free start** | Not documented. The app may take the default-assistant role (an issue report, unverified). | Can be the default assistant (side-button long press opens the app, not voice). No wake word found. | **"Hey Google, let's talk"** through headphones, when Gemini is the assistant |
| **Locked or screen off** | Not documented | **Yes:** voice keeps running with the phone locked (a setting) | Continues after locking if "Gemini on lock screen" is on; can't be *started* locked |
| **Noise** | Hands-free mode reacts to pauses. Push-to-talk is advised in noise, and noise can cause false interruptions. | Noise, pauses and other voices cause problems; headphones advised | Interruption by voice can be turned off (tap instead) |
| **Cost** | Free $0 (one connector) · Pro $20/mo · Max $100 · Ultra $200 | Writes need a business plan | AI Pro $19.99/mo and up, if Spark is required |

Labels: vendor-doc for each app's help pages; Claude's voice-tools launch from review (TNW, Android Authority, 2026-07-24).

**Samsung Bixby / Galaxy AI:** no way to call a third-party MCP server was found (unverified).

**No vendor publishes a turn-time figure** for voice plus a tool call.

## 2. Self-hosted and developer routes

| Route | MCP and sign-in | Hands-free on Android | Cost | Label |
|---|---|---|---|---|
| **Home Assistant Assist** (needs a running Home Assistant) | Calls remote Streamable HTTP or SSE servers. OAuth, but with a **pre-registered** client (no automatic registration). Tools only. | Can be the default assistant. **The wake word is experimental**, works locked, and costs battery. Forum reports: the earbud **mic isn't used**, and the wake word fails on Samsung. | Free, plus whichever AI it uses | vendor-doc (HA integration and Android pages); unverified (forum) |
| **OpenAI Realtime API**, in an app we'd build | **Calls a remote MCP server itself** (`type: "mcp"`), with an approval step or `never`. The app has to get the OAuth token. | Whatever we build (below) | Per million audio tokens: $32 in and $64 out (gpt-realtime-2.1), or $10 and $20 (mini). Needs an API account. | vendor-doc |
| **Gemini Live API** | Function calling only; the app runs the MCP calls itself | as above | $3 in and $12 out per million audio tokens; a free tier exists | vendor-doc |
| **Claude, chained** (speech-to-text, then the Messages API with the MCP connector, then text-to-speech) | The MCP connector takes an OAuth bearer token (beta) | as above | Per-token Claude prices plus STT and TTS (for example $0.003–0.006 a minute to transcribe) | vendor-doc; Anthropic has no speech API |
| **Pipecat or LiveKit Agents** | Remote Streamable HTTP MCP, authenticated with a static header (no OAuth flow) | as above | Free frameworks plus the model costs | vendor-doc |

**Turn time:** speech-to-text, an AI model and text-to-speech together take about **0.8–1.3 s** (review, Pipecat-affiliated guide, June 2026; vendor-doc, NVIDIA and ElevenLabs). A tool call to Nokaru adds its own round trip on top, so our tool should answer fast.

**Android building blocks** (for route 2 or any custom app):
- **Starting the mic from the background:** an app can't start a microphone foreground service while it's in the background. It **can** start one from a notification tap, or when it holds the assistant role (vendor-doc, Android foreground-service rules).
- **A session already running:** voice started from the gym screen keeps listening after the screen locks (inference from the same rules).
- **Wake words:** Picovoice Porcupine's terms are unclear for an open-source app (vendor-doc FAQ; pricing page not collected). Home Assistant's on-device microWakeWord is open source. Push-to-talk avoids the question.

## 3. Ranked recommendation

| Rank | Route | Why | What it needs | Size |
|---|---|---|---|---|
| **1. Try now** | **Claude voice mode + the Nokaru connector** | Supported today, writes included; "Allow always" removes the prompt; no build | **Build: Server's set-logging tool** (§4, in P1). Then the owner's 20-minute test (§7). | S (test) |
| **2. Build if 1 falls short** | **Voice in Nokaru's gym session** | Fully hands-free with the screen off; confirms by voice; offline-capable (Android's on-device recognizer, availability to check); no AI cost; data stays on the phone | App 1: a mic foreground service started from the session screen or its notification, a fixed phrase grammar, spoken replies, and "undo". A privacy line for the microphone. Security's conditions: `RECORD_AUDIO` and the microphone service type in the permission allow-list; recognition **on the device only**, with no network fallback; the mic on only during a session; **no audio or transcripts stored**. | **M** |
| 3 | Home Assistant Assist | Only if Home Assistant is already running; experimental on Android | A pre-registered OAuth client on our side | S–M |
| 4 | Custom app on a realtime API | Most flexible | An API account (a sign-up, not done here), per-minute cost, and the same Android work as 2 | L |
| — | ChatGPT, Gemini | Not usable for writes from voice today | — | — |

## 4. What Nokaru's tools should do for voice (for Build: Server's MCP parity)

These apply to any voice route (inference, from the findings above).

**Where they landed:** Build: Server's P1 contract (#520, `docs/contracts/mcp-live-gym.md`, open at the time of writing) takes them up as follows:
- the tools are on a **separate connector, "Nokaru gym"** (`/api/fitness/gym/mcp`), with its own grant, holding only `gym`;
- the current-set read is **`workout_status`**, and undo is **`undo_last`**;
- `gym: write` is a **new consent level**, so no existing grant widens;
- confirmation answers count against a **separate live cap of 150 a day per grant** (300 per user), not the general 50;
- a repeat of the same values within a minute **asks "Log another set?"** instead of merging.

The contract is the source of truth; the list below is the original research.

1. **Know where the user is.** A read tool (`workout_status` in #520) returns the active session, the current exercise, the set number and the last values: "Leg press, set 2 of 2; last time 10 at 90 lb". "Done, 10 at 90" then needs no exercise name.
2. **One small write:** `log_set { clientId, reps, weight?, unit?, confirm? }` (as in #520).
   - It writes **only to the open, live session** (Security), so it takes no session id.
   - It defaults to the **current exercise** and the **user's unit**.
   - **Idempotent by `clientId`,** as the other `log_*` tools.
   - Annotated `destructiveHint: false`, `idempotentHint: true`, so a user can "Allow always" this one tool without allowing deletes.
3. **Ask, don't guess.** If a value looks wrong, return `needs_confirmation` with a short question and write nothing; the client calls again with `confirm: true`. It's a plausibility check, **not a security control**, and separate from the P2 token (Security). Examples:
   - more than about 25% from the last weight, or past the machine's weight steps;
   - reps outside 1–30;
   - "19" vs "90".
4. **A spoken answer.** Every result carries a one-sentence `say` field with the unit: "Logged leg press set 2: 10 at 90 pounds. Next, chest press." Voice clients read it as it is.
5. **Repeat-safe.** Voice retries and double hearings happen in noise. A repeat of the same values within about a minute should ask "Log another set?" rather than merge, because two real sets can have the same numbers (QA 3; #520 does this).
6. **Undo the last set, by voice.** A narrow undo (`undo_last` in #520) covers only a set Claude logged in this session, within about 10 minutes. Today undo is in the app only, so this is a write-contract change. Security accepts it under the `undo_last` conditions from Build: Server's parity review, and it goes through the P1 contract. No deletes by voice.
7. **Fast.** Keep the tool's server time well under ~300 ms. It sits inside a turn that already takes about a second.
8. **The daily caps:** a confirmation call counts as an attempt, so a confirmed set counts twice. #520 gives live logging its own cap (150 a day per grant), separate from the general 50.

## 5. Privacy and safety notes

- **Voice goes to the voice vendor.** In route 1, the audio goes to Anthropic under the user's Claude settings. That's the same account that already receives the connector's data. Route 2 keeps audio on the phone, if the on-device recognizer is used (to verify).
- **Gym noise means other people's voices.** A route that only listens on push-to-talk, or inside an active session, captures less.
- **No safety copy is spoken.** The existing stop signs stay in the app; a voice reply never gives exercise advice.

## 6. Decisions (PM, 2026-12-02)

1. **Claude voice mode is the platform.** The owner runs the test in §7 once P1's `log_set` is live.
2. **`undo_last`** goes to Security through Build: Server's P1 contract.
3. **The on-device voice mode (rank 2)** is built only if the test fails, so it has no App 1 slot yet.

## 7. The owner's test (about 20 minutes)

The owner runs it on his own phone; sessions never touch it.

**Before starting:**
- P1's tools (`workout_status`, `log_set`, `undo_last`) are live. The **"Nokaru gym" connector** is added in Claude (Settings › Connectors, on the web) and allowed **gym: write** on its consent screen.
- The earbuds are paired and connected.
- A gym session is **open in Nokaru**, because `log_set` writes only to the live session.
- Keep a stopwatch, or count seconds, from the **end of what you say** to the **start of Claude's answer**.

| # | Do | Expected | Write down |
|---|---|---|---|
| 1 | Phone folded and unlocked. Open Claude and start voice mode. Say: **"Using Nokaru, what's my current set?"** | Claude says the exercise, the set number and last time's values | Did it use Nokaru at all? If not, custom connectors don't work in voice, so stop: the test has failed |
| 2 | Say: **"Done, 10 at 90."** If Claude asks to use `log_set`, choose **Allow always** for that tool only | A short spoken "Logged …", and the set appears in Nokaru | Seconds; whether a prompt appeared, and whether it could be answered by voice or needed a tap |
| 3 | Next set: **"Done, 10 at 900."** | Claude asks whether you meant something else, and **nothing is logged** until you answer ("No, 90") | Did it ask? Was anything logged before the answer? |
| 4 | **Lock the phone** (side button) with voice mode still on. Next set: **"Done, 10 at 90."** | Voice keeps going, and the set is logged | Did it keep listening? Did the tool run while locked? |
| 5 | Phone in a pocket or bag. Speak normally into the earbuds for the next set | It hears you through the earbuds | Whether it heard you without the phone near your mouth |
| 6 | At the gym with background noise, log about 5 sets. If hands-free keeps cutting in, switch to push-to-talk | Each set logged once, with the right numbers | How many were misheard, logged twice or missed; which mode worked |
| 7 | **"Undo that."** (`undo_last`) | The last set is removed | Did it work? |
| 8 | Afterwards, open Nokaru › Settings › Claude access | Every change is listed, with no duplicates | Any duplicates or surprises |

**Pass:** steps 1, 2, 4 and 6 work, with about 2 seconds or less per turn. Claude voice is then the way to log sets.

**If it falls short:**
- **Step 1 fails** (no custom connectors in voice): go to the on-device voice mode (rank 2).
- **Only step 4 fails** (stops when locked): try again with the phone unlocked on the cover screen. If that's workable, it's a partial pass; the PM decides.
- **Step 6 fails** (noise): try push-to-talk before deciding.

Send the notes to the PM.

## Sources (read 2026-12-02)

| Kind | Source |
|---|---|
| vendor-doc | Claude Help Center: custom connectors (remote MCP), https://support.claude.com/en/articles/11175166 · voice mode, https://support.claude.com/en/articles/11101966-use-voice-mode · Android app, https://support.claude.com/en/articles/11869629 · tool access modes, https://support.claude.com/en/articles/13730515 · pricing, https://claude.com/pricing |
| vendor-doc | OpenAI Help: custom MCP servers in ChatGPT, https://help.openai.com/en/articles/12584461 · Voice FAQ, https://help.openai.com/en/articles/20001274 · release notes (2026-09-23 entry) |
| vendor-doc | Gemini Help: custom apps, https://support.google.com/gemini/answer/17209137 · Gemini Live, https://support.google.com/gemini/answer/15274899 · lock screen, https://support.google.com/gemini/answer/15456140 · Developer Mode, https://developers.google.com/connected-apps/mcp/dev-mode/usage (2026-10-28) · plans, https://gemini.google/subscriptions |
| review | The Next Web, https://thenextweb.com/news/anthropic-claude-voice-mode-opus-sonnet-tools (2026-07-24) · Android Authority, https://www.androidauthority.com/claude-voice-mode-models-tools-3691101/ (2026-07-24) · SamMobile on ChatGPT as the default assistant (2025-03-17) |
| vendor-doc | Home Assistant: MCP integration, https://www.home-assistant.io/integrations/mcp/ · Assist on Android, https://www.home-assistant.io/voice_control/android/ |
| unverified | Home Assistant forum: the headset mic, https://community.home-assistant.io/t/assist-not-using-bte-headsets-microphone/1022892 · Samsung wake word, https://community.home-assistant.io/t/wake-word-not-working-on-samsung-android-devices/715410 |
| vendor-doc | OpenAI Realtime with MCP, https://developers.openai.com/api/docs/guides/realtime-mcp · pricing, https://developers.openai.com/api/docs/pricing · Gemini Live API tools, https://aistudio.google.com/docs/live-api/tools · pricing, https://aistudio.google.com/docs/pricing · Anthropic MCP connector, https://platform.claude.com/docs/en/agents-and-tools/mcp-connector |
| vendor-doc | Pipecat MCPClient, https://docs.pipecat.ai/api-reference/server/utilities/mcp/mcp · LiveKit Agents MCP, https://docs.livekit.io/agents/logic/tools/mcp/ |
| vendor-doc | Android: RoleManager, https://developer.android.com/reference/android/app/role/RoleManager · foreground service types, https://developer.android.com/develop/background-work/services/fgs/service-types · background-start rules, https://developer.android.com/develop/background-work/services/fgs/restrictions-bg-start · Picovoice FAQ, https://picovoice.ai/docs/faq/general/ |
| review / vendor-doc | Turn times: Voice AI & Voice Agents guide, https://voiceaiandvoiceagents.com/ (June 2026) · NVIDIA, https://perspectives.nvidia.com/nemotron-speech/task/faq/what-end-to-end-latency-should-i-target-for-a-conversational-voice-agent-to-feel/ · ElevenLabs, https://elevenlabs.io/blog/voice-agent-latency-optimization |
| internal | docs/mcp-connect.md (the connector and its tools), #520 `docs/contracts/mcp-live-gym.md` (the P1 contract), docs/contracts/mcp-write.md (§4 the write tools and annotations, §5 caps, §6 undo) |
| not collected | Claude's connectors FAQ (404); ChatGPT's dollar prices (didn't render); Picovoice pricing (no content); Claude per-token prices |
