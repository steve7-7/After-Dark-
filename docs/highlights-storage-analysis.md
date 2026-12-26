# How hyper-social-connection stores highlight videos — and whether AfterDark can use the same method

Status: **storage built; nothing consumes it yet.** The archive sweeper,
its scheduled workflow and tests described in §7 have been implemented
exactly as a storage-only change — the site's design, behaviour and build
are untouched, and no existing file was modified. This document records
what the reference repo does, how AfterDark compares, and the decisions
still open (§5) before anything reads the archive back.

Reference repo: `webcast-com/hyper-social-connection-` (Next.js sports/social
site). Inspected at commit `775c5cc` on `main`, plus its `highlights-data`
branch as of 2026-12-25. (Its committed `.env*` files were not read and are
not part of this analysis — though they look like they should not be in git.)

---

## 1. The short answer

**It stores no videos at all.** There is not one `.mp4`, `.mov`, `.webm` or
`.m3u8` file in the repo. What it stores is a permanent, cumulative **JSON
index of metadata** — titles, thumbnails, dates, and the URLs of ESPN's own
video files — in a folder on a separate git branch. The videos never leave
ESPN's CDN; the site plays them from there.

**AfterDark can absolutely use the same method**, with two adaptations:
AfterDark's provider gives an embed-page URL rather than direct
mp4/HLS files, and AfterDark needs none of the reference repo's ESPN-specific
sweep complexity. The pattern (scheduled job → JSON files on a data branch →
static site reads them) fits AfterDark better than it fits most sites,
because AfterDark is already static, database-free, and public.

## 2. How hyper-social-connection actually does it

Four moving parts, split so the deployed site itself never writes:

### 2.1 The data lives on its own branch, as JSON files

Branch `highlights-data`, folder `data/highlights/`, written only by a bot:

| Path | What it holds |
|---|---|
| `index.json` | Totals, next sequence number, `cube` (counts by kind\|league\|status), which months hold clips |
| `months/2026-11.json` | Per-day clip counts for that month, by kind/league/status |
| `clips/2026/11/19.json` | One UTC day's clips, newest first |
| `clips/undated.json` | Clips ESPN gave no date for |
| `lookup/n/4820.json` | clip id / event id / anchor → which day file holds it (sharded by id) |
| `state/cells.json` | Scoreboards the sweeper has walked, and when (its cursor) |
| `state/probes.json` | Per-game video collections asked, and what they answered |

Live state on 2026-12-25: **8,683 clips, 104 files, ~13.4 MB** (~1.5 KB per
clip), `updatedAt` that same day. One stored row looks like:

```json
{"seq":8637,"external_key":"league:espn-video-nba-50878783","kind":"league",
 "clip_id":"50878783","title":"Shaqtin' a Fool: Christmas edition","duration":157,
 "thumbnail":"https://espnmedia-cdn.akamaized.net/…jpg",
 "mp4":"https://espnmedia-cdn.akamaized.net/….mp4",
 "hls":"https://cmp-espn.media.dssott.com/…/playlist.m3u8",
 "page":"https://www.espn.com/video/clip/_/id/50878783/…",
 "sport":"basketball","league":"nba","occurred_at":"2026-12-25T17:12:53.000Z",
 "source_url":"https://site.api.espn.com/…","discovered_at":"…","seen_at":"2026-12-25"}
```

Rules that matter (`src/lib/highlights-folder.ts`): one row per
`external_key`; re-seeing a clip refreshes its row but **never overwrites
media with empty**, and its `seq`/`discovered_at`/day-file never change;
`seen_at` records the last day ESPN still reported it; **nothing is ever
deleted**. `index.json` is written last during a flush, so a crashed run
can't publish totals the day files can't back up.

### 2.2 A GitHub Action fills it every 20 minutes

`.github/workflows/highlights-sweep.yml`: cron `7,27,47 * * * *`,
`permissions: contents: write`, one writer at a time (concurrency group).
It checks out `main`, opens a git worktree of the `highlights-data` branch
(creating it orphaned on first run), runs the sweeper, and commits whatever
changed. Three deliberate choices:

