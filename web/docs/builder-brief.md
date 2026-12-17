# Brief for every Nokaru web page builder

You are building one area of **Nokaru on the web**: the whole Nokaru fitness and food app as a
client-side React SPA, designed for the web (desktop, tablet, phone), not a stretched phone app.
The owner asked for it to be "extremely awesome": make it genuinely great to use. Quality over
quantity, but cover the area completely.

## Where
- Worktree: `/home/dmehaffy/Documents/Lifestyle/.claude/worktrees/site-afaa6b`, branch `web/app`.
  The app is in `web/`. Run commands from `web/`.
- **You may only create or edit files under `web/src/pages/<your area>/`** (components, hooks,
  helpers and one `<area>.css` you import from your components). Never edit anything else: not
  `web/src/ui/**`, `web/src/data/**`, `styles.css`, `router.tsx`, other areas, `app/`, `server/`,
  `site/`. If you need a shared change (a new icon, a store helper, a fix in the kit), put it in
  your final report under "Shared changes needed" with the exact code, and work around it locally
  meanwhile (a local component or helper in your folder).
- Your area exports `routes` from `web/src/pages/<area>/routes.tsx` (already stubbed): an array of
  TanStack Router routes created with `createRoute({ getParentRoute: () => rootRoute, path, component })`
  (`rootRoute` from `web/src/routes/root.tsx`). Routes are hash routes (`/#/food`). Use `Link`,
  `useNavigate`, `useParams`, `useSearch` from `@tanstack/react-router` (v1.171, code-based routing;
  params: `createRoute({ path: '/food/$date', … })`, then `route.useParams()`). Typed search
  params: `validateSearch` on the route.
- **Don't commit, don't push, don't run npm install, don't start or stop servers.** A Vite dev
  server is already running at http://127.0.0.1:5181 (hot reload) against a local Strapi on
  127.0.0.1:1347 with a seeded synthetic account. Never production; synthetic data only.
- If a hook or the auto-mode classifier refuses a command: stop and report it; never route around
  it with another command.
- Never `npx` a bare CLI name; use `./node_modules/.bin/<cli>`.

