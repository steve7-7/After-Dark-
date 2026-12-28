# Stored catalogue videos

This branch is written by a scheduled job. Do not edit it by hand, and do not
merge it anywhere.

`data/videos/` is the archive of listings the sweeper has read from the
catalogue provider: titles, keywords, categories, performer tags, quality
flags, lengths, view counts, dates, and the addresses of the provider's
thumbnails, source pages and embed players. Each listing's thumbnail
image is also mirrored to `thumbs/<shard>/<id>.<ext>` (named by the row's
`thumbFile`), and the site build stages those files into `dist/thumbs/`
so images are served from our own domain. A row may also carry hosted
playback fields (`mediaFile`, `mediaKind`, `mediaBytes`,
`mediaStatus: "hosted"`) pointing at a media file in object storage —
the JSON here is the record; the video bytes themselves are never stored
on this branch. Until a row is marked hosted, playback stays with the
provider, as it does everywhere else on the site. The build reads this
archive directly: listings become indexed watch pages, the homepage grid and
the offline hub fallback, and the performer directory/profiles seed the
`/performers` page and every static profile page. Live provider fetches at
build time merge fresher values over the stored rows.

| Path | What it holds |
|---|---|
| `index.json` | Totals, next sequence number, per-category counts, provider category totals, which months hold listings |
| `months/2026-11.json` | For each day of the month: how many listings, by category |
| `listings/2026/11/19.json` | The listings added that UTC day, newest first, one per line |
| `month-listings/2026-11.json` | Every stored row of that month in sequence order (regenerated on flush; the build reads these so each stored listing gets an indexed watch page) |
| `listings/undated.json` | Listings with no usable provider date |
| `thumbs/<shard>/<id>.<ext>` | Hosted copy of the listing's thumbnail image (the build copies these to `dist/thumbs/`; rows name theirs in `thumbFile`) |
| `lookup/<shard>.json` | Listing id → the day file it is in |
| `state/cells.json` | Which searches were swept, when, and how full they came back |
| `performers/directory.json` | Latest performer directory snapshot — top 300 (5 pages × 60; the payload the `/performers` page is built from), with first/last-seen stamps |
| `performers/profiles/<slug>.json` | Performer profiles for the stored directory: matched listings and topics (the build publishes a page + sitemap entry per stored profile) |

Nothing is ever deleted from `listings/`. The performer directory is the
exception that proves the rule: it is a ranked top-300 snapshot (5 pages
of 60), refreshed
in place each sweep (thumbnails are re-checked only when stale), while
profiles are written per performer under `performers/profiles/`. The
month-listings files are derived views of `listings/`, regenerated for
touched months on each flush.

A listing seen again refreshes
its row in place (view counts, thumbnail, …) but keeps its sequence number,
first-seen date and day file. History on this branch is folded into a
single commit once it passes 500 commits, so the repository stays small;
the files are the record, not the commits.

The job is `.github/workflows/archive-sweep.yml` on the default branch.
The format is described in `scripts/archive-sweep.mjs`.

`vercel.json` here only tells Vercel not to build this branch.