- **Separate branch** so a commit every 20 minutes doesn't redeploy the site
  (`vercel.json` on the data branch tells Vercel not to build it either).
- **History folding:** at 500 commits it force-pushes a single commit-tree
  holding the same files — the files are the record, not the commits.
- **Fail-loud:** a run where ESPN answered nothing writes nothing and goes
  red; `workflow_dispatch` can backfill (e.g. 40 passes over 7 days).

### 2.3 The sweeper walks ESPN in bounded slices off the request path

ESPN has no bulk endpoint: one scoreboard per league per day, then one video
collection per game. Thousands of calls — impossible during a page render
(`src/lib/highlights-index.ts` explains this at length). So
`runHighlightsSweep` walks a slice at a time: scoreboard "cells"
(league×day) → game collections ("probes"), skipping cells walked recently
and collections already answered, re-asking empty ones only after an
interval. Clips are normalised to rows (`matchRow`/`leagueRow`) keeping
`mp4`/`hls` extracted from ESPN's `links`/`source`/`playback` fields.

### 2.4 The site only reads — over plain HTTP, no token, no database

`next.config.ts` derives the data URL at build time from the repository
being built: `https://raw.githubusercontent.com/webcast-com/hyper-social-connection-/highlights-data/data/highlights`.
`src/lib/highlights-github.ts` fetches files with a 5 s timeout, caches
2 minutes for fresh files / 1 hour for settled day files (≤160 files,
≤32 MB), serves the last good copy when GitHub is unreachable, treats 404
as "no clips that day", and never throws — callers fall back to the live
feed. `highlights-files.ts` answers summary/feed/clip/event questions from
the month cubes + day files + lookup without opening everything.

Postgres (`sports_highlight_*` tables via Prisma) is the **legacy fallback**
the same index used to live in; it's selected only when no data URL is known
or `HIGHLIGHTS_STORE=database`. Playback is a native `<video>` over the
stored `mp4`/`hls` URLs, falling back to ESPN's clip page.

## 3. How AfterDark stores videos today (for comparison)

AfterDark stores almost nothing, and only ephemerally:

- **Browser calls the provider directly.** `src/api.js` fetches
  `eporner.com/api/v2` from the client (CORS `*`); `api/catalogue.js` is a
  proxy nothing in the app uses.
- **Build-time snapshot, discarded nightly.** `npm run build` =
  `fetch-content` (36 listings, 30 categories, ~60 performer thumbs,
  6 profiles, strictly sequential) → writes `src/snapshot.js` *in the CI
  workspace* → `vite build` → `generate-seo` (≤220 listing requests walking
  ~108 category hubs) → `prerender-shell`. The committed `src/snapshot.js`
  is intentionally empty (323 bytes), and the deploy workflow is
  `contents: read`, so CI **cannot** commit a refreshed snapshot back.
- **Consequence:** each night's site is whatever the provider returns that
  night. Rotation or an outage thins the build (empty hubs go
  `noindex,follow`); `/watch/` pages for vanished listings disappear —
  except hand-pinned ones. `src/watch-index.js` `PINNED_WATCH_LISTINGS`
  (currently exactly one listing) is, in effect, a manual prototype of the
  hyper-social archive row.
- **Playback is an embed iframe** (`video.embed` from the provider), and the
  only URLs ever stored are `thumb`, `url`, `embed` — the provider API
  payloads `cleanListings` keeps contain no direct media-file URL.

## 4. Can AfterDark use the same method? Yes — adapted, not copied

Copy the *pattern* (scheduled writer → cumulative JSON on a data branch →
read-only consumer). Don't copy the ESPN machinery.

