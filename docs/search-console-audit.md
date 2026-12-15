# Why Search Console shows no data for afterdark.hyper.co.ke

Audit run on 2026-12-15 against the deployed site (GitHub Pages, custom domain)
and the build pipeline in this repo. Short version: **the crawl plumbing is
correct — nothing is blocking Google.** What is missing is an indexable page
worth ranking plus time. One real defect was found and fixed (below).

## What was checked, and what it says

| Signal | Result |
| --- | --- |
| DNS / host | `afterdark.hyper.co.ke` → GitHub Pages (`185.199.108–111.153`) via `public/CNAME`. Live, serves prerendered HTML. |
| `robots.txt` | `User-agent: *` / `Allow: /` / `Sitemap: …/sitemap.xml`. No `Disallow`, no per-bot groups, no `noindex` header. |
| `sitemap.xml` | Served from today's build: static pages, 100+ topic hubs, hub continuation pages, `/browse/`, `/performers/`, `/watch/`, `/videos/`, `/live/`. Referenced by `robots.txt`. |
| Meta robots | `index,follow,max-image-preview:large` on every generated page and on `index.html` (`scripts/lib/page-shell.mjs`, `DEFAULT_ROBOTS`). No page opts out. |
| Canonicals | Self-referencing on every document, matching `SITE.baseUrl`. |
| Search Console tag | `google-site-verification` is in the static `<head>` of `index.html` and of every generated page, and `scripts/prerender-shell.mjs` restores it after the build if it goes missing. |
| Deploys | Nightly 04:00 UTC + on every push. Runs succeed (one failed push on 2026-12-14 was re-run successfully). |
| Structured data | `BreadcrumbList`, `ItemList`, `VideoObject`, `CollectionPage` per page; `feed.xml`, `llms.txt`, IndexNow ping after deploy. |

Those are the things that usually explain a dead Search Console property
(unverified tag, `Disallow: /`, sitemap 404, `noindex`, http→https mismatch).
All of them are clean here.

## The one real defect: the homepage blanked itself after hydration

`scripts/prerender-shell.mjs` writes a real grid into `dist/index.html`, but
`src/main.jsx` uses `createRoot(...).render()`, which **replaces** that markup,
and the homepage only requests listings after the age gate is accepted:

```js
// src/App.jsx
useEffect(() => {
  if (!ageOk || route.page !== "home" || homeStarted.current) return;
  …
```

So a client that runs JavaScript — Googlebot does — ended up with
`0 listings available` and `No listings found` on the most important URL,
behind an 18+ overlay, while the served HTML underneath had 24 real cards.
That is an empty page as far as indexing is concerned.

Fixed in `src/App.jsx`: the build-time snapshot now seeds the first render
(`BAKED_HOME`), exactly as `src/TopicPage.jsx` already does for topic hubs.
No extra request is made, the gate still shows, and a live response replaces
the snapshot once accepted. Regression test: `src/home-catalogue.test.jsx`.

## What else keeps this site out of the index

1. **Age.** The repository was created 2026-12-06 and the verification tag
   landed 2026-12-11. A nine-day-old domain with no inbound links normally has
   zero impressions; indexing typically starts in 2–6 weeks, and slower for
   adult content.
2. **Adult classification.** Google applies SafeSearch by default, so even once
   indexed the impression volume for this category is a fraction of a
   mainstream site's. GSC "looks dead" for months on adult properties.
3. **Third-party metadata only.** Every title, thumbnail and view count is the
   provider's. Topic hubs carry original copy, but `/watch/<id>/` pages are
   thin duplicates of eporner.com. Google's scraped/thin-content policy is
   exactly aimed at catalogues like this; expect "Crawled — currently not
   indexed" on most of them.
4. **Host policy.** GitHub's Acceptable Use Policies prohibit sexually obscene
   content, which is what this site serves from GitHub Pages under a custom
   domain. A takedown removes the site — and its index entries — overnight.
   Worth deciding deliberately rather than discovering it.
5. **No links.** sitemap + IndexNow tell engines a URL exists; they do not
   confer the trust that makes Google index it. Nothing currently links here.

## Analytics is not Search Console

The old head carried a hand-rolled `gtm.js?id=GTM-55L5ZM7C` loader plus a
`gtag()` shim that pushed into a `dataLayer` nothing was reading: no `gtag.js`,
no `config` call, so **no pageviews were ever sent** to GA4 or to that
container. That is fixed — see the "Analytics (Google Analytics 4)" section in
the README (`src/analytics.js`, `scripts/lib/analytics.mjs`). The property is
`G-JJ5G9EVD9W`, committed as the default so every deploy is tagged, overridable
with `VITE_GA_MEASUREMENT_ID`, and blanked with `VITE_DISABLE_ANALYTICS=1`.

Two things follow from it:

- GA4 traffic data and GSC impressions will not agree, and neither one explains
  the other. Empty GSC with working GA4 means "Google is not showing you";
  working GSC with empty GA4 means "people arrive and the tag is broken".
- Fixing analytics does **not** put a single URL in the index. It only makes the
  next question — did anyone arrive? — answerable.

## How to confirm in Search Console (2 minutes)

1. **Settings → Ownership verification.** Is it *verified*, and for which
   property? A `google-site-verification` meta tag only verifies a **URL-prefix**
   property (`https://afterdark.hyper.co.ke/`). A **Domain** property needs a DNS
   TXT record, so if that is the property you added, the tag proves nothing and
   the dashboard stays empty.
2. **Indexing → Sitemaps.** `sitemap.xml` should read *Success* with a non-zero
   "Discovered URLs". "Couldn't fetch" almost always means the property host
   does not match the URLs in the file (www vs apex, http vs https).
3. **URL Inspection → `https://afterdark.hyper.co.ke/`** → *Test live URL* →
   *View tested page*. The HTML tab shows what Google sees after rendering.
   Before this fix it showed the empty catalogue; after the next deploy it
   should show the topic grid and listing cards.
4. **Indexing → Pages.** Expect "Discovered — currently not indexed" /
   "Crawled — currently not indexed". Those are quality/authority verdicts, not
   configuration errors, and are fixed by content and links, not by tags.
5. **Performance.** Reports lag by 1–3 days; a property added this week has
   nothing to show even when everything is correct.

## After deploying this fix

- Resubmit `sitemap.xml` in GSC, then *Request indexing* for `/`,
  `/category/`, and the ten biggest topic hubs.
- Re-test with the live-URL tool and confirm the grid is in the rendered HTML.
- Give it 4–8 weeks before judging. Track "Discovered/Crawled — currently not
  indexed" counts, not impressions.
- Decide on hosting (point 4 above) before investing more in links.