## Read first
1. `web/docs/web-design.md`: the look, layout, accessibility and copy rules. Follow it.
2. `web/src/ui/kit.tsx` (Button, ButtonLink, Field, Input, TextArea, Select, Panel, useToast,
   Empty, Loading, Stepper, ConfirmButton), `web/src/ui/parts.tsx` (PageHead, Card, Stat, Meter,
   Seg, fmtInt, fmt1), `web/src/ui/charts.tsx`, `web/src/ui/Icon.tsx` (icon names) and
   `web/src/styles.css` (tokens, `.grid`, `.card`, `table.data`, type classes). Old read-only
   versions of the first pages are in `/home/dmehaffy/Documents/Lifestyle/.scratch/site/old-pages/`
   for reference (they used an older data layer: don't copy their data code).
3. `web/src/data/store.tsx`: `useRows(type)`, `useWrites()` (create, update, remove, restore; all
   optimistic with rollback; catch and call `useToast().fail(e)`), `useMe()`, `useAppConfig()`,
   `useSession()` (`today`), `uuid()`. `web/src/data/api.ts`: `api(method, path, body, { auth })`
   for other endpoints, and `errorText(e)`. `web/src/data/dates.ts`. `web/src/data/gym.ts`: lift
   info, names, body areas, `weightBasisOf` and its text.
4. The server's real shapes: `server/src/shared/schemas.ts` (import as `@nokaru/shared/schemas`)
   and the contracts in `docs/contracts/*.md` for your area. The app's own screens for your area in
   `app/src/features/**` and `app/src/app/**` show what the app does and its copy (`copy.ts`):
   match the features and reuse the words. You may import pure modules from `@nokaru/shared/*`;
   you may not import from `app/` (React Native).
5. Health wording: `/home/dmehaffy/Documents/Lifestyle/docs/reference/health-copy.md`.

## TanStack (pinned; this API is checked against the current docs)
- **Query 5.108:** `useQuery({ queryKey, queryFn })`, `useMutation({ mutationFn, onMutate, onError, onSettled })`,
  `useQueryClient()`. The store already wraps the per-user collections; use it.
- **Form 1.33** (for bigger forms; optional for small ones):
  - `const form = useForm({ defaultValues, onSubmit: ({ value }) => … })`;
  - `<form.Field name="x" validators={{ onChange: ({ value }) => err | undefined }}>{(field) => …}</form.Field>`,
    with `field.state.value`, `field.handleChange(v)`, `field.handleBlur` and `field.state.meta.errors`;
  - arrays: `<form.Field name="items" mode="array">` with `pushValue`, `removeValue(i)`,
    `moveValue(from, to)`, `swapValues` and `insertValue`; nested fields as
    `name={\`items[${i}].name\`}`;
  - `form.handleSubmit()`, and `<form.Subscribe selector={(s) => [s.canSubmit, s.isSubmitting]}>`.
- **Table 9.3** (a NEW major, not v8):
  - imports: `tableFeatures, useTable, createColumnHelper, rowSortingFeature, createSortedRowModel, sortFns`
    from `@tanstack/react-table`;
  - at module scope: `const features = tableFeatures({ rowSortingFeature, sortedRowModel: createSortedRowModel(), sortFns })`;
  - `const helper = createColumnHelper<typeof features, Row>()`, then
    `const columns = helper.columns([helper.accessor('x', { header: 'X', cell: (i) => i.getValue() })])`;
  - `const table = useTable({ features, columns, data })`;
  - render with `table.getHeaderGroups()`, `table.getRowModel().rows` and `row.getAllCells()`,
    using `<table.FlexRender header={h} />` and `<table.FlexRender cell={c} />`.

  Keep `features`, `columns` and empty-data fallbacks stable (module scope or memo). If an API
  doesn't typecheck, read the installed types in `web/node_modules/@tanstack/*/dist` rather than
  guessing.
- **Virtual 3.15:** `useVirtualizer({ count, getScrollElement, estimateSize, overscan })` for long lists.

## Definition of done (check all of it before you report)
1. `./node_modules/.bin/tsc --noEmit -p .` from `web/` passes with no errors in your files. If
   another area's file breaks the build mid-flight, say so.
2. This prints OK (axe clean, no overflow, no console or `/api` errors at 390, 820 and 1440 px).
   Browser checks run one at a time under their own lock (PM, 2026-12-17; never heavy.lock):
   `flock /home/dmehaffy/Documents/Lifestyle/.scratch/web-checks.lock …` around the command below
   and any other puppeteer script. At most one Chromium at a time.
   `set -a; . /home/dmehaffy/Documents/Lifestyle/.scratch/site/seed.env; set +a; SHOTS=/home/dmehaffy/Documents/Lifestyle/.scratch/site/shots/<area> node scripts/check-pages.mjs <your routes…>`.
   Look at the screenshots it saves (Read the PNGs) and fix anything that looks unfinished or
   cramped. The script opens hash routes, so pass paths like `/food` or `/food/2026-12-10`.
3. Every write you added was exercised once against the local server (through the UI with
   puppeteer, or a small node script calling the same API) and either reverted or left as plausible
   synthetic data. Use only the seeded account in seed.env, and never print its password.
4. Keyboard: every action is reachable with Tab, Enter and Space; panels close with Esc.
5. `node scripts/check-bundle.mjs` passes (Security, 2026-12-17): no `dangerouslySetInnerHTML`, no user value in `href`/`src`, no navigation to a computed URL, no `credentials: 'include'`, no service worker. Use `Link` for in-app links.

## Report (your final message, under 500 words)
What you built (routes and features), what you verified and how, anything not done or rough, and
"Shared changes needed", with exact code if there are any.
