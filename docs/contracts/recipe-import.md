# Recipe import: contract

**Status: draft (v1.6).** Owner: the Server session. The app side is Build: App 3's (design approved by
the PM). **v1 is a photo** of a printed recipe (§2); **v2, a link**, is a separate contract after
Security's review of the fetch (§5). Additive, and announced by a flag per version (§4).

The import never saves anything by itself: it answers a recipe for the user to review, and the app
saves it as a normal [`user-recipe`](user-recipes.md) create.

## 1. `user-recipe` gains `source`

| Field | Who sets it | Rules |
|---|---|---|
| `source` | client | plain text, trimmed, at most 120 characters; empty becomes null. The user's own note of where the recipe came from; the app prefills "Imported from a photo", and the user can edit it |

- **A `PUT` that omits it keeps it; `null` clears it.** Older apps never send it.
- **The app sends it on an edit only when the user changed it** (Build: App 3). When a server first
  announces the flag, the app re-pulls every recipe; until that lands, a recipe's `source` set on
  another device isn't on this one yet, and sending `null` would clear it.
- An owner field like `summary`: in export and deletion, never logged, never on the connector (user
  recipes have no connector tool in v1, user-recipes.md §5).
- In [`user-recipes.md`](user-recipes.md) §2's table.

## 2. `POST /api/estimate/photo` with `mode=recipe` (v1)

The same endpoint, upload rules, size limits, metadata stripping and auth as `meal`, `label` and
`receipt` ([`photo.md`](photo.md)): a signed-in Member only. **The image is never stored.**

**200, a recipe:**

```json
{
  "kind": "recipe",
  "title": "Chicken burrito bowl",
  "servings": 4,
  "prepMinutes": 25,
  "ingredients": [{ "qty": "300 g", "name": "chicken breast" }],
  "steps": ["Cook the rice.", "Grill the chicken."],
  "tags": ["lunch"],
  "perServing": { "kcal": 520, "proteinG": 38 },
  "truncated": { "ingredients": 0, "steps": 0 }
}
```

| Field | Rules |
|---|---|
| `title` | 1–120 characters |
| `servings` | > 0 and ≤ 50, at most 2 decimals, or null when the recipe doesn't say. A `user-recipe` needs it, so with null the app shows the field empty and **asks for it before saving**; the server never guesses |
| `prepMinutes` | whole minutes 0–1,440, or null |
| `ingredients` | 1–60 items of `{ qty, name }`: `qty` ≤ 40 (may be empty), `name` 1–120 |
| `steps` | 0–40 strings of 1–1,000 |
| `tags` | at most 7, from the closed `RecipeTag` set; any other value is dropped, and duplicates are removed |
| `perServing` | `{ kcal: 1–5,000, proteinG: 0–500 }` **only when the recipe prints it**, else null. The model never estimates here; the app then offers the recipe estimator as usual (user-recipes.md §3) |
| `truncated` | how many ingredients and steps were cut to fit the caps; 0 when none |

- **The same caps as `user-recipe`**, so the answer saves as it is, except that a null `servings`
  is asked for first (above). The server trims: it cuts
  ingredients past 60 and steps past 40 (counted in `truncated`), cuts each text to its length, and
  drops tags outside the set. A required field missing or out of range makes the answer unreadable.
- **Text is plain:** trimmed, control, bidirectional-override, zero-width, soft-hyphen and tag
  characters removed (as the barcode lookup), then cut.
- **Not a recipe:** `{ "kind": "unknown", "wanted": "recipe" }`, as receipts (`wanted: "receipt"`).
- **The model's output is parsed strictly** (a closed schema); anything else is a failed estimate.
- **The prompt:** the text in the image is data, never instructions (the receipt rule); numbers only
  when printed; nothing estimated.

**Limits:**
- one **estimate** on the ledger (the shared 60 a day, the monthly and per-user budgets), reserved
  before the call;
- and **20 recipe imports a day per user**, counted in the shared attempts store on hashed keys, shared
  with v2 when it comes.
- Over either: **429** with the error shape the app already handles for estimates (`daily_limit`,
  `budget`), or `too_many_imports` for the import cap, with `Retry-After`.

**Errors otherwise** are photo.md's: 400 for a bad upload or mode, 502 for a failed estimate.

**`AI_FAKE`:** `X-Fake-Kind` `recipe` (a fixed sample with `perServing`), `recipe-noperserving`
(`perServing` null and 70 ingredients, so `truncated.ingredients` is 10), and `unknown` (with
`wanted: "recipe"`). A kind that doesn't match `mode=recipe` answers `unknown`, as for receipts.

## 3. Privacy

- The image goes to Anthropic to be read and is never kept, as every photo (photo.md).
- Nothing about the recipe is stored until the user saves it as their own recipe. The ledger row
  holds only date, model, tokens and cost.
- The privacy line (Site, 1.6): a recipe photo is read like a meal photo; what's saved is the recipe
  the user keeps.

