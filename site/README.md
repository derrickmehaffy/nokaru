# nokaru.app website

The public website for Nokaru: the home page, the privacy policy and the open-source page. It is a
static [Astro](https://astro.build) site, built by GitHub Actions and served by GitHub Pages at
<https://nokaru.app>.

- No JavaScript is shipped to the browser. Astro renders every page to plain HTML and CSS at build
  time.
- No cookies, analytics, trackers or third-party requests. The fonts (Inter and Space Grotesk, from
  `@fontsource-variable/*`) are bundled and served from the site itself.
- Colours, type and radii follow the "Instrument" tokens. Dark is the default; light follows
  `prefers-color-scheme`, and smooth scrolling and transitions respect `prefers-reduced-motion`.

## Work on it

Node 24 (`nvm use 24`).

```bash
cd site
npm ci
npm run dev        # http://localhost:4321
npm run build      # writes dist/
npm run preview    # serves dist/
```

## Layout

| Path | What |
|---|---|
| `src/pages/` | `index`, `privacy`, `open-source` and `404` (becomes `404.html`) |
| `src/layouts/Base.astro` | The page shell: head and social tags, header, footer, fonts |
| `src/components/` | The lockup (outlined, recoloured per theme) and the icon set |
| `src/styles/global.css` | Tokens and base styles |
| `src/site.ts` | Repository and release links |
| `public/` | Copied as is: `CNAME`, favicons, `og.png`, `robots.txt`, `sitemap.xml` |

- **Icons** are Material Symbols Rounded paths, copied into `src/components/icons.ts` (Apache-2.0).
  To add one, take its `d` attribute from `@material-symbols/svg-400` (`rounded/<name>.svg`).
- **Favicons** are copies of `design/brand/nokaru-favicon.svg` and its PNG exports. Re-copy them if
  the brand files change.
- **`og.png`** (1200×630) was rendered with headless Chrome from `design/brand/nokaru-lockup-step.svg`
  on the dark background, with a one-line tagline in Inter. Re-render it if the lockup changes.
- **`sitemap.xml`** is written by hand. Add a page there when you add one to `src/pages/`, and
  update its `lastmod`.
- **The privacy policy** must match what the app and server actually do. Update it (and its date)
  in the same PR as any change to what is stored, sent to Anthropic, or shared.

## Deploy

`.github/workflows/site.yml` runs on every push to `main` that touches `site/**` (or the workflow
itself), and on demand from the Actions tab (**Run workflow**). It builds `site/`, uploads `dist/`
with `actions/upload-pages-artifact`, and publishes it with `actions/deploy-pages`. Actions are pinned
by commit SHA, with the version in a comment; update both together. Pull requests
don't deploy.

## One-time setup (the owner, by hand)

These steps happen in GitHub and Cloudflare, not in code. Do them once, in this order.

1. **Turn on Pages.** In the repository, open **Settings → Pages**. Under **Build and deployment →
   Source**, choose **GitHub Actions**.
2. **Deploy once.** Open **Actions → site → Run workflow** on `main` (or merge a change under
   `site/`). Wait for the `deploy` job to go green. The site is now at
   `https://derrickmehaffy.github.io/nokaru/`, with broken styles, because it is built for the
   domain's root. That's expected until step 4.
3. **Set the DNS records in Cloudflare** (the `nokaru.app` zone → **DNS → Records**). Every record
   is **DNS only (grey cloud)**, not proxied, at least until GitHub has issued the certificate.

   | Type | Name | Content | Proxy |
   |---|---|---|---|
   | A | `@` | `185.199.108.153` | DNS only |
   | A | `@` | `185.199.109.153` | DNS only |
   | A | `@` | `185.199.110.153` | DNS only |
   | A | `@` | `185.199.111.153` | DNS only |
   | AAAA | `@` | `2606:50c0:8000::153` | DNS only |
   | AAAA | `@` | `2606:50c0:8001::153` | DNS only |
   | AAAA | `@` | `2606:50c0:8002::153` | DNS only |
   | AAAA | `@` | `2606:50c0:8003::153` | DNS only |
   | CNAME | `www` | `derrickmehaffy.github.io` | DNS only |

   - Leave the existing `api` record (the Strapi Cloud server) as it is.
   - Remove any other apex `A`/`AAAA` record or Cloudflare redirect rule for `@` or `www`.
   - The addresses are GitHub's published Pages IPs
     ([GitHub docs](https://docs.github.com/en/pages/configuring-a-custom-domain-for-your-github-pages-site/managing-a-custom-domain-for-your-github-pages-site#configuring-an-apex-domain)).
4. **Set the custom domain.** Back in **Settings → Pages → Custom domain**, enter `nokaru.app` and
   **Save**. GitHub runs a DNS check; it can take a few minutes, and up to 24 hours, to pass.
   - With the GitHub Actions source, this setting is what counts. `public/CNAME` is kept in the
     build as a record of the domain, but GitHub doesn't read it for Actions deployments.
   - GitHub also serves `www.nokaru.app` and redirects it to `nokaru.app`, because the `www`
     CNAME points at the Pages host.
5. **Enforce HTTPS.** Once the certificate is issued (the Pages settings page stops saying it is
   being provisioned), tick **Enforce HTTPS**. `.app` is on the browsers' HSTS preload list, so
   browsers only ever load `https://nokaru.app`: until the certificate exists, the site won't load
   at all, even over plain HTTP.
6. **Optional, recommended: verify the domain** so no other GitHub account can claim it. In your
   **account** settings (not the repository's): **Settings → Pages → Add a domain**, enter
   `nokaru.app`, and add the `TXT` record GitHub shows (`_github-pages-challenge-derrickmehaffy`)
   in Cloudflare, DNS only. Then click **Verify**.

**Check it:** `https://nokaru.app` and `https://www.nokaru.app` both load the home page over HTTPS,
`https://nokaru.app/privacy/` loads, and `https://nokaru.app/nope` shows the site's 404 page.

**Keep the records DNS only.** Proxying them through Cloudflare (orange cloud) stops GitHub from
renewing its certificate, so HTTPS breaks when the current one expires. The site needs nothing
Cloudflare's proxy adds.
