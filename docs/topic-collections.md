# Editorial topic collections — implementation plan

Status: **proposed, not built.** This document is the hand-over for the next PR.
Nothing here changes runtime behaviour today; the tests in
`src/collections.test.js` describe the contract and will fail until
`src/collections.js` exists, so the next PR is "make these tests pass".

A *topic* today is one provider keyword: `/category/bbw/` is the provider's
results for "BBW". A *collection* is a topic the provider cannot express — a
named, hand-curated union of keywords, decided by us and stored in the repo.

    collection "Latina"  = keywords ["latina", "latina milf", "spanish"]
    collection "British" = keywords ["british", "uk amateur"]

Everything visible on a collection page comes from the ordinary catalogue through
the ordinary API. A collection changes *which search terms are shown together* —
it is not a claim about any person or any listing.

---

## 1. Decisions this PR needs from the site owner

These are editorial/legal calls, not engineering ones. The build can proceed
against the defaults below, but each line is a decision to confirm.

| # | Decision | Default in this plan | Why it needs a human |
|---|---|---|---|
| D1 | Who authors the list | A repo file (`src/collections.js`), reviewed in the PR | The names and blurbs are editorial voice; auto-deriving them is how you get slurs |
| D2 | Which groupings are allowed | Nationality/ethnicity **only** as self-identified-adjacent catalogue terms that already exist as provider keywords; no new adjectives about bodies | This is exactly where an auto-generated taxonomy turns ugly; needs an explicit policy |
| D3 | Minimum listings to publish | 12 (see §4 threshold) | Thin pages compete with real hubs for crawl budget |
| D4 | Excerpt on `/category/` and homepage | Collections listed, capped at 12, clearly marked "collection" | Changes the index page's copy |

**Recommended first batch** (each ≥3 keywords, each already a provider tag or a
plain synonym, all safe under `isExcludedTopic`):

| Collection | Keywords | Why it is not a duplicate |
|---|---|---|
| Latina | `latina`, `latin`, `spanish` | provider has `latina` only; the union is wider than the single tag |
| British | `british`, `uk`, `english` | no single provider tag covers it |
| Big Tits | `big tits`, `big boobs`, `huge tits` | three provider tags that mean the same thing to readers |
| Tattooed | `tattooed`, `tattoo`, `inked` | same |
| Curvy | `curvy`, `bbw`, `thick` | `bbw` exists alone; the reader intent is broader |
| Mature | `mature`, `milf`, `older women` | three tags, one intent |

Do **not** ship: age-ambiguous terms, "teen"-adjacent anything, ethnic terms the
provider itself does not publish, or combinations that imply non-consent. The
existing `isExcludedTopic` (`src/content.js:110`) is the floor, not the ceiling: a
collection's own name and every keyword in it must pass that check, and that is
asserted in the tests.

---

## 2. Data model — `src/collections.js` (new)

Plain JavaScript, no JSX, importable by both the app and the build scripts (same
rule as `src/content.js`, see its header comment).

```js
export const COLLECTIONS = [
  {
    slug: "latina",            // URL: /category/latina/  (must be unique, and must
                               // not collide with a provider category slug)
    name: "Latina",
    keywords: ["latina", "latin", "spanish"],   // >= 3, all lower-case
    blurb: "…",                // 1-3 sentences, written by a person
    since: "2026-12",          // when it was added, for the changelog
  },
];

export function collectionBySlug(slug);         // -> collection | null
export function isCollectionSlug(slug);         // -> boolean
```

Rules the tests enforce:

- `slug` is `[a-z0-9-]`, unique, and **not** already a provider category slug
  (a collision would silently shadow a real hub).
- `keywords.length >= 3`, all non-empty lower-case strings, deduplicated.
- `name`, `slug`, `blurb` and **every keyword** pass `isExcludedTopic`.
- `COLLECTIONS.length <= 12` until D4 changes (index-page budget).

---

## 3. Fetching — one search per keyword, merged

Collections cannot use `/video/search/?query=` once. The generator already knows
how to spend a budget gently, so it reuses that shape.

```
for each collection:
  for each keyword (max 3–5):
    fetch /video/search/ (page 1, per_page 24, order most-popular)
    merge rows by id (later duplicates dropped)
  sort merged by views desc
```

