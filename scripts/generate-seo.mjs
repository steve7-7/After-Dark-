// Build-time SEO generator.
// Fetches the live category list, prerenders real static HTML:
//   /category/<slug>/  — top listings per category (unique metadata, JSON-LD ItemList)
//   /category/         — index hub linking every category
//   /watch/<slug>-<id>/ — detail page per unique listing (OG tags, JSON-LD VideoObject);
//                         the legacy id-only URL redirects to it
//                         Stored videos-data listings get pages too (see
//                         fetchArchiveListings below).
// Plus a fresh sitemap.xml (home + static + categories + watch pages) and robots.txt.
// Usage: node scripts/generate-seo.mjs   (runs after `vite build`)

import { cp, mkdir, readFile, writeFile, rm } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  FALLBACK_CATEGORIES as CONTENT_FALLBACK_CATEGORIES, SITE, groupTopicsByLetter,
  isExcludedTopic, filterSafeTopics, topicCopy, formatCount,
  rankTopicsForDepth, hubDepthTier, relatedTopicsFor, listingCopy, formatListingDuration, formatListingDate,
  listingImageAlt,
} from "../src/content.js";
import { COLLECTIONS, mergeCollectionResults } from "../src/collections.js";
import { shell } from "./lib/page-shell.mjs";
import { PINNED_WATCH_LISTINGS, mergeWatchListing, watchPath, watchSlugSegment } from "../src/watch-index.js";
import {
  buildSitemapXml, buildVideoSitemapXml, ensureAdultRating, hasTemplatePlaceholders,
  isIndexableStaticPage, setRobotsMeta,
} from "./lib/seo-policy.mjs";
import { collectThumbFiles, hostedThumbUrl } from "./lib/thumb.mjs";
import { hostedMediaUrl } from "./lib/media.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
// DIST and API are overridable so the generator can be exercised against a
// fixture provider in tests without touching the real build output.
const DIST = process.env.AFTERDARK_DIST || path.join(ROOT, "dist");
const BASE = SITE.baseUrl;
const API = process.env.AFTERDARK_API || "https://www.eporner.com/api/v2";

// Hosted listing thumbnails: the sweeper mirrors each listing's thumbnail
// into the videos-data branch (thumbs/<shard>/<id>.<ext>, named by the
// row's `thumbFile`). The deploy workflow checks that folder out and
// points AFTERDARK_THUMBS_DIR at it; staging copies it into dist/thumbs/
// so GitHub Pages serves the images from our own domain. Rows without a
// staged copy keep their provider thumbnail URL.
const THUMBS_DIR = process.env.AFTERDARK_THUMBS_DIR || "";
let hostedThumbSet = new Set();
const hostedThumbSrc = (row) => hostedThumbUrl(row, hostedThumbSet, BASE);

// Hosted playback: rows marked mediaStatus "hosted" carry a mediaFile key
// into object storage; AFTERDARK_MEDIA_BASE is that storage's public base
// (e.g. https://media.example/videos). Unset means nothing resolves and
// every listing keeps the provider embed — the pre-hosted behaviour.
const MEDIA_BASE = process.env.AFTERDARK_MEDIA_BASE || "";
const hostedMediaSrc = (row) => hostedMediaUrl(row, MEDIA_BASE);

async function prepareHostedThumbs() {
  if (!THUMBS_DIR) return;
  try {
    await cp(THUMBS_DIR, path.join(DIST, "thumbs"), { recursive: true });
    hostedThumbSet = await collectThumbFiles(path.join(DIST, "thumbs"));
    console.log(`SEO: staged ${hostedThumbSet.size} hosted thumbnails under /thumbs/`);
  } catch (err) {
    console.warn(`SEO: hosted thumbnails unavailable (${err.message}); using provider thumbnail URLs`);
    hostedThumbSet = new Set();
  }
}

// Hub pagination. Page 1 keeps /category/<slug>/ so existing links and the
// canonical stay put; extra pages are real static documents. Beyond the baked
// depth the catalogue browser at /browse/<slug>/ is the honest route to the rest.
const HUB_PAGE_SIZE = 60;
// Depth is bounded by two things: the tier a topic earned (src/content.js) and a
// build-wide request budget, because the provider asks for gentle, sequential
// use. Phase 1 gives every topic its first page; phase 2 deepens in ranked
// order, so a cut-off costs the tail an extra page rather than leaving the head
// shallow.
// No page-count ceiling is applied here: the depth a hub may reach is decided by
// rankTopicsForDepth in src/content.js, and the request budget below is what
// bounds the whole run.
//
// On the default: hubs are seeded from the stored archive first (see main),
// so live requests now only fill archive gaps and deepen beyond the stored
// rows. 120 still covers a fully archive-less build's first round across
// ~108 hubs while asking the provider for far less than the old 220.
// A malformed value must not silently disable the cap: Number("abc")
// is NaN, every `spent >= NaN` comparison is false, and the build would run
// unbounded — so a bad value falls back to the default and says so.
const HUB_MAX_REQUESTS_DEFAULT = 120;
function readRequestBudget() {
  const raw = process.env.AFTERDARK_MAX_REQUESTS;
  if (raw === undefined || raw === "") return HUB_MAX_REQUESTS_DEFAULT;
  const value = Number(raw);
  if (!Number.isFinite(value) || value < 1) {
    console.warn(`SEO: AFTERDARK_MAX_REQUESTS="${raw}" is not a positive number; using ${HUB_MAX_REQUESTS_DEFAULT}.`);
    process.exitCode = process.exitCode || 0;
    return HUB_MAX_REQUESTS_DEFAULT;
  }
  return Math.floor(value);
}
const HUB_MAX_REQUESTS = readRequestBudget();

// Topic moderation lives in src/content.js so the generated pages, the sitemap
// and the in-app topic chips all apply one rule (see isExcludedTopic).
// Offline-safe keyword hubs used when the provider category endpoint is unavailable.
// Shared with the app (src/content.js); these are search topics, not a claim that
// the API returned a verified category taxonomy.
const FALLBACK_CATEGORIES = CONTENT_FALLBACK_CATEGORIES.map((c) => ({
  id: c.id,
  slug: c.slug || String(c.name).toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, ""),
  name: c.name,
}));

const esc = (s = "") =>
  String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;").replace(/'/g, "&#39;");

// Mirrors performerSlug in src/performers.js, which cannot be imported from
// this Node script (it pulls in ./api via an extensionless specifier).
const performerSlug = (name = "") =>
  String(name).toLowerCase().replace(/[^a-z0-9]+/g, " ").trim()
    .replace(/\s+/g, "-").replace(/^-|-$/g, "").slice(0, 80);

// JSON safe to embed inside <script type="application/ld+json">
const ld = (obj) => JSON.stringify(obj).replace(/</g, "\\u003c");

const compact = (n = 0) =>
  Intl.NumberFormat("en", { notation: Number(n) >= 10000 ? "compact" : "standard", maximumFractionDigits: 1 }).format(Number(n) || 0);

const isoDuration = (sec = 0) => {
  const s = Math.max(0, Math.floor(Number(sec) || 0));
  return `PT${Math.floor(s / 3600) ? `${Math.floor(s / 3600)}H` : ""}${Math.floor((s % 3600) / 60)}M${s % 60}S`;
};

const listingDate = (value) => {
  const date = String(value || "").slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return "";
  const parsed = new Date(`${date}T00:00:00Z`);
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === date ? date : "";
};

// Full W3C datetime for the video sitemap's publication_date: the
// provider's own timestamp when it has a valid time part, else midnight
// UTC on the publish date. Provider times are treated as UTC, matching
// listingDate's parse above.
const publicationDateOf = (value) => {
  const date = listingDate(value);
  if (!date) return "";
  const time = String(value || "").trim().replace(" ", "T").slice(11, 19);
  const validTime = /^([01]\d|2[0-3]):[0-5]\d:[0-5]\d$/.test(time) ? time : "00:00:00";
  return `${date}T${validTime}Z`;
};

async function api(pathname, params = {}) {
  const qs = new URLSearchParams({ format: "json", ...params });
  const res = await fetch(`${API}${pathname}?${qs}`, {
    headers: { Accept: "application/json" },
    signal: AbortSignal.timeout(15000),
  });
  if (!res.ok) throw new Error(`API ${pathname} -> HTTP ${res.status}`);
  return res.json();
}

// Spends the listing-request budget in rounds: round 1 fetches page 1 for every
// hub, round 2 fetches page 2 for hubs whose page 1 came back full, and so on.
// Requests are sequential because the provider asks for one at a time. A hub
// stops the moment a slice comes back short — there is no page to publish.
async function fetchHubRounds({ categories, byCategory, totals, log }) {
  let spent = 0;
  let stopped = "";
  const full = new Set(); // hubs whose last slice was full, so a next page may exist

  // Fetch one page for one hub; returns the rows written, or null on failure.
  const fetchPage = async (cat, page) => {
    spent += 1;
    try {
      const d = await api("/video/search/", {
        query: cat.name, page: String(page), per_page: String(HUB_PAGE_SIZE),
        order: "most-popular", thumbsize: "big", thumbs: "default",
      });
      const rows = (d.videos || []).filter((v) => v && v.id && /^[A-Za-z0-9]{11}$/.test(v.id));
      const merged = new Map((byCategory.get(cat.slug) || []).map((v) => [v.id, v]));
      for (const v of rows) if (!merged.has(v.id)) merged.set(v.id, v);
      byCategory.set(cat.slug, [...merged.values()]);
      if (Number(d.total_count)) totals.set(cat.slug, Number(d.total_count));
      // A short or empty slice means this hub has no further page worth
      // publishing, even if total_count claims otherwise.
      if (rows.length < HUB_PAGE_SIZE) full.delete(cat.slug);
      else full.add(cat.slug);
      return rows;
    } catch (err) {
      full.delete(cat.slug);
      log(`SEO: listing fetch failed for ${cat.slug} page ${page}: ${err.message}`);
      return null;
    }
  };

  // Phase 1 — every topic gets its first page before any topic gets a second.
  // A budget cut in this phase leaves some hubs empty; those pages stay
  // reachable with noindex,follow and stay out of sitemap.xml rather than
  // inventing listings. Hubs already seeded with a full page from the
  // stored archive skip the request entirely.
  for (const cat of categories) {
    if ((byCategory.get(cat.slug) || []).length >= HUB_PAGE_SIZE) {
      full.add(cat.slug);
      continue;
    }
    if (spent >= HUB_MAX_REQUESTS) {
      stopped = `request budget of ${HUB_MAX_REQUESTS} reached in the first round`;
      break;
    }
    await fetchPage(cat, 1);
  }

  // Phase 2 — deepen in ranked order, each topic up to the depth it earned
  // (hubDepthTier). This is what actually buys the head of the list an archive:
  // an even split of the leftovers would leave every hub shallow, which is the
  // problem tiering exists to solve. Depth the archive seed already covers
  // is not re-fetched: live paging resumes after the seeded pages.
  if (!stopped) {
    for (const cat of categories) {
      const depth = cat.depthPages || hubDepthTier(cat.rank || 1);
      const seededPages = Math.floor((byCategory.get(cat.slug) || []).length / HUB_PAGE_SIZE);
      for (let page = Math.max(2, seededPages + 1); page <= depth; page += 1) {
        if (!full.has(cat.slug)) break;
        if (spent >= HUB_MAX_REQUESTS) {
          stopped = `request budget of ${HUB_MAX_REQUESTS} reached while deepening page ${page}`;
          break;
        }
        await fetchPage(cat, page);
      }
      if (stopped) break;
    }
  }

  const depth = new Map();
  for (const [slug, videos] of byCategory) depth.set(slug, Math.ceil(videos.length / HUB_PAGE_SIZE));
  const byDepth = [...depth.values()].reduce((acc, n) => ({ ...acc, [n]: (acc[n] || 0) + 1 }), {});
  log(`SEO: ${spent} listing requests, hub depth ${JSON.stringify(byDepth)}${stopped ? `, ${stopped}` : ""}`);
  return { spent, stopped };
}