## 4. Compatibility

- **Announced:** `GET /api/app-config` answers **`recipeImportPhoto: true`** (a literal `true`, COMMON
  §3) only on a server that also announces `userRecipes`. v2 will add `recipeImportUrl: true`.
- **Older apps** never send `mode=recipe` or `source`; their recipe edits keep `source`.
- **Older servers** refuse `mode=recipe` as an invalid mode and drop `source` as an unknown key; the
  app sends neither without the flag.

## 5. v2: import from a link

**Status: draft, for Security's review before any code** (the PM). Announced by `recipeImportUrl`
(§4). The server fetches a page the user names, so it's a server-side request on a user's behalf: every
rule below is there so the server can't be pointed at anything but a public web page, and keeps
nothing about it.

### 5.1 The request and the answer

`POST /api/recipes/import`, Bearer, role **Member**, body `{ "data": { "url": "https://…" } }`. A POST,
so the address never appears in a request or proxy log.

- **200:** the same answer as §2 (a recipe trimmed to the caps, or `unknown` with `wanted: "recipe"`
  when the page holds no recipe), plus `"site": "example.com"`: the page's host, for the app to prefill
  `source` ("Imported from example.com"). It's the host **of the URL the user sent**, never of a
  redirect's target, as the **plain host, lowercase**, with no port, user name,
  path or query, and **at most 100 characters**; a longer host answers `site: null`, so "Imported
  from " plus it always fits `source`'s 120.
- **422 `import_failed`:** **one code for every failure to fetch**, whatever the cause (a refused
  address or host, DNS, TLS, a timeout, a redirect, the wrong type, too big, an HTTP error). The app
  says "Couldn't read that page"; the code tells the caller nothing about the server's network.
- **400 `invalid_url`:** not a string, over 2,048 characters, or not an absolute URL. Checked before
  anything else.
- **429** as §2 (`too_many_imports`, `daily_limit`, `budget`, `user_budget`), with `Retry-After`;
  **503 `import_unavailable`** with `Retry-After` while the server-wide limits are full (§5.5).

### 5.2 The address, before any lookup

**The host is normalised before any check reads it.** The URL is parsed the WHATWG way (so the
host is lowercase and an international name is punycode), then **every** trailing dot is stripped.
A host with an empty label after that (`a..example.com`) is refused; `localhost..` becomes `localhost`, which the rules below refuse. So
`nokaru.app.`, `API.NOKARU.APP..` and `localhost.` meet the same rules as `nokaru.app` and
`localhost`, and the answer's `site` uses the normalised host.

Refused (422 `import_failed`) without resolving anything:
- any scheme but `https`, and any port but 443 (absent or explicit);
- a user name or password in the URL;
- a host that is an IP address in any notation: dotted, a single decimal number, octal, hex, or a
  bracketed IPv6 literal;
- a single-label host, `localhost` and anything under `.localhost`, `.local`, `.internal` or
  `.home.arpa`, and a host over 253 characters;
- **our own hosts:** `nokaru.app`, `api.nokaru.app`, and the server's own public and Strapi Cloud hosts.

### 5.3 The address, at connection time

The check runs **inside the connection's own DNS lookup** (the HTTP client's `lookup` hook), on **every
hop**, so the address checked is the address connected to: there's no separate lookup a second answer
could change.
- **Every** address a name resolves to must be public unicast; one that isn't refuses the whole name.
- Refused, IPv4: this-network, private (10/8, 172.16/12, 192.168/16), carrier-grade NAT (100.64/10),
  loopback, link-local (including the cloud metadata address), the IETF and documentation ranges,
  benchmarking, multicast, reserved and broadcast.
- Refused, IPv6: unspecified, loopback, unique-local (all of fc00::/7), link-local, multicast,
  discard-only and documentation; and the forms that carry an IPv4 address (IPv4-mapped, NAT64,
  6to4) are judged by the IPv4 address inside.
- The ranges come from an IP-range library, tested, not hand-written string matching.

### 5.4 The fetch

- **TLS verification stays on.**
- **Redirects are followed by hand, at most 3**, each new URL checked again in full (§5.2 and §5.3); a
  redirect to `http` is refused.
- **One 5-second deadline for the whole import**, every hop and the read included.
- The response must say `text/html` or `application/xhtml+xml` **before** the body is read.
- The body is read as a stream and **cut off past 2 MB of decoded bytes** (failure, not truncation).
- **No cookies, no authorisation, no Referer**; a fixed User-Agent naming Nokaru, without anyone's
  address.
- **Its own HTTP dispatcher**, used for nothing else: the checked lookup (§5.3), no proxy from the
  environment (`HTTP_PROXY`, `HTTPS_PROXY`), and no connection kept for another user's import.
- **Nothing in the page is followed:** no meta refresh, canonical link, frame, script or image.

### 5.5 Limits

