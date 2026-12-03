# Running the estimate accuracy test (E4)

E4 runs the production meal estimator on 100 public **Nutrition5k** dishes, once as a photo and
once as a typed meal (the dish's ingredient names, no amounts), **3 times each: 600 calls**. It
measures calorie and protein error, bias by portion size and re-run consistency, and suggests the
photo factor's per-band steps for E3. Background: [estimate-accuracy.md](../reference/estimate-accuracy.md) §4.

**The owner runs it, by hand, on his own machine.** It spends real API money (approved: a one-off,
about $15 typical, **hard cap $25**). No session, no CI job and no server ever runs it or sees the key.

## 1. Make a separate API key

1. In the Claude Console, create a **new API key just for this run** (for example in its own
   workspace), and give that workspace a **spend limit of $25 or less**.
2. Don't reuse the server's key, and don't put this key in any file (`.env` included).

## 2. Run it

Use an up-to-date checkout of `main`. If `server/node_modules` isn't there yet, install it once
with `cd server && npm ci` (the project's own lockfile, no new packages).

In a terminal, **export the key in your shell** (paste it at the prompt; don't type it into a
script or a file), then run one command:

```bash
read -rs ANTHROPIC_API_KEY && export ANTHROPIC_API_KEY   # paste the key, press Enter (nothing shows)
cd server
npx ts-node --transpile-only scripts/estimate-accuracy/run.ts
```

- It writes everything to a **new directory outside the repo**, `~/nokaru-e4-<today's date>`. Pick
  another with `--data-dir ~/somewhere-new`; it refuses a directory inside the repo or one that holds
  other files.
- Options, with their defaults: `--photos 100 --typed 100 --runs 3 --cap 25`. `--cap` can only go
  lower than $25. `--max-consecutive-failures 5` stops a run whose calls keep failing (a bad key,
  no network).
- It refuses to start when `CI` is set, when `NODE_ENV=production`, or without `ANTHROPIC_API_KEY`.
- It downloads only the 100 photos it needs (public, from Google Cloud Storage) into the run
  directory. It loads no `.env` file, starts no Strapi, touches no database and reads no user data.
- The key is read from the environment only. It is never printed, logged or written anywhere.

## 3. Cost and time

- **Expected:** about **$6–15** for the 600 calls, and **1–2 hours** (one call at a time).
- **The hard cap holds in code.** The run keeps its own ledger (`ledger.json` in the run directory).
  Before every call it reserves that call's worst case, **about $0.31** (Sonnet 5.5 at 4,000 input
  and 8,000 output tokens, plus the same at the dearest price in case a server-side fallback re-runs
  it), and refuses the call if the spend so far plus that would pass $25. After the call it records
  the real cost from the usage the API returned.
- **After the first 10 calls** it projects the total from their average × 600; if that is over $25,
  it stops before the 11th call.
- Every request carries `metadata.user_id = "e4-accuracy-test"`, so its calls are easy to find in
  the Console.

## 4. How it stops

- **Finished:** it prints the spend and exits 0.
- **Stopped early** (the cap, the projection, repeated failures, or **Ctrl-C**, which stops after
  the current call): it writes a **partial report**, says why in plain words, and exits 1.
- **To resume**, run the same command again (with the same `--data-dir` if you set one). Calls
  already made are not repeated or paid twice; the ledger carries the spend over.

## 5. What to share back

The run directory holds:

| File | Share? |
|---|---|
| `report.md` | **Yes**: paste or attach it. Aggregates only; it can become `docs/reference/estimate-accuracy-test.md` as is. |
| `aggregates.json` | **Yes**: the same figures, as data. |
| `results.jsonl`, `ledger.json`, `images/` | **No.** Per-call numbers, the spend log and the photos stay on your machine. |

Share only `report.md` and `aggregates.json`, never the whole directory. Delete the directory when
the report has been reviewed.

## 6. Afterwards

- **Rotate (delete) the E4 key** in the Console, even if the run went fine.
- Check the Console's usage for the key matches the spend the report gives.

## Data and credit

The 100 dishes and their weighed truth are committed as
`server/scripts/estimate-accuracy/fixtures/nutrition5k-100.json` (checked against its sha256 at
start-up). Thames et al., "Nutrition5k", CVPR 2021, licensed CC BY 4.0
(https://creativecommons.org/licenses/by/4.0/); the fixture is derived from it (100 dishes picked and
fields trimmed by Nokaru Research, seed 20261202).