const videoCard = (v) => {
  const thumb = v.default_thumb?.src || "";
  return `<a class="card" href="${esc(watchPath(v.id, v.title))}">
  ${thumb ? `<img src="${esc(thumb)}" alt="${esc(listingImageAlt(v, "Listing thumbnail"))}" loading="lazy">` : `<div class="body">No thumbnail</div>`}
  <div class="body"><h2>${esc(v.title || "Untitled")}</h2><small>${compact(v.views)} views · <span class="pill">${esc(v.length_min || "—")}</span></small></div>
</a>`;
};

const watchUrl = (id, title) => `${BASE}${watchPath(id, title)}`;

// Redirect stub served at the legacy id-only watch URL, pointing at the
// canonical title URL so previously shared/indexed links keep working.
const legacyWatchRedirect = (target) => `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><title>Redirecting…</title>
<link rel="canonical" href="${esc(target)}">
<meta name="robots" content="noindex,follow">
<meta http-equiv="refresh" content="0;url=${esc(target)}"></head>
<body><p>This listing has moved to <a href="${esc(target)}">${esc(target)}</a>.</p></body></html>
`;

/* ── Stored archive listings (videos-data branch) ────────────────────────
 * The sweeper's month-listings files hold every stored listing row. The
 * build reads index.json for the month list, then each month file, so
 * every stored listing earns the same indexed watch page + sitemap
 * entry as a build-fetched one, even when today's provider feeds never
 * surface it. Rows register before the live fetches merge over them, so
 * fresher provider data still wins field-by-field. Opt out with
 * AFTERDARK_ARCHIVE_LISTINGS=0; AFTERDARK_ARCHIVE_URL overrides the base
 * (tests point it at a fixture server). Failure is soft: an unreadable
 * archive must never break the build. */
const ARCHIVE_REPO = process.env.AFTERDARK_ARCHIVE_REPOSITORY || process.env.GITHUB_REPOSITORY || "steve7-7/After-Dark-";
const ARCHIVE_BASE = (process.env.AFTERDARK_ARCHIVE_URL ?? `https://raw.githubusercontent.com/${ARCHIVE_REPO}/videos-data/data/videos`).replace(/\/+$/, "");
const ARCHIVE_LISTINGS_ENABLED = process.env.AFTERDARK_ARCHIVE_LISTINGS !== "0" && ARCHIVE_BASE !== "";

async function fetchArchiveJson(pathname) {
  const res = await fetch(`${ARCHIVE_BASE}/${pathname}`, {
    headers: { Accept: "application/json" },
    signal: AbortSignal.timeout(15000),
  });
  if (!res.ok) throw new Error(`archive ${pathname} -> HTTP ${res.status}`);
  return res.json();
}

/** One stored archive row -> the listing shape the watch templates read. */
const archiveRowToVideo = (row) => {
  if (!row?.id || !row?.title) return null;
  return {
    id: String(row.id),
    title: String(row.title),
    keywords: row.keywords || "",
    views: Number(row.views) || 0,
    rate: row.rate || "",
    url: row.url || "",
    embed: row.embed || "",
    added: row.added || "",
    length_sec: Number(row.length_sec) || 0,
    length_min: row.length_min || "",
    thumbFile: row.thumbFile || "",
    mediaFile: row.mediaFile || "",
    mediaKind: row.mediaKind || "",
    mediaBytes: Number(row.mediaBytes) || 0,
    mediaStatus: row.mediaStatus || "",
    mediaUrl: hostedMediaSrc(row) || "",
    default_thumb: { src: hostedThumbSrc(row) || row.thumb || "" },
    categories: (Array.isArray(row.categories) ? row.categories : [])
      .filter((c) => c?.slug)
      .map((c) => ({ name: c.name || c.slug, slug: c.slug })),
    pornstars: Array.isArray(row.pornstars) ? row.pornstars : [],
  };
};

/**
 * Every stored listing, month file by month file. Throws only when the
 * archive index itself cannot be read; a single bad month skips loudly.
 */
async function fetchArchiveListings() {
  const index = await fetchArchiveJson("index.json");
  const months = Object.keys(index?.months || {}).sort();
  const perMonth = await mapConcurrent(months, 8, async (month) => {
    try {
      const data = await fetchArchiveJson(`month-listings/${month}.json`);
      return Array.isArray(data?.listings) ? data.listings : [];
    } catch (err) {
      console.warn(`SEO: archive month ${month} unreadable (${err.message}); skipping it`);
      return [];
    }
  });
  return perMonth.flat().map(archiveRowToVideo).filter(Boolean);
}

/**
 * Stored performer directory + profiles from the archive, same soft-fail
 * rules as the listings. Directory entries drive the /performers/ sitemap
 * gate; stored profiles register their listings' watch pages and their own
 * sitemap entries — the profile the prerenderer writes must never link to
 * a watch URL this build did not also write.
 */
async function fetchArchivePerformers() {
  let directoryData = null;
  try {
    directoryData = await fetchArchiveJson("performers/directory.json");
  } catch {
    return { directory: [], profiles: [] };
  }
  const directory = (Array.isArray(directoryData?.performers) ? directoryData.performers : [])
    .filter((p) => p?.name)
    .map((p) => ({ id: p.id ?? null, name: String(p.name) }));
  if (!directory.length) return { directory, profiles: [] };
  const slugs = directory.map((p) => performerSlug(p.name)).filter(Boolean);
  const payloads = await mapConcurrent(slugs, 8, async (slug) => {
    try {
      return await fetchArchiveJson(`performers/profiles/${slug}.json`);
    } catch {
      return null;
    }
  });
  const profiles = payloads
    .filter((p) => p?.name && Array.isArray(p.listings) && p.listings.length)
    .map((p) => ({ ...p, slug: String(p.slug || performerSlug(p.name)) }));
  return { directory, profiles };
}

/** Page-1 listings embedded in a hub/collection document for the SPA topic
 * page (readPrerenderTopicData in src/content.js). */
const topicDataScript = (slug, videos) => `<script type="application/json" id="prerender-topic-data">${ld({
  slug,
  listings: videos.map((v) => ({
    id: v.id,
    title: v.title || "",
    keywords: v.keywords || "",
    categories: Array.isArray(v.categories) ? v.categories : [],
    added: v.added || "",
    length_min: v.length_min || "",
    length_sec: Number(v.length_sec) || 0,
    views: Number(v.views) || 0,
    rate: v.rate || "",
    url: v.url || "",
    embed: v.embed || "",
    pornstars: Array.isArray(v.pornstars) ? v.pornstars : [],
    quality: v.quality && typeof v.quality === "object" ? v.quality : null,
    thumb: v.default_thumb?.src || v.thumb || "",
    mediaUrl: v.mediaUrl || hostedMediaSrc(v) || "",
  })),
})}</script>`;

async function mapConcurrent(items, limit, fn) {
  const out = new Array(items.length);
  let i = 0;
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (i < items.length) {
      const idx = i++;
      out[idx] = await fn(items[idx], idx);
    }
  }));
  return out;
}

/**
 * A build with no stored listings and no provider writes 108 empty hubs
 * marked noindex,follow and omitted from sitemap.xml. Say so once here
 * instead of leaving it to be discovered in Search Console later.
 * `AFTERDARK_REQUIRE_LISTINGS=1` turns it into a failure for CI that must not
 * ship an empty site. (The old AFTERDARK_REQUIRE_SNAPSHOT name is still
 * honoured as an alias.)
 */
function warnIfThinBuild(listings) {
  if (listings.length) return;
  const message = "SEO: no listings in the stored archive and the provider is unreachable — empty topic hubs will be marked noindex,follow and omitted from sitemap.xml. Run the archive sweep first (or build with the provider reachable).";
  if (String(process.env.AFTERDARK_REQUIRE_LISTINGS || process.env.AFTERDARK_REQUIRE_SNAPSHOT || "") === "1") {
    console.error(`${message} AFTERDARK_REQUIRE_LISTINGS=1, so this build fails.`);
    process.exitCode = 1;
    return;
  }
  console.warn(message);
}

