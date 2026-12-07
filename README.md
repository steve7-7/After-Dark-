# AfterDark — Eporner API v2 discovery interface

Responsive React + Vite front end using the supplied Eporner API v2 OpenAPI description.

## Features
- 18+ confirmation interstitial (basic front-end notice only; not legally sufficient age assurance)
- Searchable catalogue, sorting, category browse and pagination
- Listing detail route (`#/video/{11-character-id}`) using `GET /video/id/`
- Embedded player using the API's `embed` URL
- Performer directory using `GET /pornstars/`
- Save/unsave listings with browser-local storage
- Responsive dark layout, loading and error states

## Run
```bash
npm install
npm run dev
```

## Build pipeline

The site is served as static HTML on GitHub Pages, so the build writes real
markup rather than an empty JavaScript shell:

```bash
npm run build
# 1. scripts/fetch-content.mjs   -> src/snapshot.js (listings + topics, best effort)
# 2. vite build                  -> dist/ assets and the app shell
# 3. scripts/generate-seo.mjs    -> /category/*/, /watch/*/, sitemap.xml, robots.txt
# 4. scripts/prerender-shell.mjs -> prerendered homepage + 404.html, JSON-LD, static pages
npm run preview
```

Why this matters:

- **The homepage HTML contains content.** `scripts/prerender-shell.mjs` writes the
  header, hero, topic links, a listing grid (or topic cards) and the written copy
  in `src/content.js` straight into `dist/index.html`. Anything that fetches the
  page without running JavaScript — crawlers, ad-network reviewers, link
  previews — sees a complete page. React mounts over the same node and keeps the
  text mounted (`EditorialSections`), so nothing disappears after hydration.
- **The catalogue degrades gracefully.** If the live API request fails, the app
  renders the build-time snapshot from `src/snapshot.js` (or an explanatory empty
  state) instead of an empty grid.
- **The age gate is an overlay, not a blank screen.** The page renders behind a
  dismissible 18+ notice; no catalogue request is made until it is accepted.
- **Performer pictures.** The `/pornstars/` endpoint returns only id, name,
  url, gender, videos and photos — there is no image field. `src/performers.js`
  therefore derives a picture from a listing thumbnail the provider ties to that
  performer (a title match, then a row whose `pornstars` list names them), caches
  the result in `sessionStorage`, and falls back to a colour-coded initials tile
  when nothing resolves. `scripts/fetch-content.mjs` also stores a thumbnail per
  performer at build time so the first paint already has images.
- **Indexable pages beyond the homepage.** `/performers` is prerendered with
  directory copy and a performer grid (thumbnails where resolved, initials
  tiles otherwise), `/category/` is a grouped A–Z hub index, and both are in the
  sitemap alongside every `/category/<slug>/` and `/watch/<id>/` URL. Pass
  `npm run build` once with a populated `src/snapshot.js` to see the watch pages.
- **One canonical domain.** `afterdark.hyper.co.ke` lives in `src/content.js`
  (`SITE.baseUrl`), `public/CNAME`, `index.html` and the static pages. The
  generator imports the constant rather than duplicating it.

Every build re-fetches the snapshot, and the deploy workflow also runs nightly
(`schedule` in `.github/workflows/deploy.yml`) so topic hubs stay current. If the
provider API is unreachable the build still succeeds using the committed
snapshot and the keyword hubs in `src/content.js` — including the `/watch/<id>/`
pages and category hubs, which are built from the snapshot rather than skipped.

## API methods used
- `GET /video/search/`
- `GET /categories/`
- `GET /video/id/`
- `GET /pornstars/`

The API documentation states that requests are keyless GET requests. Browser calls may still fail if the provider's CORS policy blocks your domain. If that happens, route requests through a server-side proxy such as a Vercel Function; do not expose private server credentials in browser code.

## Before public launch
- The age prompt is not robust age verification. Implement age assurance that complies with the laws in every target jurisdiction.
- Review the provider's API terms, content licensing, privacy obligations, takedown/reporting process, hosting policies and payment-provider rules.
- Only link to lawful content involving consenting adults. Never host, link to, or promote underage, non-consensual, exploitative or otherwise illegal material.
- The saved-listings feature stores metadata in the current browser's local storage; it is not a cross-device account feature.