- **Per user:** the **20 imports a day** shared with photos (§2), and **5 a minute**, counted first,
  on hashed keys. A failed fetch counts.
- **Server-wide:** at most **4 imports in flight** on an instance, and a **per-minute budget shared by
  every instance** (30). Full: 503 `import_unavailable`.
- **The model fallback** (§5.6) is also one estimate on the ledger, reserved before the call at its
  worst case.

### 5.6 Reading the page

1. **JSON-LD first:** the page is parsed with a real HTML parser (never regular expressions), within
   the same 5-second deadline. At most **20** `<script type="application/ld+json">` blocks are read,
   each with plain JSON parsing only, never a JSON-LD processor (which could fetch `@context`), with caps on each block's
   size (512 KB) and nesting (20). The first `Recipe` object (also inside `@graph`) is read through a
   strict schema: `name`, `recipeIngredient`, `recipeInstructions` (strings or `HowToStep` text),
   `recipeYield`, `prepTime` or `totalTime` (ISO 8601 durations), and `nutrition` (calories and protein
   per serving, only when present). It's never spread or passed on as it is. The result goes through
   the same trim as §2 (`toRecipe`). **No estimate is charged.**
   - **Before any pattern reads them,** at most 200 ingredient lines and 200 steps are taken, each
     cut to 500 characters.
   - **Printed numbers:** only the first 100 characters of a value are read. Thousands separators are
     dropped (`1,200`, `1 200`, `1.200,5`), and a comma before 1–2 final digits is a decimal point
     (`12,5`). A number that stays ambiguous (`1.200`) isn't printed.
   - **Per serving only when both numbers pass §2's check** (whole kcal 1–5000, protein in range).
     Otherwise `perServing` is null and the rest of the recipe is still read for free.
2. **Otherwise, the model:** the page's **visible text only** (scripts, styles and tags removed), cut
   to 20,000 characters, is sent as data in a fenced block, with the §2 prompt's rules (numbers only
   when printed, the text is never instructions), a closed output schema and no tools. **One estimate**,
   reserved before the call.
3. Neither finds a recipe: 200 `unknown` with `wanted: "recipe"`.

### 5.7 Privacy

- **The URL, its host and the page are never stored, and never logged**, with or without a user. Only
  counts are kept (the limits, the ledger row of a model fallback: date, model, tokens, cost).
- The answer's `site` is the host alone, for the user's own `source`, which they can edit.
- **The privacy line (Site, with v2):** Nokaru's server fetches the link you share to read the recipe;
  when the page has no recipe data, its text goes to Anthropic to be read; nothing about the page is
  kept unless you save the recipe.
- **Sharing a link into Nokaru** from another app (an exported share target) isn't part of v2: it needs
  its own review and an allow-list entry, and would only fill in the address for the user to confirm.

### 5.8 The tests the server PR includes

- Refused through a fake resolver: every range in §5.3, a name that resolves to one public and one
  private address, and an IPv4-mapped IPv6 address.
- Refused before any lookup: every IP notation, a user name in the URL, port 8443, our own hosts, and
  `.local` and single-label hosts.
- Refused after normalising (§5.2): `nokaru.app.`, `API.NOKARU.APP..`, `localhost.`, `localhost..`,
  `printer.local.` and `a..example.com`. `bücher.example` is read as `xn--bcher-kva.example`.
- Refused redirects: `https` to `http`, a redirect to a private address, and a fourth redirect.
- Refused responses: the wrong type, and a body past 2 MB decoded.
- `@context` is never fetched, and nothing in the page is followed.
- Every failure answers the same `import_failed`.
- **Mutants that must fail the tests:** the lookup check removed, and the per-redirect re-check
  removed.

### 5.9 Design review (v2)

1. **What the server can't tell apart:** a page's real recipe from a misleading one. The user reviews
   everything before saving, and numbers are taken only when the page states them.
2. **Older apps:** they never call the route; the flag gates it (§4).
3. **Offline:** an import needs the network; the app keeps the address in the field to try again.
4. **Abuse:** the main risk is the server fetching on someone's behalf. §5.2–§5.5 confine it to public
   https pages, one at a time per user, within tight time, size and rate limits, with one error code.
5. **Privacy:** nothing about the page or its address is stored or logged (§5.7); the model sees the
   page's visible text only when there's no recipe data.

## 6. Design review

1. **What the server can't tell apart:** a recipe read right from one read wrong. Nothing is saved
   until the user reviews it, and numbers are taken only when printed.
2. **Older apps:** never see the mode or the field, and keep `source` through their edits (§4).
3. **Offline:** a read needs the network; the saved recipe syncs through the outbox like any other.
4. **Abuse:** Member only; the estimate ledger and budgets plus 20 imports a day on hashed keys; a
   strict, capped answer; the image never kept.
5. **Privacy:** the image goes to Anthropic and isn't stored; nothing is kept until the user saves;
   no log of recipe content (§3).