async function main() {
  console.log("SEO: fetching categories…");
  let categories;
  let originalCategoryCount = 0;
  let providerAvailable = true;
  try {
    const catData = await api("/categories/");
    originalCategoryCount = (catData.categories || []).length;
    // The provider does not always return a slug; derive one so the hub page and
    // the /category/<slug>/ URL still line up.
    categories = (catData.categories || [])
      .filter((c) => c && c.name)
      .map((c) => ({
        name: c.name,
        slug: String(c.slug || c.name).toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, ""),
        // The provider reports a per-category total under one of several keys.
        // Carry it through: rankTopicsForDepth uses it to decide which topics
        // earn a deeper archive.
        count: Number(c.videos ?? c.count ?? c.total_count ?? c.total_videos ?? 0) || 0,
      }))
      .filter((c) => c.slug && !isExcludedTopic(c.slug, c.name));
  } catch (err) {
    providerAvailable = false;
    categories = FALLBACK_CATEGORIES;
    originalCategoryCount = categories.length;
    console.warn(`SEO: category API unavailable (${err.message}); using ${categories.length} offline keyword hubs.`);
  }
  const blocked = originalCategoryCount - categories.length;
  if (blocked > 0) console.log(`SEO: ${blocked} categories withheld by topic moderation`);
  const seenSlugs = new Set();
  categories = categories.filter((c) => (seenSlugs.has(c.slug) ? false : seenSlugs.add(c.slug)));
  console.log(`SEO: ${categories.length} safe categories after topic moderation`);

  const catDir = path.join(DIST, "category");
  const watchDir = path.join(DIST, "watch");
  await rm(catDir, { recursive: true, force: true });
  await rm(watchDir, { recursive: true, force: true });
  await mkdir(catDir, { recursive: true });
  await mkdir(watchDir, { recursive: true });
  await prepareHostedThumbs();

  // 1) fetch top listings per category, dedup globally.
  //    When the provider is unreachable we still have the stored archive,
  //    so pages and /watch routes are built from it rather than skipped.
  const videoIndex = new Map(); // id -> { video, cats: Set<slug> }
  const registerVideo = (video, slugs = []) => {
    if (!video?.title || !/^[A-Za-z0-9]{11}$/.test(String(video.id || ""))) return;
    const previous = videoIndex.get(video.id);
    const cats = previous?.cats || new Set();
    for (const slug of slugs) cats.add(slug);
    const merged = mergeWatchListing(previous?.video, video);
    // A hosted thumbnail copy beats the provider URL even when a fresher
    // live row merged over the archive row that carried thumbFile.
    const hosted = hostedThumbSrc(merged);
    if (hosted) merged.default_thumb = { ...(merged.default_thumb || {}), src: hosted };
    // Same for owned playback: a hosted media copy (from the archive row)
    // survives fresher live merges and resolves to its CDN URL here.
    const hostedMedia = hostedMediaSrc(merged);
    if (hostedMedia) merged.mediaUrl = hostedMedia;
    videoIndex.set(video.id, { video: merged, cats });
  };
  // Pinned URLs must not depend on today's popularity results or on the
  // provider answering at build time. Their known topics are linked only when
  // the corresponding hub is actually being generated.
  const availableSlugs = new Set([
    ...categories.map((cat) => cat.slug),
    ...COLLECTIONS.map((col) => col.slug),
  ]);
  for (const video of PINNED_WATCH_LISTINGS) {
    const slugs = filterSafeTopics(video.categories || [])
      .map((cat) => cat.slug).filter((slug) => availableSlugs.has(slug));
    registerVideo(video, slugs);
  }
  // Stored archive next: every archived id gets a watch page and a sitemap
  // entry from here on, merged under fresher live data below. The same
  // stored rows are the offline pool if the provider cannot be reached.
  let archivedListings = [];
  let archivedDirectory = [];
  let archivedProfiles = [];
  if (ARCHIVE_LISTINGS_ENABLED) {
    try {
      archivedListings = await fetchArchiveListings();
      let added = 0;
      for (const video of archivedListings) {
        if (!videoIndex.has(video.id)) added += 1;
        const slugs = filterSafeTopics(video.categories || [])
          .map((cat) => cat.slug).filter((slug) => availableSlugs.has(slug));
        registerVideo(video, slugs);
      }
      console.log(`SEO: ${archivedListings.length} stored archive listings read (${added} archive-only watch pages)`);
    } catch (err) {
      console.warn(`SEO: stored archive listings unreadable (${err.message}); continuing without them`);
    }
    try {
      const storedPerformers = await fetchArchivePerformers();
      archivedDirectory = storedPerformers.directory;
      archivedProfiles = storedPerformers.profiles;
      let profileAdded = 0;
      for (const profile of archivedProfiles) {
        for (const row of profile.listings || []) {
          const video = archiveRowToVideo(row);
          if (!video) continue;
          if (!videoIndex.has(video.id)) profileAdded += 1;
          const slugs = filterSafeTopics(video.categories || [])
            .map((cat) => cat.slug).filter((slug) => availableSlugs.has(slug));
          registerVideo(video, slugs);
        }
      }
      console.log(`SEO: ${archivedDirectory.length} stored directory performers, ${archivedProfiles.length} stored profiles read (${profileAdded} profile-only watch pages)`);
    } catch (err) {
      console.warn(`SEO: stored archive performers unreadable (${err.message}); continuing without them`);
    }
  }
  if (!providerAvailable) warnIfThinBuild(archivedListings);
  const byCategory = new Map(); // slug -> videos[] (page 1 + page 2, up to 48)
  const totals = new Map();     // slug -> provider total_count, for honest copy
  const extraPages = [];        // { slug, name, page } for /category/<slug>/page/<n>/
  const usingArchive = !providerAvailable && archivedListings.length > 0;
  if (usingArchive) {
    console.warn(`SEO: provider unavailable; building hubs from the ${archivedListings.length} stored archive listings instead of skipping.`);
  }
  for (const cat of categories) {
    let videos = [];
    if (!providerAvailable) {
      // No live feed. Only show a listing under a hub when its own keywords or
      // title actually mention that topic — never the same archive set on all
      // 108 hubs, which would be 108 near-duplicate pages and invite a Google
      // duplicate-content filter. Hubs with no real match stay honestly empty.
      const name = String(cat.name).toLowerCase();
      videos = archivedListings.filter((v) => {
        const haystack = `${v.keywords || ""} ${v.title || ""}`.toLowerCase();
        return haystack.includes(name);
      }).slice(0, 12);
      byCategory.set(cat.slug, videos);
      for (const v of videos) videoIndex.get(v.id)?.cats.add(cat.slug);
      continue;
    }
    // Page 1 is fetched for every hub by the round loop below; nothing to do
    // here beyond registering the hub.
    byCategory.set(cat.slug, videos);
    for (const v of videos) registerVideo(v, [cat.slug]);
  }
  // Rank before fetching: the request budget is spent in list order, so the
  // topics that earn the most pages must be at the front of the queue.
  categories = rankTopicsForDepth(categories, archivedListings);
  categories.sort((a, b) => (a.rank || 0) - (b.rank || 0));
  console.log(`SEO: depth plan — ${categories.slice(0, 3).map((c) => `${c.name} (${c.depthPages}p)`).join(", ")}, ${categories.filter((c) => c.depthPages === 1).length} single-page topics`);
  // Archive-first hub seeding: when the stored archive is available, each
  // hub starts from the stored rows whose own topics name it, most-viewed
  // first, up to the depth its tier earned. The live rounds below then only
  // fill hubs the archive cannot cover and deepen past the stored rows —
  // the same rows the offline build already ships, without spending a
  // provider request per hub per deploy.
  if (providerAvailable && archivedListings.length) {
    const bySlug = new Map();
    for (const v of archivedListings) {
      for (const c of filterSafeTopics(v.categories || [])) {
        const list = bySlug.get(c.slug) || [];
        list.push(v);
        bySlug.set(c.slug, list);
      }
    }
    let seededHubs = 0;
    for (const cat of categories) {
      const depth = cat.depthPages || hubDepthTier(cat.rank || 1);
      const rows = (bySlug.get(cat.slug) || [])
        .slice()
        .sort((a, b) => (Number(b.views) || 0) - (Number(a.views) || 0))
        .slice(0, depth * HUB_PAGE_SIZE);
      if (!rows.length) continue;
      seededHubs += 1;
      byCategory.set(cat.slug, rows);
      for (const v of rows) registerVideo(v, [cat.slug]);
    }
    console.log(`SEO: seeded ${seededHubs} hubs from the stored archive`);
  }
  let hubBudget = { spent: 0, stopped: "" };
  if (providerAvailable) {
    hubBudget = await fetchHubRounds({ categories, byCategory, totals, log: console.log });
  }
  for (const [slug, videos] of byCategory) {
    for (const v of videos) registerVideo(v, [slug]);
  }

  // Editorial topic collections — fetched only from remaining request budget so
  // they never starve plain category hubs, and backed by the stored archive
  // when the provider is unreachable.
  const byCollection = new Map();
  for (const col of COLLECTIONS) {
    // Archive-first: stored rows matching this collection's keywords (in
    // title or keyword text), most-viewed first — the same pool the
    // provider-down build already ships. Live keyword searches only top up
    // a collection the archive cannot fill to a full page on its own.
    const archiveMatched = archivedListings
      .filter((v) => {
        const haystack = `${v.keywords || ""} ${v.title || ""}`.toLowerCase();
        return col.keywords.some((kw) => haystack.includes(kw));
      })
      .sort((a, b) => (Number(b.views) || 0) - (Number(a.views) || 0));
    if (!providerAvailable || archiveMatched.length >= 24) {
      byCollection.set(col.slug, mergeCollectionResults([archiveMatched]).slice(0, 24));
      continue;
    }
    const lists = [archiveMatched];
    let colTotal = 0;
    for (const kw of col.keywords) {
      if (hubBudget.spent >= HUB_MAX_REQUESTS) break;
      hubBudget.spent += 1;
      try {
        const d = await api("/video/search/", {
          query: kw, page: "1", per_page: "24", order: "most-popular", thumbsize: "big", thumbs: "default",
        });
        if (Number(d.total_count) > colTotal) colTotal = Number(d.total_count);
        const rows = (d.videos || []).filter((v) => v && v.id && /^[A-Za-z0-9]{11}$/.test(v.id));
        lists.push(rows);
      } catch (err) {
        console.warn(`SEO: collection fetch failed for ${col.slug} (${kw}): ${err.message}`);
      }
    }
    const merged = mergeCollectionResults(lists).slice(0, 24);
    byCollection.set(col.slug, merged);
    if (colTotal) totals.set(col.slug, colTotal);
  }
  console.log(`SEO: ${videoIndex.size} unique videos to prerender`);

  // Related listings for watch pages, computed from the baked index itself:
  // listings sharing this listing's topics (strongest signal) or keywords,
  // ordered by recorded views. Deterministic, and empty when nothing in the
  // build genuinely relates — never padded with unrelated listings.
  const keywordSets = new Map(
    [...videoIndex.entries()].map(([id, { video }]) => [
      id,
      new Set(String(video.keywords || "").split(",").map((k) => k.trim().toLowerCase()).filter(Boolean)),
    ]),
  );
  const relatedFor = (selfId, cats) => {
    const selfKw = keywordSets.get(selfId) || new Set();
    const scored = [];
    for (const { video: other, cats: otherCats } of videoIndex.values()) {
      if (!other || other.id === selfId) continue;
      let sharedCats = 0;
      for (const s of cats) if (otherCats.has(s)) sharedCats += 1;
      const otherKw = keywordSets.get(other.id) || new Set();
      let sharedKw = 0;
      for (const k of selfKw) if (otherKw.has(k)) sharedKw += 1;
      const score = sharedCats * 10 + sharedKw;
      if (score > 0) scored.push({ other, score });
    }
    scored.sort((a, b) =>
      b.score - a.score
      || (Number(b.other.views) || 0) - (Number(a.other.views) || 0)
      || String(a.other.id).localeCompare(String(b.other.id)));
    return scored.slice(0, 8).map((s) => s.other);
  };

  // Archive-wide standing, computed once from this build's own index so each
  // watch page can say something true and specific about where the listing
  // sits in the stored catalogue — original AfterDark analysis of the
  // metadata, not provider copy. Ranks are by recorded views within the
  // listing's lead topic; the percentile is against every stored listing
  // that carries a view count.
  const archiveViews = [...videoIndex.values()]
    .map(({ video }) => Number(video?.views) || 0)
    .filter((n) => n > 0)
    .sort((a, b) => a - b);
  const viewsPercentile = (views) => {
    if (!views || !archiveViews.length) return null;
    let lo = 0, hi = archiveViews.length;
    while (lo < hi) {
      const mid = Math.floor((lo + hi) / 2);
      if (archiveViews[mid] < views) lo = mid + 1; else hi = mid;
    }
    return Math.round((100 * lo) / archiveViews.length);
  };
  const performerListingCounts = new Map();
  const viewsBySlug = new Map();
  for (const { video, cats } of videoIndex.values()) {
    if (!video) continue;
    for (const p of Array.isArray(video.pornstars) ? video.pornstars : []) {
      if (!p?.name) continue;
      const key = String(p.name).toLowerCase();
      performerListingCounts.set(key, (performerListingCounts.get(key) || 0) + 1);
    }
    for (const s of cats) {
      const list = viewsBySlug.get(s) || [];
      list.push({ id: video.id, views: Number(video.views) || 0 });
      viewsBySlug.set(s, list);
    }
  }
  const categoryRank = new Map();
  for (const [slug, list] of viewsBySlug) {
    list.sort((a, b) => b.views - a.views || String(a.id).localeCompare(String(b.id)));
    const ranks = new Map();
    list.forEach((entry, i) => ranks.set(entry.id, { rank: i + 1, total: list.length }));
    categoryRank.set(slug, ranks);
  }

  // 2) prerender /watch/<slug>-<id>/ detail pages (+ legacy id-only redirect stubs)
  let watchWritten = 0;
  await mapConcurrent([...videoIndex.values()], 8, async ({ video: v, cats }) => {
    const canonical = watchUrl(v.id, v.title);
    const title = `${v.title || "Untitled"} — AfterDark`;
    const kw = String(v.keywords || "").split(",").map((s) => s.trim()).filter(Boolean);
    const description = `${v.title || "Listing"}. ${compact(v.views)} views${v.length_min ? ` · ${v.length_min}` : ""}. Adults only, 18+.`.slice(0, 190);
    const uploadDate = listingDate(v.added) || undefined;
    const catLinks = [...cats].map((s) => `<a class="pill" href="/category/${esc(s)}/">${esc(s)}</a>`).join(" ");
    // Breadcrumb: Home > first topic the listing appears under > the listing.
    // The lead topic is what the crawler saw first, so it is the honest crumb.
    const [leadSlug] = cats;
    const leadCat = leadSlug ? categories.find((c) => c.slug === leadSlug) : null;
    const crumbItems = [{ "@type": "ListItem", position: 1, name: "Home", item: `${BASE}/` }];
    if (leadCat) crumbItems.push({ "@type": "ListItem", position: 2, name: leadCat.name, item: `${BASE}/category/${leadCat.slug}/` });
    crumbItems.push({ "@type": "ListItem", position: crumbItems.length + 1, name: v.title || "Untitled", item: canonical });
    const breadcrumbLd = { "@context": "https://schema.org", "@type": "BreadcrumbList", itemListElement: crumbItems };
    const videoLd = {
      "@context": "https://schema.org",
      "@type": "VideoObject",
      name: v.title || "Untitled",
      description,
      thumbnailUrl: v.default_thumb?.src ? [v.default_thumb.src] : undefined,
      uploadDate,
      duration: v.length_sec ? isoDuration(v.length_sec) : undefined,
      url: canonical,
      // Owned playback declares our own file as contentUrl; the provider
      // embed is the fallback locator only when no hosted copy resolves.
      ...(hostedMediaSrc(v)
        ? { contentUrl: hostedMediaSrc(v) }
        : v.embed && /^https?:\/\//i.test(v.embed) ? { embedUrl: v.embed } : {}),
      ...(v.views ? { interactionStatistic: { "@type": "InteractionCounter", interactionType: { "@type": "WatchAction" }, userInteractionCount: Number(v.views) } } : {}),
    };
    // Original, verifiable page content beyond the provider's raw fields:
    // factual copy built only from supplied metadata (listingCopy), a
    // details table with source attribution, keyword links that point at
    // real topic hubs where one exists, performers when the payload names
    // any, and related listings computed from this build's own index.
    // Nothing here invents a description of the video's content.
    const topicNames = [...cats].map((s) =>
      categories.find((c) => c.slug === s)?.name || COLLECTIONS.find((c) => c.slug === s)?.name || s);
    const copy = listingCopy({
      title: v.title, views: v.views, rate: v.rate, added: v.added,
      length_sec: v.length_sec, length_min: v.length_min, topics: topicNames,
    });
    const durationText = formatListingDuration(v);
    const exactViews = Number(v.views) > 0 ? Number(v.views).toLocaleString("en-US") : "";
    let sourceHost = "";
    try { sourceHost = v.url ? new URL(v.url).hostname.replace(/^www\./, "") : ""; } catch { sourceHost = ""; }
    const qualityText = v.quality?.hd || v.quality?.vr
      ? [
          v.quality.hd ? `HD${Number(v.quality.fps) >= 60 ? ` (${Number(v.quality.fps)} fps)` : ""}` : "",
          v.quality.vr ? "VR" : "",
        ].filter(Boolean).join(" · ")
      : "";
    const detailRows = [
      v.url && /^https?:\/\//i.test(v.url)
        ? ["Original listing", `<a href="${esc(v.url)}" rel="noreferrer nofollow">Open at ${esc(sourceHost || "the source")} ↗</a>`]
        : ["Source", "Eporner API (provider catalogue)"],
      ["Listing ID", esc(v.id)],
      uploadDate ? ["Added to provider catalogue", esc(formatListingDate(uploadDate))] : null,
      durationText ? ["Duration", esc(durationText)] : null,
      exactViews ? ["Views when this page was built", esc(exactViews)] : null,
      v.rate ? ["Provider rating", esc(v.rate)] : null,
      qualityText ? ["Picture quality", esc(qualityText)] : null,
    ].filter(Boolean);
    const factsHtml = detailRows
      .map(([label, value]) => `<div><dt>${esc(label)}</dt><dd>${value}</dd></div>`)
      .join("");
    const kwLinks = kw.slice(0, 12).map((k) => {
      const slug = String(k).toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
      return slug && availableSlugs.has(slug)
        ? `<a href="/category/${esc(slug)}/">${esc(k)}</a>`
        : `<a rel="nofollow" href="/?q=${encodeURIComponent(k)}">${esc(k)}</a>`;
    }).join("");
    const stars = (Array.isArray(v.pornstars) ? v.pornstars : []).filter((p) => p?.name);
    const starLinks = stars
      .map((p) => `<a class="pill" href="/performers/${esc(performerSlug(p.name))}/">${esc(p.name)}</a>`)
      .join(" ");
    const related = relatedFor(v.id, cats);
    // Original archive-context sentence: this listing's standing among the
    // stored catalogue, computed above from the build's own index. Every
    // clause is checkable against metadata already on the page; listings
    // with nothing to say get no paragraph rather than filler.
    const archiveLeadSlug = [...cats][0];
    const rankInfo = archiveLeadSlug ? categoryRank.get(archiveLeadSlug)?.get(v.id) : null;
    const pct = viewsPercentile(Number(v.views) || 0);
    const starListingMax = stars.length
      ? Math.max(...stars.map((p) => performerListingCounts.get(String(p.name).toLowerCase()) || 0))
      : 0;
    const contextParts = [];
    if (rankInfo) contextParts.push(`it ranks #${rankInfo.rank} of ${rankInfo.total.toLocaleString("en-US")} stored listings under “${topicNames[0]}” by recorded views`);
    if (pct !== null) contextParts.push(`it has more recorded views than ${pct}% of the ${archiveViews.length.toLocaleString("en-US")} stored listings with a view count`);
    if (starListingMax > 1) contextParts.push(`performers credited here appear in up to ${starListingMax} listings stored in the archive`);
    const archiveContextHtml = contextParts.length
      ? `<p class="sub">Archive context, computed from AfterDark's stored catalogue when this page was built: ${esc(contextParts.join("; ").replace(/^./, (c) => c.toUpperCase()))}.</p>`
      : "";
    const relatedHtml = related.length
      ? `<h2 style="margin:22px 0 8px;font-size:15px">Related listings</h2>\n<p class="sub">More from the same topics and keywords as this listing, ordered by recorded views. Each one opens its own detail page here.</p>\n<div class="grid">${related.map(videoCard).join("\n")}</div>`
      : "";
    // In-page play without anything appearing on the player card: the
    // poster button carries only the listing ID. Pressing Play generates
    // the player inside a modal overlay — our hosted media file
    // (<video>) when the row has one, else the provider embed iframe —
    // from the page-level prerender-player-data block (the embed src may
    // also be derived from the ID); closing the modal removes it again.
    // Without JavaScript the source link below the poster is the path.
    // Listings with neither keep the direct source handoff.
    const sourceUrl = v.url && /^https?:\/\//i.test(v.url) ? v.url : "";
    const embedUrl = v.embed && /^https?:\/\//i.test(v.embed) ? v.embed : "";
    const hostedMedia = hostedMediaSrc(v);
    const poster = v.default_thumb?.src || "";
    const posterMedia = poster
      ? `<img src="${esc(poster)}" alt="${esc(listingImageAlt(v))}" loading="lazy" decoding="async">`
      : `<span class="watch-poster-placeholder" aria-hidden="true">▶</span>`;
    const posterDuration = v.length_min ? `<span class="watch-poster-duration">${esc(v.length_min)}</span>` : "";
    const posterHtml = embedUrl || hostedMedia
      ? `<div class="watch-play"><button type="button" class="watch-poster" data-video-id="${esc(v.id)}" aria-label="Play ${esc(v.title || "this listing")} on AfterDark">${posterMedia}<span class="watch-poster-label">▶ Play</span>${posterDuration}</button>${sourceUrl ? `<p class="watch-source-note"><a href="${esc(sourceUrl)}" rel="noreferrer nofollow">Watch at source instead ↗</a></p>` : ""}<div class="player-overlay" hidden role="dialog" aria-modal="true" aria-label="Play ${esc(v.title || "this listing")}"><div class="player-modal"><button type="button" class="player-close" aria-label="Close player">✕</button><div class="player-slot"></div></div></div><script type="application/json" id="prerender-player-data">${ld({ id: v.id, embed: embedUrl, mediaUrl: hostedMedia, poster })}</script><script>(function(){var b=document.querySelector("[data-video-id]");if(!b)return;var o=document.querySelector(".player-overlay");var slot=o.querySelector(".player-slot");var close=o.querySelector(".player-close");var embed="",mediaUrl="",poster="";try{var pd=JSON.parse(document.getElementById("prerender-player-data").textContent);embed=pd.embed||"";mediaUrl=pd.mediaUrl||"";poster=pd.poster||"";}catch(e){}if(!embed&&!mediaUrl)embed="https://www.eporner.com/embed/"+b.getAttribute("data-video-id")+"/";function open(){if(slot.children.length)return;var f;if(mediaUrl){f=document.createElement("video");f.className="player-frame";f.src=mediaUrl;if(poster)f.poster=poster;f.controls=true;f.playsInline=true;f.preload="metadata";}else{f=document.createElement("iframe");f.className="player-frame";f.src=embed;f.title="Video player";f.allowFullscreen=true;f.setAttribute("allow","accelerometer; autoplay; encrypted-media; picture-in-picture");f.setAttribute("referrerpolicy","no-referrer");}slot.appendChild(f);o.hidden=false;close.focus();}function shut(){slot.innerHTML="";o.hidden=true;b.focus();}b.addEventListener("click",open);close.addEventListener("click",shut);o.addEventListener("click",function(e){if(e.target===o)shut();});document.addEventListener("keydown",function(e){if(e.key==="Escape"&&!o.hidden)shut();});})();</script></div>`
      : sourceUrl
        ? `<a class="watch-poster" href="${esc(sourceUrl)}" rel="noreferrer nofollow" aria-label="Watch ${esc(v.title || "this listing")} at the source">${posterMedia}<span class="watch-poster-label">▶ Watch at source ↗</span>${posterDuration}</a>`
        : `<div class="watch-poster is-unavailable">${posterMedia}<span class="watch-poster-label">Source link unavailable</span>${posterDuration}</div>`;
    const html = shell({
      title, description, canonical,
      image: v.default_thumb?.src,
      // A watch page is a video object; every other shell page is "website".
      ogType: "video.other",
      body: `<main class="wrap">
<p><a href="/">← Back to discover</a></p>
${posterHtml}
<h1>${esc(v.title || "Untitled")}</h1>
<div class="meta-row">
  <span>${compact(v.views)} views</span>
  <span>Rated ${esc(v.rate || "—")} / 5</span>
  <span>${esc(v.length_min || "—")}</span>
  ${uploadDate ? `<span>Added ${esc(uploadDate)}</span>` : ""}
</div>
<h2 style="margin:22px 0 8px;font-size:15px">About this listing</h2>
<p class="sub">${esc(copy.summary)}</p>
<p class="sub">${esc(copy.guidance)}</p>
${archiveContextHtml}
<h2 style="margin:22px 0 8px;font-size:15px">Listing details</h2>
<dl class="fact-list">${factsHtml}</dl>
<div class="notice">18+ adults only. Title, thumbnail and source link are supplied by a third-party provider through its public API; pressing Play loads the provider's player on this page, and the original listing is linked there too. If something is mislabelled or broken, use the <a href="/report.html">report page</a>.</div>
<h2 style="margin:22px 0 8px;font-size:15px">Keywords</h2>
<div class="kw">${kwLinks || "<span>No keywords recorded for this listing.</span>"}</div>
<h2 style="margin:22px 0 8px;font-size:15px">Appears in</h2>
<div class="meta-row">${catLinks || '<span class="pill">catalogue</span>'}</div>
${stars.length ? `<h2 style="margin:22px 0 8px;font-size:15px">Performers</h2>\n<div class="meta-row">${starLinks}</div>` : ""}
${relatedHtml}
<script type="application/ld+json">${ld(videoLd)}</script>
<script type="application/ld+json">${ld(breadcrumbLd)}</script>
</main>`,
    });
    const segment = watchSlugSegment(v.id, v.title);
    const dir = path.join(watchDir, segment);
    await mkdir(dir, { recursive: true });
    await writeFile(path.join(dir, "index.html"), html);
    // The legacy id-only URL stays alive as a redirect stub to the
    // canonical title URL (previously shared/indexed links keep working).
    if (segment !== v.id) {
      const legacyDir = path.join(watchDir, v.id);
      await mkdir(legacyDir, { recursive: true });
      await writeFile(path.join(legacyDir, "index.html"), legacyWatchRedirect(canonical));
    }
    watchWritten += 1;
  });
  console.log(`SEO: wrote ${watchWritten} /watch/<slug>-<id>/ pages`);

  // 3) prerender /category/<slug>/ pages (linking to /watch/<slug>-<id>/ and related
  //    topic hubs), plus editorial topic collections and hub continuation pages.
  //    Each page is a real, self-canonical document with its own title,
  //    description and ItemList — not a JS-driven "page 2" that Google sees as
  //    a duplicate of page 1.
  const generated = categories.map((cat) => ({ slug: cat.slug, name: cat.name }));
  const populatedHubSlugs = new Set(
    generated.filter((g) => (byCategory.get(g.slug) || []).length > 0).map((g) => g.slug),
  );
  const collectionsWithContent = COLLECTIONS.filter((c) => (byCollection.get(c.slug) || []).length > 0);

  const buildRelatedTopicsNav = (currentSlug) => {
    const related = relatedTopicsFor(currentSlug, generated, populatedHubSlugs, 8);
    const relatedLinks = related
      .map((t) => `<a href="/category/${esc(t.slug)}/">${esc(t.name)}</a>`)
      .join(" ");
    const collectionLinks = collectionsWithContent
      .filter((c) => c.slug !== currentSlug)
      .map((c) => `<a href="/category/${esc(c.slug)}/">${esc(c.name)}</a>`)
      .join(" ");
    const collectionBlock = collectionLinks
      ? `<p class="sub" style="margin:8px 0 6px"><strong>Curated collections:</strong> ${collectionLinks}</p>`
      : "";
    return `<nav class="related-topics" aria-label="Related topics">
<h2 style="font-size:15px;margin:22px 0 8px">Related topics</h2>
<div class="cat-index" style="display:flex;flex-wrap:wrap;gap:8px;margin:0 0 10px">${relatedLinks}<a href="/category/">All topics A–Z</a><a href="/browse/">Browse catalogue</a><a href="/performers/">Pornstars</a></div>
${collectionBlock}
</nav>`;
  };

  // Indexing thresholds: a hub or collection holding a single listing
  // duplicates that listing's own watch-page value, and a pagination tail
  // of a few cards is thin next to its fuller siblings. Such pages are
  // still generated (internal links never break and the SPA can reach
  // them) but carry noindex,follow and stay out of sitemap.xml until they
  // hold enough listings to stand on their own.
  const MIN_INDEXABLE_HUB_LISTINGS = 2;
  const MIN_INDEXABLE_PAGE_LISTINGS = 6;

  // Per-topic archive counts + the original browsing notes each hub carries.
  // Everything is computed from this build's stored metadata (keyword and
  // performer frequencies, median runtime, HD share), so two hubs differ in
  // substance — not just the topic name swapped into one template.
  const archiveCountBySlug = new Map();
  for (const archiveVideo of archivedListings) {
    for (const c of filterSafeTopics(archiveVideo.categories || [])) {
      archiveCountBySlug.set(c.slug, (archiveCountBySlug.get(c.slug) || 0) + 1);
    }
  }
  const hubStatsFor = (cat, rows) => {
    const secs = rows.map((v) => Number(v.length_sec) || 0).filter((n) => n > 0).sort((a, b) => a - b);
    const medianText = secs.length ? formatListingDuration({ length_sec: secs[Math.floor(secs.length / 2)] }) : "";
    const withQuality = rows.filter((v) => v.quality);
    const hdPct = withQuality.length
      ? Math.round((100 * withQuality.filter((v) => v.quality.hd).length) / withQuality.length)
      : null;
    const kwFreq = new Map();
    for (const v of rows) {
      for (const raw of String(v.keywords || "").split(",")) {
        const label = raw.trim();
        if (!label) continue;
        const key = label.toLowerCase();
        const slug = key.replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
        if (!slug || slug === cat.slug) continue;
        const hit = kwFreq.get(key) || { label, slug, count: 0 };
        hit.count += 1;
        kwFreq.set(key, hit);
      }
    }
    const topKeywords = [...kwFreq.values()]
      .sort((a, b) => b.count - a.count || a.label.localeCompare(b.label))
      .slice(0, 6);
    const starFreq = new Map();
    for (const v of rows) {
      for (const p of Array.isArray(v.pornstars) ? v.pornstars : []) {
        if (p?.name) starFreq.set(p.name, (starFreq.get(p.name) || 0) + 1);
      }
    }
    const topStars = [...starFreq.entries()]
      .map(([name, count]) => ({ name, count }))
      .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name))
      .slice(0, 4);
    const keywordLinks = topKeywords.map((k) => availableSlugs.has(k.slug)
      ? `<a href="/category/${esc(k.slug)}/">${esc(k.label)}</a>`
      : `<a rel="nofollow" href="/?q=${encodeURIComponent(k.label)}">${esc(k.label)}</a>`).join(" · ");
    const starLinks = topStars
      .map((s) => `<a class="pill" href="/performers/${esc(performerSlug(s.name))}/">${esc(s.name)}</a>`)
      .join(" ");
    return {
      stored: archiveCountBySlug.get(cat.slug) || 0,
      medianText, hdPct, topStars, starLinks, keywordLinks,
      hasAny: Boolean(secs.length || withQuality.length || topStars.length || topKeywords.length),
    };
  };

  for (const cat of categories) {
    const all = byCategory.get(cat.slug) || [];
    const total = totals.get(cat.slug) || all.length;
    const hubStats = hubStatsFor(cat, all);
    // Depth is earned per hub (rankTopicsForDepth), so the head of the list gets
    // a real archive while the tail stays at the one page it can fill.
    const depth = cat.depthPages || hubDepthTier(cat.rank || 1);
    const pageCount = Math.min(depth, Math.max(1, Math.ceil(all.length / HUB_PAGE_SIZE)));
    const hubCanonical = (n) => (n === 1 ? `${BASE}/category/${cat.slug}/` : `${BASE}/category/${cat.slug}/page/${n}/`);
    let firstPageVideos = all.slice(0, HUB_PAGE_SIZE);

    for (let pageNo = 1; pageNo <= pageCount; pageNo++) {
      const videos = all.slice((pageNo - 1) * HUB_PAGE_SIZE, pageNo * HUB_PAGE_SIZE);
      if (pageNo > 1 && videos.length === 0) break;
      const canonical = hubCanonical(pageNo);
      const pageSuffix = pageNo > 1 ? ` — Page ${pageNo}` : "";
      const title = `${cat.name} Videos${pageSuffix} — AfterDark`;
      const description = pageNo === 1
        ? (all.length
            ? `Browse ${cat.name} videos on AfterDark: ${hubStats.stored.toLocaleString("en-US")} listings stored in the archive${totals.has(cat.slug) && total > hubStats.stored ? `; the provider catalogue reports ${compact(total)} for this topic` : ""}${hubStats.topStars.length ? `; most-tagged performers include ${hubStats.topStars.slice(0, 2).map((s) => s.name).join(", ")}` : ""}${hubStats.medianText ? `; typical runtime ${hubStats.medianText}` : ""}. Adults only, 18+.`.slice(0, 200)
            : `Browse ${cat.name} listings on AfterDark: the provider's most-watched results for that topic, refreshed at build time. Adults only, 18+.`)
        : `Page ${pageNo} of the ${cat.name} topic hub on AfterDark, continuing the provider's most-watched results for that topic. Adults only, 18+.`;
      const itemList = {
        "@context": "https://schema.org",
        "@type": "ItemList",
        name: `${cat.name} videos${pageSuffix}`,
        url: canonical,
        numberOfItems: videos.length,
        itemListElement: videos.map((v, i) => ({
          "@type": "ListItem", position: (pageNo - 1) * HUB_PAGE_SIZE + i + 1, url: watchUrl(v.id, v.title), name: v.title || "Untitled",
        })),
      };
      const breadcrumbLd = {
        "@context": "https://schema.org",
        "@type": "BreadcrumbList",
        itemListElement: [
          { "@type": "ListItem", position: 1, name: "Home", item: `${BASE}/` },
          { "@type": "ListItem", position: 2, name: "All topics", item: `${BASE}/category/` },
          { "@type": "ListItem", position: 3, name: `${cat.name}${pageNo > 1 ? ` — page ${pageNo}` : ""}`, item: canonical },
        ],
      };
      // Rel=prev/next is no longer a Google indexing signal, but paginated
      // hubs still need crawlable links, so a visible pager carries it.
      const pager = pageCount > 1
        ? `<nav class="pagination" aria-label="${esc(cat.name)} pages">${Array.from({ length: pageCount }, (_, i) => i + 1)
            .map((n) => (n === pageNo
              ? `<span aria-current="page">${n}</span>`
              : `<a href="${esc(hubCanonical(n).replace(BASE, ""))}">${n}</a>`)).join(" ")}</nav>`
        : "";
      const hubPopulated = all.length > 0;
      const pageIndexable = pageNo === 1
        ? all.length >= MIN_INDEXABLE_HUB_LISTINGS
        : videos.length >= MIN_INDEXABLE_PAGE_LISTINGS;
      // Browsing notes for page 1: original, per-topic facts computed from
      // the stored metadata (see hubStatsFor). Rendered only when the hub
      // actually has listings to describe.
      const browsingHtml = pageNo === 1 && hubPopulated && hubStats.hasAny
        ? `<h2 style="margin:22px 0 8px;font-size:15px">Browsing ${esc(cat.name)} on AfterDark</h2>
<p class="sub">Catalogue notes computed from the metadata stored for this topic's listings when this page was built — original to AfterDark, not copied from any listing description.</p>
<dl class="fact-list">
${hubStats.stored ? `<div><dt>Stored in the archive</dt><dd>${hubStats.stored.toLocaleString("en-US")} listings${total > hubStats.stored ? `; the provider catalogue reports ${compact(total)} for this topic` : ""}</dd></div>` : ""}
${hubStats.medianText ? `<div><dt>Typical runtime</dt><dd>${esc(hubStats.medianText)} (median across the listings baked into this hub)</dd></div>` : ""}
${hubStats.hdPct !== null ? `<div><dt>HD availability</dt><dd>${hubStats.hdPct}% of listings with quality data are marked HD</dd></div>` : ""}
${hubStats.starLinks ? `<div><dt>Most-tagged performers</dt><dd>${hubStats.starLinks}</dd></div>` : ""}
${hubStats.keywordLinks ? `<div><dt>Common keywords</dt><dd>${hubStats.keywordLinks}</dd></div>` : ""}
</dl>`
        : "";
      // Differentiating slice for page 1: this hub's most recently added
      // baked listings (by provider-added date), when at least two carry a
      // valid date. Derived from real metadata — a different cut of the
      // catalogue than the most-popular grid, so hubs do not all repeat the
      // same popularity ordering with only the title swapped.
      const newest = pageNo === 1
        ? all.map((v) => ({ v, d: listingDate(v.added) })).filter((x) => x.d)
            .sort((a, b) => b.d.localeCompare(a.d) || (Number(b.v.views) || 0) - (Number(a.v.views) || 0))
            .slice(0, 6).map((x) => x.v)
        : [];
      const newestHtml = newest.length >= 2
        ? `<h2 style="margin:22px 0 8px;font-size:15px">Newest additions on this hub</h2>\n<p class="sub">The most recently added listings baked into this hub, ordered by the date each was added to the provider catalogue.</p>\n<div class="grid">${newest.map(videoCard).join("\n")}</div>`
        : "";
      const html = shell({
        title, description, canonical,
        // Empty hubs remain reachable so internal links never 404, but carry
        // noindex,follow and stay out of sitemap.xml until they hold listings.
        robots: pageIndexable ? "index,follow" : "noindex,follow",
        body: `<main class="wrap">
<span class="eyebrow">Topic hub</span>
<h1>${esc(cat.name)} listings${pageNo > 1 ? ` <small>page ${pageNo}</small>` : ""}</h1>
${(() => {
  const lead = [...videos].sort((a, b) => (Number(b.views) || 0) - (Number(a.views) || 0))[0];
  const longest = videos.map((v) => v.length_min).filter(Boolean).filter((m) => /^\d+:\d{2}$/.test(m))
    .sort((a, b) => Number(b.split(":")[0]) - Number(a.split(":")[0]))[0];
  const addedDates = all.map((v) => listingDate(v.added)).filter(Boolean).sort();
  const copy = topicCopy({
    name: cat.name,
    count: videos.length,
    totalViews: videos.reduce((sum, v) => sum + (Number(v.views) || 0), 0),
    longest,
    leadTitle: lead?.title,
    oldestAdded: addedDates.length ? formatListingDate(addedDates[0]) : undefined,
    newestAdded: addedDates.length ? formatListingDate(addedDates[addedDates.length - 1]) : undefined,
  });
  // Page 1 carries the hub prose; later pages add their own line so they are
  // not near-duplicates of page 1 with a different grid.
  const position = pageNo > 1
    ? `<p class="sub">This is page ${pageNo} of ${pageCount} for ${esc(cat.name)}. ${total > all.length
        ? `The provider reports ${compact(total)} listings for this topic and AfterDark bakes the most-watched ${all.length} into static pages, so the <a href="/browse/${esc(cat.slug)}/">catalogue browser</a> is the way to reach the rest.`
        : `Earlier pages hold the preceding listings; the <a href="/browse/${esc(cat.slug)}/">catalogue browser</a> pages through the whole set.`}</p>`
    : "";
  return `${position}<p class="sub">${esc(copy.intro)}</p>
<p class="sub">${esc(copy.context)}</p>
<p class="sub">${copy.tips}</p>`;
})()}
<div class="notice">18+ adults only. Third-party metadata and thumbnails; listings may be mismatched, mislabeled or low quality. For concerns use the <a href="/report.html">report page</a>. <a href="/">Search the full catalogue →</a></div>
<div class="grid">${videos.map(videoCard).join("\n") || "<p>No listings available right now.</p>"}</div>
${newestHtml}
${browsingHtml}
${pager}
${buildRelatedTopicsNav(cat.slug)}
${pageNo === 1 ? topicDataScript(cat.slug, videos) : ""}
<script type="application/ld+json">${ld(itemList)}</script>
<script type="application/ld+json">${ld(breadcrumbLd)}</script>
</main>`,
      });
      const dir = pageNo === 1 ? path.join(catDir, cat.slug) : path.join(catDir, cat.slug, "page", String(pageNo));
      await mkdir(dir, { recursive: true });
      await writeFile(path.join(dir, "index.html"), html);
      if (pageNo === 1) {
        firstPageVideos = videos;
      } else if (videos.length >= MIN_INDEXABLE_PAGE_LISTINGS) {
        // Only continuation pages holding a full enough slice are
        // advertised in the sitemap; thinner tails stay crawlable via the
        // pager but are not offered to Google as indexable URLs.
        extraPages.push({ slug: cat.slug, name: cat.name, page: pageNo });
      }
    }
    byCategory.set(cat.slug, firstPageVideos);
  }

  // 3b) editorial topic collections (/category/<collection-slug>/).
  //     Each collection unions a bounded set of safe keywords with an authored
  //     blurb and transparent "Built from" attribution. Like plain hubs,
  //     populated collections are index,follow and enter sitemap.xml; empty
  //     collections stay reachable with noindex,follow and stay out of sitemap.
  let collectionsWritten = 0;
  for (const col of COLLECTIONS) {
    const videos = byCollection.get(col.slug) || [];
    const colPopulated = videos.length > 0;
    const total = totals.get(col.slug) || videos.length;
    const canonical = `${BASE}/category/${col.slug}/`;
    const title = `${col.name} Videos — Curated Collection — AfterDark`;
    const description = `${col.blurb} Built from ${col.keywords.join(", ")}. Adults only, 18+.`.slice(0, 190);
    const builtFrom = col.keywords.map((k) => `<code>${esc(k)}</code>`).join(" · ");
    const itemList = {
      "@context": "https://schema.org",
      "@type": "ItemList",
      name: `${col.name} — curated collection`,
      url: canonical,
      numberOfItems: videos.length,
      itemListElement: videos.map((v, i) => ({
        "@type": "ListItem", position: i + 1, url: watchUrl(v.id, v.title), name: v.title || "Untitled",
      })),
    };
    const breadcrumbLd = {
      "@context": "https://schema.org",
      "@type": "BreadcrumbList",
      itemListElement: [
        { "@type": "ListItem", position: 1, name: "Home", item: `${BASE}/` },
        { "@type": "ListItem", position: 2, name: "All topics", item: `${BASE}/category/` },
        { "@type": "ListItem", position: 3, name: col.name, item: canonical },
      ],
    };
    const html = shell({
      title, description, canonical,
      robots: videos.length >= MIN_INDEXABLE_HUB_LISTINGS ? "index,follow" : "noindex,follow",
      body: `<main class="wrap">
<span class="eyebrow">Curated collection</span>
<h1>${esc(col.name)}</h1>
<p class="sub">${esc(col.blurb)}</p>
<p class="sub"><strong>Built from:</strong> ${builtFrom}${colPopulated ? ` · ${videos.length} listing${videos.length === 1 ? "" : "s"} at build time${total > videos.length ? ` (from ${compact(total)} provider matches)` : ""}` : ""}</p>
<div class="notice">18+ adults only. Curated keyword union drawn from third-party catalogue metadata. For concerns use the <a href="/report.html">report page</a>. <a href="/">Search the full catalogue →</a></div>
<div class="grid">${videos.map(videoCard).join("\n") || "<p>No listings matched this collection when the page was last built. The collection refreshes automatically when the catalogue updates.</p>"}</div>
${buildRelatedTopicsNav(col.slug)}
${topicDataScript(col.slug, videos)}
<script type="application/ld+json">${ld(itemList)}</script>
<script type="application/ld+json">${ld(breadcrumbLd)}</script>
</main>`,
    });
    const dir = path.join(catDir, col.slug);
    await mkdir(dir, { recursive: true });
    await writeFile(path.join(dir, "index.html"), html);
    collectionsWritten += 1;
  }

  // 4) /category/ index hub — a real directory: featured populated hubs (so
  //    link equity flows straight into indexable pages), curated collections,
  //    a jump bar, letter sections, and counts.
  const groups = groupTopicsByLetter(generated);
  const totalTopics = generated.length;
  const counts = new Map(generated.map((g) => [g.slug, (byCategory.get(g.slug) || []).length]));

  const jumpBar = groups
    .map(([letter, items]) => `<a href="#letter-${letter}">${esc(letter)}<small>${items.length}</small></a>`)
    .join("");

  const sections = groups.map(([letter, items]) => `<section class="letter-group" id="letter-${letter}">
  <h2 class="letter-heading">${esc(letter)}<span>${items.length} topic${items.length === 1 ? "" : "s"}</span></h2>
  <ul class="topic-list">
    ${items.map((g) => {
      const count = counts.get(g.slug) || 0;
      return `<li><a href="/category/${esc(g.slug)}/"><strong>${esc(g.name)}</strong><small>${count ? `${count} listing${count === 1 ? "" : "s"} at build time` : "topic hub"}</small></a></li>`;
    }).join("\n    ")}
  </ul>
</section>`).join("\n");

  const hubCopy = [
    "AfterDark groups the catalogue into topic hubs. A hub is a saved search: it collects the listings the data provider returns for that keyword, ordered by the provider's own popularity figures, and it is rebuilt on every deployment. Browse it like a shelf rather than a curated collection — the contents rotate as new listings appear upstream.",
    "Pick a topic below to see its most-watched listings, or use the search box on the home page for anything that is not listed. Every listing opens a detail page here with the poster, running time, source link and related topics; the underlying file always stays with the original publisher.",
    "These are keyword matches, not a verified category taxonomy: a listing can appear under several topics, and a topic can be thin on a given day. Pages exclude keywords that would suggest minors, and every listing must involve consenting adults. If something is mislabelled, use the report page.",
  ];

  // Every generated hub has a real HTML document so internal links never break,
  // while empty hubs carry noindex,follow and stay out of sitemap.xml until
  // they hold real listings.
  const hubsWithContent = generated.filter((g) => (byCategory.get(g.slug) || []).length > 0);
  const indexableHubs = [...hubsWithContent, ...collectionsWithContent];
  const featuredBlock = hubsWithContent.length
    ? `<section aria-labelledby="featured-hubs-heading" style="margin:22px 0">
  <h2 id="featured-hubs-heading" style="font-size:17px;margin:0 0 10px">Featured topic hubs</h2>
  <ul class="topic-list">
    ${hubsWithContent.map((g) => {
      const count = counts.get(g.slug) || 0;
      return `<li><a href="/category/${esc(g.slug)}/"><strong>${esc(g.name)}</strong><small>${count} listing${count === 1 ? "" : "s"} at build time</small></a></li>`;
    }).join("\n    ")}
  </ul>
</section>`
    : "";
  const collectionsBlock = `<section aria-labelledby="curated-collections-heading" style="margin:22px 0">
  <h2 id="curated-collections-heading" style="font-size:17px;margin:0 0 8px">Curated collections</h2>
  <p class="sub">Editorial shelves that combine related catalogue keywords into one deduplicated view.</p>
  <ul class="topic-list">
    ${COLLECTIONS.map((c) => {
      const count = (byCollection.get(c.slug) || []).length;
      return `<li><a href="/category/${esc(c.slug)}/"><strong>${esc(c.name)}</strong><small>${count ? `${count} listing${count === 1 ? "" : "s"} · ` : ""}${esc(c.keywords.slice(0, 4).join(", "))}</small></a></li>`;
    }).join("\n    ")}
  </ul>
</section>`;
  const indexHtml = shell({
    title: `All Topics — ${totalTopics} Categories A–Z — AfterDark`,
    description: `Browse all ${totalTopics} AfterDark topic hubs A–Z, from Amateur to Yoga. Each hub lists the provider's most-watched listings for that keyword. Adults only, 18+.`,
    canonical: `${BASE}/category/`,
    body: `<main class="wrap">
<span class="eyebrow">Index</span>
<h1>All topics</h1>
<p class="sub"><strong>${totalTopics} topic hubs</strong>, A–Z. Each one is a saved keyword search over the catalogue, rebuilt with every deployment.</p>
<nav class="cat-index" aria-label="Explore AfterDark" style="display:flex;flex-wrap:wrap;gap:8px;margin:14px 0">
  <a href="/browse/">Full catalogue</a>
  <a href="/performers/">Pornstars</a>
  <a href="/videos/latest/">Newest videos</a>
  <a href="/videos/most-popular/">Most popular</a>
  <a href="/live/">Live Cams</a>
  <a href="/about.html">About &amp; linking</a>
</nav>
${featuredBlock}
${collectionsBlock}
<nav class="jump-bar" aria-label="Jump to letter">${jumpBar}</nav>
<div class="notice">18+ adults only. Topics are keyword matches supplied by a third-party provider, not a verified category feed. <a href="/report.html">Report content</a> · <a href="/">Search the full catalogue →</a></div>
${hubCopy.map((p) => `<p class="sub">${esc(p)}</p>`).join("\n")}
${sections}
<p class="sub" style="margin-top:26px">Not seeing what you want? <a href="/">Search the catalogue</a> instead — the search covers every listing the provider returns, not just these hubs.</p>
<script type="application/ld+json">${ld({
  "@context": "https://schema.org",
  "@type": "CollectionPage",
  name: "All topics on AfterDark",
  description: `Index of ${totalTopics} topic hubs.`,
  url: `${BASE}/category/`,
    hasPart: indexableHubs.map((g) => ({
      "@type": "CollectionPage",
      name: `${g.name} listings`,
      url: `${BASE}/category/${g.slug}/`,
    })),
  })}</script>
<script type="application/ld+json">${ld({
  "@context": "https://schema.org",
  "@type": "BreadcrumbList",
  itemListElement: [
    { "@type": "ListItem", position: 1, name: "Home", item: `${BASE}/` },
    { "@type": "ListItem", position: 2, name: "All topics", item: `${BASE}/category/` },
  ],
})}</script>
</main>`,
  });
  await writeFile(path.join(catDir, "index.html"), indexHtml);

  // 5) sitemap.xml — clean Sitemaps 0.9 XML aligned with modern Google rules:
  //  * only canonical, indexable, populated 200-status URLs (no empty hubs, no unfinished templates);
  //  * no <lastmod> at all: the stateless nightly build has no verifiable
  //    per-page modification date. A listing's provider publish date is not
  //    the page's last-modified date (it would stay frozen on /watch/<id>/
  //    while the page changes nightly — a stale signal that suppresses
  //    re-crawls), and stamping "today" would be fake. Omit entirely;
  //    the publish date remains truthful as VideoObject `uploadDate`.
  //  * no <changefreq>, no <priority>, and no cross-domain <image:image> entries.
  const staticPageCandidates = [
    "/", "/category/", "/performers/", "/browse/",
    "/about.html", "/privacy.html", "/terms.html", "/contact.html", "/report.html",
  ];
  const staticPages = [];
  for (const pagePath of staticPageCandidates) {
    if (pagePath === "/performers/") {
      if (archivedDirectory.length > 0) staticPages.push(pagePath);
      continue;
    }
    if (!pagePath.endsWith(".html")) {
      staticPages.push(pagePath);
      continue;
    }
    const fileName = pagePath.slice(1);
    const distPath = path.join(DIST, fileName);
    const publicPath = path.join(ROOT, "public", fileName);
    let distHtml = null;
    let sourceHtml = null;
    try { distHtml = await readFile(distPath, "utf8"); } catch { /* may not exist in isolated tests */ }
    try { sourceHtml = await readFile(publicPath, "utf8"); } catch { /* optional */ }
    const activeHtml = distHtml ?? sourceHtml;
    if (!activeHtml) continue;

    if (distHtml !== null) {
      let updated = ensureAdultRating(distHtml).html;
      if (hasTemplatePlaceholders(updated)) {
        updated = setRobotsMeta(updated, "noindex,follow");
      }
      if (updated !== distHtml) await writeFile(distPath, updated);
    }

    if (isIndexableStaticPage(activeHtml)) {
      staticPages.push(pagePath);
    } else {
      console.log(`SEO: excluding ${pagePath} from sitemap.xml (unfinished template placeholders or noindex)`);
    }
  }

  const urls = [
    ...staticPages.map((p) => ({ loc: `${BASE}${p}` })),
    ...hubsWithContent
      .filter((g) => (byCategory.get(g.slug) || []).length >= MIN_INDEXABLE_HUB_LISTINGS)
      .map((g) => ({ loc: `${BASE}/category/${g.slug}/` })),
    // Curated collections — listed only when they actually hold listings (same
    // thin-page sitemap rule as plain hubs).
    ...collectionsWithContent
      .filter((c) => (byCollection.get(c.slug) || []).length >= MIN_INDEXABLE_HUB_LISTINGS)
      .map((c) => ({ loc: `${BASE}/category/${c.slug}/` })),
    // Stored performer profiles read from the archive. The live app serves
    // any profile, but only these have a static document with real content,
    // so only these are advertised here (a sitemap must not list JS-only
    // shells). The prerenderer appends the same URLs; appendSitemapUrls
    // dedupes.
    ...archivedProfiles.map((p) => ({ loc: `${BASE}/performers/${p.slug}/` })),
    // Continuation pages. Only listed when they hold real listings.
    ...extraPages.map((p) => ({ loc: `${BASE}/category/${p.slug}/page/${p.page}/` })),
    // No <lastmod> on watch pages either: `v.added` is the provider publish
    // date, not this page's modification date (see note above). It is still
    // emitted truthfully as `uploadDate` in the VideoObject JSON-LD.
    ...[...videoIndex.values()].map(({ video: v }) => ({ loc: watchUrl(v.id, v.title) })),
  ];
  const sitemap = buildSitemapXml(urls);
  await writeFile(path.join(DIST, "sitemap.xml"), sitemap);

  // 5b) video-sitemap.xml — the same watch URLs declared as videos, so
  // Google's video index registers them as video pages rather than only
  // as web pages. Built from the same videoIndex (thumbnail already
  // hosted-aware). A listing needs a thumbnail plus a playable locator:
  // our hosted media file (content_loc) when the row has one, else the
  // provider embed player (player_loc). Entries are sorted by URL so the
  // file is stable between builds with the same catalogue.
  const videoSitemapEntries = [...videoIndex.values()]
    .map(({ video: v }) => {
      const hosted = hostedMediaSrc(v);
      const embed = !hosted && v.embed && /^https?:\/\//i.test(v.embed) ? v.embed : "";
      const thumbnail = v.default_thumb?.src || "";
      if ((!embed && !hosted) || !thumbnail) return null;
      return {
        loc: watchUrl(v.id, v.title),
        thumbnail,
        title: String(v.title || "Untitled"),
        description: `${v.title || "Listing"}. ${compact(v.views)} views${v.length_min ? ` · ${v.length_min}` : ""}. Adults only, 18+.`.slice(0, 2048),
        content: hosted,
        embed,
        durationSec: v.length_sec || 0,
        publicationDate: publicationDateOf(v.added),
        tags: String(v.keywords || "").split(","),
      };
    })
    .filter(Boolean)
    .sort((a, b) => a.loc.localeCompare(b.loc));
  await writeFile(path.join(DIST, "video-sitemap.xml"), buildVideoSitemapXml(videoSitemapEntries));
  console.log(`SEO: video-sitemap.xml (${videoSitemapEntries.length} videos)`);

  // 6) feed.xml — the newest listings as an RSS digest. Built from the same
  //    videoIndex as the sitemap so it can never advertise a URL the sitemap
  //    does not; capped at 50 items because a feed is a digest, not a sitemap.
  const feedItems = [...videoIndex.values()]
    .map(({ video: v }) => v)
    .sort((a, b) => {
      const ts = (v) => {
        const t = new Date(v.added || 0).getTime();
        return Number.isNaN(t) ? 0 : t;
      };
      return ts(b) - ts(a);
    })
    .slice(0, 50);
  const feedDate = (v) => {
    const t = new Date(v.added || "").getTime();
    return Number.isNaN(t) ? "" : new Date(t).toUTCString();
  };
  const feedXml = `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0" xmlns:atom="http://www.w3.org/2005/Atom">
<channel>
<title>AfterDark — newest listings</title>
<link>${BASE}/</link>
<description>${esc(SITE.description)} Newest listings, rebuilt with every deployment. Adults only, 18+.</description>
<atom:link href="${BASE}/feed.xml" rel="self" type="application/rss+xml"/>
<lastBuildDate>${new Date().toUTCString()}</lastBuildDate>
${feedItems.map((v) => {
    const pub = feedDate(v);
    const desc = `${v.title || "Listing"}${v.length_min ? ` · ${v.length_min}` : ""}${v.views ? ` · ${compact(v.views)} views` : ""}. Adults only, 18+.`;
    return `<item>