| Part of their system | AfterDark verdict |
|---|---|
| Data branch + scheduled Action writer | **Copy.** `deploy.yml` stays `main`-only and read-only; a new `archive-sweep.yml` with `contents: write` commits to e.g. `videos-data`. Pushes there don't trigger the Pages deploy (deploy triggers on `main` only) — same benefit as their `vercel.json` guard, for free. |
| Day/month/index/lookup/state JSON layout | **Copy, simplified.** `data/videos/`: `index.json`, `months/YYYY-MM.json`, `listings/YYYY/MM/DD.json` filed by provider `added` date (+ `undated.json`), `state/cells.json` (query\|order\|page → last swept). Lookup sharding by hash/first chars — Eporner ids are 11-char alphanumeric, not ESPN's time-ordered numbers, so their numeric-prefix trick doesn't apply. |
| Dedup rules (`seq`, `discovered_at`, `seen_at`, never overwrite with empty, never delete rows) | **Copy.** Key = the 11-char listing id (already validated by regex everywhere). Refresh `views`/`rate`/`thumb` on re-see; never blank out `embed`/`thumb`. |
| Sweeper (scoreboard cells + per-game probes) | **Adapt.** No per-game collections exist here. The sweep is just bounded search pagination — categories/sorts/terms — which AfterDark already knows how to do gently: `fetchHubRounds` in `generate-seo.mjs` and `cleanListings` in `fetch-content.mjs` are the direct ancestors of the writer script. No probes file needed. |
| Postgres dual-backend (`highlights-index.ts`, 1,294 lines) | **Skip entirely.** It exists because their site is a server app that once wrote on page load. AfterDark is static; offer the archive as an optional build-time input with today's behaviour as the fallback. |
| Runtime HTTP reader with TTL/stale cache | **Adapt to build-time.** AfterDark already reads everything at build. Phase 1: build fetches `index.json` + recent month/day files from the data branch (public repo ⇒ no token), merges with live results (live field values win; archive fills gaps and supplies `/watch/` pages), exactly like today's snapshot/pinned fallbacks. No browser change, no CORS surface. |
| Direct `mp4`/`hls` storage + `<video>` playback | **Does not transfer.** The Eporner API gives `embed` (an iframe page), `url`, and thumbnails — there is no direct-file field to store, and guessing file URLs would break. Rows store `embed`/`url`/`thumb` exactly as `cleanListings` does today; playback stays the provider iframe. |
| 20-minute cadence | **Adapt.** Their provider tolerates it; ours asks for sequential, gentle use (the 220-request build budget exists for a reason). Start hourly with small passes; raise only if the provider stays happy. |
| History folding at 500 commits | **Copy.** Same `commit-tree` trick in the sweep workflow. |

### Proposed phase 1 (smallest useful version)

1. `scripts/archive-sweep.mjs` — CLI (`--dir`, `--passes`, `--pause`),
   reusing `cleanListings`-style normalisation plus AfterDark's existing
   moderation (`isExcludedTopic`/`filterSafeTopics`) applied **before**
   anything is stored, id regex, sequential requests with a hard budget.
2. `.github/workflows/archive-sweep.yml` — hourly + manual dispatch,
   `contents: write`, worktree of `videos-data`, commit-if-changed,
   fold at 500. Row shape:
   `{seq, id, title, keywords, categories[{name,slug}], length_sec,
   length_min, views, rate, thumb, url, embed, added, discovered_at,
   seen_at, source}`.
3. Reader in the build only: `AFTERDARK_ARCHIVE_URL` env (default derived
   from the repo, like theirs) read by `fetch-content`/`generate-seo`;
   merge order live > archive > pinned > snapshot. Failures fall back to
   exactly today's behaviour.
4. Tests in the repo's existing fixture style (temp `AFTERDARK_DIST` +
   local fixture API server), covering dedup/refresh, never-blank-embed,
   excluded-topic rejection, and merge precedence.

Scale check: their branch holds 8,683 clips / 13.4 MB after ~7 weeks.
An AfterDark sweep bounded to a few hundred new listings/day lands in the
same ~10–20 MB/year range — unremarkable for git with folding.

## 5. Decisions needed before building