- **Cost:** one request per keyword, per collection. Six collections × 3 keywords
  = 18 requests, which comes **out of the same `AFTERDARK_MAX_REQUESTS` budget**
  as the hubs (`scripts/generate-seo.mjs:126`, default 220). Collections must be
  fetched *after* phase 1 (every hub's first page) so a tight budget can never
  starve the plain hubs for a collection's sake.
- **Deduplication:** merge by video `id`; a listing appearing under two keywords
  is shown once, at its best position.
- **Cross-collection:** the same listing may appear in several collections. That
  is intended (a "Latina" and a "Tattooed" page can share listings); it is not the
  near-duplicate problem, which is about *pages* being identical, not listings
  overlapping.
- **Snapshot fallback:** when the provider is unreachable, a collection page is
  built from snapshot listings matching *any* of its keywords — the same
  honest-empty rule as hubs (`generate-seo.mjs` §"No live feed"). No provider
  data means thin pages are still published but never padded (the site-wide
  policy is that every published page is indexable; see README "Every page is
  indexable").

---

## 4. Pages

### 4.1 Static document (build time)

Written by `scripts/generate-seo.mjs`, beside the hubs:

    /category/<slug>/          (page 1, self-canonical)
    /category/<slug>/page/2/…  (only when depth > 1)

Reuse the hub template. Differences:

- `<h1>` = collection name; the intro uses `topicCopy({name, count, …})` with
  `copy.intro` replaced by the collection's `blurb` (the blurb is the editorial
  part; the figures stay generated so they are never stale).
- The page lists **which keywords it unions**, in plain text, e.g. "Built from:
  latina · latin · spanish". Honesty requirement: a reader must be able to see
  why a listing is on the page.
- `ItemList` JSON-LD as hubs already emit.
- **Threshold (D3):** fewer than 12 merged listings → the page is still written
  and indexable, like an empty hub today, but flagged in the build log as thin.
  (Superseded: the site moved to "every page is indexable" — see README.)
- Above the threshold → `index,follow`, added to the sitemap with the same
  `priority: "0.7"`, `freq: "weekly"` entry hubs use.

### 4.2 App route

`/category/<slug>/` is already an SPA route (`src/App.jsx:27`,
`TopicPage`). Two ways in, pick one in the PR:

- **(a) Smallest diff.** `App` checks `isCollectionSlug(route.slug)` and renders
  `TopicPage` with a `keywords` prop. `TopicPage` already fetches by
  `topicName` (`src/TopicPage.jsx:44`) and pages with `?page=N`; it needs its
  fetch to iterate keywords and merge instead of one `query`.
- **(b) Cleaner.** Extract the merge into `fetchCollectionPage(collection, page)`
  in `src/collections.js` and have `TopicPage` call either that or
  `searchVideos`, behind one interface.

Recommended: (b), because it is the same function the generator needs and keeps
the merge logic in one tested place.

### 4.3 Navigation

- `/category/` index (`generate-seo.mjs` step 4) gains a "Collections" section
  above the A–Z letter groups, capped at 12 (D4), visually marked as curated.
- Homepage: collections appear in the existing chip row *after* the provider
  topics, with `title="Curated collection"`; the static homepage
  (`topicLinksMarkup`) uses the same markup so no-JS output matches.
- Sidebar: a small "Collections" group above "Production".
- Watch pages: a listing's "Appears in" row gains any collection whose keywords
  match its categories/keywords — optional, only if it does not make the row
  noisy.

---

## 5. Guardrails (non-negotiable)

1. **Editorial transparency.** Every page states the keywords it unions. No
   collection may imply an identity claim about a listed person.
2. **Moderation.** Name, slug, blurb and every keyword pass `isExcludedTopic`.
   Add a test that runs the *whole* array through it, not just samples.
3. **Threshold.** Under 12 listings → flagged in the build log as thin; the page
   is still published and indexable (superseded by the site-wide policy).
4. **No padding.** Never fill a collection page from an unrelated query to reach
   the threshold. Thin is acceptable; wrong is not.
5. **Budget.** Collections are fetched after every hub's first page, and count
   against `AFTERDARK_MAX_REQUESTS`. If the budget runs out, collections are
   skipped with a log line — never the hubs.
6. **No new image handling.** Thumbnails come from the listings, as everywhere
   else. Nothing is proxied, copied or rehosted.
7. **Attribution/reporting.** A wrong match is reported through the existing
   `/report.html` flow; the collection page repeats the standard 18+ notice.

---

## 6. What changes, file by file

| File | Change |
|---|---|
| `src/collections.js` | **new** — `COLLECTIONS`, `collectionBySlug`, `isCollectionSlug`, `resolveCollectionPage` (merge logic) |
| `src/collections.test.js` | **exists now** — the contract this PR must satisfy |
| `src/content.js` | export a `topicCopy` variant that accepts a `blurb`, or compose it in the generator |
| `scripts/generate-seo.mjs` | fetch collections inside the budget (§3); write `/category/<slug>/` documents (§4.1); add a Collections section to the index; threshold-gated sitemap entries |
| `scripts/prerender-shell.mjs` | homepage chip row gains curated collections; static `topicLinksMarkup` kept in sync |
| `src/App.jsx` | chip row + sidebar group; route already exists, so only the `isCollectionSlug` branch |
| `src/TopicPage.jsx` | accept a collection (merged fetch) instead of a single query |
| `src/styles.css` | a `.collection-badge` on chips and a "Built from:" line |
| `README.md` | a short section under "Topic pages" |
| `src/snapshot.js` | may cache collection pages at build time (optional; see §7) |

No changes to `api/catalogue.js`, `src/api.js` or the request allowlist: a
collection only uses `GET /video/search/`.

---

## 7. Out of scope for the next PR

- **Editorial images or copy beyond the blurb.** A collection is metadata, not a
  magazine feature.
- **User-created collections.** No account system, and the moderation story is
  different.
- **Per-locale names.** One language for now.
- **Auto-derived collections.** Deriving groupings from co-occurrence is how the
  policy in D2 gets violated without anyone deciding it.
- **Caching collection pages in `src/snapshot.js`.** Nice, but it doubles the
  snapshot's size; measure first.

---

## 8. Definition of done

- `npx vitest run` green, including `src/collections.test.js`.
- Six collections exist, each passing the moderation test and each ≥3 keywords.
- A build against the fixture provider (`AFTERDARK_API=…`, as in
  `src/pagination.test.js`) produces:
  - `/category/<slug>/` for every collection,
  - thin collections below 12 listings flagged in the log (still indexable),
  - `index,follow` + sitemap entry for every collection,
  - a "Built from:" line naming every keyword on each page,
  - total provider requests still bounded by `AFTERDARK_MAX_REQUESTS`.
- The app route renders the merged list, pages with `?page=N`, and matches the
  static document's first-page contents.
- README documents the collections list and how to add one.