<title>${esc(v.title || "Untitled")}</title>
<link>${esc(watchUrl(v.id, v.title))}</link>
<guid isPermaLink="true">${esc(watchUrl(v.id, v.title))}</guid>${pub ? `\n<pubDate>${pub}</pubDate>` : ""}
<description>${esc(desc)}</description>
</item>`;
  }).join("\n")}
</channel>
</rss>
`;
  await writeFile(path.join(DIST, "feed.xml"), feedXml);

  // 7) robots.txt — this generator owns the file (see prerender-shell.mjs):
  //    this is a Vite build, not Next.js, so a robots.tsx would be inert, and
  //    a public/robots.txt would be overwritten here on every build. Rules
  //    are verbatim from the supplied robots.txt; the sitemap line uses BASE
  //    (SITE.baseUrl) so it cannot drift from the canonical domain.
  await writeFile(path.join(DIST, "robots.txt"),
    `User-agent: *
Allow: /

# Search, sort and filter URLs are duplicates of the catalogue front page.
Allow: /?q=
Allow: /?sort=
Allow: /?page=
Allow: /performers?page=
Allow: /*?q=
Allow: /*&sort=
Allow: /*&duration=
Allow: /*?production=
Allow: /*&production=

# AI answer-engine crawlers: explicitly allowed so they can cite these pages.

User-agent: GPTBot
Allow: /

User-agent: OAI-SearchBot
Allow: /

User-agent: ChatGPT-User
Allow: /

User-agent: ClaudeBot
Allow: /

User-agent: Claude-User
Allow: /

User-agent: PerplexityBot
Allow: /

User-agent: Perplexity-User
Allow: /

User-agent: Google-Extended
Allow: /

User-agent: Bingbot
Allow: /

User-agent: Applebot
Allow: /

# Bulk open-dataset scraper: turned away. Citation runs through retrieval,
# which the blocks above do not affect.
User-agent: CCBot
Allow: /

Sitemap: ${BASE}/sitemap.xml
Sitemap: ${BASE}/video-sitemap.xml
# RSS feed of the newest listings (rebuilt every deploy)
Feed: ${BASE}/feed.xml
`);

  // 8) llms.txt — the llms.txt convention: a plain-markdown overview of the
  //    site for AI agents, with the pages worth reading linked directly.
  const llmsTxt = `# AfterDark

> ${SITE.description} AfterDark hosts no video files: every listing links back to its original publisher. Adults only, 18+.

## Pages
- [Home](${BASE}/): search the full catalogue
- [All topics](${BASE}/category/): A–Z index of ${generated.length} topic hubs
- [Browse](${BASE}/browse/): dense catalogue browser over every listing
- [Pornstars](${BASE}/performers/): the performer directory
- [Live Cams](${BASE}/live/): public live room directory
- [Newest listings](${BASE}/feed.xml): RSS feed of the latest additions
- [About](${BASE}/about.html): what this site is and how the catalogue works
- [Terms](${BASE}/terms.html): terms of use and content policy
- [Report](${BASE}/report.html): report a mislabelled or violating listing

## Topic hubs
${generated.map((g) => `- [${g.name}](${BASE}/category/${g.slug}/)`).join("\n")}

## Curated collections
${COLLECTIONS.map((c) => `- [${c.name}](${BASE}/category/${c.slug}/): ${c.blurb}`).join("\n")}
`;
  await writeFile(path.join(DIST, "llms.txt"), llmsTxt);

  console.log(`SEO: done — ${generated.length} category hubs (${hubsWithContent.length} with listings), ${collectionsWritten} curated collections (${collectionsWithContent.length} with listings), ${extraPages.length} hub continuation pages, ${watchWritten} watch pages, sitemap.xml (${urls.length} URLs), feed.xml (${feedItems.length} items), llms.txt and robots.txt written to dist/`);
}

main().catch((err) => {
  console.error(`SEO: generator failed (build kept): ${err.message}`);
  process.exitCode = 0; // don't fail the whole deploy if the API is down
});
