# AfterDark — Eporner API v2 discovery interface

Responsive React + Vite front end using the supplied Eporner API v2 OpenAPI description.

## Features
- 18+ confirmation interstitial (basic front-end notice only; not legally sufficient age assurance)
- Searchable catalogue, sorting, category browse and pagination
- Topic pages at `/category/<slug>/`: the same URL is a real static document for
  crawlers and the app route for readers, with live paging
- Listing detail pages at `/watch/<slug>-<id>/` — the one canonical video URL
  scheme, prerendered as static HTML (legacy `#/video/<id>` hash links and bare
  `/watch/<id>/` URLs redirect to it); live detail data via `GET /video/id/`
- Embedded player using the API's `embed` URL
- Performer directory using `GET /pornstars/`
- Performer profiles at `/performers/<name>/`: the performer's videos play in the
  in-app watch page and their pictures open in a gallery without leaving the site
- Save/unsave listings with browser-local storage
- Optional [Live Cams](#live-cams) directory and room pages, separate from recorded listings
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
# 1. vite build                  -> dist/ assets and the app shell
# 2. scripts/generate-seo.mjs    -> /category/*/, /watch/*/, sitemap.xml, robots.txt
# 3. scripts/prerender-shell.mjs -> prerendered homepage + 404.html, JSON-LD, static pages
# 4. scripts/check-seo.mjs       -> fails the build on canonical/noindex/sitemap violations
# Build-time fallback data (homepage listings, directory, profiles, topic
# page-1s) is read from the stored archive on the videos-data branch and
# embedded in the prerendered documents — there is no snapshot bundle.
npm run preview
```

Why this matters:

- **The homepage HTML contains content.** `scripts/prerender-shell.mjs` writes the
  header, hero, topic links, a listing grid (or topic cards) and the written copy
  in `src/content.js` straight into `dist/index.html`. Anything that fetches the
  page without running JavaScript — crawlers, ad-network reviewers, link
  previews — sees a complete page. React mounts over the same node and keeps the
  text mounted (`EditorialSections`), so nothing disappears after hydration.
- **Photo galleries are built from listings.** The API publishes no performer
  photo albums, so `src/photos.js` assembles a gallery from what it does publish:
  each listing's `default_thumb`, plus the frames sampled from the lead listings
  by `GET /video/id/` (`thumbs`). Images are display-only — loaded from the
  publisher's own CDN, never copied, proxied or rehosted — and deduplicated by
  URL, so the same thumbnail used for a card is not repeated per listing.
- **The catalogue degrades gracefully.** If the live API request fails, the app
  renders the build-baked archive listings embedded in the page (or an
  explanatory empty state) instead of an empty grid.
- **The age gate is an overlay, not a blank screen.** The page renders behind a
  dismissible 18+ notice; no catalogue request is made until it is accepted.
- **Performer profiles.** `/performers/<slug>/` (slug = the normalised name) is
  the one place a visitor can see a performer's listings *and* pictures without
  leaving the site. A listing is shown only when the provider ties it to that
  performer — an exact name in the row's `pornstars` list, or the name in the
  title (`matchesPerformer` in `src/performer-profile.js`) — so a page can be
  shorter than the search total, and it never shows someone else's listings to
  fill a grid. Directory counts (listings, photo sets, stated gender) come from
  `/pornstars/`, read from the cached record when a card was clicked, otherwise
  by walking the directory's most-popular pages for an exact name match.
- **Performer pictures.** The `/pornstars/` endpoint returns only id, name,
  url, gender, videos and photos — there is no image field. `src/performers.js`
  therefore derives a picture from a listing thumbnail the provider ties to that
  performer (a title match, then a row whose `pornstars` list names them), caches
  the result in `sessionStorage`, and falls back to a colour-coded initials tile
  when nothing resolves. The archive sweep also stores a thumbnail per
  performer, which the prerenderer embeds in the `/performers/` document so
  the first paint already has images.
- **A topic is a destination, not a query.** `/category/<slug>/` is generated at
  build time as a self-canonical document (`generate-seo.mjs`) *and* served by
  the app (`src/TopicPage.jsx`). Homepage chips and sidebar rows are real links
  to it, so a topic can be opened in a new tab, shared and crawled. Only
  `/category/` (the A-Z index) stays static-only.
- **Editorial collections are planned, not built.** A collection is a curated
  union of provider keywords ("Latina" = latina + latin + spanish) — the one topic
  a keyword list cannot express. The design, the editorial decisions it needs from
  the site owner, the moderation rules and the definition of done live in
  `docs/topic-collections.md`; `src/collections.test.js` is the executable contract
  and skips until `src/collections.js` exists (set `AFTERDARK_REQUIRE_COLLECTIONS=1`
  on the PR that builds it).
- **Request budget is spent where it pays.** Rather than giving all 108 hubs the
  same shallow slice, `rankTopicsForDepth` in `src/content.js` orders topics by
  reported count, then by stored-listing mentions, then by name, and assigns a depth:
  the top 8 get 8 pages, the next 16 get 4, the rest 1. `generate-seo.mjs` then
  fetches every hub's page 1 first, and spends what is left deepening hubs in
  ranked order — so the head of the list gets a real archive and the tail stays
  an honest single page. `AFTERDARK_REQUIRE_LISTINGS=1` fails a build that would
  ship empty hubs (the default only warns).

  `AFTERDARK_MAX_REQUESTS` (default 120) bounds `generate-seo.mjs` only: it is
  the whole provider request budget for a deploy build. Hubs seed from the
  stored archive first, so live requests only fill archive gaps. A malformed
  value falls back to the default with a warning rather than turning into
  `NaN`, which would disable the cap entirely.
- **Indexable pages beyond the homepage.** `/performers` is prerendered with
  directory copy and a performer grid (thumbnails where resolved, initials
  tiles otherwise), `/category/` is a grouped A–Z hub index, and both are in the
  sitemap alongside every `/category/<slug>/`, `/performers/<slug>/` and
  canonical `/watch/<slug>-<id>/` URL. Every stored listing gets a real
  prerendered watch page (unique `<title>`, self-referencing canonical,
  `VideoObject` JSON-LD); the bare `/watch/<id>/` form is a `noindex` redirect
  stub to the canonical slugged page, legacy `#/video/<id>` hash links are
  redirected by the app on arrival, and cards/internal links always use the
  canonical slugged form via `watchPath()` in `src/watch-index.js`.
  Known watch URLs that must survive rotating provider results can be pinned in
  `src/watch-index.js` with verified provider metadata; they are generated and
  included in the sitemap even if that listing is absent from today's feeds.
  All generated category and sort pages remain indexable and in the sitemap even
  when the provider returns no listings. `robots.txt` allows all crawlers and
  paths. The generic GitHub Pages 404 shell remains usable by the app but does
  not claim the homepage as its canonical; it is not listed in the sitemap.
- **One canonical domain.** `afterdark.hyper.co.ke` lives in `src/content.js`
  (`SITE.baseUrl`), `public/CNAME`, `index.html` and the static pages. The
  generator imports the constant rather than duplicating it.

The stored archive (`videos-data` branch, refreshed hourly by
`.github/workflows/archive-sweep.yml`) is the build's content source: every
stored listing earns a watch page plus hub, homepage and sitemap entries, with
or without the provider reachable, and the deploy workflow rebuilds nightly
(`schedule` in `.github/workflows/deploy.yml`) so the pages stay fresh. The
build fails soft — with neither archive nor provider it ships
correctly-labelled empty hubs rather than inventing listings — and
`AFTERDARK_REQUIRE_LISTINGS=1` turns that into a CI failure. With the provider
unreachable, hubs fall back to `FALLBACK_CATEGORIES` in `src/content.js`
matched against the archive contents.

## Live Cams

`npm run dev` with no `CHATURBATE_WM` shows an **illustrated local preview**.
Confirm the adult notice, then choose **Live Cams** or open `/live/`. Try
`/live/room/?user=mira_fm` for a sample room. The eight fictional rooms
(`dev/live/`) have no streams, partner requests or referral links. They are not
copied to `dist`. An unconfigured production build hides Live Cams navigation and
direct visits show an unavailable state. `npm run preview` serves the production
build, not the demo.

### Connecting the optional Chaturbate feed

1. Use a host that permits this content and can serve `dist` **and** run the Node
   handler `api/live.js` at same-origin `GET /api/live`. The existing GitHub Pages
   workflow is static and cannot run this handler. **Do not enable this on GitHub
   Pages.** Nothing in this integration changes that workflow.
2. Check your account's [Users Online v2
   documentation](https://chaturbate.com/affiliates/promotools/api_usersonline/)
   and [affiliate terms](https://chaturbate.com/terms/appendix-b/) first. Verify
   site eligibility, rights to the rest of the catalogue (including live-cam clip
   restrictions), permitted promotional materials, age/region requirements, and the
   exact referral and player URLs. The adapter has tests based on the public v2
   feed format. A successful feed request confirms neither commission attribution
   nor player availability. Leave it disabled until launch checks are complete.
3. For isolated testing, copy `.env.example` to `.env.live.local`. Vite loads this
   file in `live` mode (`npm run dev -- --mode live`), not in ordinary dev or
   production builds. Set `CHATURBATE_WM` to the **case-sensitive** `wm` slug, not
   a password or API token. Set `CHATURBATE_PROGRAM` to `revshare` (the default) or
   `signup` (pay per registration). For deployment set both in the host's **build
   and runtime** environments and rebuild. Never use a `VITE_` prefix. The bundle
   gets an enabled flag, not the configuration. Approved referral URLs themselves
   include the campaign slug by design.
4. Check trusted client IP forwarding before launch. To honor regional restrictions
   the server sends the viewer's address as `client_ip`, never an arbitrary query
   parameter or the server's `request_ip`. On Vercel it requires the platform's
   `x-vercel-forwarded-for`; a directly exposed Node handler uses its socket peer.
   Loopback and private peer addresses fail closed (use the demo on localhost). For
   any other reverse proxy, adapt `viewerIp` to a trusted, overwritten header
   **before** enabling. Do not cache this endpoint at a proxy/CDN. Test age gating,
   blocked locations, removal of offline rooms, disclosures and the actual click
   attribution on the approved domain. Review consent, logging, the safety/report
   contacts and the age check for local requirements; the existing browser notice
   is not age verification.

### Behavior and contract

- Only a confirmed visitor opening a live page requests the feed in the app. The
  `X-AfterDark-Adult: yes` header prevents simple links or prefetches from
  forwarding an IP to the provider; like the notice, it is **not** proof of age.
  Internal teasers on the home and watch pages don't fetch partner data.
- The bridge requests `https://chaturbate.com/api/public/affiliates/onlinerooms/`
  with `wm`, the viewer's `client_ip`, `format=json` and `limit=200`. The dashboard's
  `client_ip=request_ip` is for a direct client request only. Setting it on the
  bridge would filter by the server's location instead of the viewer's.
  The directory counts eligible `results`, not the API's `count` (all matches).
  It only shows `current_show: public`; private, group and away rooms are never
  listed. Name, tag and language searches, group/HD filters, sort and pagination
  are local to the selection. A room outside it is unavailable even if still
  broadcasting. Neither search terms nor requested usernames are forwarded.
- The v2 limits are 111 characters per username, 200 per room subject and 50 per
  tag. Subjects are used for moderation only. `is_new` labels new hosts and short
  `spoken_languages` labels are searchable. Birthdays, locations and country
  codes are never included in the client response.
- The room link, player and disclosure must all match the same program. Revenue
  share uses `chat_room_url_revshare` and `iframe_embed_revshare`; registration
  uses `chat_room_url` and `iframe_embed`. Only validated links to the assigned
  campaign and room are used, never raw iframe HTML. The documentation's `...`
  placeholders are not usable links. No valid link means no listing. Some rows
  return only `</iframe>` for a player; that room keeps the sponsored link but
  no embedded player. Never guess a tour or substitute another program's link.
- The adapter preserves the provider-issued `/in/` tour, campaign and room and
  reads only a validated iframe source. Thumbnails must match the room's own
  `/ri/<username>.jpg` on an approved CDN, not a referral URL. Tests use a
  fictional room and a test campaign, not a stored live response.
- The room page discloses the affiliate relationship. Opening Chaturbate is an
  explicit sponsored link; the optional player only loads on request. `track` is
  restricted to `afterdark_home`, `afterdark_watch`, `afterdark_live` and
  `afterdark_player`, not user-generated IDs. No postbacks, tracking cookies or
  credentials are implemented by this adapter.
- Both routes are built as indexable app shells and included in the sitemap.
  Individual room query URLs are not snapshotted. No live snapshots or player
  recordings are generated. The client refreshes while visible, drops unavailable
  data after errors and clears the selection when the page is hidden. See
  `/privacy.html#live` and `/report.html#live`.

## Site verification tags

JuicyAds (publisher verification) and Google Search Console both prove ownership
by fetching the live homepage and looking for a `<meta>` tag **inside `<head>`**.
Neither runs JavaScript, so the tags live in the static HTML:

- `index.html` — what Vite builds `dist/index.html` from; this is the file whose
  head GitHub Pages serves at `/`.
- `scripts/lib/verification.mjs` — the single source of truth. It renders the
  tags into every generated page (`scripts/lib/page-shell.mjs`) and lets
  `scripts/prerender-shell.mjs` restore any that go missing after `vite build`.
- `src/verification.test.js` — fails if the tokens drift between `index.html` and
  the build guard, or if a tag ends up outside `<head>`.

Do **not** put these tags in a React component: React writes into `<body>`, and a
`<meta>` rendered there is ignored by every verifier — and a `<meta>` written
without JSX's self-closing slash (`<meta ... >` instead of `<meta ... />`) breaks
the Vite build outright.

### File-based verification (Magenet)

Magenet (`cp.magenet.com`) verifies a publisher site by fetching a token file
from the domain root, so the file goes in `public/` — anything there is copied to
`dist/` unchanged and served from `/`. Two rules:

- **The name must be exact.** Browser downloads append a suffix on a second
  download (`hash.txt (1).html`); that file is unreachable at the path the
  network requests. The name is the whole proof.
- **The bytes must be exact.** No trailing newline, no BOM, nothing added.

The token here is `927b39da44c5e216e849e634e486d0f0cc9aaa2f` and its content is
the same 40 hex characters. It is served under both extensions so either
spelling the dashboard asks for resolves:

```
https://afterdark.hyper.co.ke/927b39da44c5e216e849e634e486d0f0cc9aaa2f.html
https://afterdark.hyper.co.ke/927b39da44c5e216e849e634e486d0f0cc9aaa2f.txt
```

Both files are byte-identical; if Magenet's dashboard shows a different
confirmation URL, match that path exactly and delete the other.

## Advertising (JuicyAds)

Two units run, both from the JuicyAds dashboard. Each is a pair of tags: an
inline config tag followed by a loader. Both pairs live in `src/ads.js` and are
injected into the body by the `ageOk` effect in `src/App.jsx`.

```html
<!-- PopUnders v3.2P: trigger list becomes window.juicy_tags -->
<script>var juicy_tags = ["a", "img"];</script>
<script src="https://js.juicyads.com/jp.php?c=447403u2r244u4r2p2f4z2c484&u=https%3A%2F%2Fwww.juicyads.rocks"></script>

<!-- Float Ad: zone id becomes window.juicy_adzone -->
<script>juicy_adzone = '1139618';</script>
<script src="https://poweredby.jads.co/js/jfc.js" charset="utf-8"></script>

<!-- Display banners: slots the one loader fills in place -->
<ins id="1139619" data-width="300" data-height="100"></ins>
<ins id="1139624" data-width="632" data-height="190"></ins>
<script src="https://poweredby.jads.co/js/jads.js"></script>
<script>(adsbyjuicy = window.adsbyjuicy || []).push({'adzone': 1139619});</script>
<script>(adsbyjuicy = window.adsbyjuicy || []).push({'adzone': 1139624});</script>
```

Both config globals are read when their loader executes, so `src/ads.js` assigns
them *before* appending each script — the same order as the snippets. Miss one
and the failure is silent: no `juicy_tags` and the popunder stops popping, no
`juicy_adzone` and `jfc.js` has nothing to draw. They are set as window
properties rather than inline `<script>`s, so a future CSP needs no allowance for
them. `loadAds()` in `src/ads.js` is the single entry point for the page-level
units; a new zone is added there, not at the call site.

The display banners are the exception: they are **slots**, so each `<ins>` has to
exist before the queue is processed. `src/AdBanner.jsx` renders a slot with the
exact id and `data-*` size from `JUICYADS_SLOTS`, then queues that zone from an
effect, which runs after React commits the element. Two slots run:

| Slot | Zone | Size | Placed | Renders when |
|---|---|---|---|---|
| `banner` | 1139619 | 300×100 | below the header | always (after the gate) |
| `leaderboard` | 1139624 | 632×190 | above the footer | viewport ≥ 760px |

Both share the single `jads.js` loader: the first call injects it, the second only
adds its queue entry. `setDisplayAdQueue()` keeps **one entry per zone ever**, so
a re-render or StrictMode's double effect cannot bid the same slot twice. Slots
are mounted once in the app shell and left mounted — re-creating an `<ins>` on a
route change would throw away the creative painted into it. They are not part of
`loadAds()` for the same reason.

`minViewport` exists because a 632px creative on a 360px phone either overflows
the layout or gets clipped, and bidding for a slot that cannot be shown wastes the
impression; the leaderboard therefore renders nothing (and asks for no bid)
below 760px.

### Loader quirks these files work around

Read from the shipped scripts, not guessed — each one breaks a slot if ignored:

- **`jads.js` drains its queue exactly once**, when it executes. Its `Fe()`
  walks `window.adsbyjuicy`, paints each `<ins>` and never looks back (there is
  no push hook). A slot that appears *after* that — the leaderboard once the
  window is widened past 760px — would be queued and ignored forever, so
  `loadDisplayAd()` re-runs the loader for a slot whose `<ins>` is still waiting
  (once per element, guarded by `data-juicy-retry`).
- **`jads.js` deletes the `<ins>`** as it paints (`rPE` swaps it for its iframe).
  If React owned that node, React's tree would point at an element the network
  removed; the next render could throw or resurrect a stale slot. So `AdBanner`
  owns an empty `<div>` and creates the `<ins>` imperatively inside it.
- **`jfc.js` reads a global it never defines.** Its mobile branch evaluates
  `adzone >= 678266`, but only `juicy_adzone` is ever set by the snippet — on a
  phone that throws `ReferenceError` and the float never loads. `setFloatAdZone()`
  publishes both names.

Why this lives in `src/ads.js` instead of the HTML:

- **It loads after the age gate is accepted**, never before. The gate is the
  first thing a visitor sees; the "I am under 18" exit carries no ad at all.
- **Once per page load, per unit.** A re-render, StrictMode's double effect or a
  route change cannot add a second copy — double-loading a zone is a policy
  violation and draws two floats.
- **Production builds only.** `npm run dev` and the test suite stay ad-free.
  `VITE_DISABLE_ADS=1 npm run build` produces an ad-free deploy for debugging.
- **In the body**, where the network expects the tags.

`src/ads.test.js` pins all three zone idents and the trigger list byte for byte
(a dropped character kills a zone silently; an extra trigger turns ordinary
buttons into popunder clicks), proves each config global exists before its loader
is appended, and covers one-shot/duplicate behaviour for every unit.
`src/AdBanner.test.jsx` checks each slot's id and size, the viewport guard, and
that nothing renders (and no bid is queued) when ads are off. `src/App.test.jsx` asserts nothing loads before the
gate is accepted.

Ad code belongs on catalogue pages only — keep the hand-written policy pages in
`public/` (`about`, `privacy`, `terms`, `contact`, `report`) ad-free. If JuicyAds
gives you an `ads.txt` line, drop `public/ads.txt` in so the file is served from
the site root.

## API methods used
- `GET /video/search/`
- `GET /categories/`
- `GET /video/id/`
- `GET /pornstars/`

Nothing new is called for profiles: they use `GET /pornstars/` (directory record),
`GET /video/search/` (listings for the name) and `GET /video/id/` (sampled frames
for the gallery), all through `src/api.js` with the same validation as the rest of
the app. The prototype proxy in `api/catalogue.js` needs no new action.

The API documentation states that requests are keyless GET requests. Browser calls may still fail if the provider's CORS policy blocks your domain. If that happens, route requests through a server-side proxy such as a Vercel Function; do not expose private server credentials in browser code.

## Before public launch
- The age prompt is not robust age verification. Implement age assurance that complies with the laws in every target jurisdiction.
- Review the provider's API terms, content licensing, privacy obligations, takedown/reporting process, hosting policies and payment-provider rules.
- Only link to lawful content involving consenting adults. Never host, link to, or promote underage, non-consensual, exploitative or otherwise illegal material.
- The saved-listings feature stores metadata in the current browser's local storage; it is not a cross-device account feature.
- Profiles show only metadata the provider publishes (name, stated gender, counts, listings, listing thumbnails). They carry no biographies or personal details, and the single hand-off to the source page is labelled as an exit.