| # | Decision | Recommendation |
|---|---|---|
| D1 | **Retention.** They never delete. Should a listing the provider later removes keep a published `/watch/` page pointing at a dead embed? | Keep rows forever (audit trail), but only *publish* watch pages for ids seen recently or still resolvable; mark long-unseen ones `noindex` rather than resurrecting them. Needs an owner call. |
| D2 | **Moderation is permanent here.** A wrongly-stored row on a folded branch is hard to recall. | Filter with existing topic moderation at sweep time (never store excluded topics), and treat the sweep's allow-list like code review. |
| D3 | **Cadence/budget** vs provider politeness. | Hourly, small bounded passes to start; watch for throttling in the sweep report. |
| D4 | **Sweep scope.** Which queries: category hubs (≈108), sorts, performer searches? | Start with the same hub/sort walks the build already does, so the archive covers exactly what the site tries to publish. |
| D5 | **Visibility.** The data branch is public — embed/thumb/page URLs are already public on the live site and in `snapshot.js`'s design, so no new exposure. Confirm that's acceptable. | Same as D5 default: fine. |

## 6. Why not the alternatives

- **Commit a refreshed `src/snapshot.js` back to `main`** (workflow with
  write on `main`): redeploys the whole site on every run, pollutes `main`'s
  history with bot commits every hour, and still isn't cumulative (today's
  fetch logic keeps one snapshot, not an ever-growing index).
- **Postgres/Supabase** (their legacy backend): a database to provision,
  secure and pay for, so a static GitHub Pages site can read files it could
  fetch over HTTPS for free. The whole point of their migration *away* from
  Postgres applies doubly here.

## 7. Bottom line

Same method, yes — it's arguably a better fit for AfterDark than for its
originator: both sites are metadata-only indexes over someone else's video
hosting, and AfterDark already has the sequential fetcher, the moderation
filter, the id validation, the manual pinned-list prototype, and a
read-only nightly deploy that a separate data branch wouldn't disturb.
The work is writing one sweeper script and one workflow, plus a build-time
merge — not porting 3,000 lines of ESPN-aware indexing code.

## 8. Implementation note (storage only)

Built per the owner's constraint — *keep the repo's design, functionality
and everything else; all we need is to store videos*:

- `scripts/archive-sweep.mjs` — the sweeper/store in §4, with the plan
  bounded to pinned listings, latest/top-sort pages and per-category
  most-popular pages 1–2 (page 2 only when page 1 came back full). It
  also stores the performers snapshot the `/performers` page is built
  from — `performers/directory.json` (top 300 across 5 pages of 60,
  thumbnails warmed when stale, bounded per pass) and
  `performers/profiles/<slug>.json` for the
  stored directory — in the same shapes `fetch-content` writes to
  `snapshot.js`. The build reads the archive back in two places:
  `fetch-content` writes the snapshot (listings, topics, performers,
  profiles) from stored rows whenever the branch has them, and
  `generate-seo` publishes an indexed `/watch/<title-slug>-<id>/` page
  (plus sitemap entry) for every stored listing from the sweeper's
  `month-listings/YYYY-MM.json` row files.
- `.github/workflows/archive-sweep.yml` — hourly (cron `17 * * * *`) plus
  manual dispatch; writes only to the `videos-data` branch, folds history
  at 500 commits. Schedules run from the default branch, so hourly
  collection starts once this merges to `main`; it can also be run by
  hand from the Actions tab.
- `scripts/archive-data/` — the README/`vercel.json` that travel onto the
  data branch.
- `src/archive-sweep.test.js` — fixture-provider tests (storage layout,
  refresh-never-blanks-media, excluded-category rejection, provider-down
  writes nothing).

Deliberately **not** done at that stage: no reader anywhere. A later
change wired the first reader: `scripts/fetch-content.mjs` now seeds the
snapshot's performers + profiles from this branch's stored directory when
present (the performers page was built from that snapshot), falling back
to the previous live fetches when the branch is absent. The video
listings themselves are still not read by the site (§5's retention
question still comes first for those).
