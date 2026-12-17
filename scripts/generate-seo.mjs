// Build-time SEO generator.
// Fetches the live category list, prerenders real static HTML:
//   /category/<slug>/  — top listings per category (unique metadata, JSON-LD ItemList)
//   /category/         — index hub linking every category
//   /watch/<id>/       — detail page per unique listing (OG tags, JSON-LD VideoObject)
// Plus a fresh sitemap.xml (home + static + categories + watch pages) and robots.txt.
// Usage: node scripts/generate-seo.mjs   (runs after `vite build`)

import { mkdir, writeFile, rm } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  FALLBACK_CATEGORIES as CONTENT_FALLBACK_CATEGORIES, SITE, groupTopicsByLetter, snapshotListings,
  snapshotCategories, snapshotPerformers, snapshotDirectory, performerSlugFor,
  isExcludedTopic, filterSafeTopics, topicCopy, formatCount, snapshotProfiles,
  rankTopicsForDepth, hubDepthTier,
} from "../src/content.js";
import { shell } from "./lib/page-shell.mjs";
// The snapshot's own refresh timestamp — the only date a build can trust when
// the provider is unreachable (see contentLastChanged below).
import { GENERATED_AT } from "../src/snapshot.js";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
// DIST and API are overridable so the generator can be exercised against a
// fixture provider in tests without touching the real build output.
const DIST = process.env.AFTERDARK_DIST || path.join(ROOT, "dist");
const BASE = SITE.baseUrl;
const API = process.env.AFTERDARK_API || "https://www.eporner.com/api/v2";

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
// On the default: with 108 hubs, the first round (page 1 everywhere) costs 108
// and the tier plan asks for about 104 more, so 400 left roughly 190 requests
// unused. 220 covers the tier plan with headroom while asking the provider for
// far less. A malformed value must not silently disable the cap: Number("abc")
// is NaN, every `spent >= NaN` comparison is false, and the build would run
// unbounded — so a bad value falls back to the default and says so.
const HUB_MAX_REQUESTS_DEFAULT = 220;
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

// JSON safe to embed inside <script type="application/ld+json">
const ld = (obj) => JSON.stringify(obj).replace(/</g, "\\u003c");

// BreadcrumbList JSON-LD for a chain of [name, url] crumbs.
const breadcrumbScript = (crumbs) => `<script type="application/ld+json">${ld({
  "@context": "https://schema.org",
  "@type": "BreadcrumbList",
  itemListElement: crumbs.map(([name, item], i) => ({ "@type": "ListItem", position: i + 1, name, item })),
})}</script>`;

const compact = (n = 0) =>
  Intl.NumberFormat("en", { notation: Number(n) >= 10000 ? "compact" : "standard", maximumFractionDigits: 1 }).format(Number(n) || 0);

const isoDuration = (sec = 0) => {
  const s = Math.max(0, Math.floor(Number(sec) || 0));
  return `PT${Math.floor(s / 3600) ? `${Math.floor(s / 3600)}H` : ""}${Math.floor((s % 3600) / 60)}M${s % 60}S`;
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
  // A budget cut in this phase leaves some hubs empty; they stay real, indexable
  // pages (with their own copy and links) and are reported rather than hidden.
  for (const cat of categories) {
    if (spent >= HUB_MAX_REQUESTS) {
      stopped = `request budget of ${HUB_MAX_REQUESTS} reached in the first round`;
      break;
    }
    await fetchPage(cat, 1);
  }

  // Phase 2 — deepen in ranked order, each topic up to the depth it earned
  // (hubDepthTier). This is what actually buys the head of the list an archive:
  // an even split of the leftovers would leave every hub shallow, which is the
  // problem tiering exists to solve.
  if (!stopped) {
    for (const cat of categories) {
      const depth = cat.depthPages || hubDepthTier(cat.rank || 1);
      for (let page = 2; page <= depth; page += 1) {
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
  return `<a class="card" href="/watch/${esc(v.id)}/">
  ${thumb ? `<img src="${esc(thumb)}" alt="${esc(v.title || "")}" loading="lazy">` : `<div class="body">No thumbnail</div>`}
  <div class="body"><h2>${esc(v.title || "Untitled")}</h2><small>${compact(v.views)} views · <span class="pill">${esc(v.length_min || "—")}</span></small></div>
</a>`;
};

const watchUrl = (id) => `${BASE}/watch/${id}/`;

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
 * A build with no listings and no provider writes 108 correctly-labelled empty
 * hubs: honest, but nothing to index. Say so once, here, instead of leaving it to
 * be discovered in Search Console later. `AFTERDARK_REQUIRE_SNAPSHOT=1` turns it
 * into a failure for CI that must not ship an empty site.
 */
function warnIfThinBuild(listings) {
  if (listings.length) return;
  const message = "SEO: no listings in the snapshot — every topic hub will be empty until the provider answers. Run `npm run content` (or a build with the provider reachable) to bake a starter snapshot.";
  if (String(process.env.AFTERDARK_REQUIRE_SNAPSHOT || "") === "1") {
    console.error(`${message} AFTERDARK_REQUIRE_SNAPSHOT=1, so this build fails.`);
    process.exitCode = 1;
    return;
  }
  console.warn(message);
}

async function main() {
  warnIfThinBuild(snapshotListings);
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

  // Build date, used by the hub copy.
  const today = new Date().toISOString().slice(0, 10);
  // The date the catalogue inputs last actually changed. Every generated page
  // is a pure function of (a) this build's provider fetch — `providerAvailable`
  // is the categories probe above — and (b) the build-time snapshot, so:
  //  - a reachable provider refreshed the inputs today -> today;
  //  - otherwise the snapshot's own GENERATED_AT is the last real change;
  //  - with neither, the date is unknown and the sitemap omits <lastmod>
  //    instead of inventing one. A fabricated or frozen lastmod is worse than
  //    no lastmod: Google treats a signal that never moves as worthless and
  //    stops using it for crawl prioritisation.
  const snapshotDay = GENERATED_AT ? String(GENERATED_AT).slice(0, 10) : null;
  const contentLastChanged = providerAvailable ? today : snapshotDay;
  const catDir = path.join(DIST, "category");
  const watchDir = path.join(DIST, "watch");
  await rm(catDir, { recursive: true, force: true });
  await rm(watchDir, { recursive: true, force: true });
  await mkdir(catDir, { recursive: true });
  await mkdir(watchDir, { recursive: true });

  // 1) fetch top listings per category, dedup globally.
  //    When the provider is unreachable we still have the build-time snapshot,
  //    so pages and /watch routes are built from it rather than skipped: the
  //    snapshot is what the app itself falls back to on a failed request.
  const videoIndex = new Map(); // id -> { video, cats: Set<slug> }
  // Every video linked by the baked homepage or performer profiles deserves a
  // real title-bearing watch document, even when the live provider is down.
  for (const video of [...snapshotListings, ...snapshotProfiles.flatMap(p => p.listings || [])]) {
    if (video?.title && /^[A-Za-z0-9]{11}$/.test(video.id)) {
      videoIndex.set(video.id, {video, cats: new Set()});
    }
  }
  const byCategory = new Map(); // slug -> videos[] (page 1 + page 2, up to 48)
  const totals = new Map();     // slug -> provider total_count, for honest copy
  const extraPages = [];        // { slug, name, page } for /category/<slug>/page/<n>/
  const usingArchive = !providerAvailable && snapshotListings.length > 0;
  if (usingArchive) {
    console.warn(`SEO: provider unavailable; building from the ${snapshotListings.length}-listing snapshot instead of skipping.`);
    for (const video of snapshotListings) {
      videoIndex.set(video.id, { video, cats: new Set() });
    }
  }
  for (const cat of categories) {
    let videos = [];
    if (!providerAvailable) {
      // No live feed. Only show a listing under a hub when its own keywords or
      // title actually mention that topic — never the same archive set on all
      // 108 hubs, which would be 108 near-duplicate pages and invite a Google
      // duplicate-content filter. Hubs with no real match stay honestly empty.
      const name = String(cat.name).toLowerCase();
      videos = snapshotListings.filter((v) => {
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
    for (const v of videos) {
      if (!videoIndex.has(v.id)) videoIndex.set(v.id, { video: v, cats: new Set() });
      videoIndex.get(v.id).cats.add(cat.slug);
    }
  }
  // Rank before fetching: the request budget is spent in list order, so the
  // topics that earn the most pages must be at the front of the queue.
  categories = rankTopicsForDepth(categories, snapshotListings);
  categories.sort((a, b) => (a.rank || 0) - (b.rank || 0));
  console.log(`SEO: depth plan — ${categories.slice(0, 3).map((c) => `${c.name} (${c.depthPages}p)`).join(", ")}, ${categories.filter((c) => c.depthPages === 1).length} single-page topics`);
  if (providerAvailable) {
    await fetchHubRounds({ categories, byCategory, totals, log: console.log });
  }
  for (const [slug, videos] of byCategory) {
    for (const v of videos) {
      if (!videoIndex.has(v.id)) videoIndex.set(v.id, { video: v, cats: new Set() });
      videoIndex.get(v.id).cats.add(slug);
    }
  }
  console.log(`SEO: ${videoIndex.size} unique videos to prerender`);

  // 2) prerender /watch/<id>/ detail pages
  let watchWritten = 0;
  await mapConcurrent([...videoIndex.values()], 8, async ({ video: v, cats }) => {
    const canonical = watchUrl(v.id);
    const title = `${v.title || "Untitled"} — AfterDark`;
    const kw = String(v.keywords || "").split(",").map((s) => s.trim()).filter(Boolean);
    const description = `${v.title || "Listing"}. ${compact(v.views)} views${v.length_min ? ` · ${v.length_min}` : ""}. Adults only, 18+.`.slice(0, 190);
    const uploadDate = String(v.added || "").slice(0, 10) || undefined;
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
      embedUrl: v.embed,
      url: canonical,
      ...(v.views ? { interactionStatistic: { "@type": "InteractionCounter", interactionType: { "@type": "WatchAction" }, userInteractionCount: Number(v.views) } } : {}),
    };
    const html = shell({
      title, description, canonical,
      image: v.default_thumb?.src,
      body: `<main class="wrap">
<p><a href="/">← Back to discover</a></p>
${v.embed ? `<div class="player-frame"><iframe src="${esc(v.embed)}" title="${esc(v.title || "Video player")}" allow="autoplay; fullscreen; picture-in-picture" allowfullscreen referrerpolicy="strict-origin-when-cross-origin" loading="lazy"></iframe></div>` : ""}
<h1>${esc(v.title || "Untitled")}</h1>
<div class="meta-row">
  <span>${compact(v.views)} views</span>
  <span>Rated ${esc(v.rate || "—")} / 5</span>
  <span>${esc(v.length_min || "—")}</span>
  ${uploadDate ? `<span>Added ${esc(uploadDate)}</span>` : ""}
</div>
<div class="notice">18+ adults only. Title, thumbnail and player are supplied by a third-party provider through its public API. If something is mislabelled or broken, use the <a href="/report.html">report page</a>.</div>
<div class="kw">${kw.slice(0, 12).map((k) => `<a rel="nofollow" href="/?q=${encodeURIComponent(k)}">${esc(k)}</a>`).join("")}</div>
<h2 style="margin:22px 0 8px;font-size:15px">Appears in</h2>
<div class="meta-row">${catLinks || '<span class="pill">catalogue</span>'}</div>
<p style="margin-top:18px"><a href="${esc(v.url || "#")}" rel="noreferrer nofollow">Open source listing ↗</a></p>
<script type="application/ld+json">${ld(videoLd)}</script>
<script type="application/ld+json">${ld(breadcrumbLd)}</script>
</main>`,
    });
    const dir = path.join(watchDir, v.id);
    await mkdir(dir, { recursive: true });
    await writeFile(path.join(dir, "index.html"), html);
    watchWritten += 1;
  });
  console.log(`SEO: wrote ${watchWritten} /watch/<id>/ pages`);

  // 3) prerender /category/<slug>/ pages (linking to /watch/<id>/), and one
  //    extra page per hub that has more listings than fit on the first one.
  //    Each page is a real, self-canonical document with its own title,
  //    description and ItemList — not a JS-driven "page 2" that Google sees as
  //    a duplicate of page 1.
  const generated = [];
  for (const cat of categories) {
    const all = byCategory.get(cat.slug) || [];
    const total = totals.get(cat.slug) || all.length;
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
        ? `Browse ${cat.name} listings on AfterDark: the provider's most-watched results for that topic, refreshed at build time. Adults only, 18+.`
        : `Page ${pageNo} of the ${cat.name} topic hub on AfterDark, continuing the provider's most-watched results for that topic. Adults only, 18+.`;
      const itemList = {
        "@context": "https://schema.org",
        "@type": "ItemList",
        name: `${cat.name} videos${pageSuffix}`,
        url: canonical,
        numberOfItems: videos.length,
        itemListElement: videos.map((v, i) => ({
          "@type": "ListItem", position: (pageNo - 1) * HUB_PAGE_SIZE + i + 1, url: watchUrl(v.id), name: v.title || "Untitled",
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
      const html = shell({
        title, description, canonical,
        // Every hub is indexable, empty or not: it carries its own copy, links
        // to the topic index and the search, and the catalogue rotates daily.
        robots: "index,follow,max-image-preview:large",
        body: `<main class="wrap">
<span class="eyebrow">Topic hub</span>
<h1>${esc(cat.name)} listings${pageNo > 1 ? ` <small>page ${pageNo}</small>` : ""}</h1>
${(() => {
  const lead = [...videos].sort((a, b) => (Number(b.views) || 0) - (Number(a.views) || 0))[0];
  const longest = videos.map((v) => v.length_min).filter(Boolean).filter((m) => /^\d+:\d{2}$/.test(m))
    .sort((a, b) => Number(b.split(":")[0]) - Number(a.split(":")[0]))[0];
  const copy = topicCopy({
    name: cat.name,
    count: videos.length,
    totalViews: videos.reduce((sum, v) => sum + (Number(v.views) || 0), 0),
    longest,
    leadTitle: lead?.title,
    builtISO: today,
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
${pager}
<script type="application/ld+json">${ld(itemList)}</script>
<script type="application/ld+json">${ld(breadcrumbLd)}</script>
</main>`,
      });
      const dir = pageNo === 1 ? path.join(catDir, cat.slug) : path.join(catDir, cat.slug, "page", String(pageNo));
      await mkdir(dir, { recursive: true });
      await writeFile(path.join(dir, "index.html"), html);
      if (pageNo === 1) {
        generated.push({ slug: cat.slug, name: cat.name });
        firstPageVideos = videos;
      } else {
        extraPages.push({ slug: cat.slug, name: cat.name, page: pageNo });
      }
    }
    byCategory.set(cat.slug, firstPageVideos);
  }

  // 4) /category/ index hub — a real directory: a jump bar, letter sections,
  //    counts, and a short description per topic so the page is more than links.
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
    "Pick a topic below to see its most-watched listings, or use the search box on the home page for anything that is not listed. Every listing opens a detail page here with the player, running time and related topics; the underlying file always stays with the original publisher.",
    "These are keyword matches, not a verified category taxonomy: a listing can appear under several topics, and a topic can be thin on a given day. Pages exclude keywords that would suggest minors, and every listing must involve consenting adults. If something is mislabelled, use the report page.",
  ];

  const indexHtml = shell({
    title: `All Topics — ${totalTopics} Categories A–Z — AfterDark`,
    description: `Browse all ${totalTopics} AfterDark topic hubs A–Z, from Amateur to Yoga. Each hub lists the provider's most-watched listings for that keyword. Adults only, 18+.`,
    canonical: `${BASE}/category/`,
    body: `<main class="wrap">
<span class="eyebrow">Index</span>
<h1>All topics</h1>
<p class="sub"><strong>${totalTopics} topic hubs</strong>, A–Z. Each one is a saved keyword search over the catalogue, rebuilt with every deployment.</p>
<nav class="jump-bar" aria-label="Jump to letter">${jumpBar}</nav>
<div class="notice">18+ adults only. Topics are keyword matches supplied by a third-party provider, not a curated or verified category feed. <a href="/report.html">Report content</a> · <a href="/">Search the full catalogue →</a></div>
${hubCopy.map((p) => `<p class="sub">${esc(p)}</p>`).join("\n")}
${sections}
<p class="sub" style="margin-top:26px">Not seeing what you want? <a href="/">Search the catalogue</a> instead — the search covers every listing the provider returns, not just these hubs.</p>
<script type="application/ld+json">${ld({
  "@context": "https://schema.org",
  "@type": "CollectionPage",
  name: "All topics on AfterDark",
  description: `Index of ${totalTopics} topic hubs.`,
  url: `${BASE}/category/`,
    hasPart: generated.map((g) => ({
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

  // 4b) /browse/ and /browse/<slug>/ — the static twin of the app's dense
  //     catalogue browser. The sidebar jump and the home page link these slugs
  //     before any JavaScript runs, so each of them is a real document rather
  //     than the 404 fallback. Topics the provider did not return but the home
  //     page still links (the snapshot or the offline keyword list) get the same
  //     treatment, matched from snapshot listings.
  const browseTopics = new Map();
  for (const cat of categories) {
    browseTopics.set(cat.slug, {
      slug: cat.slug,
      name: cat.name,
      listings: byCategory.get(cat.slug) || [],
      count: totals.get(cat.slug) || 0,
    });
  }
  const homeTopics = snapshotCategories.length ? snapshotCategories : FALLBACK_CATEGORIES;
  for (const t of homeTopics) {
    const slug = t.slug || String(t.name).toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
    if (!slug || browseTopics.has(slug)) continue;
    const name = String(t.name);
    const needle = name.toLowerCase();
    const listings = snapshotListings
      .filter((v) => `${v.keywords || ""} ${v.title || ""}`.toLowerCase().includes(needle))
      .slice(0, 12);
    browseTopics.set(slug, { slug, name, listings, count: Number(t.count) || 0 });
  }
  const browseList = [...browseTopics.values()].sort((a, b) => String(a.name).localeCompare(String(b.name)));
  let browseWritten = 0;
  for (const t of browseList) {
    const canonical = `${BASE}/browse/${t.slug}/`;
    const name = t.name;
    const description = `Browse \u201c${name}\u201d listings in the AfterDark catalogue: the dense browser view with search, sort and production filters, starting on this topic. Adults only, 18+.`;
    const html = shell({
      title: `Browse \u201c${name}\u201d \u2014 the full catalogue \u2014 AfterDark`,
      description,
      canonical,
      body: `<main class="wrap">
<span class="eyebrow">Catalogue</span>
<h1>Browse \u201c${esc(name)}\u201d</h1>
<p class="sub">${esc(description)} The live view pulls the catalogue sixty listings at a time and keeps going, so you can move through every ${esc(name)} result quickly instead of paging one screen at a time.</p>
<p class="sub">Search from the bar at the top of the live view, switch the sort order between newest, most popular, top rated and trending, or narrow by production. Every card below opens a detail page on this site with the player, running time and related topics; the file itself stays with the original publisher.</p>
<div class="notice">18+ adults only. Titles, thumbnails and counts are third-party metadata. <a href="/report.html">Report content</a> \u00b7 <a href="/category/${esc(t.slug)}/">${esc(name)} topic hub</a> \u00b7 <a href="/browse/">All topics</a></div>
<div class="grid">${t.listings.map(videoCard).join("\n") || `<p class="sub">No ${esc(name)} listings were available when this page was last built. The in-app catalogue browser queries the full catalogue as soon as it opens.</p>`}</div>
<p class="sub" style="margin-top:20px"><a href="/browse/">\u2190 All topics</a> \u00b7 <a href="/category/${esc(t.slug)}/">${esc(name)} topic hub</a> \u00b7 <a href="/">Search the full catalogue in the app \u2192</a></p>
<script type="application/ld+json">${ld({
        "@context": "https://schema.org",
        "@type": "CollectionPage",
        name: `Browse ${name} listings`,
        url: canonical,
        description,
        mainEntity: {
          "@type": "ItemList",
          numberOfItems: t.listings.length,
          itemListElement: t.listings.map((v, i) => ({
            "@type": "ListItem", position: i + 1, url: watchUrl(v.id), name: v.title || "Untitled",
          })),
        },
      })}</script>
<script type="application/ld+json">${ld({
        "@context": "https://schema.org",
        "@type": "BreadcrumbList",
        itemListElement: [
          { "@type": "ListItem", position: 1, name: "Home", item: `${BASE}/` },
          { "@type": "ListItem", position: 2, name: "Browse", item: `${BASE}/browse/` },
          { "@type": "ListItem", position: 3, name: `Browse ${name}`, item: canonical },
        ],
      })}</script>
</main>`,
    });
    const dir = path.join(DIST, "browse", t.slug);
    await mkdir(dir, { recursive: true });
    await writeFile(path.join(dir, "index.html"), html);
    browseWritten += 1;
  }

  const browseLinks = browseList.map((t) =>
    `<li><a href="/browse/${esc(t.slug)}/">${esc(t.name)}${Number(t.count) ? `<small>${formatCount(t.count)}</small>` : ""}</a></li>`).join("\n        ");
  const browseDescription = "Browse the whole AfterDark catalogue in a dense, fast view: sixty listings at a time, with search, sort and production filters. Adults only, 18+.";
  const browseIndexHtml = shell({
    title: "Browse every listing \u2014 the full catalogue \u2014 AfterDark",
    description: browseDescription,
    canonical: `${BASE}/browse/`,
    body: `<main class="wrap">
<span class="eyebrow">Catalogue</span>
<h1>Browse every listing</h1>
<p class="sub">The homepage shows a handful of results. This view pulls the catalogue sixty listings at a time and keeps going, so you can move through it quickly instead of paging one screen at a time.</p>
<p class="sub">Search from the bar at the top, switch the sort order between newest, most popular, top rated and trending, or narrow by production. Each card opens a detail page here with the player, running time and related topics; the file itself stays with the original publisher.</p>
<div class="notice">18+ adults only. Titles, thumbnails and counts are third-party metadata. <a href="/report.html">Report content</a> \u00b7 <a href="/">Back to discover</a></div>
<h2 style="font-size:16px;margin:24px 0 6px">Start with a topic</h2>
<ul class="cat-index" style="list-style:none;padding:0;display:grid;grid-template-columns:repeat(auto-fill,minmax(170px,1fr));gap:8px">
        ${browseLinks}
</ul>
<p class="sub" style="margin-top:20px">The dense catalogue browser is the in-app view of <a href="/browse/">/browse/</a> (it runs JavaScript); every topic link above is a crawlable static page that works without it.</p>
<p class="sub"><a href="/">Search the full catalogue in the app</a> \u00b7 <a href="/category/">All topic hubs</a> \u00b7 <a href="/performers/">Pornstars</a></p>
<script type="application/ld+json">${ld({
      "@context": "https://schema.org",
      "@type": "CollectionPage",
      name: "Browse every listing",
      url: `${BASE}/browse/`,
      description: browseDescription,
      hasPart: browseList.map((t) => ({
        "@type": "CollectionPage", name: `Browse ${t.name}`, url: `${BASE}/browse/${t.slug}/`,
      })),
    })}</script>
<script type="application/ld+json">${ld({
      "@context": "https://schema.org",
      "@type": "BreadcrumbList",
      itemListElement: [
        { "@type": "ListItem", position: 1, name: "Home", item: `${BASE}/` },
        { "@type": "ListItem", position: 2, name: "Browse", item: `${BASE}/browse/` },
      ],
    })}</script>
</main>`,
  });
  await mkdir(path.join(DIST, "browse"), { recursive: true });
  await writeFile(path.join(DIST, "browse", "index.html"), browseIndexHtml);

  // 4c) /saved/ — a real document for the device-local library. The saved list
  //     itself never leaves the browser, but the route is a page on the site,
  //     so it gets copy, a canonical URL and a place in the sitemap.
  const savedDescription = "Saved listings on AfterDark: heart any listing and it stays in this browser on this device. No account, no login and nothing sent to the server. Adults only, 18+.";
  await mkdir(path.join(DIST, "saved"), { recursive: true });
  await writeFile(path.join(DIST, "saved", "index.html"), shell({
    title: "Saved listings — your library — AfterDark",
    description: savedDescription,
    canonical: `${BASE}/saved/`,
    body: `<main class="wrap">
<span class="eyebrow">Your library</span>
<h1>Saved listings</h1>
<p class="sub">${esc(savedDescription)}</p>
<p class="sub">Tap the heart on any listing card to add it here. The list is written into this browser's local storage, so it survives a reload and shows up again when you come back on the same device. Clearing site data, switching browsers or opening a private window starts an empty list; nothing is synced between devices.</p>
<div class="notice">18+ adults only. Saved listings are metadata stored locally, not downloaded files. <a href="/report.html">Report content</a> · <a href="/">Discover listings →</a></div>
<p class="sub">This static page explains the feature; your list itself is rendered by the app. Open AfterDark on this device and choose <strong>Saved</strong> in the sidebar or menu — the same browser storage holds your hearts, and every saved card opens the listing's detail page on this site.</p>
<p class="sub"><a href="/">Open AfterDark and view your saved listings →</a> · <a href="/browse/">Browse the catalogue</a> · <a href="/category/">All topics</a></p>
${breadcrumbScript([["Home", `${BASE}/`], ["Saved", `${BASE}/saved/`]])}
</main>`,
  }));

  // 5) sitemap.xml — every canonical page the build wrote: static pages,
  //    topic hubs (empty or not), their continuation pages, the catalogue
  //    browser views, performer profiles and watch pages.
  //
  // Google's rules applied here:
  //  * only canonical, 200-status URLs;
  //  * lastmod is written only when the build can date a real content change
  //    (contentLastChanged above) and is omitted when the date is unknown —
  //    never faked with the build date, never left frozen on an old date;
  //  * image entries for pages whose thumbnails are worth indexing;
  //  * changefreq/priority are ignored by Google, so they are kept minimal.
  const staticPages = [
    "/", "/category/", "/performers/", "/browse/", "/saved/",
    "/about.html", "/privacy.html", "/terms.html", "/contact.html", "/report.html",
  ];
  // Fixed-copy pages: their HTML changes only when the repository edits them,
  // which a build cannot date, so they carry no <lastmod> at all rather than a
  // build-date fiction. (The others in staticPages render catalogue data and
  // are dated like every other content-derived page.)
  const STATIC_COPY_PAGES = new Set([
    "/saved/", "/about.html", "/privacy.html", "/terms.html", "/contact.html", "/report.html",
  ]);
  const hubsWithContent = generated.filter((g) => (byCategory.get(g.slug) || []).length > 0);
  // Every performer that gets a static profile page: the full profiles baked
  // from listings, plus the directory stubs written for everyone else listed.
  const performerPages = new Map();
  const performerThumbs = new Map(snapshotPerformers.map((p) => [p.name, p.thumb]));
  for (const p of [...snapshotDirectory, ...snapshotPerformers]) {
    const slug = performerSlugFor(p.name);
    if (slug) performerPages.set(slug, { slug, image: performerThumbs.get(p.name) || p.thumb || undefined });
  }
  for (const p of snapshotProfiles) {
    performerPages.set(p.slug, { slug: p.slug, image: p.listings[0]?.default_thumb?.src });
  }
  const urls = [
    ...staticPages.map((p) => ({
      loc: `${BASE}${p}`,
      priority: p === "/" ? "1.0" : p === "/browse/" ? "0.9" : p === "/category/" || p === "/performers/" ? "0.8" : p === "/saved/" ? "0.3" : "0.5",
      freq: p === "/performers/" || p === "/browse/" ? "weekly" : "monthly",
      lastmod: STATIC_COPY_PAGES.has(p) ? undefined : (contentLastChanged || undefined),
    })),
    ...generated.map((g) => ({
      loc: `${BASE}/category/${g.slug}/`,
      priority: "0.7",
      freq: "weekly",
      image: (byCategory.get(g.slug) || [])[0]?.default_thumb?.src,
      lastmod: contentLastChanged || undefined,
    })),
    ...browseList.map((t) => ({
      loc: `${BASE}/browse/${t.slug}/`,
      priority: "0.5",
      freq: "weekly",
      image: t.listings[0]?.default_thumb?.src,
      lastmod: contentLastChanged || undefined,
    })),
    // Performer profiles: a static document exists for every directory entry
    // the build captured, so each one is a real, indexable URL.
    ...[...performerPages.values()].map((p) => ({
      loc: `${BASE}/performers/${p.slug}/`,
      priority: "0.6",
      freq: "weekly",
      image: p.image,
      lastmod: contentLastChanged || undefined,
    })),
    // Continuation pages. Only listed when they hold real listings, and they
    // share the hub's content date because they are rebuilt from the same fetch.
    ...extraPages.map((p) => ({
      loc: `${BASE}/category/${p.slug}/page/${p.page}/`,
      priority: "0.5",
      freq: "weekly",
      image: (byCategory.get(p.slug) || [])[0]?.default_thumb?.src,
      lastmod: contentLastChanged || undefined,
    })),
    ...[...videoIndex.values()].map(({ video: v }) => ({
      loc: watchUrl(v.id),
      priority: "0.6",
      freq: "monthly",
      // Dated by content refresh, never by the video's publish date: the page
      // renders view counts and provider metadata that change between builds,
      // so `added` here would report a months-old change on a page rebuilt
      // nightly — the exact staleness that made Google distrust lastmod.
      lastmod: contentLastChanged || undefined,
      image: v.default_thumb?.src,
    })),
  ];
  const img = (src) => (src ? `<image:image><image:loc>${esc(src)}</image:loc></image:image>` : "");
  const sitemap = `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"
        xmlns:image="http://www.google.com/schemas/sitemap-image/1.1">
${urls
    .map((u) => `  <url><loc>${esc(u.loc)}</loc>${u.lastmod ? `<lastmod>${u.lastmod}</lastmod>` : ""}<changefreq>${u.freq}</changefreq><priority>${u.priority}</priority>${
      u.image ? img(u.image) : ""
    }</url>`)
    .join("\n")}
</urlset>
`;
  await writeFile(path.join(DIST, "sitemap.xml"), sitemap);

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
<link>${esc(watchUrl(v.id))}</link>
<guid isPermaLink="true">${esc(watchUrl(v.id))}</guid>${pub ? `\n<pubDate>${pub}</pubDate>` : ""}
<description>${esc(desc)}</description>
</item>`;
  }).join("\n")}
</channel>
</rss>
`;
  await writeFile(path.join(DIST, "feed.xml"), feedXml);

  // 7) robots.txt — every page is crawlable and indexable, so the file states
  //    one blanket allow and points at the sitemap. No Disallow rules and no
  //    per-bot groups: a named group shadows `*` for that crawler under RFC 9309,
  //    which is how a stale exclusion outlives a policy change. Crawl-delay is
  //    not a Google directive and is deliberately omitted.
  await writeFile(path.join(DIST, "robots.txt"),
    `User-agent: *
Allow: /

Sitemap: ${BASE}/sitemap.xml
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
- [Newest listings](${BASE}/feed.xml): RSS feed of the latest additions
- [About](${BASE}/about.html): what this site is and how the catalogue works
- [Terms](${BASE}/terms.html): terms of use and content policy
- [Report](${BASE}/report.html): report a mislabelled or violating listing

## Topic hubs
${generated.map((g) => `- [${g.name}](${BASE}/category/${g.slug}/) · [browse](${BASE}/browse/${g.slug}/)`).join("\n")}
`;
  await writeFile(path.join(DIST, "llms.txt"), llmsTxt);

  console.log(`SEO: done — ${generated.length} category hubs (${hubsWithContent.length} with listings), ${extraPages.length} hub continuation pages, ${browseWritten} browse topic pages, ${watchWritten} watch pages, sitemap.xml (${urls.length} URLs), feed.xml (${feedItems.length} items), llms.txt and robots.txt written to dist/`);
}

main().catch((err) => {
  console.error(`SEO: generator failed (build kept): ${err.message}`);
  process.exitCode = 0; // don't fail the whole deploy if the API is down
});
